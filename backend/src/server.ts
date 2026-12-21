import { createApp } from "./app";
import { disconnectDb } from "./config/db";
import { getEnv } from "./config/env";
import { disconnectRedis } from "./config/redis";
import { closeQueues } from "./queues/queues";

async function main(): Promise<void> {
  const env = getEnv();
  const app = createApp({ env });

  const server = app.listen(env.PORT, () => {
    console.log(`[driftwatch-api] listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[driftwatch-api] received ${signal}, shutting down`);
    server.close(async () => {
      await Promise.all([closeQueues(), disconnectRedis(), disconnectDb()]);
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void main();
