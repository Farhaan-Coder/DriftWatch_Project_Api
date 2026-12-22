import Redis from "ioredis";
import { getEnv } from "./env";

export const WORKER_HEARTBEAT_KEY = "driftwatch:worker:heartbeat";
export const WORKER_HEARTBEAT_TTL_SECONDS = 45;
export const WORKER_HEARTBEAT_INTERVAL_MS = 15_000;

let redisClient: Redis | null = null;

export function createRedisConnection(url = getEnv().REDIS_URL): Redis {
  return new Redis(url, {
    maxRetriesPerRequest: null,
    lazyConnect: true,
    enableReadyCheck: true,
  });
}

export function getRedis(): Redis {
  if (!redisClient) {
    redisClient = createRedisConnection();
  }
  return redisClient;
}

export async function checkRedisHealth(): Promise<boolean> {
  try {
    const client = getRedis();
    if (client.status === "wait") {
      await client.connect();
    }
    const pong = await client.ping();
    return pong === "PONG";
  } catch {
    return false;
  }
}

export async function refreshWorkerHeartbeat(
  client: Redis = getRedis(),
  ttlSeconds = WORKER_HEARTBEAT_TTL_SECONDS,
): Promise<void> {
  if (client.status === "wait") {
    await client.connect();
  }
  await client.set(WORKER_HEARTBEAT_KEY, new Date().toISOString(), "EX", ttlSeconds);
}

export async function clearWorkerHeartbeat(client: Redis = getRedis()): Promise<void> {
  try {
    if (client.status === "wait") {
      await client.connect();
    }
    await client.del(WORKER_HEARTBEAT_KEY);
  } catch {
    // ignore cleanup failures on shutdown
  }
}

export async function checkWorkerHealth(client: Redis = getRedis()): Promise<boolean> {
  try {
    if (client.status === "wait") {
      await client.connect();
    }
    const val = await client.get(WORKER_HEARTBEAT_KEY);
    return val !== null && val.length > 0;
  } catch {
    return false;
  }
}

export async function disconnectRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.quit().catch(() => {
      redisClient?.disconnect();
    });
    redisClient = null;
  }
}
