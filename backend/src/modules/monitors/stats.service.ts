import type { CheckOutcome, PrismaClient } from "@prisma/client";
import { findOwnedMonitor } from "../../utils/ownership";
import type { StatsRange } from "./stats.schema";

export type BarOutcome = "up" | "degraded" | "down";

export interface LatencySeriesPoint {
  timestamp: string;
  avgMs: number;
  p95Ms: number;
  totalChecks: number;
  status: BarOutcome;
}

export interface MonitorStatsResponse {
  monitorId: string;
  range: StatsRange;
  uptime: {
    "24h": number | null;
    "7d": number | null;
    "30d": number | null;
  };
  uptimeBars: {
    "24h": BarOutcome[];
    "7d": BarOutcome[];
    "30d": BarOutcome[];
  };
  latency: {
    avgMs: number | null;
    p95Ms: number | null;
    completedChecks: number;
    series: LatencySeriesPoint[];
  };
}

export function computeUptimePct(total: number, successful: number): number | null {
  if (total === 0) return null;
  return Number(((successful / total) * 100).toFixed(2));
}

export function computePercentile95(latencies: number[]): number | null {
  if (latencies.length === 0) return null;
  const sorted = [...latencies].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
  return Math.round(sorted[idx]);
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function isSuccessfulOutcome(outcome: CheckOutcome): boolean {
  return outcome === "UP" || outcome === "DEGRADED";
}

function classifyBucketStatus(
  outcomes: { downCount: number; degradedCount: number; total: number },
): BarOutcome {
  if (outcomes.downCount > 0 && outcomes.downCount === outcomes.total) return "down";
  if (outcomes.downCount > 0 || outcomes.degradedCount > 0) return "degraded";
  return "up";
}

function bucketRawChecks(
  rows: Array<{ checkedAt: Date; outcome: CheckOutcome; latencyMs: number }>,
  bucketSizeMs: number,
): LatencySeriesPoint[] {
  if (rows.length === 0) return [];

  const buckets = new Map<
    number,
    { latencies: number[]; downCount: number; degradedCount: number; total: number }
  >();

  for (const row of rows) {
    const bucketKey = Math.floor(row.checkedAt.getTime() / bucketSizeMs) * bucketSizeMs;
    const entry = buckets.get(bucketKey) ?? {
      latencies: [],
      downCount: 0,
      degradedCount: 0,
      total: 0,
    };
    entry.latencies.push(row.latencyMs);
    entry.total++;
    if (row.outcome === "DOWN") entry.downCount++;
    else if (row.outcome === "DEGRADED") entry.degradedCount++;
    buckets.set(bucketKey, entry);
  }

  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([bucketMs, entry]) => {
      const sum = entry.latencies.reduce((acc, v) => acc + v, 0);
      return {
        timestamp: new Date(bucketMs).toISOString(),
        avgMs: Math.round(sum / entry.latencies.length),
        p95Ms: computePercentile95(entry.latencies) ?? 0,
        totalChecks: entry.total,
        status: classifyBucketStatus(entry),
      };
    });
}

function pick24hBucketSizeMs(rows: Array<{ checkedAt: Date }>, hourlyCount: number): number {
  if (hourlyCount >= 3 || rows.length < 2) return HOUR_MS;

  const first = rows[0];
  const last = rows[rows.length - 1];
  if (!first || !last) return HOUR_MS;

  const spanMs = last.checkedAt.getTime() - first.checkedAt.getTime();
  if (spanMs <= 30 * MINUTE_MS) return MINUTE_MS;
  if (spanMs <= 2 * HOUR_MS) return 5 * MINUTE_MS;
  return 15 * MINUTE_MS;
}

function utcDayStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export async function computeMonitorStats(
  prisma: PrismaClient,
  userId: string,
  monitorId: string,
  range: StatsRange,
  now: Date = new Date(),
): Promise<MonitorStatsResponse> {
  const monitor = await findOwnedMonitor(prisma, userId, monitorId);

  const cutoff24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const cutoff7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const todayUtc = utcDayStart(now);
  const cutoff30dUtc = new Date(todayUtc.getTime() - 29 * 24 * 60 * 60 * 1000);

  const [raw7dRows, daily30dRows] = await Promise.all([
    prisma.checkResult.findMany({
      where: {
        monitorId: monitor.id,
        checkedAt: { gte: cutoff7d, lte: now },
      },
      select: {
        checkedAt: true,
        outcome: true,
        latencyMs: true,
      },
      orderBy: { checkedAt: "asc" },
    }),
    prisma.dailyStat.findMany({
      where: {
        monitorId: monitor.id,
        date: { gte: cutoff30dUtc, lt: todayUtc },
      },
      select: {
        date: true,
        total: true,
        successful: true,
        avgLatency: true,
        p95Latency: true,
      },
      orderBy: { date: "asc" },
    }),
  ]);

  const raw24hRows = raw7dRows.filter((r) => r.checkedAt >= cutoff24h);
  const rawTodayRows = raw7dRows.filter((r) => r.checkedAt >= todayUtc);

  const ok24h = raw24hRows.filter((r) => isSuccessfulOutcome(r.outcome)).length;
  const ok7d = raw7dRows.filter((r) => isSuccessfulOutcome(r.outcome)).length;
  const okToday = rawTodayRows.filter((r) => isSuccessfulOutcome(r.outcome)).length;

  const dailyTotal = daily30dRows.reduce((acc, d) => acc + d.total, 0);
  const dailyOk = daily30dRows.reduce((acc, d) => acc + d.successful, 0);
  const total30d = dailyTotal + rawTodayRows.length;
  const ok30d = dailyOk + okToday;

  const hourlySeries24h = bucketRawChecks(raw24hRows, HOUR_MS);
  const bucket24hMs = pick24hBucketSizeMs(raw24hRows, hourlySeries24h.length);
  const series24h =
    bucket24hMs === HOUR_MS ? hourlySeries24h : bucketRawChecks(raw24hRows, bucket24hMs);
  const series7d = bucketRawChecks(raw7dRows, 6 * HOUR_MS);

  const series30d: LatencySeriesPoint[] = daily30dRows.map((d) => ({
    timestamp: d.date.toISOString(),
    avgMs: Math.round(d.avgLatency),
    p95Ms: Math.round(d.p95Latency),
    totalChecks: d.total,
    status:
      d.total > 0 && d.successful === 0
        ? "down"
        : d.successful < d.total
          ? "degraded"
          : "up",
  }));

  if (rawTodayRows.length > 0) {
    const todayLatencies = rawTodayRows.map((r) => r.latencyMs);
    const todaySum = todayLatencies.reduce((acc, v) => acc + v, 0);
    let todayDown = 0;
    let todayDegraded = 0;
    for (const row of rawTodayRows) {
      if (row.outcome === "DOWN") todayDown++;
      else if (row.outcome === "DEGRADED") todayDegraded++;
    }
    series30d.push({
      timestamp: todayUtc.toISOString(),
      avgMs: Math.round(todaySum / todayLatencies.length),
      p95Ms: computePercentile95(todayLatencies) ?? 0,
      totalChecks: rawTodayRows.length,
      status: classifyBucketStatus({
        downCount: todayDown,
        degradedCount: todayDegraded,
        total: rawTodayRows.length,
      }),
    });
  }

  let selectedSeries: LatencySeriesPoint[];
  let avgMs: number | null = null;
  let p95Ms: number | null = null;
  let completedChecks: number;

  if (range === "24h") {
    selectedSeries = series24h;
    completedChecks = raw24hRows.length;
    if (completedChecks > 0) {
      const latencies = raw24hRows.map((r) => r.latencyMs);
      avgMs = Math.round(latencies.reduce((acc, v) => acc + v, 0) / latencies.length);
      p95Ms = computePercentile95(latencies);
    }
  } else if (range === "7d") {
    selectedSeries = series7d;
    completedChecks = raw7dRows.length;
    if (completedChecks > 0) {
      const latencies = raw7dRows.map((r) => r.latencyMs);
      avgMs = Math.round(latencies.reduce((acc, v) => acc + v, 0) / latencies.length);
      p95Ms = computePercentile95(latencies);
    }
  } else {
    selectedSeries = series30d;
    completedChecks = total30d;
    if (completedChecks > 0) {
      const dailyWeightedSum = daily30dRows.reduce((acc, d) => acc + d.avgLatency * d.total, 0);
      const todaySum = rawTodayRows.reduce((acc, r) => acc + r.latencyMs, 0);
      avgMs = Math.round((dailyWeightedSum + todaySum) / completedChecks);

      const p95Candidates = daily30dRows.map((d) => d.p95Latency);
      if (rawTodayRows.length > 0) {
        const todayP95 = computePercentile95(rawTodayRows.map((r) => r.latencyMs));
        if (todayP95 !== null) p95Candidates.push(todayP95);
      }
      p95Ms = computePercentile95(p95Candidates);
    }
  }

  return {
    monitorId: monitor.id,
    range,
    uptime: {
      "24h": computeUptimePct(raw24hRows.length, ok24h),
      "7d": computeUptimePct(raw7dRows.length, ok7d),
      "30d": computeUptimePct(total30d, ok30d),
    },
    uptimeBars: {
      "24h": series24h.map((p) => p.status),
      "7d": series7d.map((p) => p.status),
      "30d": series30d.map((p) => p.status),
    },
    latency: {
      avgMs,
      p95Ms,
      completedChecks,
      series: selectedSeries,
    },
  };
}
