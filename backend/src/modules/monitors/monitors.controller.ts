import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../utils/errors";
import { sendSuccess } from "../../utils/response";
import type {
  CreateMonitorInput,
  ListMonitorChecksQuery,
  ListMonitorsQuery,
  TestMonitorInput,
  UpdateMonitorInput,
} from "./monitors.schema";
import type { MonitorStatsQuery } from "./stats.schema";
import type { createMonitorsService } from "./monitors.service";

type MonitorsService = ReturnType<typeof createMonitorsService>;

export function createMonitorsController(monitorsService: MonitorsService) {
  function requireReqUser(req: Request) {
    if (!req.user) {
      throw new AppError(401, "UNAUTHORIZED", "Authentication required");
    }
    return req.user;
  }

  return {
    list: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const query = (res.locals.validated as { query: ListMonitorsQuery }).query;
        const result = await monitorsService.listMonitors(user.id, query);
        sendSuccess(res, result.items, 200, result.pagination);
      } catch (err) {
        next(err);
      }
    },

    create: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const monitor = await monitorsService.createMonitor(
          user.id,
          req.body as CreateMonitorInput,
        );
        sendSuccess(res, monitor, 201);
      } catch (err) {
        next(err);
      }
    },

    get: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { id } = (res.locals.validated as { params: { id: string } }).params;
        const monitor = await monitorsService.getMonitor(user.id, id);
        sendSuccess(res, monitor);
      } catch (err) {
        next(err);
      }
    },

    update: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { id } = (res.locals.validated as { params: { id: string } }).params;
        const monitor = await monitorsService.updateMonitor(
          user.id,
          id,
          req.body as UpdateMonitorInput,
        );
        sendSuccess(res, monitor);
      } catch (err) {
        next(err);
      }
    },

    remove: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { id } = (res.locals.validated as { params: { id: string } }).params;
        const result = await monitorsService.deleteMonitor(user.id, id);
        sendSuccess(res, result);
      } catch (err) {
        next(err);
      }
    },

    pause: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { id } = (res.locals.validated as { params: { id: string } }).params;
        const monitor = await monitorsService.pauseMonitor(user.id, id);
        sendSuccess(res, monitor);
      } catch (err) {
        next(err);
      }
    },

    resume: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { id } = (res.locals.validated as { params: { id: string } }).params;
        const monitor = await monitorsService.resumeMonitor(user.id, id);
        sendSuccess(res, monitor);
      } catch (err) {
        next(err);
      }
    },

    test: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const result = await monitorsService.testMonitor(req.body as TestMonitorInput);
        sendSuccess(res, result);
      } catch (err) {
        next(err);
      }
    },

    listChecks: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { params, query } = res.locals.validated as {
          params: { id: string };
          query: ListMonitorChecksQuery;
        };
        const result = await monitorsService.listChecks(user.id, params.id, query);
        sendSuccess(res, result.items, 200, result.pagination);
      } catch (err) {
        next(err);
      }
    },

    getStats: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { params, query } = res.locals.validated as {
          params: { id: string };
          query: MonitorStatsQuery;
        };
        const stats = await monitorsService.getMonitorStats(user.id, params.id, query.range);
        sendSuccess(res, stats);
      } catch (err) {
        next(err);
      }
    },
  };
}
