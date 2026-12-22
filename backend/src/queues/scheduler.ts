import type { PrismaClient } from "@prisma/client";
import type { Queue } from "bullmq";

export const CHECK_JOB_NAME = "run-check";
export const MONITOR_SCHEDULER_PREFIX = "monitor:";

export interface MonitorCheckJobData {
  monitorId: string;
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
