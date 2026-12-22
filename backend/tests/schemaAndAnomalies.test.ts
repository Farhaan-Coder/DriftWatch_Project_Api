import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { parseEnv } from "../src/config/env";
import {
  processMonitorCheckJob,
  type PendingAlertDispatch,
} from "../src/queues/processors/checks.processor";
import type { CheckScheduler } from "../src/queues/scheduler";
import { buildFailureSample } from "../src/services/checker";
import {
  inferJsonSchema,
  MAX_SAMPLE_BYTES,
  sanitizeBaselineSample,
  validateAndHardenSchema,
  validateResponseAgainstSchema,
} from "../src/services/schemaEngine";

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

interface InMemorySchemaVersion {
  id: string;
  monitorId: string;
  version: number;
  schema: Record<string, unknown>;
  baselineSample: unknown;
  isActive: boolean;
  createdAt: Date;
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
  schemaDiff: unknown;
  latencyAnomaly: boolean;
  schemaDrift: boolean;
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

function createPhase6Prisma() {
  const users: InMemoryUser[] = [];
  const sessions: InMemorySession[] = [];
  const monitors: InMemoryMonitor[] = [];
  const schemaVersions: InMemorySchemaVersion[] = [];
  const checks: InMemoryCheckResult[] = [];
  const incidents: InMemoryIncident[] = [];

  function matchesMonitorWhere(m: InMemoryMonitor, where: Record<string, unknown> = {}): boolean {
    if (where.id !== undefined && m.id !== where.id) return false;
    if (where.userId !== undefined && m.userId !== where.userId) return false;
    if (where.deletedAt === null && m.deletedAt !== null) return false;
    return true;
  }

  function matchesIncidentWhere(inc: InMemoryIncident, where: Record<string, unknown> = {}): boolean {
    if (where.id !== undefined && inc.id !== where.id) return false;
    if (where.monitorId !== undefined && inc.monitorId !== where.monitorId) return false;
    if (where.type !== undefined && inc.type !== where.type) return false;
    if (where.resolvedAt === null && inc.resolvedAt !== null) return false;
    if (
      typeof where.resolvedAt === "object" &&
      where.resolvedAt !== null &&
      "not" in where.resolvedAt &&
      inc.resolvedAt === null
    ) {
      return false;
    }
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
      async update({ where, data }: { where: { id: string }; data: Partial<InMemoryMonitor> }) {
        const found = monitors.find((m) => m.id === where.id);
        if (!found) throw new Error("Monitor not found");
        Object.assign(found, data, { updatedAt: new Date() });
        return { ...found };
      },
    },
    schemaVersion: {
      async findMany({
        where,
        orderBy,
      }: {
        where?: { monitorId?: string };
        orderBy?: { version?: "asc" | "desc" };
      }) {
        const dir = orderBy?.version === "asc" ? 1 : -1;
        return schemaVersions
          .filter((v) => (where?.monitorId === undefined ? true : v.monitorId === where.monitorId))
          .sort((a, b) => (a.version - b.version) * dir)
          .map((v) => ({ ...v }));
      },
      async findFirst({
        where,
        orderBy,
      }: {
        where?: { monitorId?: string; isActive?: boolean };
        orderBy?: { version?: "asc" | "desc" };
      }) {
        const dir = orderBy?.version === "asc" ? 1 : -1;
        const found = schemaVersions
          .filter(
            (v) =>
              (where?.monitorId === undefined || v.monitorId === where.monitorId) &&
              (where?.isActive === undefined || v.isActive === where.isActive),
          )
          .sort((a, b) => (a.version - b.version) * dir)[0];
        return found ? { ...found } : null;
      },
      async updateMany({
        where,
        data,
      }: {
        where?: { monitorId?: string; isActive?: boolean };
        data: Partial<InMemorySchemaVersion>;
      }) {
        let count = 0;
        for (const v of schemaVersions) {
          if (
            (where?.monitorId === undefined || v.monitorId === where.monitorId) &&
            (where?.isActive === undefined || v.isActive === where.isActive)
          ) {
            Object.assign(v, data);
            count++;
          }
        }
        return { count };
      },
      async create({
        data,
      }: {
        data: {
          monitorId: string;
          version: number;
          schema: Record<string, unknown>;
          baselineSample?: unknown;
          isActive: boolean;
        };
      }) {
        const created: InMemorySchemaVersion = {
          id: `sv_${crypto.randomUUID().slice(0, 8)}`,
          monitorId: data.monitorId,
          version: data.version,
          schema: data.schema,
          baselineSample: data.baselineSample ?? null,
          isActive: data.isActive,
          createdAt: new Date(),
        };
        schemaVersions.push(created);
        return { ...created };
      },
    },
    checkResult: {
      async findFirst({
        where,
        orderBy,
      }: {
        where?: { monitorId?: string; schemaDrift?: boolean };
        orderBy?: { checkedAt?: "asc" | "desc" };
      }) {
        const dir = orderBy?.checkedAt === "asc" ? 1 : -1;
        const found = checks
          .filter(
            (c) =>
              (where?.monitorId === undefined || c.monitorId === where.monitorId) &&
              (where?.schemaDrift === undefined || c.schemaDrift === where.schemaDrift),
          )
          .sort((a, b) => (a.checkedAt.getTime() - b.checkedAt.getTime()) * dir)[0];
        return found ? { ...found } : null;
      },
      async findMany({
        where,
        orderBy,
        skip = 0,
        take,
      }: {
        where?: { monitorId?: string; checkedAt?: { gte?: Date; lt?: Date; lte?: Date } };
        orderBy?: { checkedAt?: "asc" | "desc" };
        skip?: number;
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
        return (take !== undefined ? filtered.slice(skip, skip + take) : filtered.slice(skip)).map((c) => ({
          ...c,
        }));
      },
      async count({ where }: { where?: { monitorId?: string } }) {
        return checks.filter((c) => (where?.monitorId === undefined ? true : c.monitorId === where.monitorId)).length;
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
          schemaVersionId?: string | null;
          schemaDiff?: unknown;
          latencyAnomaly?: boolean;
          schemaDrift?: boolean;
        };
      }) {
        const created: InMemoryCheckResult = {
          id: `chk_${crypto.randomUUID().slice(0, 8)}`,
          monitorId: data.monitorId,
          checkedAt: data.checkedAt,
          outcome: data.outcome,
          statusCode: data.statusCode,
          latencyMs: data.latencyMs,
          errorType: data.errorType,
          responseBytes: data.responseBytes,
          failureSample: data.failureSample ?? null,
          schemaVersionId: data.schemaVersionId ?? null,
          schemaDiff: data.schemaDiff ?? null,
          latencyAnomaly: data.latencyAnomaly ?? false,
          schemaDrift: data.schemaDrift ?? false,
        };
        checks.push(created);
        return { ...created };
      },
    },
    incident: {
      async count({ where }: { where?: Record<string, unknown> }) {
        return incidents.filter((inc) => matchesIncidentWhere(inc, where)).length;
      },
      async findMany({
        where,
      }: {
        where?: Record<string, unknown>;
      }) {
        return incidents
          .filter((inc) => matchesIncidentWhere(inc, where))
          .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
          .map((inc) => ({ ...inc }));
      },
      async findFirst({ where }: { where?: Record<string, unknown> }) {
        const found = incidents.find((inc) => matchesIncidentWhere(inc, where));
        return found ? { ...found } : null;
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
      async update({ where, data }: { where: { id: string }; data: Partial<InMemoryIncident> }) {
        const found = incidents.find((inc) => inc.id === where.id);
        if (!found) throw new Error("Incident not found");
        Object.assign(found, data);
        return { ...found };
      },
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(client);
    },
  };

  return {
    prisma: client as unknown as PrismaClient,
    monitors,
    schemaVersions,
    checks,
    incidents,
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

describe("Phase 6 Schema Detection, Hardening, Redaction & Latency Anomaly", () => {
  let mockServer: http.Server;
  let mockPort: number;
  let targetMode: "200" | "schema-drift" | "latency-spike" | "non-json" = "200";
  const runtimeSecretSample = crypto.randomBytes(12).toString("hex");

  beforeAll(async () => {
    mockServer = http.createServer((_req, res) => {
      if (targetMode === "non-json") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html><body>Upstream Maintenance</body></html>");
        return;
      }

      if (targetMode === "latency-spike") {
        setTimeout(() => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              ok: true,
              user: { id: 1, name: "Ada" },
              items: [{ id: 1, status: "active" }],
            }),
          );
        }, 70);
        return;
      }

      if (targetMode === "schema-drift") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            user: { id: "one", name: "Ada" },
            extraField: "unexpected",
            secret_token: runtimeSecretSample,
          }),
        );
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          user: { id: 1, name: "Ada" },
          items: [{ id: 1, status: "active" }],
        }),
      );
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

  it("infers schemas (inspecting max 20 array items) and diffs missing, added, type_changed, nested, arrays, and non-JSON", () => {
    const payload = {
      ok: true,
      user: { id: 1, profile: { tier: "pro" } },
      items: [
        ...Array.from({ length: 20 }, (_, i) => ({ code: i })),
        { code: 20, onlyInItem21: true },
      ],
    };

    const inferred = inferJsonSchema(payload);
    expect(inferred.additionalProperties).toBe(false);
    const itemsProp = (inferred.properties as Record<string, Record<string, unknown>>).items;
    const itemProps = ((itemsProp.items as Record<string, unknown>).properties ?? {}) as Record<
      string,
      unknown
    >;
    // Item 21 must NOT be inspected during array inference
    expect(itemProps.onlyInItem21).toBeUndefined();

    const driftedPayload = {
      ok: true,
      user: { id: "wrong-type" }, // $.user.profile missing, $.user.id type_changed
      items: [{ code: 0 }],
      injected: 42, // $.injected added
    };
    const driftRes = validateResponseAgainstSchema(
      inferred,
      Buffer.from(JSON.stringify(driftedPayload), "utf8"),
    );
    expect(driftRes.valid).toBe(false);
    expect(driftRes.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "$.user.profile", kind: "missing" }),
        expect.objectContaining({
          path: "$.user.id",
          kind: "type_changed",
          beforeType: "integer",
          afterType: "string",
        }),
        expect.objectContaining({ path: "$.injected", kind: "added" }),
      ]),
    );

    const nonJsonRes = validateResponseAgainstSchema(
      inferred,
      Buffer.from("<html>hello</html>", "utf8"),
    );
    expect(nonJsonRes.valid).toBe(false);
    expect(nonJsonRes.diffs).toEqual([
      expect.objectContaining({ path: "$", kind: "type_changed", afterType: "non-json" }),
    ]);
  });

  it("enforces all untrusted schema hardening rules (ReDoS pattern/patternProperties, remote $ref, size, depth, strict mode)", () => {
    // 1. Reject pattern (ReDoS)
    expect(() =>
      validateAndHardenSchema({
        type: "object",
        properties: { name: { type: "string", pattern: "^(a+)+$" } },
      }),
    ).toThrow(/pattern/i);

    // 2. Reject patternProperties (ReDoS)
    expect(() =>
      validateAndHardenSchema({
        type: "object",
        patternProperties: { "^x-": { type: "string" } },
      }),
    ).toThrow(/patternProperties/i);

    // 3. Reject remote $ref, allow local #/$defs/...
    expect(() =>
      validateAndHardenSchema({
        type: "object",
        properties: { item: { $ref: "https://evil.example/schema.json" } },
      }),
    ).toThrow(/remote/i);

    const localRefValid = validateAndHardenSchema({
      type: "object",
      $defs: { tag: { type: "string" } },
      properties: { tag: { $ref: "#/$defs/tag" } },
      additionalProperties: false,
    });
    expect(localRefValid.validate({ tag: "v1" })).toBe(true);

    // 4. Reject oversized schema (> 8 KB)
    const bigProps: Record<string, unknown> = {};
    for (let i = 0; i < 300; i++) {
      bigProps[`field_${i}`] = { type: "string" };
    }
    expect(() =>
      validateAndHardenSchema({
        type: "object",
        properties: bigProps,
      }),
    ).toThrow(/size/i);

    // 5. Reject overly deep schema (> 10 levels)
    let deep: Record<string, unknown> = { type: "string" };
    for (let i = 0; i < 12; i++) {
      deep = { type: "object", properties: { nested: deep } };
    }
    expect(() => validateAndHardenSchema(deep)).toThrow(/depth/i);

    // 6. Reject unknown custom format / non-strict keyword
    expect(() =>
      validateAndHardenSchema({
        type: "object",
        properties: { mail: { type: "string", format: "custom-exec-format" } },
      }),
    ).toThrow(/Invalid or unsafe JSON Schema/i);
  });

  it("caps stored baseline and failure samples at 64 KB and redacts sensitive keys", () => {
    const bigSecretPayload = {
      password: "super-secret-value",
      api_key: "key-val-xyz",
      apikey: "key-val-abc",
      authorization: "Bearer top.secret.jwt",
      cookie: "session=abc123",
      "set-cookie": "sid=def456",
      access_token: "tok-val-999",
      user: { client_secret: "secret-nested", safe: "visible" },
      blob: "x".repeat(120 * 1024),
    };

    const baselineSample = sanitizeBaselineSample(bigSecretPayload);
    expect(Buffer.byteLength(JSON.stringify(baselineSample), "utf8")).toBeLessThanOrEqual(
      MAX_SAMPLE_BYTES,
    );

    const smallSensitive = sanitizeBaselineSample({
      password: "p",
      token: "t",
      secret: "s",
      authorization: "Bearer tok123",
      api_key: "k",
      apikey: "k2",
      cookie: "c",
      "set-cookie": "sc",
      ok: true,
    }) as Record<string, unknown>;

    expect(smallSensitive.password).toBe("[REDACTED]");
    expect(smallSensitive.token).toBe("[REDACTED]");
    expect(smallSensitive.secret).toBe("[REDACTED]");
    expect(smallSensitive.authorization).toBe("[REDACTED]");
    expect(smallSensitive.api_key).toBe("[REDACTED]");
    expect(smallSensitive.apikey).toBe("[REDACTED]");
    expect(smallSensitive.cookie).toBe("[REDACTED]");
    expect(smallSensitive["set-cookie"]).toBe("[REDACTED]");
    expect(smallSensitive.ok).toBe(true);

    const failureSample = buildFailureSample(
      "UNEXPECTED_STATUS",
      "HTTP 500",
      500,
      "application/json",
      Buffer.from(JSON.stringify(bigSecretPayload), "utf8"),
    );
    expect(Buffer.byteLength(JSON.stringify(failureSample), "utf8")).toBeLessThanOrEqual(
      MAX_SAMPLE_BYTES,
    );
    expect(failureSample.truncated).toBe(true);
    expect(JSON.stringify(failureSample)).not.toContain("top.secret.jwt");
  });

  it("wires GET/POST /monitors/:id/schemas, enforces ownership 404, rate limits capture, opens SCHEMA incident on drift, and resolves + emits single alert on accept", async () => {
    const { prisma, schemaVersions, checks, incidents } = createPhase6Prisma();
    const dispatches: PendingAlertDispatch[] = [];
    const scheduled = new Map<string, number>();
    const checkScheduler: CheckScheduler = {
      async upsertMonitor(monitorId, intervalSeconds) {
        scheduled.set(monitorId, intervalSeconds);
      },
      async removeMonitor(monitorId) {
        scheduled.delete(monitorId);
      },
      async reconcileActiveMonitors() {
        return { upserted: scheduled.size, removed: 0 };
      },
    };
    const app = createApp({
      env: baseEnv,
      prisma,
      checkScheduler,
      checkDb: async () => true,
      checkRedis: async () => true,
      testRateLimitMax: 3,
      enqueueAlert: async (d) => {
        dispatches.push(d);
      },
    });

    const alice = await registerAndToken(app, "Alice Schema", "alice-p6@example.com");
    const bob = await registerAndToken(app, "Bob Schema", "bob-p6@example.com");

    targetMode = "200";
    const monRes = await request(app)
      .post("/api/v1/monitors")
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({
        name: "Mock Target API",
        url: `http://127.0.0.1:${mockPort}/data`,
        method: "GET",
        expectedStatuses: [200],
        intervalSeconds: 60,
        timeoutMs: 3000,
        latencyThresholdMs: 500,
        failureThreshold: 2,
      });
    expect(monRes.status).toBe(201);
    const monitorId = monRes.body.data.id as string;

    // Ownership isolation (404)
    const bobGet = await request(app)
      .get(`/api/v1/monitors/${monitorId}/schemas`)
      .set("Authorization", `Bearer ${bob.accessToken}`);
    expect(bobGet.status).toBe(404);

    const bobPost = await request(app)
      .post(`/api/v1/monitors/${monitorId}/schemas`)
      .set("Authorization", `Bearer ${bob.accessToken}`)
      .send({ action: "capture" });
    expect(bobPost.status).toBe(404);

    // Capture live baseline v1
    const capRes = await request(app)
      .post(`/api/v1/monitors/${monitorId}/schemas`)
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({ action: "capture" });
    expect(capRes.status).toBe(201);
    expect(capRes.body.data.version).toBe(1);
    expect(capRes.body.data.isActive).toBe(true);
    expect(capRes.body.data.baselineSample.user.name).toBe("Ada");

    // Passing worker check sets outcome = UP and failureSample = null
    await processMonitorCheckJob(
      {
        prisma,
        env: baseEnv,
        enqueueAlert: async (d) => {
          dispatches.push(d);
        },
      },
      monitorId,
    );
    expect(checks[0]!.outcome).toBe("UP");
    expect(checks[0]!.failureSample).toBeNull();
    expect(checks[0]!.schemaVersionId).toBe(schemaVersions[0]!.id);

    // Save edited schema fails hardening on pattern, succeeds cleanly when valid -> v2
    const badSave = await request(app)
      .post(`/api/v1/monitors/${monitorId}/schemas`)
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({
        action: "save",
        schema: { type: "object", properties: { name: { type: "string", pattern: "^a+$" } } },
      });
    expect(badSave.status).toBe(400);

    // Switch target to schema-drift -> run failureThreshold (2) checks via worker
    targetMode = "schema-drift";
    for (let i = 0; i < 2; i++) {
      await processMonitorCheckJob(
        {
          prisma,
          env: baseEnv,
          enqueueAlert: async (d) => {
            dispatches.push(d);
          },
        },
        monitorId,
      );
    }

    const driftChecks = checks.filter((c) => c.schemaDrift);
    expect(driftChecks).toHaveLength(2);
    expect(driftChecks[0]!.outcome).toBe("DEGRADED");
    expect(JSON.stringify(driftChecks[0]!.failureSample)).not.toContain(runtimeSecretSample);
    expect(JSON.stringify(driftChecks[0]!.failureSample)).toContain("[REDACTED]");
    expect(incidents).toHaveLength(1);
    expect(incidents[0]!.type).toBe("SCHEMA");
    expect(incidents[0]!.resolvedAt).toBeNull();
    expect(dispatches).toEqual([{ incidentId: incidents[0]!.id, event: "OPENED" }]);

    // Run a 3rd drifted check -> NO duplicate incident or OPENED alert
    await processMonitorCheckJob(
      {
        prisma,
        env: baseEnv,
        enqueueAlert: async (d) => {
          dispatches.push(d);
        },
      },
      monitorId,
    );
    expect(incidents).toHaveLength(1);
    expect(dispatches).toHaveLength(1);

    // Accept drift -> creates v2 active (keeps v1), resolves open SCHEMA incident, emits single RESOLVED alert
    const acceptRes = await request(app)
      .post(`/api/v1/monitors/${monitorId}/schemas`)
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({ action: "accept" });
    expect(acceptRes.status).toBe(201);
    expect(acceptRes.body.data.version).toBe(2);
    expect(acceptRes.body.data.isActive).toBe(true);
    expect(incidents[0]!.resolvedAt).not.toBeNull();
    expect(dispatches).toEqual([
      { incidentId: incidents[0]!.id, event: "OPENED" },
      { incidentId: incidents[0]!.id, event: "RESOLVED" },
    ]);

    const listRes = await request(app)
      .get(`/api/v1/monitors/${monitorId}/schemas`)
      .set("Authorization", `Bearer ${alice.accessToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.map((v: { version: number; isActive: boolean }) => [v.version, v.isActive])).toEqual([
      [2, true],
      [1, false],
    ]);

    // Rate limit capture after 3 total capture calls
    await request(app)
      .post(`/api/v1/monitors/${monitorId}/schemas`)
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({ action: "capture" });
    await request(app)
      .post(`/api/v1/monitors/${monitorId}/schemas`)
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({ action: "capture" });
    const rateLimited = await request(app)
      .post(`/api/v1/monitors/${monitorId}/schemas`)
      .set("Authorization", `Bearer ${alice.accessToken}`)
      .send({ action: "capture" });
    expect(rateLimited.status).toBe(429);
  });

  it("enforces FR-20 3x median latency anomaly (>= 30 samples) and resolves after 2 consecutive normal checks without triggering below 30 samples", async () => {
    const { prisma, checks, incidents } = createPhase6Prisma();
    const dispatches: PendingAlertDispatch[] = [];

    // Monitor with NO static latencyThresholdMs (tests pure 3x median rule)
    const monitor = await prisma.monitor.create({
      data: {
        userId: "usr_lat",
        name: "Latency Rule API",
        url: `http://127.0.0.1:${mockPort}/data`,
        method: "GET",
        encryptedHeaders: null,
        encryptedBody: null,
        expectedStatuses: [200],
        intervalSeconds: 60,
        timeoutMs: 3000,
        latencyThresholdMs: null,
        failureThreshold: 3,
        status: "PENDING",
        isPaused: false,
      },
    });

    // Seed 29 normal checks (~10ms each) -> fewer than 30 samples => 3x median MUST NOT trigger
    const now = Date.now();
    for (let i = 0; i < 29; i++) {
      await prisma.checkResult.create({
        data: {
          monitorId: monitor.id,
          checkedAt: new Date(now - (40 - i) * 60_000),
          outcome: "UP",
          statusCode: 200,
          latencyMs: 10,
          errorType: null,
          responseBytes: 128,
        },
      });
    }

    targetMode = "latency-spike"; // ~70ms (> 3 * 10ms)
    const preThresholdCheck = await processMonitorCheckJob(
      {
        prisma,
        env: baseEnv,
        enqueueAlert: async (d) => {
          dispatches.push(d);
        },
      },
      monitor.id,
    );
    // 29 baseline samples before this check -> below 30 minimum -> still UP
    expect(preThresholdCheck!.outcome).toBe("UP");
    expect(preThresholdCheck!.latencyAnomaly).toBe(false);

    // Now there are 30 completed successful samples (29 * 10ms + 1 * ~70ms => median = 10ms, 3x = 30ms)
    expect(checks.filter((c) => c.outcome === "UP")).toHaveLength(30);

    // Run 3 consecutive spike checks (~70ms > 30ms) -> each DEGRADED, 3rd opens 1 LATENCY incident
    for (let i = 0; i < 3; i++) {
      const saved = await processMonitorCheckJob(
        {
          prisma,
          env: baseEnv,
          enqueueAlert: async (d) => {
            dispatches.push(d);
          },
        },
        monitor.id,
      );
      expect(saved!.outcome).toBe("DEGRADED");
      expect(saved!.latencyAnomaly).toBe(true);
    }

    expect(incidents).toHaveLength(1);
    expect(incidents[0]!.type).toBe("LATENCY");
    expect((incidents[0]!.details as { medianMs: number; baselineSamples: number }).medianMs).toBe(10);
    expect((incidents[0]!.details as { baselineSamples: number }).baselineSamples).toBe(32);
    expect(dispatches).toEqual([{ incidentId: incidents[0]!.id, event: "OPENED" }]);

    // Return target to normal fast response -> 2 consecutive normal checks resolve incident
    targetMode = "200";
    await processMonitorCheckJob(
      {
        prisma,
        env: baseEnv,
        enqueueAlert: async (d) => {
          dispatches.push(d);
        },
      },
      monitor.id,
    );
    expect(incidents[0]!.resolvedAt).toBeNull();

    await processMonitorCheckJob(
      {
        prisma,
        env: baseEnv,
        enqueueAlert: async (d) => {
          dispatches.push(d);
        },
      },
      monitor.id,
    );
    expect(incidents[0]!.resolvedAt).not.toBeNull();
    expect(dispatches).toEqual([
      { incidentId: incidents[0]!.id, event: "OPENED" },
      { incidentId: incidents[0]!.id, event: "RESOLVED" },
    ]);
  });
});
