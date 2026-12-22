import crypto from "node:crypto";
import { performance } from "node:perf_hooks";
import request from "supertest";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { parseEnv } from "../src/config/env";
import { computePercentile95 } from "../src/modules/monitors/stats.service";
import { runMaintenanceCleanup } from "../src/queues/processors/maintenance.processor";

interface InMemoryUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string | null;
  githubId: string | null;
  googleId: string | null;
  failedLogins: number;
  lockedUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface InMemorySession {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  userAgent: string | null;
  createdAt: Date;
}

interface InMemoryMonitor {
  id: string;
  userId: string;
  name: string;
  url: string;
  method: "GET" | "HEAD" | "POST";
  encryptedHeaders: string | null;
  encryptedBody: string | null;
  expectedStatuses: number[];
  intervalSeconds: number;
  timeoutMs: number;
  latencyThresholdMs: number | null;
  failureThreshold: number;
  status: "PENDING" | "UP" | "DEGRADED" | "DOWN" | "PAUSED";
  isPaused: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface InMemoryCheckResult {
  id: string;
  monitorId: string;
  checkedAt: Date;
  outcome: "UP" | "DEGRADED" | "DOWN";
  statusCode: number | null;
  latencyMs: number;
  errorType: string | null;
  responseBytes: number | null;
  failureSample: unknown;
  schemaVersionId: string | null;
}

interface InMemoryIncident {
  id: string;
  monitorId: string;
  type: "AVAILABILITY" | "LATENCY" | "SCHEMA";
  startedAt: Date;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  details: unknown;
}

interface InMemoryDailyStat {
  id: string;
  monitorId: string;
  date: Date;
  total: number;
  successful: number;
  avgLatency: number;
  p95Latency: number;
}

function createPhase5Prisma() {
  const users: InMemoryUser[] = [];
  const sessions: InMemorySession[] = [];
  const monitors: InMemoryMonitor[] = [];
  const checks: InMemoryCheckResult[] = [];
  const incidents: InMemoryIncident[] = [];
  const dailyStats: InMemoryDailyStat[] = [];

  function matchesMonitorWhere(m: InMemoryMonitor, where: Record<string, unknown> = {}): boolean {
    if (where.id !== undefined && m.id !== where.id) return false;
    if (where.userId !== undefined && m.userId !== where.userId) return false;
    if (where.deletedAt === null && m.deletedAt !== null) return false;
    return true;
  }

  function matchesIncidentWhere(inc: InMemoryIncident, where: Record<string, unknown> = {}): boolean {
    if (where.id !== undefined && inc.id !== where.id) return false;
    if (where.monitorId !== undefined && inc.monitorId !== where.monitorId) return false;
    if (where.resolvedAt === null && inc.resolvedAt !== null) return false;
    if (where.monitor && typeof where.monitor === "object") {
      const mWhere = where.monitor as Record<string, unknown>;
      const mon = monitors.find((m) => m.id === inc.monitorId);
      if (!mon || !matchesMonitorWhere(mon, mWhere)) return false;
    }
    return true;
  }

  const client = {
    user: {
      async findUnique({ where }: { where: { id?: string; email?: string } }) {
        return (
          users.find(
            (u) =>
              (where.id !== undefined && u.id === where.id) ||
              (where.email !== undefined && u.email === where.email),
          ) ?? null
        );
      },
      async create({ data }: { data: { name: string; email: string; passwordHash?: string | null } }) {
        const now = new Date();
        const created: InMemoryUser = {
          id: `usr_${crypto.randomUUID().slice(0, 8)}`,
          name: data.name,
          email: data.email,
          passwordHash: data.passwordHash ?? null,
          githubId: null,
          googleId: null,
          failedLogins: 0,
          lockedUntil: null,
          createdAt: now,
          updatedAt: now,
        };
        users.push(created);
        return { ...created };
      },
    },
    session: {
      async create({
        data,
      }: {
        data: { userId: string; tokenHash: string; familyId: string; expiresAt: Date; userAgent?: string | null };
      }) {
        const created: InMemorySession = {
          id: `ses_${crypto.randomUUID().slice(0, 8)}`,
          userId: data.userId,
          tokenHash: data.tokenHash,
          familyId: data.familyId,
          expiresAt: data.expiresAt,
          revokedAt: null,
          userAgent: data.userAgent ?? null,
          createdAt: new Date(),
        };
        sessions.push(created);
        return { ...created };
      },
    },
    monitor: {
      async findMany({
        where,
        skip = 0,
        take,
      }: {
        where?: Record<string, unknown>;
        skip?: number;
        take?: number;
      }) {
        const filtered = monitors
          .filter((m) => matchesMonitorWhere(m, where))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return (take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip)).map((m) => ({
          ...m,
        }));
      },
      async findFirst({ where }: { where: Record<string, unknown> }) {
        const found = monitors.find((m) => matchesMonitorWhere(m, where));
        return found ? { ...found } : null;
      },
      async create({ data }: { data: Omit<InMemoryMonitor, "id" | "deletedAt" | "createdAt" | "updatedAt"> }) {
        const now = new Date();
        const created: InMemoryMonitor = {
          id: `mon_${crypto.randomUUID().slice(0, 8)}`,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        monitors.push(created);
        return { ...created };
      },
    },
    checkResult: {
      async findMany({
        where,
        orderBy,
        take,
      }: {
        where?: { monitorId?: string; checkedAt?: { gte?: Date; lt?: Date; lte?: Date } };
        orderBy?: { checkedAt?: "asc" | "desc" };
        take?: number;
      }) {
        const dir = orderBy?.checkedAt === "asc" ? 1 : -1;
        const filtered = checks
          .filter((c) => {
            if (where?.monitorId !== undefined && c.monitorId !== where.monitorId) return false;
            if (where?.checkedAt?.gte && c.checkedAt < where.checkedAt.gte) return false;
            if (where?.checkedAt?.lt && c.checkedAt >= where.checkedAt.lt) return false;
            if (where?.checkedAt?.lte && c.checkedAt > where.checkedAt.lte) return false;
            return true;
          })
          .sort((a, b) => (a.checkedAt.getTime() - b.checkedAt.getTime()) * dir);
        return (take !== undefined ? filtered.slice(0, take) : filtered).map((c) => ({ ...c }));
      },
      async createMany({ data }: { data: Array<Omit<InMemoryCheckResult, "id" | "failureSample" | "schemaVersionId">> }) {
        for (const row of data) {
          checks.push({
            id: `chk_${crypto.randomUUID().slice(0, 8)}`,
            failureSample: null,
            schemaVersionId: null,
            ...row,
          });
        }
        return { count: data.length };
      },
      async deleteMany({ where }: { where: { checkedAt: { lt: Date } } }) {
        let count = 0;
        for (let i = checks.length - 1; i >= 0; i--) {
          if (checks[i]!.checkedAt < where.checkedAt.lt) {
            checks.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    incident: {
      async count({ where }: { where?: Record<string, unknown> }) {
        return incidents.filter((inc) => matchesIncidentWhere(inc, where)).length;
      },
      async create({
        data,
      }: {
        data: {
          monitorId: string;
          type: "AVAILABILITY" | "LATENCY" | "SCHEMA";
          startedAt: Date;
          acknowledgedAt?: Date | null;
          resolvedAt?: Date | null;
          details: unknown;
        };
      }) {
        const created: InMemoryIncident = {
          id: `inc_${crypto.randomUUID().slice(0, 8)}`,
          acknowledgedAt: data.acknowledgedAt ?? null,
          resolvedAt: data.resolvedAt ?? null,
          monitorId: data.monitorId,
          type: data.type,
          startedAt: data.startedAt,
          details: data.details,
        };
        incidents.push(created);
        return { ...created };
      },
    },
    dailyStat: {
      async findMany({
        where,
        orderBy,
      }: {
        where?: { monitorId?: string; date?: { gte?: Date; lt?: Date; lte?: Date } };
        orderBy?: { date?: "asc" | "desc" };
      }) {
        const dir = orderBy?.date === "desc" ? -1 : 1;
        return dailyStats
          .filter((d) => {
            if (where?.monitorId !== undefined && d.monitorId !== where.monitorId) return false;
            if (where?.date?.gte && d.date < where.date.gte) return false;
            if (where?.date?.lt && d.date >= where.date.lt) return false;
            if (where?.date?.lte && d.date > where.date.lte) return false;
            return true;
          })
          .sort((a, b) => (a.date.getTime() - b.date.getTime()) * dir)
          .map((d) => ({ ...d }));
      },
      async upsert({
        where,
        create,
        update,
      }: {
        where: { monitorId_date: { monitorId: string; date: Date } };
        create: Omit<InMemoryDailyStat, "id">;
        update: Partial<InMemoryDailyStat>;
      }) {
        const found = dailyStats.find(
          (s) =>
            s.monitorId === where.monitorId_date.monitorId &&
            s.date.getTime() === where.monitorId_date.date.getTime(),
        );
        if (found) {
          Object.assign(found, update);
          return { ...found };
        }
        const created: InMemoryDailyStat = {
          id: `ds_${crypto.randomUUID().slice(0, 8)}`,
          ...create,
        };
        dailyStats.push(created);
        return { ...created };
      },
      async deleteMany({ where }: { where: { date: { lt: Date } } }) {
        let count = 0;
        for (let i = dailyStats.length - 1; i >= 0; i--) {
          if (dailyStats[i]!.date < where.date.lt) {
            dailyStats.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(client);
    },
  };

  return {
    prisma: client as unknown as PrismaClient,
    monitors,
    checks,
    incidents,
    dailyStats,
  };
}

const baseEnv = parseEnv({
  NODE_ENV: "test",
  PORT: "4000",
  DATABASE_URL: "postgresql://driftwatch:driftwatch@localhost:5433/driftwatch",
  REDIS_URL: "redis://localhost:6379",
  JWT_ACCESS_SECRET: crypto.randomBytes(32).toString("hex"),
  JWT_REFRESH_SECRET: crypto.randomBytes(32).toString("hex"),
  ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
  CLIENT_URL: "http://localhost:3000",
  CORS_ORIGINS: "http://localhost:3000",
  ALLOW_PRIVATE_TARGETS: "true",
});

async function registerAndToken(
  app: ReturnType<typeof createApp>,
  name: string,
  email: string,
): Promise<{ userId: string; accessToken: string }> {
  const res = await request(app).post("/api/v1/auth/register").send({
    name,
    email,
    password: `Pass!${crypto.randomBytes(8).toString("hex")}`,
  });
  expect(res.status).toBe(201);
  return {
    userId: res.body.data.user.id as string,
    accessToken: res.body.data.accessToken as string,
  };
}

function measureP95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)] ?? 0;
}

describe("Phase 5 Dashboard Summary, Monitor Stats, Rollups & Benchmark", () => {
  it("computes user-scoped dashboard summary ignoring soft-deleted monitors and resolved incidents", async () => {
    const { prisma, monitors, incidents } = createPhase5Prisma();
    const app = createApp({ env: baseEnv, prisma });

    const alice = await registerAndToken(app, "Alice", "alice-p5@example.com");
    const bob = await registerAndToken(app, "Bob", "bob-p5@example.com");

    const unauth = await request(app).get("/api/v1/dashboard/summary");
    expect(unauth.status).toBe(401);

    const createMon = async (userId: string, name: string, status: InMemoryMonitor["status"], deletedAt: Date | null = null) => {
      const m = await prisma.monitor.create({
        data: {
          userId,
          name,
          url: `https://api.example.com/${name}`,
          method: "GET",
          encryptedHeaders: null,
          encryptedBody: null,
          expectedStatuses: [200],
          intervalSeconds: 300,
          timeoutMs: 5000,
          latencyThresholdMs: 500,
          failureThreshold: 3,
          status,
          isPaused: status === "PAUSED",
        },
      });
      if (deletedAt) {
        const ref = monitors.find((item) => item.id === m.id)!;
        ref.deletedAt = deletedAt;
      }
      return m;
    };

    const mUp1 = await createMon(alice.userId, "up1", "UP");
    const mUp2 = await createMon(alice.userId, "up2", "UP");
    const mDeg = await createMon(alice.userId, "deg1", "DEGRADED");
    const mDown = await createMon(alice.userId, "down1", "DOWN");
    await createMon(alice.userId, "paused1", "PAUSED");
    await createMon(alice.userId, "pending1", "PENDING");
    const mDeleted = await createMon(alice.userId, "deleted1", "DOWN", new Date());

    // Bob's monitor must not leak into Alice's summary
    const mBob = await createMon(bob.userId, "bob-down", "DOWN");

    // Incidents for Alice: 1 open, 1 acknowledged (still open), 1 resolved, 1 on soft-deleted monitor
    await prisma.incident.create({
      data: { monitorId: mDown.id, type: "AVAILABILITY", startedAt: new Date(), details: {} },
    });
    await prisma.incident.create({
      data: {
        monitorId: mDeg.id,
        type: "LATENCY",
        startedAt: new Date(),
        acknowledgedAt: new Date(),
        details: {},
      },
    });
    await prisma.incident.create({
      data: {
        monitorId: mUp1.id,
        type: "AVAILABILITY",
        startedAt: new Date(Date.now() - 3600_000),
        resolvedAt: new Date(),
        details: {},
      },
    });
    await prisma.incident.create({
      data: { monitorId: mDeleted.id, type: "AVAILABILITY", startedAt: new Date(), details: {} },
    });
    await prisma.incident.create({
      data: { monitorId: mBob.id, type: "AVAILABILITY", startedAt: new Date(), details: {} },
    });

    const aliceRes = await request(app)
      .get("/api/v1/dashboard/summary")
      .set("Authorization", `Bearer ${alice.accessToken}`);

    expect(aliceRes.status).toBe(200);
    expect(aliceRes.body).toEqual({
      success: true,
      data: {
        monitors: {
          total: 6,
          pending: 1,
          up: 2,
          degraded: 1,
          down: 1,
          paused: 1,
        },
        openIncidents: 2,
      },
    });
    expect(aliceRes.body.pagination).toBeUndefined();

    const bobRes = await request(app)
      .get("/api/v1/dashboard/summary")
      .set("Authorization", `Bearer ${bob.accessToken}`);
    expect(bobRes.status).toBe(200);
    expect(bobRes.body.data).toEqual({
      monitors: {
        total: 1,
        pending: 0,
        up: 0,
        degraded: 0,
        down: 1,
        paused: 0,
      },
      openIncidents: 1,
    });
    expect(mUp2.id).toBeTruthy();
    expect(incidents.length).toBe(5);
  });

  it("computes uptime math (UP + DEGRADED over completed checks), p95, empty stats, 30d DailyStat+today merge, validation & 404 ownership isolation", async () => {
    const { prisma, monitors, dailyStats } = createPhase5Prisma();
    const app = createApp({ env: baseEnv, prisma });

    const alice = await registerAndToken(app, "Alice Stats", "alice-stats@example.com");
    const bob = await registerAndToken(app, "Bob Stats", "bob-stats@example.com");

    const monEmpty = await prisma.monitor.create({
      data: {
        userId: alice.userId,
        name: "Empty Monitor",
        url: "https://api.example.com/empty",
        method: "GET",
        encryptedHeaders: null,
        encryptedBody: null,
        expectedStatuses: [200],
        intervalSeconds: 300,
        timeoutMs: 5000,
        latencyThresholdMs: 500,
        failureThreshold: 3,
        status: "PENDING",
        isPaused: false,
      },
    });

    const emptyRes = await request(app)
      .get(`/api/v1/monitors/${monEmpty.id}/stats`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.pagination).toBeUndefined();
    expect(emptyRes.body.data).toEqual({
      monitorId: monEmpty.id,
      range: "24h",
      uptime: { "24h": null, "7d": null, "30d": null },
      uptimeBars: { "24h": [], "7d": [], "30d": [] },
      latency: {
        avgMs: null,
        p95Ms: null,
        completedChecks: 0,
        series: [],
      },
    });

    const invalidRes = await request(app)
      .get(`/api/v1/monitors/${monEmpty.id}/stats?range=90d`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body.error.code).toBe("VALIDATION_ERROR");

    const bobForbidden = await request(app)
      .get(`/api/v1/monitors/${monEmpty.id}/stats?range=24h`)
      .set("Authorization", `Bearer ${bob.accessToken}`);
    expect(bobForbidden.status).toBe(404);

    // Monitor with raw checks + completed-day DailyStats
    const mon = await prisma.monitor.create({
      data: {
        userId: alice.userId,
        name: "Checkout API",
        url: "https://api.example.com/checkout",
        method: "GET",
        encryptedHeaders: null,
        encryptedBody: null,
        expectedStatuses: [200],
        intervalSeconds: 60,
        timeoutMs: 5000,
        latencyThresholdMs: 500,
        failureThreshold: 3,
        status: "UP",
        isPaused: false,
      },
    });

    const now = Date.now();
    const todayUtcStart = new Date(
      Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate()),
    );

    // Today's checks (always inside 24h & today): 20 checks with latencies 10..200 ms -> p95 index 18 (190ms)
    // Outcomes: 17 UP, 1 DEGRADED, 2 DOWN => 18/20 = 90.00%
    const todayRows = Array.from({ length: 20 }, (_, i) => {
      const outcome: InMemoryCheckResult["outcome"] =
        i < 17 ? "UP" : i === 17 ? "DEGRADED" : "DOWN";
      return {
        monitorId: mon.id,
        checkedAt: new Date(todayUtcStart.getTime() + (i + 1) * 60_000),
        outcome,
        statusCode: outcome === "DOWN" ? 502 : 200,
        latencyMs: (i + 1) * 10,
        errorType: outcome === "DOWN" ? "HTTP_STATUS" : null,
        responseBytes: 256,
      };
    });

    // Make sure those checks are also within last 24h even if test runs close to midnight UTC:
    // adjust checkedAt relative to `now` when `now - todayUtcStart < 30 min`.
    if (now - todayUtcStart.getTime() < 25 * 60_000) {
      todayRows.forEach((r, idx) => {
        r.checkedAt = new Date(now - (20 - idx) * 30_000);
      });
    } else {
      todayRows.forEach((r, idx) => {
        r.checkedAt = new Date(Math.min(now - (20 - idx) * 30_000, now - 1000));
        if (r.checkedAt < todayUtcStart) {
          r.checkedAt = new Date(todayUtcStart.getTime() + idx * 1000);
        }
      });
    }

    await prisma.checkResult.createMany({ data: todayRows });

    // Older raw checks 3 days ago (outside 24h, inside 7d): 5 UP checks at 50ms each
    const threeDaysAgo = new Date(now - 3 * 24 * 60 * 60 * 1000);
    await prisma.checkResult.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({
        monitorId: mon.id,
        checkedAt: new Date(threeDaysAgo.getTime() + i * 60_000),
        outcome: "UP" as const,
        statusCode: 200,
        latencyMs: 50,
        errorType: null,
        responseBytes: 128,
      })),
    });

    // Completed past day DailyStat rows (e.g. 2 days ago and 10 days ago): total 30, successful 27
    dailyStats.push(
      {
        id: "ds-1",
        monitorId: mon.id,
        date: new Date(todayUtcStart.getTime() - 2 * 24 * 60 * 60 * 1000),
        total: 20,
        successful: 18,
        avgLatency: 120,
        p95Latency: 220,
      },
      {
        id: "ds-2",
        monitorId: mon.id,
        date: new Date(todayUtcStart.getTime() - 10 * 24 * 60 * 60 * 1000),
        total: 10,
        successful: 9,
        avgLatency: 90,
        p95Latency: 160,
      },
    );

    expect(computePercentile95(todayRows.map((r) => r.latencyMs))).toBe(190);

    const res24h = await request(app)
      .get(`/api/v1/monitors/${mon.id}/stats?range=24h`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(res24h.status).toBe(200);
    expect(res24h.body.data.range).toBe("24h");
    expect(res24h.body.data.uptime["24h"]).toBe(90); // (17 + 1) / 20
    expect(res24h.body.data.uptime["7d"]).toBe(92); // (18 + 5) / 25
    // 30d combines completed DailyStats (27/30) + today's raw checks (18/20) = 45/50 = 90%
    expect(res24h.body.data.uptime["30d"]).toBe(90);
    expect(res24h.body.data.latency.avgMs).toBe(105);
    expect(res24h.body.data.latency.p95Ms).toBe(190);
    expect(res24h.body.data.latency.completedChecks).toBe(20);
    expect(res24h.body.data.latency.series.length).toBeGreaterThanOrEqual(1);

    const res30d = await request(app)
      .get(`/api/v1/monitors/${mon.id}/stats?range=30d`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(res30d.status).toBe(200);
    // 2 DailyStat days + today's raw bucket = 3 points in 30d series
    expect(res30d.body.data.latency.series).toHaveLength(3);
    expect(res30d.body.data.latency.completedChecks).toBe(50);

    // Soft-deleted monitor stats must return 404
    monitors.find((m) => m.id === mon.id)!.deletedAt = new Date();
    const deletedRes = await request(app)
      .get(`/api/v1/monitors/${mon.id}/stats`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(deletedRes.status).toBe(404);
  });

  it("rolls up yesterday UTC checks into DailyStat and enforces 30d raw / 1y daily retention", async () => {
    const { prisma, dailyStats, checks } = createPhase5Prisma();
    const now = new Date("2026-06-15T00:20:00.000Z");

    // Yesterday UTC: 2026-06-14
    await prisma.checkResult.createMany({
      data: [
        {
          monitorId: "mon-rollup",
          checkedAt: new Date("2026-06-14T08:00:00.000Z"),
          outcome: "UP",
          statusCode: 200,
          latencyMs: 100,
          errorType: null,
          responseBytes: 100,
        },
        {
          monitorId: "mon-rollup",
          checkedAt: new Date("2026-06-14T12:00:00.000Z"),
          outcome: "DEGRADED",
          statusCode: 200,
          latencyMs: 400,
          errorType: null,
          responseBytes: 100,
        },
        {
          monitorId: "mon-rollup",
          checkedAt: new Date("2026-06-14T18:00:00.000Z"),
          outcome: "DOWN",
          statusCode: 500,
          latencyMs: 200,
          errorType: "HTTP_STATUS",
          responseBytes: 50,
        },
        // Today UTC check should NOT be rolled up into yesterday's DailyStat
        {
          monitorId: "mon-rollup",
          checkedAt: new Date("2026-06-15T00:05:00.000Z"),
          outcome: "UP",
          statusCode: 200,
          latencyMs: 50,
          errorType: null,
          responseBytes: 100,
        },
        // Expired raw check (>30 days old)
        {
          monitorId: "mon-rollup",
          checkedAt: new Date("2026-05-01T00:00:00.000Z"),
          outcome: "UP",
          statusCode: 200,
          latencyMs: 80,
          errorType: null,
          responseBytes: 100,
        },
      ],
    });

    dailyStats.push(
      {
        id: "old-stat",
        monitorId: "mon-rollup",
        date: new Date("2025-05-01T00:00:00.000Z"),
        total: 10,
        successful: 10,
        avgLatency: 80,
        p95Latency: 120,
      },
      {
        id: "recent-stat",
        monitorId: "mon-rollup",
        date: new Date("2026-06-01T00:00:00.000Z"),
        total: 10,
        successful: 10,
        avgLatency: 80,
        p95Latency: 120,
      },
    );

    const summary = await runMaintenanceCleanup(prisma, now);
    expect(summary).toEqual({
      rolledUpMonitors: 1,
      deletedRawChecks: 1,
      deletedDailyStats: 1,
    });

    const rolled = dailyStats.find(
      (d) =>
        d.monitorId === "mon-rollup" &&
        d.date.getTime() === new Date("2026-06-14T00:00:00.000Z").getTime(),
    );
    expect(rolled).toBeDefined();
    expect(rolled!.total).toBe(3);
    expect(rolled!.successful).toBe(2); // UP + DEGRADED
    expect(Math.round(rolled!.avgLatency)).toBe(233);
    expect(rolled!.p95Latency).toBe(400);
    expect(checks).toHaveLength(4);
    expect(dailyStats).toHaveLength(2); // recent-stat + yesterday's new stat
  });

  it("meets PRD <500ms p95 latency benchmark across summary and stats with 20,000+ checks", async () => {
    const { prisma, dailyStats } = createPhase5Prisma();
    const app = createApp({ env: baseEnv, prisma });

    const alice = await registerAndToken(app, "Bench User", "bench-p5@example.com");
    const targetMon = await prisma.monitor.create({
      data: {
        userId: alice.userId,
        name: "Benchmark Target",
        url: "https://api.example.com/bench",
        method: "GET",
        encryptedHeaders: null,
        encryptedBody: null,
        expectedStatuses: [200],
        intervalSeconds: 60,
        timeoutMs: 5000,
        latencyThresholdMs: 500,
        failureThreshold: 3,
        status: "UP",
        isPaused: false,
      },
    });

    // Seed 19 more monitors for realistic summary workload
    for (let i = 0; i < 19; i++) {
      await prisma.monitor.create({
        data: {
          userId: alice.userId,
          name: `Extra ${i}`,
          url: `https://api.example.com/m/${i}`,
          method: "GET",
          encryptedHeaders: null,
          encryptedBody: null,
          expectedStatuses: [200],
          intervalSeconds: 300,
          timeoutMs: 5000,
          latencyThresholdMs: 500,
          failureThreshold: 3,
          status: i % 4 === 0 ? "DEGRADED" : "UP",
          isPaused: false,
        },
      });
    }

    // Seed 20,160 raw CheckResult rows across the last 7 days (~every 30s)
    const now = Date.now();
    const batch: Array<Omit<InMemoryCheckResult, "id" | "failureSample" | "schemaVersionId">> = [];
    for (let i = 0; i < 20_160; i++) {
      const outcome: InMemoryCheckResult["outcome"] =
        i % 50 === 0 ? "DOWN" : i % 20 === 0 ? "DEGRADED" : "UP";
      batch.push({
        monitorId: targetMon.id,
        checkedAt: new Date(now - i * 29_000),
        outcome,
        statusCode: outcome === "DOWN" ? 500 : 200,
        latencyMs: 35 + (i % 450),
        errorType: outcome === "DOWN" ? "HTTP_STATUS" : null,
        responseBytes: 512,
      });
    }
    await prisma.checkResult.createMany({ data: batch });

    const todayUtc = new Date(
      Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate()),
    );
    for (let d = 1; d <= 29; d++) {
      dailyStats.push({
        id: `bench-ds-${d}`,
        monitorId: targetMon.id,
        date: new Date(todayUtc.getTime() - d * 24 * 60 * 60 * 1000),
        total: 1440,
        successful: 1435,
        avgLatency: 140 + (d % 40),
        p95Latency: 310 + (d % 90),
      });
    }

    const measureEndpoint = async (path: string, runs = 20): Promise<number> => {
      const timings: number[] = [];
      for (let i = 0; i < runs; i++) {
        const start = performance.now();
        const res = await request(app)
          .get(path)
          .set("Authorization", `Bearer ${alice.accessToken}`);
        expect(res.status).toBe(200);
        timings.push(performance.now() - start);
      }
      return measureP95(timings);
    };

    const summaryP95 = await measureEndpoint("/api/v1/dashboard/summary");
    const stats24hP95 = await measureEndpoint(`/api/v1/monitors/${targetMon.id}/stats?range=24h`);
    const stats7dP95 = await measureEndpoint(`/api/v1/monitors/${targetMon.id}/stats?range=7d`);
    const stats30dP95 = await measureEndpoint(`/api/v1/monitors/${targetMon.id}/stats?range=30d`);

    expect(summaryP95).toBeLessThan(500);
    expect(stats24hP95).toBeLessThan(500);
    expect(stats7dP95).toBeLessThan(500);
    expect(stats30dP95).toBeLessThan(500);
  });
});
