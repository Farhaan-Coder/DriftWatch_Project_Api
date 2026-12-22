import { Router, type RequestHandler } from "express";
import { validate } from "../../middleware/validate";
import { monitorIdParamSchema } from "../monitors/monitors.schema";
import type { createSchemasController } from "./schemas.controller";
import { schemaActionBodySchema } from "./schemas.schema";

export function createSchemasRouter(
  controller: ReturnType<typeof createSchemasController>,
  captureRateLimiter: RequestHandler,
): Router {
  const router = Router({ mergeParams: true });

  router.get(
    "/",
    validate({ params: monitorIdParamSchema }),
    controller.list,
  );
  router.post(
    "/",
    captureRateLimiter,
    validate({ params: monitorIdParamSchema, body: schemaActionBodySchema }),
    controller.action,
  );

  return router;
}
