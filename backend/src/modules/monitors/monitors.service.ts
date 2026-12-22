import type { CheckResult, Monitor, PrismaClient } from "@prisma/client";
import type { Env } from "../../config/env";
import type { CheckScheduler } from "../../queues/scheduler";
import { executeMonitorCheck } from "../../services/checker";
import { validateTargetUrl, type safeFetch } from "../../services/ssrfGuard";
import { decryptJson, encryptJson, encryptString } from "../../utils/encryption";
import { AppError } from "../../utils/errors";
import { findOwnedMonitor } from "../../utils/ownership";
import type {
  CreateMonitorInput,
  ListMonitorChecksQuery,
  ListMonitorsQuery,
  TestMonitorInput,
  UpdateMonitorInput,
} from "./monitors.schema";
import type { StatsRange } from "./stats.schema";
import { computeMonitorStats } from "./stats.service";

export const MAX_MONITORS_PER_USER = 50;
const MASK_VALUE = "••••••••";

export interface PublicMonitor {
  id: string;
  name: string;
  url: string;
  method: Monitor["method"];
  headers: Record<string, string>;
  body: string | null;
  hasBody: boolean;
  expectedStatuses: number[];
  intervalSeconds: number;
  timeoutMs: number;
  latencyThresholdMs: number | null;
  failureThreshold: number;
  status: Monitor["status"];
  isPaused: boolean;
  lastCheckedAt: Date | null;
  lastLatencyMs: number | null;
  uptime24h: number | null;
  createdAt: Date;
  updatedAt: Date;
}

function maskMonitorHeaders(encryptedHeaders: string | null, encryptionKey: string): Record<string, string> {
  if (!encryptedHeaders) return {};
  try {
    const raw = decryptJson<Record<string, string>>(encryptedHeaders, encryptionKey);
    const masked: Record<string, string> = {};
    for (const key of Object.keys(raw)) {
      masked[key] = MASK_VALUE;
    }
    return masked;
  } catch {
    return {};
  }
}

function toPublicMonitor(
  monitor: Monitor,
  encryptionKey: string,
  stats?: { lastCheckedAt: Date | null; lastLatencyMs: number | null; uptime24h: number | null },
): PublicMonitor {
  return {
    id: monitor.id,
    name: monitor.name,
    url: monitor.url,
    method: monitor.method,
    headers: maskMonitorHeaders(monitor.encryptedHeaders, encryptionKey),
    body: monitor.encryptedBody ? MASK_VALUE : null,
    hasBody: Boolean(monitor.encryptedBody),
    expectedStatuses: monitor.expectedStatuses,
    intervalSeconds: monitor.intervalSeconds,
    timeoutMs: monitor.timeoutMs,
    latencyThresholdMs: monitor.latencyThresholdMs,
    failureThreshold: monitor.failureThreshold,
    status: monitor.status,
    isPaused: monitor.isPaused,
    lastCheckedAt: stats?.lastCheckedAt ?? null,
    lastLatencyMs: stats?.lastLatencyMs ?? null,
    uptime24h: stats?.uptime24h ?? null,
    createdAt: monitor.createdAt,
    updatedAt: monitor.updatedAt,
  };
}

function computeUptime24h(checks: Pick<CheckResult, "outcome">[]): number | null {
  if (checks.length === 0) return null;
  const healthy = checks.filter((c) => c.outcome === "UP" || c.outcome === "DEGRADED").length;
  return Number(((healthy / checks.length) * 100).toFixed(2));
}

export function createMonitorsService(
  prisma: PrismaClient,
  env: Env,
  scheduler: CheckScheduler,
  safeFetchFn?: typeof safeFetch,
) {
  async function loadMonitorStats(monitorIds: string[]) {
    const statsMap = new Map<
      string,
      { lastCheckedAt: Date | null; lastLatencyMs: number | null; uptime24h: number | null }
    >();
    if (monitorIds.length === 0) return statsMap;

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentChecks = await prisma.checkResult.findMany({
      where: {
        monitorId: { in: monitorIds },
        checkedAt: { gte: since },
      },
      select: {
        monitorId: true,
        checkedAt: true,
        latencyMs: true,
        outcome: true,
      },
      orderBy: { checkedAt: "desc" },
    });

    const grouped = new Map<string, typeof recentChecks>();
    for (const row of recentChecks) {
      const list = grouped.get(row.monitorId) ?? [];
      list.push(row);
      grouped.set(row.monitorId, list);
    }

    for (const id of monitorIds) {
      const list = grouped.get(id) ?? [];
      const latest = list[0];
      statsMap.set(id, {
        lastCheckedAt: latest?.checkedAt ?? null,
        lastLatencyMs: latest?.latencyMs ?? null,
        uptime24h: computeUptime24h(list),
      });
    }

    return statsMap;
  }

  return {
    async listMonitors(userId: string, query: ListMonitorsQuery) {
      const where = {
        userId,
        deletedAt: null,
        ...(query.status ? { status: query.status } : {}),
        ...(query.method ? { method: query.method } : {}),
        ...(query.search
          ? {
              OR: [
                { name: { contains: query.search, mode: "insensitive" as const } },
                { url: { contains: query.search, mode: "insensitive" as const } },
              ],
            }
          : {}),
      };

      const skip = (query.page - 1) * query.limit;
      const [total, items] = await Promise.all([
        prisma.monitor.count({ where }),
        prisma.monitor.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip,
          take: query.limit,
        }),
      ]);

      const statsMap = await loadMonitorStats(items.map((m) => m.id));
      const data = items.map((m) => toPublicMonitor(m, env.ENCRYPTION_KEY, statsMap.get(m.id)));
      const totalPages = Math.max(1, Math.ceil(total / query.limit));

      return {
        items: data,
        pagination: {
          total,
          page: query.page,
          limit: query.limit,
          totalPages,
        },
      };
    },

    async createMonitor(userId: string, input: CreateMonitorInput): Promise<PublicMonitor> {
      validateTargetUrl(input.url, env.ALLOW_PRIVATE_TARGETS);

      const existingCount = await prisma.monitor.count({
        where: { userId, deletedAt: null },
      });

      if (existingCount >= MAX_MONITORS_PER_USER) {
        throw new AppError(
          403,
          "FORBIDDEN",
          `Maximum of ${MAX_MONITORS_PER_USER} monitors per user reached`,
        );
      }

      const encryptedHeaders =
        input.headers && Object.keys(input.headers).length > 0
          ? encryptJson(input.headers, env.ENCRYPTION_KEY)
          : null;
      const encryptedBody =
        input.body !== undefined && input.body !== null && input.body !== ""
          ? encryptString(input.body, env.ENCRYPTION_KEY)
          : null;

      const created = await prisma.monitor.create({
        data: {
          userId,
          name: input.name,
          url: input.url,
          method: input.method,
          encryptedHeaders,
          encryptedBody,
          expectedStatuses: input.expectedStatuses,
          intervalSeconds: input.intervalSeconds,
          timeoutMs: input.timeoutMs,
          latencyThresholdMs: input.latencyThresholdMs ?? null,
          failureThreshold: input.failureThreshold,
          status: "PENDING",
          isPaused: false,
        },
      });

      await scheduler.upsertMonitor(created.id, created.intervalSeconds);

      return toPublicMonitor(created, env.ENCRYPTION_KEY);
    },

    async getMonitor(userId: string, monitorId: string): Promise<PublicMonitor> {
      const monitor = await findOwnedMonitor(prisma, userId, monitorId);
      const statsMap = await loadMonitorStats([monitor.id]);
      return toPublicMonitor(monitor, env.ENCRYPTION_KEY, statsMap.get(monitor.id));
    },

    async updateMonitor(
      userId: string,
      monitorId: string,
      input: UpdateMonitorInput,
    ): Promise<PublicMonitor> {
      const existing = await findOwnedMonitor(prisma, userId, monitorId);

      if (input.url !== undefined) {
        validateTargetUrl(input.url, env.ALLOW_PRIVATE_TARGETS);
      }

      const updateData: Parameters<typeof prisma.monitor.update>[0]["data"] = {};
      if (input.name !== undefined) updateData.name = input.name;
      if (input.url !== undefined) updateData.url = input.url;
      if (input.method !== undefined) updateData.method = input.method;
      if (input.expectedStatuses !== undefined) updateData.expectedStatuses = input.expectedStatuses;
      if (input.intervalSeconds !== undefined) updateData.intervalSeconds = input.intervalSeconds;
      if (input.timeoutMs !== undefined) updateData.timeoutMs = input.timeoutMs;
      if (input.latencyThresholdMs !== undefined) {
        updateData.latencyThresholdMs = input.latencyThresholdMs;
      }
      if (input.failureThreshold !== undefined) updateData.failureThreshold = input.failureThreshold;

      if (input.headers !== undefined) {
        updateData.encryptedHeaders =
          input.headers && Object.keys(input.headers).length > 0
            ? encryptJson(input.headers, env.ENCRYPTION_KEY)
            : null;
      }
      if (input.body !== undefined) {
        updateData.encryptedBody =
          input.body !== null && input.body !== ""
            ? encryptString(input.body, env.ENCRYPTION_KEY)
            : null;
      }

      const updated = await prisma.monitor.update({
        where: { id: existing.id },
        data: updateData,
      });

      if (!updated.isPaused && updated.intervalSeconds !== existing.intervalSeconds) {
        await scheduler.upsertMonitor(updated.id, updated.intervalSeconds);
      }

      const statsMap = await loadMonitorStats([updated.id]);
      return toPublicMonitor(updated, env.ENCRYPTION_KEY, statsMap.get(updated.id));
    },

    async deleteMonitor(userId: string, monitorId: string): Promise<{ id: string; deleted: true }> {
      const existing = await findOwnedMonitor(prisma, userId, monitorId);

      await prisma.monitor.update({
        where: { id: existing.id },
        data: { deletedAt: new Date(), isPaused: true, status: "PAUSED" },
      });

      await scheduler.removeMonitor(existing.id);

      return { id: existing.id, deleted: true };
    },

    async pauseMonitor(userId: string, monitorId: string): Promise<PublicMonitor> {
      const existing = await findOwnedMonitor(prisma, userId, monitorId);

      const updated = await prisma.monitor.update({
        where: { id: existing.id },
        data: { isPaused: true, status: "PAUSED" },
      });

      await scheduler.removeMonitor(updated.id);

      const statsMap = await loadMonitorStats([updated.id]);
      return toPublicMonitor(updated, env.ENCRYPTION_KEY, statsMap.get(updated.id));
    },

    async resumeMonitor(userId: string, monitorId: string): Promise<PublicMonitor> {
      const existing = await findOwnedMonitor(prisma, userId, monitorId);

      const latestCheck = await prisma.checkResult.findMany({
        where: { monitorId: existing.id },
        select: { outcome: true },
        orderBy: { checkedAt: "desc" },
        take: 1,
      });

      const restoredStatus: Monitor["status"] =
        latestCheck[0]?.outcome === "UP"
          ? "UP"
          : latestCheck[0]?.outcome === "DEGRADED"
            ? "DEGRADED"
            : latestCheck[0]?.outcome === "DOWN"
              ? "DOWN"
              : "PENDING";

      const updated = await prisma.monitor.update({
        where: { id: existing.id },
        data: { isPaused: false, status: restoredStatus },
      });

      await scheduler.upsertMonitor(updated.id, updated.intervalSeconds);

      const statsMap = await loadMonitorStats([updated.id]);
      return toPublicMonitor(updated, env.ENCRYPTION_KEY, statsMap.get(updated.id));
    },

    async testMonitor(input: TestMonitorInput) {
      validateTargetUrl(input.url, env.ALLOW_PRIVATE_TARGETS);

      const result = await executeMonitorCheck({
        url: input.url,
        method: input.method,
        headers: input.headers,
        body: input.body ?? undefined,
        expectedStatuses: input.expectedStatuses,
        timeoutMs: input.timeoutMs,
        latencyThresholdMs: input.latencyThresholdMs ?? null,
        allowPrivateTargets: env.ALLOW_PRIVATE_TARGETS,
        safeFetchFn,
      });

      if (result.errorType === "BLOCKED_TARGET") {
        throw new AppError(400, "BLOCKED_TARGET", result.message);
      }

      return {
        checkedAt: result.checkedAt,
        outcome: result.outcome,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        errorType: result.errorType,
        responseBytes: result.responseBytes,
        message: result.message,
      };
    },

    async listChecks(userId: string, monitorId: string, query: ListMonitorChecksQuery) {
      const monitor = await findOwnedMonitor(prisma, userId, monitorId);
      const where = { monitorId: monitor.id };
      const skip = (query.page - 1) * query.limit;

      const [total, items] = await Promise.all([
        prisma.checkResult.count({ where }),
        prisma.checkResult.findMany({
          where,
          select: {
            id: true,
            monitorId: true,
            checkedAt: true,
            outcome: true,
            statusCode: true,
            latencyMs: true,
            errorType: true,
            responseBytes: true,
            failureSample: true,
            schemaVersionId: true,
            schemaDiff: true,
            latencyAnomaly: true,
            schemaDrift: true,
          },
          orderBy: { checkedAt: "desc" },
          skip,
          take: query.limit,
        }),
      ]);

      const totalPages = Math.max(1, Math.ceil(total / query.limit));
      return {
        items,
        pagination: {
          total,
          page: query.page,
          limit: query.limit,
          totalPages,
        },
      };
    },

    async getMonitorStats(userId: string, monitorId: string, range: StatsRange) {
      return computeMonitorStats(prisma, userId, monitorId, range);
    },
  };
}
