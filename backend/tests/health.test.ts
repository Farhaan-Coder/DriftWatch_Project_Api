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

  it("GET /ready returns 200 when postgres and redis are up", async () => {
    const app = createApp({
      env: testEnv,
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    const res = await request(app).get("/ready");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.dependencies).toEqual({ postgres: "up", redis: "up" });
  });

  it("GET /ready returns 503 when a dependency is down", async () => {
    const app = createApp({
      env: testEnv,
      checkDb: async () => true,
      checkRedis: async () => false,
    });

    const res = await request(app).get("/ready");
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.data.dependencies).toEqual({ postgres: "up", redis: "down" });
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
