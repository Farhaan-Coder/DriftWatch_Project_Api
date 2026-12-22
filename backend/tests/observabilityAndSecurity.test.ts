import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { parseEnv } from "../src/config/env";
import {
  checkWorkerHealth,
  clearWorkerHeartbeat,
  refreshWorkerHeartbeat,
  WORKER_HEARTBEAT_KEY,
} from "../src/config/redis";
import { scrubSentryEvent } from "../src/config/sentry";
import { formatLogEntry, redactLogValue } from "../src/utils/logger";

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
});

function createMinimalRateLimitPrisma() {
  const users: Array<{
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
  }> = [];
  const channels: Array<{
    id: string;
    userId: string;
    type: "EMAIL" | "WEBHOOK";
    encryptedTarget: string;
    encryptedSecret: string | null;
    verifiedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }> = [];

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
        const created = {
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
      async create() {
        return { id: `ses_${crypto.randomUUID().slice(0, 8)}` };
      },
    },
    alertChannel: {
      async count({ where }: { where: { userId: string } }) {
        return channels.filter((c) => c.userId === where.userId).length;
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
        const created = {
          id: `ch_${crypto.randomUUID().slice(0, 8)}`,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        channels.push(created);
        return { ...created };
      },
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(client);
    },
  };

  return client as unknown as PrismaClient;
}

describe("Phase 7 Observability, Redaction, Heartbeat & Security Controls", () => {
  it("scrubs tokens, cookies, headers, request bodies, and monitored response data from logs and Sentry events", () => {
    const rawLog = formatLogEntry("error", "driftwatch-api", "Check failed Bearer top.jwt.token", {
      headers: { Authorization: "Bearer secret-header" },
      password: "plain-password",
      encryptedHeaders: "cipher-text",
      bodyPreview: { secret: "api-secret" },
      safeField: "visible-value",
    });

    expect(rawLog).not.toContain("top.jwt.token");
    expect(rawLog).not.toContain("secret-header");
    expect(rawLog).not.toContain("plain-password");
    expect(rawLog).not.toContain("cipher-text");
    expect(rawLog).not.toContain("api-secret");
    expect(rawLog).toContain("visible-value");

    const redactedUrl = redactLogValue(
      "https://example.com/callback?code=oauth_code_1&state=oauth_state_2",
    );
    expect(redactedUrl).toBe("https://example.com/callback?code=[REDACTED]&state=[REDACTED]");

    const scrubbed = scrubSentryEvent({
      request: {
        url: "https://example.com/verify?token=sensitive-token",
        headers: { authorization: "Bearer secret", cookie: "refreshToken=xyz" },
        cookies: { refreshToken: "xyz" },
        data: { password: "pw", rawResponse: "<body>secret</body>" },
      },
      user: { id: "usr_1", email: "alice@example.com" },
      extra: {
        encryptedHeaders: "abc",
        failureSample: { bodyPreview: { api_key: "key-secret" } },
      },
    });

    expect(JSON.stringify(scrubbed)).not.toContain("sensitive-token");
    expect(JSON.stringify(scrubbed)).not.toContain("refreshToken=xyz");
    expect(JSON.stringify(scrubbed)).not.toContain("alice@example.com");
    expect(JSON.stringify(scrubbed)).not.toContain("key-secret");
    expect(scrubbed.request?.headers).toBe("[REDACTED]");
    expect(scrubbed.request?.cookies).toBe("[REDACTED]");
    expect(scrubbed.request?.data).toBe("[REDACTED]");
    expect(scrubbed.user).toEqual({ id: "usr_1" });
  });

  it("refreshes, validates, and clears the Redis worker heartbeat", async () => {
    const store = new Map<string, string>();
    const fakeRedis = {
      status: "ready",
      async connect() {},
      async set(key: string, val: string) {
        store.set(key, val);
        return "OK";
      },
      async get(key: string) {
        return store.get(key) ?? null;
      },
      async del(key: string) {
        return store.delete(key) ? 1 : 0;
      },
    };

    expect(await checkWorkerHealth(fakeRedis as never)).toBe(false);
    await refreshWorkerHeartbeat(fakeRedis as never, 45);
    expect(store.has(WORKER_HEARTBEAT_KEY)).toBe(true);
    expect(await checkWorkerHealth(fakeRedis as never)).toBe(true);

    await clearWorkerHeartbeat(fakeRedis as never);
    expect(await checkWorkerHealth(fakeRedis as never)).toBe(false);
  });

  it("enforces per-user rate limiting on alert channel creation", async () => {
    const prisma = createMinimalRateLimitPrisma();
    const app = createApp({
      env: baseEnv,
      prisma,
      alertChannelRateLimitMax: 2,
      checkDb: async () => true,
      checkRedis: async () => true,
      checkWorker: async () => true,
      emailSender: {
        async sendEmail() {},
      },
    });

    const reg = await request(app).post("/api/v1/auth/register").send({
      name: "Rate User",
      email: "rate-channel@example.com",
      password: `Pass!${crypto.randomBytes(8).toString("hex")}`,
    });
    expect(reg.status).toBe(201);
    const token = reg.body.data.accessToken as string;

    const first = await request(app)
      .post("/api/v1/alert-channels")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "EMAIL", target: "one@example.com" });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/v1/alert-channels")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "EMAIL", target: "two@example.com" });
    expect(second.status).toBe(201);

    const third = await request(app)
      .post("/api/v1/alert-channels")
      .set("Authorization", `Bearer ${token}`)
      .send({ type: "EMAIL", target: "three@example.com" });
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
  });
});
