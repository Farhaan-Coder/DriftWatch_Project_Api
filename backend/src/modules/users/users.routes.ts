import { Router, type RequestHandler } from "express";
import { validate } from "../../middleware/validate";
import {
  deleteAccountSchema,
  revokeAllSessionsQuerySchema,
  sessionIdParamSchema,
} from "./users.schema";
import type { createUsersController } from "./users.controller";

export function createUsersRouter(
  controller: ReturnType<typeof createUsersController>,
  requireAuthMiddleware: RequestHandler,
): Router {
  const router = Router();

  router.use(requireAuthMiddleware);

  router.get("/me", controller.getMe);
  router.delete("/me", validate({ body: deleteAccountSchema }), controller.deleteMe);
  router.get("/me/export", controller.exportMe);
  router.get("/me/sessions", controller.listSessions);
  router.delete(
    "/me/sessions",
    validate({ query: revokeAllSessionsQuerySchema }),
    controller.revokeAllSessions,
  );
  router.delete(
    "/me/sessions/:id",
    validate({ params: sessionIdParamSchema }),
    controller.revokeSession,
  );

  return router;
}
