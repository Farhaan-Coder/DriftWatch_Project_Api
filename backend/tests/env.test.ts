import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  getCorsOrigins,
  isGithubOAuthEnabled,
  isGoogleOAuthEnabled,
  parseEnv,
} from "../src/config/env";

const VALID_BASE_ENV: Record<string, string> = {
  NODE_ENV: "test",
  PORT: "4000",
  DATABASE_URL: "postgresql://driftwatch:driftwatch@localhost:5432/driftwatch",
  REDIS_URL: "redis://localhost:6379",
  JWT_ACCESS_SECRET: "a".repeat(32),
  JWT_REFRESH_SECRET: "b".repeat(32),
  ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
  CLIENT_URL: "http://localhost:3000",
  CORS_ORIGINS: "http://localhost:3000, https://driftwatch.example.com",
};

describe("backend env validation", () => {
  it("parses valid environment variables and CORS origins", () => {
    const env = parseEnv(VALID_BASE_ENV);
    expect(env.PORT).toBe(4000);
    expect(getCorsOrigins(env)).toEqual([
      "http://localhost:3000",
      "https://driftwatch.example.com",
    ]);
    expect(isGithubOAuthEnabled(env)).toBe(false);
    expect(isGoogleOAuthEnabled(env)).toBe(false);
  });

  it("enables GitHub and Google OAuth only when all three env vars are configured", () => {
    const partial = parseEnv({
      ...VALID_BASE_ENV,
      GITHUB_CLIENT_ID: "gh_id",
      GOOGLE_CLIENT_ID: "google_id",
    });
    expect(isGithubOAuthEnabled(partial)).toBe(false);
    expect(isGoogleOAuthEnabled(partial)).toBe(false);

    const complete = parseEnv({
      ...VALID_BASE_ENV,
      GITHUB_CLIENT_ID: "gh_id",
      GITHUB_CLIENT_SECRET: "gh_secret",
      GITHUB_CALLBACK_URL: "http://localhost:3000/api/v1/auth/github/callback",
      GOOGLE_CLIENT_ID: "google_id",
      GOOGLE_CLIENT_SECRET: "google_secret",
      GOOGLE_CALLBACK_URL: "http://localhost:3000/api/v1/auth/google/callback",
    });
    expect(isGithubOAuthEnabled(complete)).toBe(true);
    expect(isGoogleOAuthEnabled(complete)).toBe(true);
  });

  it("rejects short JWT secrets and malformed ENCRYPTION_KEY", () => {
    expect(() =>
      parseEnv({
        ...VALID_BASE_ENV,
        JWT_ACCESS_SECRET: "too-short",
      }),
    ).toThrow(/Invalid backend environment configuration/);

    expect(() =>
      parseEnv({
        ...VALID_BASE_ENV,
        ENCRYPTION_KEY: "not-hex",
      }),
    ).toThrow(/Invalid backend environment configuration/);
  });

  it("refuses ALLOW_PRIVATE_TARGETS=true in production but allows it in development/test", () => {
    const defaultEnv = parseEnv(VALID_BASE_ENV);
    expect(defaultEnv.ALLOW_PRIVATE_TARGETS).toBe(false);

    const devEnv = parseEnv({
      ...VALID_BASE_ENV,
      NODE_ENV: "development",
      ALLOW_PRIVATE_TARGETS: "true",
    });
    expect(devEnv.ALLOW_PRIVATE_TARGETS).toBe(true);

    expect(() =>
      parseEnv({
        ...VALID_BASE_ENV,
        NODE_ENV: "production",
        ALLOW_PRIVATE_TARGETS: "true",
      }),
    ).toThrow(/Invalid backend environment configuration/);
  });
});
