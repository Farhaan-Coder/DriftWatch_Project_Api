import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../utils/errors";
import { sendSuccess } from "../../utils/response";
import type { IncidentIdParam, ListIncidentsQuery } from "./incidents.schema";
import type { createIncidentsService } from "./incidents.service";

type IncidentsService = ReturnType<typeof createIncidentsService>;

export function createIncidentsController(incidentsService: IncidentsService) {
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
        const query = (res.locals.validated as { query: ListIncidentsQuery }).query;
        const result = await incidentsService.listIncidents(user.id, query);
        sendSuccess(res, result.items, 200, result.pagination);
      } catch (err) {
        next(err);
      }
    },

    get: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { id } = (res.locals.validated as { params: IncidentIdParam }).params;
        const incident = await incidentsService.getIncident(user.id, id);
        sendSuccess(res, incident);
      } catch (err) {
        next(err);
      }
    },

    acknowledge: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const user = requireReqUser(req);
        const { id } = (res.locals.validated as { params: IncidentIdParam }).params;
        const incident = await incidentsService.acknowledgeIncident(user.id, id);
        sendSuccess(res, incident);
      } catch (err) {
        next(err);
      }
    },
  };
}
