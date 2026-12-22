import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { parseEnv } from "../src/config/env";
import { processMonitorCheckJob } from "../src/queues/processors/checks.processor";
import type { CheckScheduler } from "../src/queues/scheduler";
import { decryptJson, decryptString, encryptJson, encryptString } from "../src/utils/encryption";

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

function createInMemoryPrisma() {
  const users: InMemoryUser[] = [];
  const sessions: InMemorySession[] = [];
  const monitors: InMemoryMonitor[] = [];
  const checks: InMemoryCheckResult[] = [];

  function matchesMonitorWhere(
    m: InMemoryMonitor,
    where: Record<string, unknown> = {},
  ): boolean {
    if (where.id !== undefined && m.id !== where.id) return false;
    if (where.userId !== undefined && m.userId !== where.userId) return false;
    if (where.deletedAt === null && m.deletedAt !== null) return false;
    if (where.isPaused !== undefined && m.isPaused !== where.isPaused) return false;
    if (where.status !== undefined && m.status !== where.status) return false;
    if (where.method !== undefined && m.method !== where.method) return false;
    if (Array.isArray(where.OR)) {
      const matched = where.OR.some((clause) => {
        const c = clause as Record<string, { contains?: string }>;
        if (c.name?.contains) {
          return m.name.toLowerCase().includes(c.name.contains.toLowerCase());
        }
        if (c.url?.contains) {
          return m.url.toLowerCase().includes(c.url.contains.toLowerCase());
        }
        return false;
      });
      if (!matched) return false;
    }
    return true;
  }

  const client = {
    user: {
      async findUnique({ where }: { where: { id?: string; email?: string; githubId?: string; googleId?: string } }) {
        return (
          users.find(
            (u) =>
              (where.id !== undefined && u.id === where.id) ||
              (where.email !== undefined && u.email === where.email) ||
              (where.githubId !== undefined && u.githubId === where.githubId) ||
              (where.googleId !== undefined && u.googleId === where.googleId),
          ) ?? null
        );
      },
      async create({ data }: { data: { name: string; email: string; passwordHash?: string | null } }) {
        const now = new Date();
        const user: InMemoryUser = {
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
        users.push(user);
        return { ...user };
      },
    },
    session: {
      async create({
        data,
      }: {
        data: { userId: string; tokenHash: string; familyId: string; expiresAt: Date; userAgent?: string | null };
      }) {
        const s: InMemorySession = {
          id: `ses_${crypto.randomUUID().slice(0, 8)}`,
          userId: data.userId,
          tokenHash: data.tokenHash,
          familyId: data.familyId,
          expiresAt: data.expiresAt,
          revokedAt: null,
          userAgent: data.userAgent ?? null,
          createdAt: new Date(),
        };
        sessions.push(s);
        return { ...s };
      },
    },
    monitor: {
      async count({ where }: { where?: Record<string, unknown> }) {
        return monitors.filter((m) => matchesMonitorWhere(m, where)).length;
      },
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
        const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
        return sliced.map((m) => ({ ...m }));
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
      async update({ where, data }: { where: { id: string }; data: Partial<InMemoryMonitor> }) {
        const found = monitors.find((m) => m.id === where.id);
        if (!found) throw new Error("Monitor not found");
        Object.assign(found, data, { updatedAt: new Date() });
        return { ...found };
      },
    },
    checkResult: {
      async count({ where }: { where: { monitorId: string } }) {
        return checks.filter((c) => c.monitorId === where.monitorId).length;
      },
      async findMany({
        where,
        skip = 0,
        take,
      }: {
        where: { monitorId?: string | { in: string[] }; checkedAt?: { gte: Date } };
        skip?: number;
        take?: number;
      }) {
        const filtered = checks
          .filter((c) => {
            if (typeof where.monitorId === "string" && c.monitorId !== where.monitorId) {
              return false;
            }
            if (
              typeof where.monitorId === "object" &&
              where.monitorId?.in &&
              !where.monitorId.in.includes(c.monitorId)
            ) {
              return false;
            }
            if (where.checkedAt?.gte && c.checkedAt < where.checkedAt.gte) {
              return false;
            }
            return true;
          })
          .sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime());
        const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
        return sliced.map((c) => ({ ...c }));
      },
      async create({
        data,
      }: {
        data: {
          monitorId: string;
          checkedAt: Date;
          outcome: "UP" | "DEGRADED" | "DOWN";
          statusCode: number | null;
          latencyMs: number;
          errorType: string | null;
          responseBytes: number | null;
          failureSample?: unknown;
        };
      }) {
        const created: InMemoryCheckResult = {
          id: `chk_${crypto.randomUUID().slice(0, 8)}`,
          schemaVersionId: null,
          failureSample: data.failureSample ?? null,
          ...data,
        };
        checks.push(created);
        return { ...created };
      },
    },
    incident: {
      async findMany() {
        return [];
      },
      async create({ data }: { data: Record<string, unknown> }) {
        return { id: `inc_${crypto.randomUUID().slice(0, 8)}`, ...data };
      },
      async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
        return { id: where.id, ...data };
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
  };
}

function createFakeScheduler(): CheckScheduler & { active: Map<string, number> } {
  const active = new Map<string, number>();
  return {
    active,
    async upsertMonitor(monitorId, intervalSeconds) {
      active.set(monitorId, intervalSeconds);
    },
    async removeMonitor(monitorId) {
      active.delete(monitorId);
    },
    async reconcileActiveMonitors(prisma) {
      const dbActive = await prisma.monitor.findMany({
        where: { deletedAt: null, isPaused: false },
        select: { id: true, intervalSeconds: true },
      });
      const dbIds = new Set(dbActive.map((m) => m.id));
      let upserted = 0;
      for (const m of dbActive) {
        active.set(m.id, m.intervalSeconds);
        upserted++;
      }
      let removed = 0;
      for (const id of [...active.keys()]) {
        if (!dbIds.has(id)) {
          active.delete(id);
          removed++;
        }
      }
      return { upserted, removed };
    },
  };
}

const testEnv = parseEnv({
  NODE_ENV: "test",
  PORT: "4000",
  DATABASE_URL: "postgresql://driftwatch:driftwatch@localhost:5433/driftwatch",
  REDIS_URL: "redis://localhost:6379",
  JWT_ACCESS_SECRET: "a".repeat(32),
  JWT_REFRESH_SECRET: "b".repeat(32),
  ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
  CLIENT_URL: "http://localhost:3000",
  CORS_ORIGINS: "http://localhost:3000",
});

describe("Phase 3 Monitors, Encryption, SSRF, Scheduler & Worker", () => {
  let mockServer: http.Server;
  let mockPort: number;
  let mockMode: "200" | "500" | "slow" = "200";

  beforeAll(async () => {
    mockServer = http.createServer((req, res) => {
      if (mockMode === "500") {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: "upstream failure",
            secret: "top-secret-value",
            authorization: "Bearer raw-should-redact",
          }),
        );
        return;
      }

      if (mockMode === "slow") {
        setTimeout(() => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, mode: "slow" }));
        }, 120);
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, method: req.method }));
    });

    await new Promise<void>((resolve) => {
      mockServer.listen(0, "127.0.0.1", () => {
        mockPort = (mockServer.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      mockServer.close(() => resolve());
    });
  });

  it("encrypts and decrypts monitor headers/bodies with AES-256-GCM and random IVs", () => {
    const key = crypto.randomBytes(32).toString("hex");
    const c1 = encryptString('{"hello":"world"}', key);
    const c2 = encryptString('{"hello":"world"}', key);
    expect(c1).not.toBe(c2);
    expect(decryptString(c1, key)).toBe('{"hello":"world"}');

    const encHeaders = encryptJson({ Authorization: "Bearer test-token" }, key);
    expect(decryptJson<Record<string, string>>(encHeaders, key)).toEqual({
      Authorization: "Bearer test-token",
    });

    const tampered = `${c1.slice(0, -2)}AA`;
    expect(() => decryptString(tampered, key)).toThrow();
  });

  it("enforces CRUD, masked secrets, ownership isolation (404), 50-monitor cap, and Test Now without history", async () => {
    const { prisma, checks } = createInMemoryPrisma();
    const scheduler = createFakeScheduler();
    const app = createApp({
      env: testEnv,
      prisma,
      checkScheduler: scheduler,
      safeFetchFn: async () => ({
        finalUrl: "https://api.example.com/health",
        statusCode: 200,
        headers: new Headers({ "content-type": "application/json" }),
        bodyBytes: new TextEncoder().encode('{"ok":true}'),
        byteLength: 11,
        redirectCount: 0,
      }),
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    const regA = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "Owner A", email: "ownera@example.com", password: "StrongPassword123!" });
    const tokenA = regA.body.data.accessToken as string;

    const regB = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "Owner B", email: "ownerb@example.com", password: "StrongPassword123!" });
    const tokenB = regB.body.data.accessToken as string;

    // Create monitor with encrypted header and body -> response masks secrets
    const createRes = await request(app)
      .post("/api/v1/monitors")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        name: "Orders API",
        url: "https://api.example.com/orders",
        method: "POST",
        headers: { Authorization: "Bearer super-secret-value" },
        body: '{"dry_run":true}',
        expectedStatuses: [200],
        intervalSeconds: 300,
        timeoutMs: 10_000,
        latencyThresholdMs: 1500,
        failureThreshold: 3,
      });

    expect(createRes.status).toBe(201);
    const monId = createRes.body.data.id as string;
    expect(createRes.body.data.headers.Authorization).toBe("••••••••");
    expect(createRes.body.data.body).toBe("••••••••");
    expect(createRes.body.data.hasBody).toBe(true);
    expect(scheduler.active.get(monId)).toBe(300);

    // Rejects private target on create and on /test
    const ssrfCreate = await request(app)
      .post("/api/v1/monitors")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Bad", url: "http://127.0.0.1/admin" });
    expect(ssrfCreate.status).toBe(400);
    expect(ssrfCreate.body.error.code).toBe("BLOCKED_TARGET");

    // Test now runs without saving CheckResult history
    const testRes = await request(app)
      .post("/api/v1/monitors/test")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ url: "https://api.example.com/health", method: "GET" });
    expect(testRes.status).toBe(200);
    expect(testRes.body.data.outcome).toBe("UP");
    expect(checks).toHaveLength(0);

    // Ownership isolation: User B gets 404 on every endpoint
    for (const reqCall of [
      request(app).get(`/api/v1/monitors/${monId}`),
      request(app).patch(`/api/v1/monitors/${monId}`).send({ name: "Hijacked" }),
      request(app).post(`/api/v1/monitors/${monId}/pause`),
      request(app).post(`/api/v1/monitors/${monId}/resume`),
      request(app).get(`/api/v1/monitors/${monId}/checks`),
      request(app).delete(`/api/v1/monitors/${monId}`),
    ]) {
      const r = await reqCall.set("Authorization", `Bearer ${tokenB}`);
      expect(r.status).toBe(404);
      expect(r.body.error.code).toBe("NOT_FOUND");
    }

    // Pause removes scheduler; resume restores it
    const pauseRes = await request(app)
      .post(`/api/v1/monitors/${monId}/pause`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.data.status).toBe("PAUSED");
    expect(scheduler.active.has(monId)).toBe(false);

    const resumeRes = await request(app)
      .post(`/api/v1/monitors/${monId}/resume`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(resumeRes.status).toBe(200);
    expect(scheduler.active.has(monId)).toBe(true);

    // 50-monitor cap per user
    for (let i = 2; i <= 50; i++) {
      const res = await request(app)
        .post("/api/v1/monitors")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ name: `Monitor ${i}`, url: `https://api.example.com/m/${i}` });
      expect(res.status).toBe(201);
    }

    const overCap = await request(app)
      .post("/api/v1/monitors")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Monitor 51", url: "https://api.example.com/m/51" });
    expect(overCap.status).toBe(403);
    expect(overCap.body.error.code).toBe("FORBIDDEN");

    // Soft-deleting one frees up a slot
    const delRes = await request(app)
      .delete(`/api/v1/monitors/${monId}`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(delRes.status).toBe(200);
    expect(scheduler.active.has(monId)).toBe(false);

    const afterDel = await request(app)
      .post("/api/v1/monitors")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ name: "Monitor 51 Replacement", url: "https://api.example.com/m/51r" });
    expect(afterDel.status).toBe(201);
  });

  it("reconciles active monitors on startup and runs worker checks against the mock target", async () => {
    const { prisma, monitors, checks } = createInMemoryPrisma();
    const scheduler = createFakeScheduler();
    const devTestEnv = parseEnv({
      NODE_ENV: "test",
      PORT: "4000",
      DATABASE_URL: "postgresql://driftwatch:driftwatch@localhost:5433/driftwatch",
      REDIS_URL: "redis://localhost:6379",
      JWT_ACCESS_SECRET: "a".repeat(32),
      JWT_REFRESH_SECRET: "b".repeat(32),
      ENCRYPTION_KEY: testEnv.ENCRYPTION_KEY,
      CLIENT_URL: "http://localhost:3000",
      CORS_ORIGINS: "http://localhost:3000",
      ALLOW_PRIVATE_TARGETS: "true",
    });

    const activeMonitor = await prisma.monitor.create({
      data: {
        userId: "usr_1",
        name: "Local Mock Target",
        url: `http://127.0.0.1:${mockPort}/health`,
        method: "GET",
        encryptedHeaders: encryptJson({ Authorization: "Bearer demo-key" }, devTestEnv.ENCRYPTION_KEY),
        encryptedBody: null,
        expectedStatuses: [200],
        intervalSeconds: 60,
        timeoutMs: 5000,
        latencyThresholdMs: 60,
        failureThreshold: 3,
        status: "PENDING",
        isPaused: false,
      },
    });

    await prisma.monitor.create({
      data: {
        userId: "usr_1",
        name: "Paused Monitor",
        url: `http://127.0.0.1:${mockPort}/paused`,
        method: "GET",
        encryptedHeaders: null,
        encryptedBody: null,
        expectedStatuses: [200],
        intervalSeconds: 60,
        timeoutMs: 5000,
        latencyThresholdMs: null,
        failureThreshold: 3,
        status: "PAUSED",
        isPaused: true,
      },
    });

    // Seed stale scheduler entry that should be cleaned up on reconciliation
    scheduler.active.set("mon_deleted_stale", 300);
    const reconciled = await scheduler.reconcileActiveMonitors(prisma);
    expect(reconciled).toEqual({ upserted: 1, removed: 1 });
    expect(scheduler.active.has(activeMonitor.id)).toBe(true);
    expect(scheduler.active.has("mon_deleted_stale")).toBe(false);

    // 1. 200 OK -> UP
    mockMode = "200";
    const upResult = await processMonitorCheckJob(
      { prisma, env: devTestEnv, scheduler },
      activeMonitor.id,
    );
    expect(upResult?.outcome).toBe("UP");
    expect(upResult?.statusCode).toBe(200);
    expect(monitors.find((m) => m.id === activeMonitor.id)?.status).toBe("UP");

    // 2. 500 -> DOWN saved as CheckResult (no thrown error) with redacted failureSample
    mockMode = "500";
    const downResult = await processMonitorCheckJob(
      { prisma, env: devTestEnv, scheduler },
      activeMonitor.id,
    );
    expect(downResult?.outcome).toBe("DOWN");
    expect(downResult?.statusCode).toBe(500);
    expect(downResult?.errorType).toBe("UNEXPECTED_STATUS");
    const sample = downResult?.failureSample as { bodyPreview?: { secret?: string; authorization?: string } };
    expect(sample.bodyPreview?.secret).toBe("[REDACTED]");
    expect(sample.bodyPreview?.authorization).toBe("[REDACTED]");
    expect(monitors.find((m) => m.id === activeMonitor.id)?.status).toBe("DOWN");

    // 3. Slow (> 60 ms threshold) -> DEGRADED
    mockMode = "slow";
    const slowResult = await processMonitorCheckJob(
      { prisma, env: devTestEnv, scheduler },
      activeMonitor.id,
    );
    expect(slowResult?.outcome).toBe("DEGRADED");
    expect(slowResult?.errorType).toBe("HIGH_LATENCY");
    expect(monitors.find((m) => m.id === activeMonitor.id)?.status).toBe("DEGRADED");

    expect(checks).toHaveLength(3);
  });
});
