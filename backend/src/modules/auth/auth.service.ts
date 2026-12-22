import crypto from "node:crypto";
import bcrypt from "bcrypt";
import type { PrismaClient, User } from "@prisma/client";
import type { Env } from "../../config/env";
import { isGithubOAuthEnabled, isGoogleOAuthEnabled } from "../../config/env";
import { AppError } from "../../utils/errors";
import {
  hashToken,
  REFRESH_TOKEN_TTL_SECONDS,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from "../../utils/jwt";
import { constantTimeEqual } from "../../utils/tokenCompare";
import type { LoginInput, RegisterInput } from "./auth.schema";

export const BCRYPT_COST = 12;
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

// Dummy bcrypt hash used to keep login timing uniform when email is not found.
const DUMMY_BCRYPT_HASH = "$2b$12$C6UzMDM.H6dfI/f/IKcEeO6t3U3o1G2v0mW7i5R6L7k9z1x2y3w4e";

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  githubConnected: boolean;
  googleConnected: boolean;
  createdAt: Date;
}

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
}

export interface OAuthProfile {
  id: string;
  name: string;
  email: string;
}

export type GitHubProfile = OAuthProfile;

export interface GoogleProfile extends OAuthProfile {
  emailVerified: boolean;
}

export interface GitHubOAuthClient {
  exchangeCodeForProfile(code: string, env: Env): Promise<GitHubProfile>;
}

export interface GoogleOAuthClient {
  exchangeCodeForProfile(code: string, env: Env, codeVerifier?: string): Promise<GoogleProfile>;
}

export const defaultGitHubOAuthClient: GitHubOAuthClient = {
  async exchangeCodeForProfile(code: string, env: Env): Promise<GitHubProfile> {
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.GITHUB_CALLBACK_URL) {
      throw new AppError(404, "NOT_FOUND", "GitHub OAuth is not configured");
    }

    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: env.GITHUB_CALLBACK_URL,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!tokenRes.ok) {
      throw new AppError(401, "UNAUTHORIZED", "Failed to exchange GitHub authorization code");
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string };
    if (!tokenJson.access_token) {
      throw new AppError(401, "UNAUTHORIZED", "GitHub authorization code rejected");
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "DriftWatch",
    };

    const userRes = await fetch("https://api.github.com/user", {
      headers: ghHeaders,
      signal: AbortSignal.timeout(10_000),
    });

    if (!userRes.ok) {
      throw new AppError(401, "UNAUTHORIZED", "Failed to fetch GitHub user profile");
    }

    const ghUser = (await userRes.json()) as {
      id: number;
      login?: string;
      name?: string | null;
      email?: string | null;
    };

    let email = ghUser.email ?? null;
    if (!email) {
      const emailsRes = await fetch("https://api.github.com/user/emails", {
        headers: ghHeaders,
        signal: AbortSignal.timeout(10_000),
      });
      if (emailsRes.ok) {
        const emails = (await emailsRes.json()) as Array<{
          email: string;
          primary: boolean;
          verified: boolean;
        }>;
        const primaryVerified = emails.find((e) => e.primary && e.verified);
        const anyVerified = emails.find((e) => e.verified);
        email = (primaryVerified ?? anyVerified)?.email ?? null;
      }
    }

    if (!email) {
      throw new AppError(
        400,
        "INVALID_REQUEST",
        "A verified email address on your GitHub account is required",
      );
    }

    return {
      id: String(ghUser.id),
      name: (ghUser.name || ghUser.login || email.split("@")[0]).trim(),
      email: email.trim().toLowerCase(),
    };
  },
};

export const defaultGoogleOAuthClient: GoogleOAuthClient = {
  async exchangeCodeForProfile(
    code: string,
    env: Env,
    codeVerifier?: string,
  ): Promise<GoogleProfile> {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_CALLBACK_URL) {
      throw new AppError(404, "NOT_FOUND", "Google OAuth is not configured");
    }

    const tokenBody = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      code,
      redirect_uri: env.GOOGLE_CALLBACK_URL,
      grant_type: "authorization_code",
    });
    if (codeVerifier) {
      tokenBody.set("code_verifier", codeVerifier);
    }

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: tokenBody,
      signal: AbortSignal.timeout(10_000),
    });

    if (!tokenRes.ok) {
      throw new AppError(401, "UNAUTHORIZED", "Failed to exchange Google authorization code");
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string };
    if (!tokenJson.access_token) {
      throw new AppError(401, "UNAUTHORIZED", "Google authorization code rejected");
    }

    const userRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (!userRes.ok) {
      throw new AppError(401, "UNAUTHORIZED", "Failed to fetch Google user profile");
    }

    const googleUser = (await userRes.json()) as {
      sub?: string;
      name?: string;
      email?: string;
      email_verified?: boolean;
    };

    if (!googleUser.sub || !googleUser.email) {
      throw new AppError(
        400,
        "INVALID_REQUEST",
        "A verified email address on your Google account is required",
      );
    }

    const normalizedEmail = googleUser.email.trim().toLowerCase();
    return {
      id: String(googleUser.sub),
      name: (googleUser.name || normalizedEmail.split("@")[0]).trim(),
      email: normalizedEmail,
      emailVerified: googleUser.email_verified === true,
    };
  },
};

function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    githubConnected: Boolean(user.githubId),
    googleConnected: Boolean(user.googleId),
    createdAt: user.createdAt,
  };
}

export function createAuthService(
  prisma: PrismaClient,
  env: Env,
  githubClient: GitHubOAuthClient = defaultGitHubOAuthClient,
  googleClient: GoogleOAuthClient = defaultGoogleOAuthClient,
) {
  async function createSessionForUser(user: User, userAgent?: string): Promise<AuthResult> {
    const familyId = crypto.randomUUID();
    const refreshToken = signRefreshToken(
      { sub: user.id, familyId },
      env.JWT_REFRESH_SECRET,
    );
    const tokenHash = hashToken(refreshToken);
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000);

    const session = await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash,
        familyId,
        expiresAt,
        userAgent: userAgent ? userAgent.slice(0, 255) : null,
      },
    });

    const accessToken = signAccessToken(
      { sub: user.id, email: user.email, name: user.name, sid: session.id },
      env.JWT_ACCESS_SECRET,
    );

    return {
      accessToken,
      refreshToken,
      user: toPublicUser(user),
    };
  }

  return {
    async register(input: RegisterInput, userAgent?: string): Promise<AuthResult> {
      const existing = await prisma.user.findUnique({ where: { email: input.email } });
      if (existing) {
        throw new AppError(409, "CONFLICT", "An account with this email already exists");
      }

      const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
      const familyId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000);

      const created = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            name: input.name,
            email: input.email,
            passwordHash,
          },
        });

        const refreshToken = signRefreshToken(
          { sub: user.id, familyId },
          env.JWT_REFRESH_SECRET,
        );

        const session = await tx.session.create({
          data: {
            userId: user.id,
            tokenHash: hashToken(refreshToken),
            familyId,
            expiresAt,
            userAgent: userAgent ? userAgent.slice(0, 255) : null,
          },
        });

        return { user, session, refreshToken };
      });

      const accessToken = signAccessToken(
        {
          sub: created.user.id,
          email: created.user.email,
          name: created.user.name,
          sid: created.session.id,
        },
        env.JWT_ACCESS_SECRET,
      );

      return {
        accessToken,
        refreshToken: created.refreshToken,
        user: toPublicUser(created.user),
      };
    },

    async login(input: LoginInput, userAgent?: string): Promise<AuthResult> {
      const user = await prisma.user.findUnique({ where: { email: input.email } });
      if (!user) {
        await bcrypt.compare(input.password, DUMMY_BCRYPT_HASH);
        throw new AppError(401, "UNAUTHORIZED", "Invalid email or password");
      }

      const now = new Date();
      if (user.lockedUntil && user.lockedUntil > now) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Account temporarily locked due to too many failed login attempts. Try again in 15 minutes.",
        );
      }

      if (!user.passwordHash) {
        await bcrypt.compare(input.password, DUMMY_BCRYPT_HASH);
        const providers: string[] = [];
        if (user.githubId) providers.push("GitHub");
        if (user.googleId) providers.push("Google");
        const providerHint =
          providers.length > 0 ? providers.join(" or ") : "OAuth";
        throw new AppError(
          401,
          "UNAUTHORIZED",
          `This account uses ${providerHint} sign-in. Please continue with ${providerHint}.`,
        );
      }

      const passwordMatches = await bcrypt.compare(input.password, user.passwordHash);
      if (!passwordMatches) {
        const lockExpired = Boolean(user.lockedUntil && user.lockedUntil <= now);
        const nextFailed = (lockExpired ? 0 : user.failedLogins) + 1;
        const shouldLock = nextFailed >= MAX_FAILED_LOGINS;

        await prisma.user.update({
          where: { id: user.id },
          data: {
            failedLogins: nextFailed,
            lockedUntil: shouldLock ? new Date(now.getTime() + LOCKOUT_DURATION_MS) : null,
          },
        });

        throw new AppError(401, "UNAUTHORIZED", "Invalid email or password");
      }

      const updatedUser =
        user.failedLogins > 0 || user.lockedUntil !== null
          ? await prisma.user.update({
              where: { id: user.id },
              data: { failedLogins: 0, lockedUntil: null },
            })
          : user;

      return createSessionForUser(updatedUser, userAgent);
    },

    async refresh(rawToken: string | undefined, userAgent?: string): Promise<AuthResult> {
      if (!rawToken) {
        throw new AppError(401, "REFRESH_TOKEN_INVALID", "Refresh token missing");
      }

      const claims = verifyRefreshToken(rawToken, env.JWT_REFRESH_SECRET);
      const incomingHash = hashToken(rawToken);

      const session = await prisma.session.findUnique({
        where: { tokenHash: incomingHash },
        include: { user: true },
      });

      if (!session || !constantTimeEqual(incomingHash, session.tokenHash)) {
        throw new AppError(401, "REFRESH_TOKEN_INVALID", "Invalid refresh token");
      }

      if (session.revokedAt !== null) {
        await prisma.session.updateMany({
          where: { familyId: session.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        throw new AppError(
          401,
          "REFRESH_TOKEN_INVALID",
          "Refresh token reuse detected; session revoked",
        );
      }

      const now = new Date();
      if (session.expiresAt <= now) {
        throw new AppError(401, "REFRESH_TOKEN_INVALID", "Refresh token expired");
      }

      const newRefreshToken = signRefreshToken(
        { sub: claims.sub, familyId: session.familyId },
        env.JWT_REFRESH_SECRET,
      );
      const newTokenHash = hashToken(newRefreshToken);
      const newExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000);

      const rotated = await prisma.$transaction(async (tx) => {
        const updateResult = await tx.session.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: now },
        });

        if (updateResult.count === 0) {
          await tx.session.updateMany({
            where: { familyId: session.familyId, revokedAt: null },
            data: { revokedAt: now },
          });
          return null;
        }

        return tx.session.create({
          data: {
            userId: session.userId,
            tokenHash: newTokenHash,
            familyId: session.familyId,
            expiresAt: newExpiresAt,
            userAgent: userAgent ? userAgent.slice(0, 255) : session.userAgent,
          },
        });
      });

      if (!rotated) {
        throw new AppError(
          401,
          "REFRESH_TOKEN_INVALID",
          "Refresh token reuse detected; session revoked",
        );
      }

      const accessToken = signAccessToken(
        {
          sub: session.user.id,
          email: session.user.email,
          name: session.user.name,
          sid: rotated.id,
        },
        env.JWT_ACCESS_SECRET,
      );

      return {
        accessToken,
        refreshToken: newRefreshToken,
        user: toPublicUser(session.user),
      };
    },

    async logout(rawToken: string | undefined): Promise<void> {
      if (!rawToken) return;
      const incomingHash = hashToken(rawToken);
      await prisma.session.updateMany({
        where: { tokenHash: incomingHash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    },

    getProviders(): { github: boolean; google: boolean } {
      return {
        github: isGithubOAuthEnabled(env),
        google: isGoogleOAuthEnabled(env),
      };
    },

    buildGitHubAuthorizeUrl(): { url: string; state: string } {
      if (!isGithubOAuthEnabled(env) || !env.GITHUB_CLIENT_ID || !env.GITHUB_CALLBACK_URL) {
        throw new AppError(404, "NOT_FOUND", "GitHub OAuth is not configured");
      }

      const state = crypto.randomBytes(32).toString("hex");
      const params = new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID,
        redirect_uri: env.GITHUB_CALLBACK_URL,
        scope: "read:user user:email",
        state,
      });

      return {
        url: `https://github.com/login/oauth/authorize?${params.toString()}`,
        state,
      };
    },

    buildGoogleAuthorizeUrl(): { url: string; state: string; codeVerifier: string } {
      if (!isGoogleOAuthEnabled(env) || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CALLBACK_URL) {
        throw new AppError(404, "NOT_FOUND", "Google OAuth is not configured");
      }

      const state = crypto.randomBytes(32).toString("hex");
      const codeVerifier = crypto.randomBytes(32).toString("base64url");
      const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
      const params = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        redirect_uri: env.GOOGLE_CALLBACK_URL,
        response_type: "code",
        scope: "openid email profile",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        prompt: "select_account",
      });

      return {
        url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
        state,
        codeVerifier,
      };
    },

    async completeGitHubOAuth(
      code: string,
      state: string,
      expectedState: string | undefined,
      userAgent?: string,
    ): Promise<AuthResult> {
      if (!isGithubOAuthEnabled(env)) {
        throw new AppError(404, "NOT_FOUND", "GitHub OAuth is not configured");
      }

      if (!expectedState || !constantTimeEqual(state, expectedState)) {
        throw new AppError(401, "UNAUTHORIZED", "Invalid OAuth state");
      }

      const profile = await githubClient.exchangeCodeForProfile(code, env);
      return completeOAuthSession("githubId", profile, userAgent);
    },

    async completeGoogleOAuth(
      code: string,
      state: string,
      expectedState: string | undefined,
      userAgent?: string,
      codeVerifier?: string,
    ): Promise<AuthResult> {
      if (!isGoogleOAuthEnabled(env)) {
        throw new AppError(404, "NOT_FOUND", "Google OAuth is not configured");
      }

      if (!expectedState || !constantTimeEqual(state, expectedState)) {
        throw new AppError(401, "UNAUTHORIZED", "Invalid OAuth state");
      }

      if (!codeVerifier) {
        throw new AppError(401, "UNAUTHORIZED", "Missing OAuth PKCE verifier");
      }

      const profile = await googleClient.exchangeCodeForProfile(code, env, codeVerifier);
      if (!profile.emailVerified) {
        throw new AppError(
          400,
          "INVALID_REQUEST",
          "A verified email address on your Google account is required",
        );
      }

      return completeOAuthSession("googleId", profile, userAgent);
    },
  };

  async function completeOAuthSession(
    providerField: "githubId" | "googleId",
    profile: OAuthProfile,
    userAgent?: string,
  ): Promise<AuthResult> {
    let user = await prisma.user.findUnique({
      where: providerField === "githubId" ? { githubId: profile.id } : { googleId: profile.id },
    });

    if (!user) {
      const byEmail = await prisma.user.findUnique({ where: { email: profile.email } });
      if (byEmail) {
        user = await prisma.user.update({
          where: { id: byEmail.id },
          data: { [providerField]: profile.id },
        });
      } else {
        user = await prisma.user.create({
          data: {
            name: profile.name,
            email: profile.email,
            [providerField]: profile.id,
          },
        });
      }
    }

    return createSessionForUser(user, userAgent);
  }
}
