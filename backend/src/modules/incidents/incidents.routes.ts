import { Router, type RequestHandler } from "express";
import { validate } from "../../middleware/validate";
import {
  incidentIdParamSchema,
  listIncidentsQuerySchema,
} from "./incidents.schema";
import type { createIncidentsController } from "./incidents.controller";

export function createIncidentsRouter(
  controller: ReturnType<typeof createIncidentsController>,
  requireAuthMiddleware: RequestHandler,
): Router {
  const router = Router();

  router.use(requireAuthMiddleware);

  router.get("/", validate({ query: listIncidentsQuerySchema }), controller.list);
  router.get("/:id", validate({ params: incidentIdParamSchema }), controller.get);
  router.post(
    "/:id/acknowledge",
    validate({ params: incidentIdParamSchema }),
    controller.acknowledge,
  );

  return router;
}
