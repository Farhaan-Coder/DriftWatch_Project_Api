import type { AlertEvent, PrismaClient } from "@prisma/client";
import type { Queue } from "bullmq";

export const CHECK_JOB_NAME = "run-check";
export const MONITOR_SCHEDULER_PREFIX = "monitor:";
export const ALERT_JOB_NAME = "send-alert";
export const ALERT_MAX_ATTEMPTS = 6; // 1 initial attempt + 5 exponential retries
export const MAINTENANCE_SCHEDULER_ID = "maintenance:nightly";
export const MAINTENANCE_JOB_NAME = "nightly-rollup-cleanup";

export interface MonitorCheckJobData {
  monitorId: string;
}

export interface AlertQueueJobData {
  incidentId: string;
  event: AlertEvent;
}

export async function enqueueAlertJob(
  alertsQueue: Queue<AlertQueueJobData>,
  data: AlertQueueJobData,
): Promise<void> {
  await alertsQueue.add(ALERT_JOB_NAME, data, {
    jobId: `${data.incidentId}_${data.event}`,
    attempts: ALERT_MAX_ATTEMPTS,
    backoff: {
      type: "exponential",
      delay: 2000,
    },
    removeOnComplete: 200,
    removeOnFail: 500,
  });
}

export async function ensureMaintenanceScheduler(
  maintenanceQueue: Queue,
): Promise<void> {
  await maintenanceQueue.upsertJobScheduler(
    MAINTENANCE_SCHEDULER_ID,
    { every: 24 * 60 * 60 * 1000 },
    {
      name: MAINTENANCE_JOB_NAME,
      data: {},
      opts: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: 30,
        removeOnFail: 50,
      },
    },
  );
}

export interface CheckScheduler {
  upsertMonitor(monitorId: string, intervalSeconds: number): Promise<void>;
  removeMonitor(monitorId: string): Promise<void>;
  reconcileActiveMonitors(prisma: PrismaClient): Promise<{ upserted: number; removed: number }>;
}

export function getMonitorSchedulerId(monitorId: string): string {
  return `${MONITOR_SCHEDULER_PREFIX}${monitorId}`;
}

export function createBullMqCheckScheduler(queue: Queue<MonitorCheckJobData>): CheckScheduler {
  return {
    async upsertMonitor(monitorId: string, intervalSeconds: number): Promise<void> {
      const schedulerId = getMonitorSchedulerId(monitorId);
      await queue.upsertJobScheduler(
        schedulerId,
        { every: intervalSeconds * 1000 },
        {
          name: CHECK_JOB_NAME,
          data: { monitorId },
          opts: {
            attempts: 3,
            backoff: { type: "exponential", delay: 2000 },
            removeOnComplete: 100,
            removeOnFail: 200,
          },
        },
      );
    },

    async removeMonitor(monitorId: string): Promise<void> {
      await queue.removeJobScheduler(getMonitorSchedulerId(monitorId));
    },

    async reconcileActiveMonitors(
      prisma: PrismaClient,
    ): Promise<{ upserted: number; removed: number }> {
      const activeMonitors = await prisma.monitor.findMany({
        where: { deletedAt: null, isPaused: false },
        select: { id: true, intervalSeconds: true },
      });

      const activeIds = new Set(activeMonitors.map((m) => m.id));
      let upserted = 0;
      for (const monitor of activeMonitors) {
        await this.upsertMonitor(monitor.id, monitor.intervalSeconds);
        upserted++;
      }

      const existingSchedulers = await queue.getJobSchedulers(0, -1);
      let removed = 0;
      for (const scheduler of existingSchedulers) {
        const schedulerId = scheduler.id ?? scheduler.key;
        if (!schedulerId || !schedulerId.startsWith(MONITOR_SCHEDULER_PREFIX)) continue;
        const monitorId = schedulerId.slice(MONITOR_SCHEDULER_PREFIX.length);
        if (!activeIds.has(monitorId)) {
          await queue.removeJobScheduler(schedulerId);
          removed++;
        }
      }

      return { upserted, removed };
    },
  };
}
