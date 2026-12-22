import type { PrismaClient } from "@prisma/client";

export const RAW_CHECKS_RETENTION_DAYS = 30;
export const DAILY_STATS_RETENTION_DAYS = 365;

function utcDayStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function computeP95(latencies: number[]): number {
  if (latencies.length === 0) return 0;
  const sorted = [...latencies].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
  return sorted[idx];
}

/**
 * Rolls up the previous UTC day's CheckResult rows into DailyStat and enforces
 * 30-day raw check retention and 1-year daily stat retention (PRD §7).
 */
export async function runMaintenanceCleanup(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<{ rolledUpMonitors: number; deletedRawChecks: number; deletedDailyStats: number }> {
  const todayUtc = utcDayStart(now);
  const yesterdayUtc = new Date(todayUtc.getTime() - 24 * 60 * 60 * 1000);

  const checksToRollup = await prisma.checkResult.findMany({
    where: {
      checkedAt: {
        gte: yesterdayUtc,
        lt: todayUtc,
      },
    },
    select: {
      monitorId: true,
      outcome: true,
      latencyMs: true,
    },
  });

  const grouped = new Map<
    string,
    { total: number; successful: number; latencies: number[] }
  >();

  for (const row of checksToRollup) {
    const bucket = grouped.get(row.monitorId) ?? {
      total: 0,
      successful: 0,
      latencies: [],
    };
    bucket.total++;
    if (row.outcome === "UP" || row.outcome === "DEGRADED") {
      bucket.successful++;
    }
    bucket.latencies.push(row.latencyMs);
    grouped.set(row.monitorId, bucket);
  }

  let rolledUpMonitors = 0;
  for (const [monitorId, stats] of grouped.entries()) {
    const sum = stats.latencies.reduce((acc, v) => acc + v, 0);
    const avgLatency = stats.latencies.length > 0 ? Number((sum / stats.latencies.length).toFixed(2)) : 0;
    const p95Latency = computeP95(stats.latencies);

    await prisma.dailyStat.upsert({
      where: {
        monitorId_date: {
          monitorId,
          date: yesterdayUtc,
        },
      },
      create: {
        monitorId,
        date: yesterdayUtc,
        total: stats.total,
        successful: stats.successful,
        avgLatency,
        p95Latency,
      },
      update: {
        total: stats.total,
        successful: stats.successful,
        avgLatency,
        p95Latency,
      },
    });
    rolledUpMonitors++;
  }

  const rawCutoff = new Date(now.getTime() - RAW_CHECKS_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const dailyCutoff = new Date(
    todayUtc.getTime() - DAILY_STATS_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );

  const [deletedRaw, deletedDaily] = await Promise.all([
    prisma.checkResult.deleteMany({
      where: { checkedAt: { lt: rawCutoff } },
    }),
    prisma.dailyStat.deleteMany({
      where: { date: { lt: dailyCutoff } },
    }),
  ]);

  return {
    rolledUpMonitors,
    deletedRawChecks: deletedRaw.count,
    deletedDailyStats: deletedDaily.count,
  };
}
