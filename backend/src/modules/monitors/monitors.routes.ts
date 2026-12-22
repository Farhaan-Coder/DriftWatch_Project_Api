import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/errors";
import {
  createMonitorSchema,
  listMonitorChecksQuerySchema,
  listMonitorsQuerySchema,
  monitorIdParamSchema,
  testMonitorSchema,
  updateMonitorSchema,
} from "./monitors.schema";
import { monitorStatsQuerySchema } from "./stats.schema";
import type { createMonitorsController } from "./monitors.controller";

export function createMonitorsRouter(
  controller: ReturnType<typeof createMonitorsController>,
  requireAuthMiddleware: RequestHandler,
  testRateLimitMax = 15,
): Router {
  const router = Router();

  const testRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: testRateLimitMax,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id ?? "anonymous",
    handler(_req, _res, next) {
      next(
        new AppError(
          429,
          "RATE_LIMIT_EXCEEDED",
          "Too many test requests, please wait a moment before trying again",
        ),
      );
    },
  });

  router.use(requireAuthMiddleware);

  router.get("/", validate({ query: listMonitorsQuerySchema }), controller.list);
  router.post("/", validate({ body: createMonitorSchema }), controller.create);
  router.post("/test", testRateLimiter, validate({ body: testMonitorSchema }), controller.test);

  router.get("/:id", validate({ params: monitorIdParamSchema }), controller.get);
  router.patch(
    "/:id",
    validate({ params: monitorIdParamSchema, body: updateMonitorSchema }),
    controller.update,
  );
  router.delete("/:id", validate({ params: monitorIdParamSchema }), controller.remove);
  router.post("/:id/pause", validate({ params: monitorIdParamSchema }), controller.pause);
  router.post("/:id/resume", validate({ params: monitorIdParamSchema }), controller.resume);
  router.get(
    "/:id/checks",
    validate({ params: monitorIdParamSchema, query: listMonitorChecksQuerySchema }),
    controller.listChecks,
  );
  router.get(
    "/:id/stats",
    validate({ params: monitorIdParamSchema, query: monitorStatsQuerySchema }),
    controller.getStats,
  );

  return router;
}
