import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { parseEnv } from "../src/config/env";
import type { GitHubOAuthClient, GoogleOAuthClient } from "../src/modules/auth/auth.service";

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

function createInMemoryPrisma() {
  const users: InMemoryUser[] = [];
  const sessions: InMemorySession[] = [];

  function pick<T extends object, K extends keyof T>(obj: T, select?: Record<string, boolean>): Partial<T> {
    if (!select) return { ...obj };
    const out: Partial<T> = {};
    for (const [k, enabled] of Object.entries(select)) {
      if (enabled && k in obj) {
        out[k as K] = obj[k as K];
      }
    }
    return out;
  }

  const client = {
    user: {
      async findUnique({ where, select }: { where: { id?: string; email?: string; githubId?: string; googleId?: string }; select?: Record<string, boolean> }) {
        const found = users.find(
          (u) =>
            (where.id !== undefined && u.id === where.id) ||
            (where.email !== undefined && u.email === where.email) ||
            (where.githubId !== undefined && u.githubId === where.githubId) ||
            (where.googleId !== undefined && u.googleId === where.googleId),
        );
        return found ? pick(found, select) : null;
      },
      async create({ data }: { data: { name: string; email: string; passwordHash?: string | null; githubId?: string | null; googleId?: string | null } }) {
        const now = new Date();
        const user: InMemoryUser = {
          id: `usr_${crypto.randomUUID().slice(0, 8)}`,
          name: data.name,
          email: data.email,
          passwordHash: data.passwordHash ?? null,
          githubId: data.githubId ?? null,
          googleId: data.googleId ?? null,
          failedLogins: 0,
          lockedUntil: null,
          createdAt: now,
          updatedAt: now,
        };
        users.push(user);
        return { ...user };
      },
      async update({ where, data }: { where: { id: string }; data: Partial<InMemoryUser> }) {
        const user = users.find((u) => u.id === where.id);
        if (!user) throw new Error("User not found");
        Object.assign(user, data, { updatedAt: new Date() });
        return { ...user };
      },
      async delete({ where }: { where: { id: string } }) {
        const idx = users.findIndex((u) => u.id === where.id);
        if (idx === -1) throw new Error("User not found");
        const [removed] = users.splice(idx, 1);
        for (let i = sessions.length - 1; i >= 0; i--) {
          if (sessions[i].userId === where.id) sessions.splice(i, 1);
        }
        return removed;
      },
    },
    session: {
      async findUnique({ where, include }: { where: { tokenHash: string }; include?: { user?: boolean } }) {
        const session = sessions.find((s) => s.tokenHash === where.tokenHash);
        if (!session) return null;
        if (include?.user) {
          const user = users.find((u) => u.id === session.userId);
          return { ...session, user: user ? { ...user } : null };
        }
        return { ...session };
      },
      async findFirst({ where, select }: { where: { id: string; userId: string }; select?: Record<string, boolean> }) {
        const session = sessions.find((s) => s.id === where.id && s.userId === where.userId);
        return session ? pick(session, select) : null;
      },
      async findMany({
        where,
        select,
      }: {
        where: { userId: string; revokedAt?: null; expiresAt?: { gt: Date } };
        select?: Record<string, boolean>;
      }) {
        const matched = sessions
          .filter((s) => {
            if (s.userId !== where.userId) return false;
            if (where.revokedAt === null && s.revokedAt !== null) return false;
            if (where.expiresAt?.gt && !(s.expiresAt > where.expiresAt.gt)) return false;
            return true;
          })
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return matched.map((s) => pick(s, select));
      },
      async create({
        data,
      }: {
        data: {
          userId: string;
          tokenHash: string;
          familyId: string;
          expiresAt: Date;
          userAgent?: string | null;
        };
      }) {
        const session: InMemorySession = {
          id: `ses_${crypto.randomUUID().slice(0, 8)}`,
          userId: data.userId,
          tokenHash: data.tokenHash,
          familyId: data.familyId,
          expiresAt: data.expiresAt,
          revokedAt: null,
          userAgent: data.userAgent ?? null,
          createdAt: new Date(),
        };
        sessions.push(session);
        return { ...session };
      },
      async update({ where, data }: { where: { id: string }; data: Partial<InMemorySession> }) {
        const session = sessions.find((s) => s.id === where.id);
        if (!session) throw new Error("Session not found");
        Object.assign(session, data);
        return { ...session };
      },
      async updateMany({
        where,
        data,
      }: {
        where: {
          id?: string | { not: string };
          userId?: string;
          familyId?: string;
          tokenHash?: string;
          revokedAt?: null;
        };
        data: Partial<InMemorySession>;
      }) {
        let count = 0;
        for (const s of sessions) {
          if (typeof where.id === "string" && s.id !== where.id) continue;
          if (typeof where.id === "object" && where.id?.not && s.id === where.id.not) continue;
          if (where.userId !== undefined && s.userId !== where.userId) continue;
          if (where.familyId !== undefined && s.familyId !== where.familyId) continue;
          if (where.tokenHash !== undefined && s.tokenHash !== where.tokenHash) continue;
          if (where.revokedAt === null && s.revokedAt !== null) continue;
          Object.assign(s, data);
          count++;
        }
        return { count };
      },
    },
    monitor: {
      async findMany() {
        return [];
      },
    },
    incident: {
      async findMany() {
        return [];
      },
    },
    alertChannel: {
      async findMany() {
        return [];
      },
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(client);
    },
  };

  return {
    prisma: client as unknown as PrismaClient,
    users,
    sessions,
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
});

function extractCookie(setCookieHeader: string[] | undefined, name: string): string {
  const entry = setCookieHeader?.find((c) => c.startsWith(`${name}=`));
  if (!entry) throw new Error(`Missing Set-Cookie for ${name}`);
  return entry.split(";")[0];
}

describe("Phase 2 Authentication & Users API", () => {
  it("registers with bcrypt cost 12, issues 15m access JWT + HttpOnly Secure SameSite=Strict refresh cookie", async () => {
    const { prisma, users, sessions } = createInMemoryPrisma();
    const app = createApp({ env: baseEnv, prisma, checkDb: async () => true, checkRedis: async () => true });

    const res = await request(app)
      .post("/api/v1/auth/register")
      .set("User-Agent", "VitestBrowser/1.0")
      .send({ name: "Alex Rivera", email: "alex@example.com", password: "StrongPassword123!" });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe("alex@example.com");
    expect(res.body.data.user.name).toBe("Alex Rivera");
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(typeof res.body.data.accessToken).toBe("string");

    const decoded = jwt.decode(res.body.data.accessToken) as { exp: number; iat: number };
    expect(decoded.exp - decoded.iat).toBe(15 * 60);

    expect(users[0].passwordHash?.startsWith("$2b$12$")).toBe(true);

    const setCookie = res.headers["set-cookie"] as unknown as string[];
    const refreshCookieLine = setCookie.find((c) => c.startsWith("refreshToken="));
    expect(refreshCookieLine).toBeDefined();
    expect(refreshCookieLine).toContain("HttpOnly");
    expect(refreshCookieLine).toContain("Secure");
    expect(refreshCookieLine).toContain("SameSite=Strict");

    const rawRefresh = refreshCookieLine!.split(";")[0].split("=")[1];
    const expectedHash = crypto.createHash("sha256").update(rawRefresh).digest("hex");
    expect(sessions[0].tokenHash).toBe(expectedHash);
    expect(sessions[0].tokenHash).not.toBe(rawRefresh);

    const dup = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "Alex Two", email: "alex@example.com", password: "StrongPassword123!" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("CONFLICT");
  });

  it("rotates refresh tokens and revokes the session family on reuse", async () => {
    const { prisma, sessions } = createInMemoryPrisma();
    const app = createApp({ env: baseEnv, prisma, checkDb: async () => true, checkRedis: async () => true });

    const reg = await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "Maya Chen", email: "maya@example.com", password: "StrongPassword123!" });

    const cookie1 = extractCookie(reg.headers["set-cookie"] as unknown as string[], "refreshToken");

    const refresh1 = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie1);
    expect(refresh1.status).toBe(200);
    const cookie2 = extractCookie(refresh1.headers["set-cookie"] as unknown as string[], "refreshToken");
    expect(cookie2).not.toBe(cookie1);
    expect(sessions.length).toBe(2);
    expect(sessions[0].revokedAt).not.toBeNull();
    expect(sessions[1].revokedAt).toBeNull();
    expect(sessions[1].familyId).toBe(sessions[0].familyId);

    // Reuse old token (cookie1) -> must revoke the entire session family.
    const reuseRes = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie1);
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.error.code).toBe("REFRESH_TOKEN_INVALID");
    expect(sessions[1].revokedAt).not.toBeNull();

    // Subsequent refresh using cookie2 must also be rejected because the family was revoked.
    const afterRevoke = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie2);
    expect(afterRevoke.status).toBe(401);
    expect(afterRevoke.body.error.code).toBe("REFRESH_TOKEN_INVALID");
  });

  it("locks an account for 15 minutes after 5 failed logins and enforces auth rate limits", async () => {
    const { prisma } = createInMemoryPrisma();
    const app = createApp({
      env: baseEnv,
      prisma,
      checkDb: async () => true,
      checkRedis: async () => true,
      authRateLimitMax: 20,
    });

    await request(app)
      .post("/api/v1/auth/register")
      .send({ name: "Lock User", email: "lock@example.com", password: "CorrectPassword1!" });

    for (let i = 0; i < 5; i++) {
      const bad = await request(app)
        .post("/api/v1/auth/login")
        .send({ email: "lock@example.com", password: "WrongPassword!" });
      expect(bad.status).toBe(401);
    }

    // 6th attempt even with the right password is blocked due to lockout.
    const locked = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "lock@example.com", password: "CorrectPassword1!" });
    expect(locked.status).toBe(403);
    expect(locked.body.error.code).toBe("FORBIDDEN");

    // Verify strict auth rate limit on another app instance with low threshold.
    const rlApp = createApp({
      env: baseEnv,
      prisma,
      checkDb: async () => true,
      checkRedis: async () => true,
      authRateLimitMax: 3,
    });
    for (let i = 0; i < 3; i++) {
      await request(rlApp)
        .post("/api/v1/auth/login")
        .send({ email: "nobody@example.com", password: "WrongPassword!" });
    }
    const rateLimited = await request(rlApp)
      .post("/api/v1/auth/login")
      .send({ email: "nobody@example.com", password: "WrongPassword!" });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("supports /users/me, export, session listing/revocation, logout, and enforces user isolation", async () => {
    const { prisma } = createInMemoryPrisma();
    const app = createApp({ env: baseEnv, prisma, checkDb: async () => true, checkRedis: async () => true });

    const regA = await request(app)
      .post("/api/v1/auth/register")
      .set("User-Agent", "Chrome/120")
      .send({ name: "User A", email: "usera@example.com", password: "StrongPassword123!" });
    const tokenA = regA.body.data.accessToken as string;
    const cookieA = extractCookie(regA.headers["set-cookie"] as unknown as string[], "refreshToken");

    const regB = await request(app)
      .post("/api/v1/auth/register")
      .set("User-Agent", "Firefox/130")
      .send({ name: "User B", email: "userb@example.com", password: "StrongPassword123!" });
    const tokenB = regB.body.data.accessToken as string;

    const meA = await request(app)
      .get("/api/v1/users/me")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(meA.status).toBe(200);
    expect(meA.body.data.email).toBe("usera@example.com");

    // Expired access token returns TOKEN_EXPIRED
    const expiredAccess = jwt.sign(
      { sub: meA.body.data.id, email: "usera@example.com", name: "User A", sid: "s1", type: "access" },
      baseEnv.JWT_ACCESS_SECRET,
      { expiresIn: -10 },
    );
    const expiredRes = await request(app)
      .get("/api/v1/users/me")
      .set("Authorization", `Bearer ${expiredAccess}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe("TOKEN_EXPIRED");

    const sessionsA = await request(app)
      .get("/api/v1/users/me/sessions")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(sessionsA.status).toBe(200);
    expect(sessionsA.body.data).toHaveLength(1);
    expect(sessionsA.body.data[0].current).toBe(true);
    expect(sessionsA.body.data[0].tokenHash).toBeUndefined();
    const sessionAId = sessionsA.body.data[0].id as string;

    // User isolation: User B cannot revoke User A's session -> 404 NOT_FOUND
    const crossRevoke = await request(app)
      .delete(`/api/v1/users/me/sessions/${sessionAId}`)
      .set("Authorization", `Bearer ${tokenB}`);
    expect(crossRevoke.status).toBe(404);
    expect(crossRevoke.body.error.code).toBe("NOT_FOUND");

    // Export User A data
    const exportA = await request(app)
      .get("/api/v1/users/me/export")
      .set("Authorization", `Bearer ${tokenA}`);
    expect(exportA.status).toBe(200);
    expect(exportA.body.data.user.email).toBe("usera@example.com");

    // Logout revokes cookieA
    const logoutA = await request(app).post("/api/v1/auth/logout").set("Cookie", cookieA);
    expect(logoutA.status).toBe(200);
    const refreshAfterLogout = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookieA);
    expect(refreshAfterLogout.status).toBe(401);

    // Delete account requires exact "DELETE" confirmation
    const badDel = await request(app)
      .delete("/api/v1/users/me")
      .set("Authorization", `Bearer ${tokenB}`)
      .send({ confirmText: "wrong" });
    expect(badDel.status).toBe(400);
    expect(badDel.body.error.code).toBe("CONFIRM_TEXT_MISMATCH");

    const okDel = await request(app)
      .delete("/api/v1/users/me")
      .set("Authorization", `Bearer ${tokenB}`)
      .send({ confirmText: "DELETE" });
    expect(okDel.status).toBe(200);
    expect(okDel.body.data.deleted).toBe(true);
  });

  it("enables GitHub OAuth only when configured, validates state, and issues working refresh cookie on redirect", async () => {
    const { prisma } = createInMemoryPrisma();

    // Disabled when env vars are unset
    const disabledApp = createApp({
      env: baseEnv,
      prisma,
      checkDb: async () => true,
      checkRedis: async () => true,
    });
    const providersDisabled = await request(disabledApp).get("/api/v1/auth/providers");
    expect(providersDisabled.status).toBe(200);
    expect(providersDisabled.body.data.github).toBe(false);
    expect(providersDisabled.body.data.google).toBe(false);

    const startDisabled = await request(disabledApp).get("/api/v1/auth/github");
    expect(startDisabled.status).toBe(404);
    const startGoogleDisabled = await request(disabledApp).get("/api/v1/auth/google");
    expect(startGoogleDisabled.status).toBe(404);

    // Enabled when env vars are configured
    const oauthEnv = parseEnv({
      NODE_ENV: "test",
      PORT: "4000",
      DATABASE_URL: "postgresql://driftwatch:driftwatch@localhost:5433/driftwatch",
      REDIS_URL: "redis://localhost:6379",
      JWT_ACCESS_SECRET: "a".repeat(32),
      JWT_REFRESH_SECRET: "b".repeat(32),
      ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
      CLIENT_URL: "http://localhost:3000",
      CORS_ORIGINS: "http://localhost:3000",
      GITHUB_CLIENT_ID: "gh_client_id",
      GITHUB_CLIENT_SECRET: "gh_client_secret",
      GITHUB_CALLBACK_URL: "http://localhost:3000/api/v1/auth/github/callback",
    });

    const mockGitHubClient: GitHubOAuthClient = {
      async exchangeCodeForProfile(code) {
        expect(code).toBe("gh_auth_code");
        return { id: "998877", name: "Octo Dev", email: "octo@github.dev" };
      },
    };

    const oauthApp = createApp({
      env: oauthEnv,
      prisma,
      githubOAuthClient: mockGitHubClient,
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    const providersEnabled = await request(oauthApp).get("/api/v1/auth/providers");
    expect(providersEnabled.body.data.github).toBe(true);

    const startRes = await request(oauthApp).get("/api/v1/auth/github");
    expect(startRes.status).toBe(302);
    expect(startRes.headers.location).toContain("https://github.com/login/oauth/authorize");

    const stateCookie = extractCookie(
      startRes.headers["set-cookie"] as unknown as string[],
      "oauth_state",
    );
    const state = stateCookie.split("=")[1];

    // Mismatched state must be rejected
    const badCallback = await request(oauthApp)
      .get(`/api/v1/auth/github/callback?code=gh_auth_code&state=tampered`)
      .set("Cookie", stateCookie);
    expect(badCallback.status).toBe(401);

    // Valid state completes OAuth, sets SameSite=Strict refreshToken cookie, redirects to dashboard
    const okCallback = await request(oauthApp)
      .get(`/api/v1/auth/github/callback?code=gh_auth_code&state=${state}`)
      .set("Cookie", stateCookie);
    expect(okCallback.status).toBe(302);
    expect(okCallback.headers.location).toBe("http://localhost:3000/dashboard");

    const refreshCookie = extractCookie(
      okCallback.headers["set-cookie"] as unknown as string[],
      "refreshToken",
    );
    const refreshRes = await request(oauthApp)
      .post("/api/v1/auth/refresh")
      .set("Cookie", refreshCookie);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.user.email).toBe("octo@github.dev");
    expect(refreshRes.body.data.user.githubConnected).toBe(true);
    expect(refreshRes.body.data.user.googleConnected).toBe(false);
  });

  it("enables Google OAuth only when configured, validates state & PKCE, rejects unverified email, and links/creates accounts", async () => {
    const { prisma, users } = createInMemoryPrisma();

    const oauthEnv = parseEnv({
      NODE_ENV: "test",
      PORT: "4000",
      DATABASE_URL: "postgresql://driftwatch:driftwatch@localhost:5433/driftwatch",
      REDIS_URL: "redis://localhost:6379",
      JWT_ACCESS_SECRET: "a".repeat(32),
      JWT_REFRESH_SECRET: "b".repeat(32),
      ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
      CLIENT_URL: "http://localhost:3000",
      CORS_ORIGINS: "http://localhost:3000",
      GOOGLE_CLIENT_ID: "google_client_id",
      GOOGLE_CLIENT_SECRET: "google_client_secret",
      GOOGLE_CALLBACK_URL: "http://localhost:3000/api/v1/auth/google/callback",
    });

    let nextProfile = {
      id: "google-sub-123",
      name: "Ada Google",
      email: "ada@gmail.com",
      emailVerified: true,
    };

    const mockGoogleClient: GoogleOAuthClient = {
      async exchangeCodeForProfile(code, _env, codeVerifier) {
        expect(code).toBe("google_auth_code");
        expect(typeof codeVerifier).toBe("string");
        expect((codeVerifier ?? "").length).toBeGreaterThan(20);
        return nextProfile;
      },
    };

    const oauthApp = createApp({
      env: oauthEnv,
      prisma,
      googleOAuthClient: mockGoogleClient,
      checkDb: async () => true,
      checkRedis: async () => true,
    });

    const providersEnabled = await request(oauthApp).get("/api/v1/auth/providers");
    expect(providersEnabled.body.data.google).toBe(true);
    expect(providersEnabled.body.data.github).toBe(false);

    const startRes = await request(oauthApp).get("/api/v1/auth/google");
    expect(startRes.status).toBe(302);
    expect(startRes.headers.location).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    expect(startRes.headers.location).toContain("code_challenge_method=S256");

    const setCookies = startRes.headers["set-cookie"] as unknown as string[];
    const stateCookieLine = setCookies.find((c) => c.startsWith("google_oauth_state="));
    const verifierCookieLine = setCookies.find((c) => c.startsWith("google_oauth_verifier="));
    expect(stateCookieLine).toContain("HttpOnly");
    expect(stateCookieLine).toContain("Secure");
    expect(stateCookieLine).toContain("SameSite=Lax");
    expect(verifierCookieLine).toContain("HttpOnly");
    expect(verifierCookieLine).toContain("Secure");
    expect(verifierCookieLine).toContain("SameSite=Lax");

    const stateCookie = extractCookie(setCookies, "google_oauth_state");
    const verifierCookie = extractCookie(setCookies, "google_oauth_verifier");
    const state = stateCookie.split("=")[1];

    // Mismatched state must be rejected
    const badCallback = await request(oauthApp)
      .get("/api/v1/auth/google/callback?code=google_auth_code&state=tampered")
      .set("Cookie", [stateCookie, verifierCookie]);
    expect(badCallback.status).toBe(401);

    // Cancellation redirects safely to /login?oauth_error=cancelled
    const cancelledCallback = await request(oauthApp)
      .get(`/api/v1/auth/google/callback?error=access_denied&state=${state}`)
      .set("Cookie", [stateCookie, verifierCookie]);
    expect(cancelledCallback.status).toBe(302);
    expect(cancelledCallback.headers.location).toBe("http://localhost:3000/login?oauth_error=cancelled");

    // Unverified Google email must be rejected without creating a user
    nextProfile = {
      id: "google-sub-unverified",
      name: "Unverified User",
      email: "unverified@gmail.com",
      emailVerified: false,
    };
    const unverifiedCallback = await request(oauthApp)
      .get(`/api/v1/auth/google/callback?code=google_auth_code&state=${state}`)
      .set("Cookie", [stateCookie, verifierCookie]);
    expect(unverifiedCallback.status).toBe(400);
    expect(unverifiedCallback.body.error.code).toBe("INVALID_REQUEST");
    expect(users).toHaveLength(0);

    // Verified callback creates user, sets SameSite=Strict refreshToken cookie, redirects to dashboard
    nextProfile = {
      id: "google-sub-123",
      name: "Ada Google",
      email: "ada@gmail.com",
      emailVerified: true,
    };
    const okCallback = await request(oauthApp)
      .get(`/api/v1/auth/google/callback?code=google_auth_code&state=${state}`)
      .set("Cookie", [stateCookie, verifierCookie]);
    expect(okCallback.status).toBe(302);
    expect(okCallback.headers.location).toBe("http://localhost:3000/dashboard");

    const refreshCookie = extractCookie(
      okCallback.headers["set-cookie"] as unknown as string[],
      "refreshToken",
    );
    const refreshRes = await request(oauthApp)
      .post("/api/v1/auth/refresh")
      .set("Cookie", refreshCookie);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.user.email).toBe("ada@gmail.com");
    expect(refreshRes.body.data.user.googleConnected).toBe(true);
    expect(refreshRes.body.data.user.githubConnected).toBe(false);

    // Password login on Google-only account returns helpful hint
    const passwordAttempt = await request(oauthApp)
      .post("/api/v1/auth/login")
      .send({ email: "ada@gmail.com", password: "SomePassword123!" });
    expect(passwordAttempt.status).toBe(401);
    expect(passwordAttempt.body.error.message).toContain("Google");

    // Existing email user gets linked on verified Google OAuth login
    await request(oauthApp)
      .post("/api/v1/auth/register")
      .send({ name: "Existing Dev", email: "linked@gmail.com", password: "StrongPassword123!" });

    const linkStart = await request(oauthApp).get("/api/v1/auth/google");
    const linkCookies = linkStart.headers["set-cookie"] as unknown as string[];
    const linkStateCookie = extractCookie(linkCookies, "google_oauth_state");
    const linkVerifierCookie = extractCookie(linkCookies, "google_oauth_verifier");
    const linkState = linkStateCookie.split("=")[1];

    nextProfile = {
      id: "google-sub-linked",
      name: "Existing Dev",
      email: "linked@gmail.com",
      emailVerified: true,
    };
    const linkCallback = await request(oauthApp)
      .get(`/api/v1/auth/google/callback?code=google_auth_code&state=${linkState}`)
      .set("Cookie", [linkStateCookie, linkVerifierCookie]);
    expect(linkCallback.status).toBe(302);
    expect(linkCallback.headers.location).toBe("http://localhost:3000/dashboard");

    const linkedUser = users.find((u) => u.email === "linked@gmail.com");
    expect(linkedUser?.googleId).toBe("google-sub-linked");
  });
});
