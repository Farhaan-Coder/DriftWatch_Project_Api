import crypto from "node:crypto";
import jwt, { TokenExpiredError } from "jsonwebtoken";
import { AppError } from "./errors";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface AccessTokenClaims {
  sub: string;
  email: string;
  name: string;
  sid: string;
  type: "access";
}

export interface RefreshTokenClaims {
  sub: string;
  familyId: string;
  jti: string;
  type: "refresh";
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function signAccessToken(
  payload: Omit<AccessTokenClaims, "type">,
  secret: string,
): string {
  return jwt.sign({ ...payload, type: "access" }, secret, {
    algorithm: "HS256",
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

export function signRefreshToken(
  payload: Omit<RefreshTokenClaims, "type" | "jti">,
  secret: string,
): string {
  return jwt.sign(
    { ...payload, jti: crypto.randomUUID(), type: "refresh" },
    secret,
    {
      algorithm: "HS256",
      expiresIn: REFRESH_TOKEN_TTL_SECONDS,
    },
  );
}

export function verifyAccessToken(token: string, secret: string): AccessTokenClaims {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (
      typeof decoded !== "object" ||
      decoded === null ||
      decoded.type !== "access" ||
      typeof decoded.sub !== "string" ||
      typeof decoded.email !== "string" ||
      typeof decoded.name !== "string" ||
      typeof decoded.sid !== "string"
    ) {
      throw new AppError(401, "TOKEN_INVALID", "Invalid access token");
    }
    return {
      sub: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      sid: decoded.sid,
      type: "access",
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof TokenExpiredError) {
      throw new AppError(401, "TOKEN_EXPIRED", "Access token expired");
    }
    throw new AppError(401, "TOKEN_INVALID", "Invalid access token");
  }
}

export function verifyRefreshToken(token: string, secret: string): RefreshTokenClaims {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (
      typeof decoded !== "object" ||
      decoded === null ||
      decoded.type !== "refresh" ||
      typeof decoded.sub !== "string" ||
      typeof decoded.familyId !== "string" ||
      typeof decoded.jti !== "string"
    ) {
      throw new AppError(401, "REFRESH_TOKEN_INVALID", "Invalid refresh token");
    }
    return {
      sub: decoded.sub,
      familyId: decoded.familyId,
      jti: decoded.jti,
      type: "refresh",
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(401, "REFRESH_TOKEN_INVALID", "Invalid or expired refresh token");
  }
}
