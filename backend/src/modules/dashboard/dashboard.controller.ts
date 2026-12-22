import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../utils/errors";
import { sendSuccess } from "../../utils/response";
import type { createDashboardService } from "./dashboard.service";

type DashboardService = ReturnType<typeof createDashboardService>;

export function createDashboardController(dashboardService: DashboardService) {
  return {
    summary: async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        if (!req.user) {
          throw new AppError(401, "UNAUTHORIZED", "Authentication required");
        }
        const data = await dashboardService.getSummary(req.user.id);
        sendSuccess(res, data);
      } catch (err) {
        next(err);
      }
    },
  };
}
