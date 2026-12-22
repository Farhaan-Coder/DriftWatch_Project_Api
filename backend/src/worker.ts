import { Worker, type Job } from "bullmq";
import { disconnectDb, getPrisma } from "./config/db";
import { getEnv } from "./config/env";
import { createRedisConnection, disconnectRedis } from "./config/redis";
import { processMonitorCheckJob } from "./queues/processors/checks.processor";
import { closeQueues, getChecksQueue, QueueNames } from "./queues/queues";
import { createBullMqCheckScheduler, type MonitorCheckJobData } from "./queues/scheduler";

async function handlePlaceholderJob(queueName: string, job: Job): Promise<void> {
  console.log(`[driftwatch-worker] received job ${job.id ?? "unknown"} on queue=${queueName}`);
}

async function main(): Promise<void> {
  const env = getEnv();
  const prisma = getPrisma();
  const connection = createRedisConnection(env.REDIS_URL);
  const checksQueue = getChecksQueue();
  const scheduler = createBullMqCheckScheduler(checksQueue);

  const reconciled = await scheduler.reconcileActiveMonitors(prisma);
  console.log(
    `[driftwatch-worker] reconciled schedulers upserted=${reconciled.upserted} removed=${reconciled.removed}`,
  );

  const workers = [
    new Worker<MonitorCheckJobData>(
      QueueNames.CHECKS,
      async (job) => {
        await processMonitorCheckJob(
          { prisma, env, scheduler },
          job.data.monitorId,
        );
      },
      {
        connection,
        concurrency: 25,
      },
    ),
    new Worker(QueueNames.ALERTS, (job) => handlePlaceholderJob(QueueNames.ALERTS, job), {
      connection,
      concurrency: 5,
    }),
    new Worker(QueueNames.MAINTENANCE, (job) => handlePlaceholderJob(QueueNames.MAINTENANCE, job), {
      connection,
      concurrency: 1,
    }),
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
