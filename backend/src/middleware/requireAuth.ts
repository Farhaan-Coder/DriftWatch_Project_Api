import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/errors";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
}

export function requireAuth(_req: Request, _res: Response, next: NextFunction): void {
  // Full JWT verification is implemented in Phase 2.
  next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
}
