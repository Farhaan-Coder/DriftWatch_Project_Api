import { z } from "zod";

export const STATS_RANGES = ["24h", "7d", "30d"] as const;
export type StatsRange = (typeof STATS_RANGES)[number];

export const monitorStatsQuerySchema = z.object({
  range: z.enum(STATS_RANGES).default("24h"),
});

export type MonitorStatsQuery = z.infer<typeof monitorStatsQuerySchema>;
