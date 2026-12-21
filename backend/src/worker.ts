import { Worker, type Job } from "bullmq";
import { disconnectDb } from "./config/db";
import { getEnv } from "./config/env";
import { createRedisConnection, disconnectRedis } from "./config/redis";
import { QueueNames } from "./queues/queues";

async function handlePlaceholderJob(queueName: string, job: Job): Promise<void> {
  console.log(`[driftwatch-worker] received job ${job.id ?? "unknown"} on queue=${queueName}`);
}

async function main(): Promise<void> {
  const env = getEnv();
  const connection = createRedisConnection(env.REDIS_URL);

  const workers = [
    new Worker(QueueNames.CHECKS, (job) => handlePlaceholderJob(QueueNames.CHECKS, job), {
      connection,
      concurrency: 10,
    }),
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
    await Promise.all([connection.quit().catch(() => connection.disconnect()), disconnectRedis(), disconnectDb()]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void main();
