import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app";
import { parseEnv } from "../src/config/env";
import { errorHandler } from "../src/middleware/errorHandler";
import { validate } from "../src/middleware/validate";

const testEnv = parseEnv({
  NODE_ENV: "test",
  PORT: "4000",
  DATABASE_URL: "postgresql://driftwatch:driftwatch@localhost:5432/driftwatch",
  REDIS_URL: "redis://localhost:6379",
  JWT_ACCESS_SECRET: "a".repeat(32),
  JWT_REFRESH_SECRET: "b".repeat(32),
  ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
  CLIENT_URL: "http://localhost:3000",
  CORS_ORIGINS: "http://localhost:3000",
});

describe("API foundation endpoints", () => {
  it("GET /health returns 200 with service status", async () => {
    const app = createApp({
      env: testEnv,
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe("ok");
    expect(res.body.data.service).toBe("driftwatch-api");
  });

  it("GET /ready returns 200 when postgres, redis, and worker are up", async () => {
    const app = createApp({
      env: testEnv,
      checkDb: async () => true,
      checkRedis: async () => true,
      checkWorker: async () => true,
    });

    const res = await request(app).get("/ready");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.dependencies).toEqual({
      postgres: "up",
      redis: "up",
      worker: "up",
    });
  });

  it("GET /ready returns 503 when redis or worker is down", async () => {
    const appRedisDown = createApp({
      env: testEnv,
      checkDb: async () => true,
      checkRedis: async () => false,
      checkWorker: async () => true,
    });

    const resRedis = await request(appRedisDown).get("/ready");
    expect(resRedis.status).toBe(503);
    expect(resRedis.body.success).toBe(false);
    expect(resRedis.body.data.dependencies).toEqual({
      postgres: "up",
      redis: "down",
      worker: "up",
    });

    const appWorkerDown = createApp({
      env: testEnv,
      checkDb: async () => true,
      checkRedis: async () => true,
      checkWorker: async () => false,
    });

    const resWorker = await request(appWorkerDown).get("/ready");
    expect(resWorker.status).toBe(503);
    expect(resWorker.body.success).toBe(false);
    expect(resWorker.body.data.status).toBe("degraded");
    expect(resWorker.body.data.dependencies).toEqual({
      postgres: "up",
      redis: "up",
      worker: "down",
    });
  });

  it("returns standard 401 and 404 JSON error shapes", async () => {
    const app = createApp({
      env: testEnv,
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    const authRes = await request(app).get("/api/v1/protected-ping");
    expect(authRes.status).toBe(401);
    expect(authRes.body).toEqual({
      success: false,
      error: {
        code: "UNAUTHORIZED",
        message: "Authentication required",
      },
    });

    const notFoundRes = await request(app).get("/api/v1/does-not-exist");
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.error.code).toBe("NOT_FOUND");
  });

  it("validates payloads with Zod and rejects malformed JSON", async () => {
    const app = express();
    app.use(express.json({ limit: "10kb" }));
    app.post(
      "/test-validate",
      validate({ body: z.object({ name: z.string().min(2) }) }),
      (req, res) => res.json({ success: true, data: req.body }),
    );
    app.use(errorHandler);

    const badValidation = await request(app).post("/test-validate").send({ name: "" });
    expect(badValidation.status).toBe(400);
    expect(badValidation.body.error.code).toBe("VALIDATION_ERROR");

    const badJson = await request(app)
      .post("/test-validate")
      .set("Content-Type", "application/json")
      .send("{invalid");
    expect(badJson.status).toBe(400);
    expect(badJson.body.error.code).toBe("INVALID_REQUEST");
  });
});
