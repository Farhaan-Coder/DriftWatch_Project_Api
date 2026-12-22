import { Worker } from "bullmq";
import { disconnectDb, getPrisma } from "./config/db";
import { getEnv } from "./config/env";
import {
  clearWorkerHeartbeat,
  createRedisConnection,
  disconnectRedis,
  refreshWorkerHeartbeat,
  WORKER_HEARTBEAT_INTERVAL_MS,
} from "./config/redis";
import { initSentry, reportWorkerException } from "./config/sentry";
import { processAlertJob } from "./queues/processors/alerts.processor";
import { processMonitorCheckJob } from "./queues/processors/checks.processor";
import { runMaintenanceCleanup } from "./queues/processors/maintenance.processor";
import {
  closeQueues,
  getAlertsQueue,
  getChecksQueue,
  getMaintenanceQueue,
  QueueNames,
} from "./queues/queues";
import {
  ALERT_MAX_ATTEMPTS,
  createBullMqCheckScheduler,
  enqueueAlertJob,
  ensureMaintenanceScheduler,
  type AlertQueueJobData,
  type MonitorCheckJobData,
} from "./queues/scheduler";
import { createSmtpEmailSender } from "./services/email";
import { logError, logInfo } from "./utils/logger";

async function main(): Promise<void> {
  const env = getEnv();
  initSentry(env, "driftwatch-worker");
  const prisma = getPrisma();
  const connection = createRedisConnection(env.REDIS_URL);
  const checksQueue = getChecksQueue();
  const alertsQueue = getAlertsQueue();
  const maintenanceQueue = getMaintenanceQueue();
  const scheduler = createBullMqCheckScheduler(checksQueue);
  const emailSender = createSmtpEmailSender(env);

  const reconciled = await scheduler.reconcileActiveMonitors(prisma);
  await ensureMaintenanceScheduler(maintenanceQueue);
  logInfo("driftwatch-worker", "Reconciled check schedulers", reconciled);

  const workers = [
    new Worker<MonitorCheckJobData>(
      QueueNames.CHECKS,
      async (job) => {
        try {
          await processMonitorCheckJob(
            {
              prisma,
              env,
              scheduler,
              enqueueAlert: async (dispatch) => {
                await enqueueAlertJob(alertsQueue, dispatch);
              },
            },
            job.data.monitorId,
          );
        } catch (err) {
          reportWorkerException(env, err);
          logError("driftwatch-worker", "Check job internal error", {
            monitorId: job.data.monitorId,
            errorMessage: err instanceof Error ? err.message : "Unknown error",
          });
          throw err;
        }
      },
      {
        connection,
        concurrency: 25,
      },
    ),
    new Worker<AlertQueueJobData>(
      QueueNames.ALERTS,
      async (job) => {
        try {
          await processAlertJob(
            { prisma, env, emailSender },
            job.data,
            {
              attemptNumber: job.attemptsMade + 1,
              maxAttempts: job.opts.attempts ?? ALERT_MAX_ATTEMPTS,
            },
          );
        } catch (err) {
          reportWorkerException(env, err);
          logError("driftwatch-worker", "Alert delivery job error", {
            incidentId: job.data.incidentId,
            event: job.data.event,
            attempt: job.attemptsMade + 1,
            errorMessage: err instanceof Error ? err.message : "Unknown error",
          });
          throw err;
        }
      },
      {
        connection,
        concurrency: 5,
      },
    ),
    new Worker(
      QueueNames.MAINTENANCE,
      async () => {
        try {
          const result = await runMaintenanceCleanup(prisma);
          logInfo("driftwatch-worker", "Nightly maintenance completed", result);
        } catch (err) {
          reportWorkerException(env, err);
          logError("driftwatch-worker", "Maintenance job failed", {
            errorMessage: err instanceof Error ? err.message : "Unknown error",
          });
          throw err;
        }
      },
      {
        connection,
        concurrency: 1,
      },
    ),
  ];

  await refreshWorkerHeartbeat(connection);
  const heartbeatTimer = setInterval(() => {
    void refreshWorkerHeartbeat(connection).catch((err) => {
      logError("driftwatch-worker", "Failed to refresh heartbeat", {
        errorMessage: err instanceof Error ? err.message : "Unknown error",
      });
    });
  }, WORKER_HEARTBEAT_INTERVAL_MS);

  logInfo("driftwatch-worker", "Worker started", {
    environment: env.NODE_ENV,
    sentryEnabled: Boolean(env.SENTRY_DSN),
  });

  const shutdown = async (signal: string) => {
    logInfo("driftwatch-worker", "Shutdown signal received", { signal });
    clearInterval(heartbeatTimer);
    await clearWorkerHeartbeat(connection);
    await Promise.all(workers.map((w) => w.close()));
    await Promise.all([
      closeQueues(),
      connection.quit().catch(() => connection.disconnect()),
      disconnectRedis(),
      disconnectDb(),
    ]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void main();
