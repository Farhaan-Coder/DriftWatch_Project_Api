import type { NextFunction, Request, Response } from "express";
import { getEnv } from "../config/env";
import { AppError } from "../utils/errors";
import { verifyAccessToken } from "../utils/jwt";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  sessionId: string;
}

export function createRequireAuth(accessSecret?: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
      return;
    }

    const token = header.slice("Bearer ".length).trim();
    if (!token) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
      return;
    }

    try {
      const secret = accessSecret ?? getEnv().JWT_ACCESS_SECRET;
      const claims = verifyAccessToken(token, secret);
      req.user = {
        id: claims.sub,
        email: claims.email,
        name: claims.name,
        sessionId: claims.sid,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireAuth = createRequireAuth();
