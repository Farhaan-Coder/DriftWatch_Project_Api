import { Queue } from "bullmq";
import { createRedisConnection } from "../config/redis";

export const QueueNames = {
  CHECKS: "checks",
  ALERTS: "alerts",
  MAINTENANCE: "maintenance",
} as const;

let checksQueue: Queue | null = null;
let alertsQueue: Queue | null = null;
let maintenanceQueue: Queue | null = null;

export function getChecksQueue(): Queue {
  if (!checksQueue) {
    checksQueue = new Queue(QueueNames.CHECKS, {
      connection: createRedisConnection(),
    });
  }
  return checksQueue;
}

export function getAlertsQueue(): Queue {
  if (!alertsQueue) {
    alertsQueue = new Queue(QueueNames.ALERTS, {
      connection: createRedisConnection(),
    });
  }
  return alertsQueue;
}

export function getMaintenanceQueue(): Queue {
  if (!maintenanceQueue) {
    maintenanceQueue = new Queue(QueueNames.MAINTENANCE, {
      connection: createRedisConnection(),
    });
  }
  return maintenanceQueue;
}

export async function closeQueues(): Promise<void> {
  await Promise.all([
    checksQueue?.close(),
    alertsQueue?.close(),
    maintenanceQueue?.close(),
  ]);
  checksQueue = null;
  alertsQueue = null;
  maintenanceQueue = null;
}
