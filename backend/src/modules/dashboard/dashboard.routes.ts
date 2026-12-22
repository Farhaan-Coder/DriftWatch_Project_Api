import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate";
import type { createDashboardController } from "./dashboard.controller";

export const dashboardSummaryQuerySchema = z.object({}).strict();

export function createDashboardRouter(
  controller: ReturnType<typeof createDashboardController>,
  requireAuthMiddleware: RequestHandler,
): Router {
  const router = Router();

  router.use(requireAuthMiddleware);
  router.get("/summary", validate({ query: dashboardSummaryQuerySchema }), controller.summary);

  return router;
}
