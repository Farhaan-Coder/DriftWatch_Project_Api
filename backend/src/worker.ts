import { Worker } from "bullmq";
import { disconnectDb, getPrisma } from "./config/db";
import { getEnv } from "./config/env";
import { createRedisConnection, disconnectRedis } from "./config/redis";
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

async function main(): Promise<void> {
  const env = getEnv();
  const prisma = getPrisma();
  const connection = createRedisConnection(env.REDIS_URL);
  const checksQueue = getChecksQueue();
  const alertsQueue = getAlertsQueue();
  const maintenanceQueue = getMaintenanceQueue();
  const scheduler = createBullMqCheckScheduler(checksQueue);
  const emailSender = createSmtpEmailSender(env);

  const reconciled = await scheduler.reconcileActiveMonitors(prisma);
  await ensureMaintenanceScheduler(maintenanceQueue);
  console.log(
    `[driftwatch-worker] reconciled schedulers upserted=${reconciled.upserted} removed=${reconciled.removed}`,
  );

  const workers = [
    new Worker<MonitorCheckJobData>(
      QueueNames.CHECKS,
      async (job) => {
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
      },
      {
        connection,
        concurrency: 25,
      },
    ),
    new Worker<AlertQueueJobData>(
      QueueNames.ALERTS,
      async (job) => {
        await processAlertJob(
          { prisma, env, emailSender },
          job.data,
          {
            attemptNumber: job.attemptsMade + 1,
            maxAttempts: job.opts.attempts ?? ALERT_MAX_ATTEMPTS,
          },
        );
      },
      {
        connection,
        concurrency: 5,
      },
    ),
    new Worker(
      QueueNames.MAINTENANCE,
      async () => {
        const result = await runMaintenanceCleanup(prisma);
        console.log(
          `[driftwatch-worker] maintenance rolledUp=${result.rolledUpMonitors} deletedChecks=${result.deletedRawChecks} deletedDailyStats=${result.deletedDailyStats}`,
        );
      },
      {
        connection,
        concurrency: 1,
      },
    ),
  ];

  console.log(`[driftwatch-worker] started (${env.NODE_ENV})`);

  const shutdown = async (signal: string) => {
    console.log(`[driftwatch-worker] received ${signal}, shutting down`);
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
