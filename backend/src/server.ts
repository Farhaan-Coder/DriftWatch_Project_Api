import { createApp } from "./app";
import { disconnectDb } from "./config/db";
import { getEnv } from "./config/env";
import { disconnectRedis } from "./config/redis";
import { initSentry } from "./config/sentry";
import { closeQueues } from "./queues/queues";
import { logInfo } from "./utils/logger";

async function main(): Promise<void> {
  const env = getEnv();
  initSentry(env, "driftwatch-api");
  const app = createApp({ env });

  const server = app.listen(env.PORT, () => {
    logInfo("driftwatch-api", "API server listening", {
      port: env.PORT,
      environment: env.NODE_ENV,
      sentryEnabled: Boolean(env.SENTRY_DSN),
    });
  });

  const shutdown = async (signal: string) => {
    logInfo("driftwatch-api", "Shutdown signal received", { signal });
    server.close(async () => {
      await Promise.all([closeQueues(), disconnectRedis(), disconnectDb()]);
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void main();
