import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../utils/errors";
import { sendSuccess } from "../../utils/response";
import {
  REFRESH_COOKIE_CLEAR_OPTIONS,
  REFRESH_COOKIE_NAME,
} from "../auth/auth.controller";
import type {
  DeleteAccountInput,
  RevokeAllSessionsQuery,
  SessionIdParam,
} from "./users.schema";
import type { createUsersService } from "./users.service";

type UsersService = ReturnType<typeof createUsersService>;

export function createUsersController(usersService: UsersService) {
  function requireReqUser(req: Request) {
    if (!req.user) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required");
    }
    return req.user;
  }

  return {
    getMe: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const profile = await usersService.getProfile(user.id);
        sendSuccess(res, profile);
      } catch (err) {
        next(err);
      }
    },

    deleteMe: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const body = req.body as DeleteAccountInput;
        await usersService.deleteAccount(user.id, body.confirmText);
        res.clearCookie(REFRESH_COOKIE_NAME, REFRESH_COOKIE_CLEAR_OPTIONS);
        sendSuccess(res, { deleted: true });
      } catch (err) {
        next(err);
      }
    },

    exportMe: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const data = await usersService.exportUserData(user.id);
        sendSuccess(res, data);
      } catch (err) {
        next(err);
      }
    },

    listSessions: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const sessions = await usersService.listSessions(user.id, user.sessionId);
        sendSuccess(res, sessions);
      } catch (err) {
        next(err);
      }
    },

    revokeAllSessions: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const query = (res.locals.validated as { query: RevokeAllSessionsQuery }).query;
        const result = await usersService.revokeAllSessions(
          user.id,
          user.sessionId,
          Boolean(query.keepCurrent),
        );
        if (result.clearedCurrent) {
          res.clearCookie(REFRESH_COOKIE_NAME, REFRESH_COOKIE_CLEAR_OPTIONS);
        }
        sendSuccess(res, { revokedCount: result.revokedCount });
      } catch (err) {
        next(err);
      }
    },

    revokeSession: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const params = (res.locals.validated as { params: SessionIdParam }).params;
        const result = await usersService.revokeSessionById(
          user.id,
          params.id,
          user.sessionId,
        );
        if (result.clearedCurrent) {
          res.clearCookie(REFRESH_COOKIE_NAME, REFRESH_COOKIE_CLEAR_OPTIONS);
        }
        sendSuccess(res, { id: result.id, revoked: result.revoked });
      } catch (err) {
        next(err);
      }
    },
  };
}
