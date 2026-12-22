import type { MonitorStatus, PrismaClient } from "@prisma/client";

export interface DashboardSummary {
  monitors: {
    total: number;
    pending: number;
    up: number;
    degraded: number;
    down: number;
    paused: number;
  };
  openIncidents: number;
}

export function createDashboardService(prisma: PrismaClient) {
  return {
    async getSummary(userId: string): Promise<DashboardSummary> {
      const [monitors, openIncidents] = await Promise.all([
        prisma.monitor.findMany({
          where: { userId, deletedAt: null },
          select: { status: true },
        }),
        prisma.incident.count({
          where: {
            resolvedAt: null,
            monitor: { userId, deletedAt: null },
          },
        }),
      ]);

      const counts: Record<MonitorStatus, number> = {
        PENDING: 0,
        UP: 0,
        DEGRADED: 0,
        DOWN: 0,
        PAUSED: 0,
      };

      for (const m of monitors) {
        counts[m.status]++;
      }

      return {
        monitors: {
          total: monitors.length,
          pending: counts.PENDING,
          up: counts.UP,
          degraded: counts.DEGRADED,
          down: counts.DOWN,
          paused: counts.PAUSED,
        },
        openIncidents,
      };
    },
  };
}
