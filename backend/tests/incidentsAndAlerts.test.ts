import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { parseEnv } from "../src/config/env";
import { processAlertJob } from "../src/queues/processors/alerts.processor";
import {
  processMonitorCheckJob,
  type PendingAlertDispatch,
} from "../src/queues/processors/checks.processor";
import { runMaintenanceCleanup } from "../src/queues/processors/maintenance.processor";
import type { EmailMessage, EmailSender } from "../src/services/email";
import { encryptString } from "../src/utils/encryption";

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

interface InMemoryAlertChannel {
  id: string;
  userId: string;
  type: "EMAIL" | "WEBHOOK";
  encryptedTarget: string;
  encryptedSecret: string | null;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface InMemoryAlertDelivery {
  id: string;
  incidentId: string;
  channelId: string;
  event: "OPENED" | "RESOLVED";
  status: "PENDING" | "SENT" | "FAILED";
  attempts: number;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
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

function createPhase4Prisma() {
  const users: InMemoryUser[] = [];
  const sessions: InMemorySession[] = [];
  const monitors: InMemoryMonitor[] = [];
  const checks: InMemoryCheckResult[] = [];
  const incidents: InMemoryIncident[] = [];
  const channels: InMemoryAlertChannel[] = [];
  const deliveries: InMemoryAlertDelivery[] = [];
  const dailyStats: InMemoryDailyStat[] = [];

  function matchesIncidentWhere(
    inc: InMemoryIncident,
    where: Record<string, unknown> = {},
  ): boolean {
    if (where.id !== undefined && inc.id !== where.id) return false;
    if (where.monitorId !== undefined && inc.monitorId !== where.monitorId) return false;
    if (where.type !== undefined && inc.type !== where.type) return false;
    if (where.resolvedAt === null && inc.resolvedAt !== null) return false;
    if (
      typeof where.resolvedAt === "object" &&
      where.resolvedAt !== null &&
      "not" in where.resolvedAt &&
      (where.resolvedAt as { not: unknown }).not === null &&
      inc.resolvedAt === null
    ) {
      return false;
    }
    if (where.acknowledgedAt === null && inc.acknowledgedAt !== null) return false;
    if (
      typeof where.acknowledgedAt === "object" &&
      where.acknowledgedAt !== null &&
      "not" in where.acknowledgedAt &&
      (where.acknowledgedAt as { not: unknown }).not === null &&
      inc.acknowledgedAt === null
    ) {
      return false;
    }
    if (where.monitor && typeof where.monitor === "object") {
      const mWhere = where.monitor as { userId?: string; deletedAt?: null };
      const mon = monitors.find((m) => m.id === inc.monitorId);
      if (!mon) return false;
      if (mWhere.userId !== undefined && mon.userId !== mWhere.userId) return false;
      if (mWhere.deletedAt === null && mon.deletedAt !== null) return false;
    }
    return true;
  }

  function hydrateIncident(inc: InMemoryIncident, include?: Record<string, unknown>) {
    const mon = monitors.find((m) => m.id === inc.monitorId)!;
    const incDeliveries = deliveries
      .filter((d) => d.incidentId === inc.id)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((d) => {
        const ch = channels.find((c) => c.id === d.channelId);
        return {
          ...d,
          channel: ch ? { type: ch.type } : undefined,
        };
      });

    return {
      ...inc,
      ...(include?.monitor ? { monitor: { id: mon.id, userId: mon.userId, name: mon.name, url: mon.url } } : {}),
      ...(include?.deliveries ? { deliveries: incDeliveries } : {}),
    };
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
      async count({ where }: { where?: { userId?: string; deletedAt?: null } }) {
        return monitors.filter(
          (m) =>
            (where?.userId === undefined || m.userId === where.userId) &&
            (where?.deletedAt !== null || m.deletedAt === null),
        ).length;
      },
      async findFirst({ where }: { where: { id?: string; userId?: string; deletedAt?: null } }) {
        return (
          monitors.find(
            (m) =>
              (where.id === undefined || m.id === where.id) &&
              (where.userId === undefined || m.userId === where.userId) &&
              (where.deletedAt !== null || m.deletedAt === null),
          ) ?? null
        );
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
      async findMany({
        where,
        take,
      }: {
        where?: { monitorId?: string; checkedAt?: { gte?: Date; lt?: Date } };
        take?: number;
      }) {
        const filtered = checks
          .filter((c) => {
            if (where?.monitorId !== undefined && c.monitorId !== where.monitorId) return false;
            if (where?.checkedAt?.gte && c.checkedAt < where.checkedAt.gte) return false;
            if (where?.checkedAt?.lt && c.checkedAt >= where.checkedAt.lt) return false;
            return true;
          })
          .sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime());
        return (take !== undefined ? filtered.slice(0, take) : filtered).map((c) => ({ ...c }));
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
      async deleteMany({ where }: { where: { checkedAt: { lt: Date } } }) {
        let count = 0;
        for (let i = checks.length - 1; i >= 0; i--) {
          if (checks[i].checkedAt < where.checkedAt.lt) {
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
      async findMany({
        where,
        include,
        skip = 0,
        take,
      }: {
        where?: Record<string, unknown>;
        include?: Record<string, unknown>;
        skip?: number;
        take?: number;
      }) {
        const filtered = incidents
          .filter((inc) => matchesIncidentWhere(inc, where))
          .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
        const sliced = take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip);
        return sliced.map((inc) => hydrateIncident(inc, include));
      },
      async findFirst({
        where,
        include,
      }: {
        where: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) {
        const found = incidents.find((inc) => matchesIncidentWhere(inc, where));
        return found ? hydrateIncident(found, include) : null;
      },
      async findUnique({
        where,
        include,
      }: {
        where: { id: string };
        include?: Record<string, unknown>;
      }) {
        const found = incidents.find((inc) => inc.id === where.id);
        return found ? hydrateIncident(found, include) : null;
      },
      async create({
        data,
      }: {
        data: { monitorId: string; type: "AVAILABILITY" | "LATENCY" | "SCHEMA"; startedAt: Date; details: unknown };
      }) {
        const created: InMemoryIncident = {
          id: `inc_${crypto.randomUUID().slice(0, 8)}`,
          acknowledgedAt: null,
          resolvedAt: null,
          ...data,
        };
        incidents.push(created);
        return { ...created };
      },
      async update({
        where,
        data,
        include,
      }: {
        where: { id: string };
        data: Partial<InMemoryIncident>;
        include?: Record<string, unknown>;
      }) {
        const found = incidents.find((inc) => inc.id === where.id);
        if (!found) throw new Error("Incident not found");
        Object.assign(found, data);
        return include ? hydrateIncident(found, include) : { ...found };
      },
    },
    alertChannel: {
      async count({ where }: { where: { userId: string } }) {
        return channels.filter((c) => c.userId === where.userId).length;
      },
      async findMany({
        where,
        include,
      }: {
        where: { userId: string };
        include?: { deliveries?: unknown };
      }) {
        return channels
          .filter((c) => c.userId === where.userId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((c) => {
            const chDeliveries = deliveries
              .filter((d) => d.channelId === c.id)
              .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
            return {
              ...c,
              ...(include?.deliveries ? { deliveries: chDeliveries.slice(0, 1) } : {}),
            };
          });
      },
      async findFirst({ where }: { where: { id?: string; userId?: string } }) {
        return (
          channels.find(
            (c) =>
              (where.id === undefined || c.id === where.id) &&
              (where.userId === undefined || c.userId === where.userId),
          ) ?? null
        );
      },
      async create({
        data,
      }: {
        data: {
          userId: string;
          type: "EMAIL" | "WEBHOOK";
          encryptedTarget: string;
          encryptedSecret: string | null;
          verifiedAt: Date | null;
        };
      }) {
        const now = new Date();
        const created: InMemoryAlertChannel = {
          id: `ch_${crypto.randomUUID().slice(0, 8)}`,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        channels.push(created);
        return { ...created };
      },
      async update({ where, data }: { where: { id: string }; data: Partial<InMemoryAlertChannel> }) {
        const found = channels.find((c) => c.id === where.id);
        if (!found) throw new Error("Alert channel not found");
        Object.assign(found, data, { updatedAt: new Date() });
        return { ...found };
      },
      async delete({ where }: { where: { id: string } }) {
        const idx = channels.findIndex((c) => c.id === where.id);
        if (idx === -1) throw new Error("Alert channel not found");
        const [removed] = channels.splice(idx, 1);
        return removed;
      },
    },
    alertDelivery: {
      async findFirst({
        where,
      }: {
        where: { incidentId: string; channelId: string; event: "OPENED" | "RESOLVED" };
      }) {
        return (
          deliveries.find(
            (d) =>
              d.incidentId === where.incidentId &&
              d.channelId === where.channelId &&
              d.event === where.event,
          ) ?? null
        );
      },
      async create({
        data,
      }: {
        data: {
          incidentId: string;
          channelId: string;
          event: "OPENED" | "RESOLVED";
          status: "PENDING" | "SENT" | "FAILED";
          attempts: number;
        };
      }) {
        const now = new Date();
        const created: InMemoryAlertDelivery = {
          id: `del_${crypto.randomUUID().slice(0, 8)}`,
          lastError: null,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        deliveries.push(created);
        return { ...created };
      },
      async update({ where, data }: { where: { id: string }; data: Partial<InMemoryAlertDelivery> }) {
        const found = deliveries.find((d) => d.id === where.id);
        if (!found) throw new Error("Alert delivery not found");
        Object.assign(found, data, { updatedAt: new Date() });
        return { ...found };
      },
    },
    dailyStat: {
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
          if (dailyStats[i].date < where.date.lt) {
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
    channels,
    deliveries,
    dailyStats,
  };
}

const baseEnv = parseEnv({
  NODE_ENV: "test",
  PORT: "4000",
  DATABASE_URL: "postgresql://driftwatch:driftwatch@localhost:5433/driftwatch",
  REDIS_URL: "redis://localhost:6379",
  JWT_ACCESS_SECRET: "a".repeat(32),
  JWT_REFRESH_SECRET: "b".repeat(32),
  ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
  CLIENT_URL: "http://localhost:3000",
  CORS_ORIGINS: "http://localhost:3000",
  ALLOW_PRIVATE_TARGETS: "true",
});

describe("Phase 4 Incidents, Alert Channels, Alerts Worker & Maintenance", () => {
  let mockServer: http.Server;
  let mockPort: number;
  let mockTargetMode: "200" | "500" | "slow" = "200";
  let webhookFailCountRemaining = 0;
  const receivedWebhooks: Array<{
    signature: string | undefined;
    timestamp: string | undefined;
    rawBody: string;
  }> = [];

  beforeAll(async () => {
    mockServer = http.createServer((req, res) => {
      if (req.url === "/webhook" && req.method === "POST") {
        let body = "";
        req.on("data", (chunk) => {
          body += String(chunk);
        });
        req.on("end", () => {
          if (webhookFailCountRemaining > 0) {
            webhookFailCountRemaining--;
            res.writeHead(502, { "Content-Type": "application/json" });
            res.end('{"error":"temporary webhook outage"}');
            return;
          }
          receivedWebhooks.push({
            signature: req.headers["x-driftwatch-signature"] as string | undefined,
            timestamp: req.headers["x-driftwatch-timestamp"] as string | undefined,
            rawBody: body,
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end('{"received":true}');
        });
        return;
      }

      if (mockTargetMode === "500") {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end('{"error":"mock 500"}');
        return;
      }

      if (mockTargetMode === "slow") {
        setTimeout(() => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end('{"ok":true}');
        }, 120);
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"ok":true}');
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

  it("opens after failureThreshold consecutive failures, resolves after 2 consecutive successes, avoids duplicates, and sends signed webhook + verified email alerts", async () => {
    const { prisma, incidents, deliveries } = createPhase4Prisma();
    const sentEmails: EmailMessage[] = [];
    const emailSender: EmailSender = {
      async sendEmail(message) {
        sentEmails.push(message);
      },
    };

    const dispatches: PendingAlertDispatch[] = [];
    const webhookSecret = crypto.randomBytes(32).toString("hex");

    const monitor = await prisma.monitor.create({
      data: {
        userId: "usr_owner",
        name: "Orders API",
        url: `http://127.0.0.1:${mockPort}/orders`,
        method: "GET",
        encryptedHeaders: null,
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

    // Unverified email channel -> MUST NOT receive alerts
    await prisma.alertChannel.create({
      data: {
        userId: "usr_owner",
        type: "EMAIL",
        encryptedTarget: encryptString("unverified@example.com", baseEnv.ENCRYPTION_KEY),
        encryptedSecret: null,
        verifiedAt: null,
      },
    });

    // Verified email channel
    await prisma.alertChannel.create({
      data: {
        userId: "usr_owner",
        type: "EMAIL",
        encryptedTarget: encryptString("verified@example.com", baseEnv.ENCRYPTION_KEY),
        encryptedSecret: null,
        verifiedAt: new Date(),
      },
    });

    // Webhook channel
    await prisma.alertChannel.create({
      data: {
        userId: "usr_owner",
        type: "WEBHOOK",
        encryptedTarget: encryptString(`http://127.0.0.1:${mockPort}/webhook`, baseEnv.ENCRYPTION_KEY),
        encryptedSecret: encryptString(webhookSecret, baseEnv.ENCRYPTION_KEY),
        verifiedAt: new Date(),
      },
    });

    const runCheck = () =>
      processMonitorCheckJob(
        {
          prisma,
          env: baseEnv,
          enqueueAlert: async (d) => {
            dispatches.push(d);
          },
        },
        monitor.id,
      );

    // 2 consecutive failures (< failureThreshold=3) -> NO incident
    mockTargetMode = "500";
    await runCheck();
    await runCheck();
    expect(incidents).toHaveLength(0);
    expect(dispatches).toHaveLength(0);

    // 3rd consecutive failure -> opens 1 AVAILABILITY incident + 1 OPENED alert
    await runCheck();
    expect(incidents).toHaveLength(1);
    expect(incidents[0].type).toBe("AVAILABILITY");
    expect(incidents[0].resolvedAt).toBeNull();
    expect(dispatches).toEqual([{ incidentId: incidents[0].id, event: "OPENED" }]);

    // 4th failure while already open -> NO duplicate incident, NO duplicate alert
    await runCheck();
    expect(incidents).toHaveLength(1);
    expect(dispatches).toHaveLength(1);

    // Deliver OPENED alert with webhook failing twice before succeeding on 3rd attempt
    webhookFailCountRemaining = 2;
    receivedWebhooks.length = 0;

    await expect(
      processAlertJob(
        { prisma, env: baseEnv, emailSender },
        dispatches[0],
        { attemptNumber: 1, maxAttempts: 6 },
      ),
    ).rejects.toThrow("Webhook returned HTTP 502");

    // Email succeeded on attempt 1; must NOT re-send on retry attempts 2 and 3
    expect(sentEmails.map((e) => e.to)).toEqual(["verified@example.com"]);

    await expect(
      processAlertJob(
        { prisma, env: baseEnv, emailSender },
        dispatches[0],
        { attemptNumber: 2, maxAttempts: 6 },
      ),
    ).rejects.toThrow("Webhook returned HTTP 502");

    const attempt3 = await processAlertJob(
      { prisma, env: baseEnv, emailSender },
      dispatches[0],
      { attemptNumber: 3, maxAttempts: 6 },
    );
    expect(attempt3).toEqual({ sent: 1, failed: 0, skippedUnverified: 1 });
    expect(sentEmails).toHaveLength(1);
    expect(receivedWebhooks).toHaveLength(1);

    // Verify HMAC-SHA256 signature on received webhook
    const wh = receivedWebhooks[0];
    const expectedSig = crypto
      .createHmac("sha256", webhookSecret)
      .update(`${wh.timestamp}.${wh.rawBody}`, "utf8")
      .digest("hex");
    expect(wh.signature).toBe(`sha256=${expectedSig}`);

    // Verify AlertDelivery attempt counters
    const webhookDelivery = deliveries.find(
      (d) => d.event === "OPENED" && d.status === "SENT" && d.attempts === 3,
    );
    expect(webhookDelivery).toBeDefined();

    // 1 success -> NOT enough to resolve (needs 2 consecutive successes)
    mockTargetMode = "200";
    await runCheck();
    expect(incidents[0].resolvedAt).toBeNull();
    expect(dispatches).toHaveLength(1);

    // 2nd consecutive success -> resolves incident + emits 1 RESOLVED alert
    await runCheck();
    expect(incidents[0].resolvedAt).not.toBeNull();
    expect(dispatches).toHaveLength(2);
    expect(dispatches[1]).toEqual({ incidentId: incidents[0].id, event: "RESOLVED" });

    // Deliver RESOLVED alert
    const resolvedResult = await processAlertJob(
      { prisma, env: baseEnv, emailSender },
      dispatches[1],
      { attemptNumber: 1, maxAttempts: 6 },
    );
    expect(resolvedResult).toEqual({ sent: 2, failed: 0, skippedUnverified: 1 });
    expect(sentEmails).toHaveLength(2);
    expect(sentEmails.every((e) => e.to === "verified@example.com")).toBe(true);
    expect(receivedWebhooks).toHaveLength(2);

    // Latency anomaly: 3 consecutive slow checks open 1 LATENCY incident; 2 fast checks resolve it
    mockTargetMode = "slow";
    await runCheck();
    await runCheck();
    expect(incidents).toHaveLength(1);
    await runCheck();
    expect(incidents).toHaveLength(2);
    expect(incidents[1].type).toBe("LATENCY");

    mockTargetMode = "200";
    await runCheck();
    expect(incidents[1].resolvedAt).toBeNull();
    await runCheck();
    expect(incidents[1].resolvedAt).not.toBeNull();
  });

  it("marks AlertDelivery as FAILED when final retry attempt fails", async () => {
    const { prisma, deliveries } = createPhase4Prisma();
    const emailSender: EmailSender = {
      async sendEmail() {
        throw new Error("SMTP connection refused");
      },
    };

    const mon = await prisma.monitor.create({
      data: {
        userId: "usr_fail",
        name: "Down Service",
        url: "https://api.example.com/health",
        method: "GET",
        encryptedHeaders: null,
        encryptedBody: null,
        expectedStatuses: [200],
        intervalSeconds: 60,
        timeoutMs: 5000,
        latencyThresholdMs: null,
        failureThreshold: 3,
        status: "DOWN",
        isPaused: false,
      },
    });

    await prisma.alertChannel.create({
      data: {
        userId: "usr_fail",
        type: "EMAIL",
        encryptedTarget: encryptString("alerts@example.com", baseEnv.ENCRYPTION_KEY),
        encryptedSecret: null,
        verifiedAt: new Date(),
      },
    });

    const inc = await prisma.incident.create({
      data: {
        monitorId: mon.id,
        type: "AVAILABILITY",
        startedAt: new Date(),
        details: { message: "HTTP 500" },
      },
    });

    await expect(
      processAlertJob(
        { prisma, env: baseEnv, emailSender },
        { incidentId: inc.id, event: "OPENED" },
        { attemptNumber: 6, maxAttempts: 6 },
      ),
    ).rejects.toThrow("SMTP connection refused");

    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].status).toBe("FAILED");
    expect(deliveries[0].attempts).toBe(1);
    expect(deliveries[0].lastError).toContain("SMTP connection refused");
  });

  it("enforces incidents & alert-channels ownership isolation, email verification, and SSRF guard", async () => {
    const { prisma } = createPhase4Prisma();
    const sentEmails: EmailMessage[] = [];
    const emailSender: EmailSender = {
      async sendEmail(message) {
        sentEmails.push(message);
      },
    };

    // Use strict ALLOW_PRIVATE_TARGETS=false for SSRF webhook test
    const strictEnv = parseEnv({
      NODE_ENV: "test",
      PORT: "4000",
      DATABASE_URL: "postgresql://driftwatch:driftwatch@localhost:5433/driftwatch",
      REDIS_URL: "redis://localhost:6379",
      JWT_ACCESS_SECRET: "a".repeat(32),
      JWT_REFRESH_SECRET: "b".repeat(32),
      ENCRYPTION_KEY: baseEnv.ENCRYPTION_KEY,
      CLIENT_URL: "http://localhost:3000",
      CORS_ORIGINS: "http://localhost:3000",
      ALLOW_PRIVATE_TARGETS: "false",
    });

    const app = createApp({
      env: strictEnv,
      prisma,
      emailSender,
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    const regA = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "User A", email: "inc-a@example.com", password: "StrongPassword123!" });
    const tokenA = regA.body.data.accessToken as string;

    const regB = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "User B", email: "inc-b@example.com", password: "StrongPassword123!" });
    const tokenB = regB.body.data.accessToken as string;

    // SSRF guard rejects private webhook URL
    const ssrfWebhook = await request(app)
      .post("/api/v1/alert-channels")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ type: "WEBHOOK", target: "http://127.0.0.1/hook" });
    expect(ssrfWebhook.status).toBe(400);
    expect(ssrfWebhook.body.error.code).toBe("BLOCKED_TARGET");

    // Create EMAIL channel -> starts unverified, sends verification link
    const emailChRes = await request(app)
      .post("/api/v1/alert-channels")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({ type: "EMAIL", target: "sre-team@example.com" });
    expect(emailChRes.status).toBe(201);
    expect(emailChRes.body.data.verified).toBe(false);
    expect(emailChRes.body.data.target).toContain("***@example.com");
    expect(sentEmails).toHaveLength(1);

    const tokenMatch = sentEmails[0].text.match(/token=([^\s]+)/);
    expect(tokenMatch).not.toBeNull();
    const verifyRes = await request(app)
      .get(`/api/v1/alert-channels/verify?token=${tokenMatch![1]}`)
      .set("Accept", "application/json");
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.verified).toBe(true);

    // Create monitor & incident for User A
    const mon = await prisma.monitor.create({
      data: {
        userId: regA.body.data.user.id,
        name: "Payments API",
        url: "https://api.example.com/pay",
        method: "GET",
        encryptedHeaders: null,
        encryptedBody: null,
        expectedStatuses: [200],
        intervalSeconds: 300,
        timeoutMs: 10_000,
        latencyThresholdMs: null,
        failureThreshold: 3,
        status: "DOWN",
        isPaused: false,
      },
    });
    const inc = await prisma.incident.create({
      data: {
        monitorId: mon.id,
        type: "AVAILABILITY",
        startedAt: new Date(),
        details: { message: "HTTP 503" },
      },
    });

    // User A can list, get, and acknowledge
    const listA = await request(app)
      .get("/api/v1/incidents?state=open")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(listA.status).toBe(200);
    expect(listA.body.data).toHaveLength(1);

    const ackA = await request(app)
      .post(`/api/v1/incidents/${inc.id}/acknowledge`)
      .set("Authorization", `Bearer ${tokenA}`);
    expect(ackA.status).toBe(200);
    expect(ackA.body.data.state).toBe("acknowledged");

    // User B gets 404 on User A's incident & alert channel
    const getB = await request(app)
      .get(`/api/v1/incidents/${inc.id}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(getB.status).toBe(404);

    const ackB = await request(app)
      .post(`/api/v1/incidents/${inc.id}/acknowledge`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(ackB.status).toBe(404);

    const delChB = await request(app)
      .delete(`/api/v1/alert-channels/${emailChRes.body.data.id}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(delChB.status).toBe(404);
  });

  it("rolls up yesterday's checks into DailyStat and enforces 30d/365d retention cleanup", async () => {
    const { prisma, checks, dailyStats } = createPhase4Prisma();
    const now = new Date("2026-12-22T02:00:00.000Z");
    const yesterday = new Date("2026-12-21T10:00:00.000Z");
    const oldCheck = new Date("2026-11-10T10:00:00.000Z"); // > 30 days ago
    const oldStatDate = new Date("2025-12-01T00:00:00.000Z"); // > 365 days ago

    // Seed yesterday's checks
    await prisma.checkResult.create({
      data: {
        monitorId: "mon_1",
        checkedAt: yesterday,
        outcome: "UP",
        statusCode: 200,
        latencyMs: 100,
        errorType: null,
        responseBytes: 50,
      },
    });
    await prisma.checkResult.create({
      data: {
        monitorId: "mon_1",
        checkedAt: new Date("2026-12-21T11:00:00.000Z"),
        outcome: "DOWN",
        statusCode: 500,
        latencyMs: 300,
        errorType: "UNEXPECTED_STATUS",
        responseBytes: 50,
      },
    });
    // Seed expired raw check (> 30 days)
    await prisma.checkResult.create({
      data: {
        monitorId: "mon_1",
        checkedAt: oldCheck,
        outcome: "UP",
        statusCode: 200,
        latencyMs: 80,
        errorType: null,
        responseBytes: 50,
      },
    });
    // Seed expired daily stat (> 365 days)
    dailyStats.push({
      id: "ds_old",
      monitorId: "mon_1",
      date: oldStatDate,
      total: 10,
      successful: 10,
      avgLatency: 90,
      p95Latency: 120,
    });

    const summary = await runMaintenanceCleanup(prisma, now);
    expect(summary).toEqual({
      rolledUpMonitors: 1,
      deletedRawChecks: 1,
      deletedDailyStats: 1,
    });
    expect(checks).toHaveLength(2);
    expect(dailyStats).toHaveLength(1);
    expect(dailyStats[0].total).toBe(2);
    expect(dailyStats[0].successful).toBe(1);
    expect(dailyStats[0].avgLatency).toBe(200);
    expect(dailyStats[0].p95Latency).toBe(300);
  });
});
