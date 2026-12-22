import { Router, type RequestHandler } from "express";
import { validate } from "../../middleware/validate";
import {
  alertChannelIdParamSchema,
  createAlertChannelSchema,
  verifyChannelBodySchema,
  verifyChannelQuerySchema,
} from "./alert-channels.schema";
import type { createAlertChannelsController } from "./alert-channels.controller";

export function createAlertChannelsRouter(
  controller: ReturnType<typeof createAlertChannelsController>,
  requireAuthMiddleware: RequestHandler,
): Router {
  const router = Router();

  // Public signed-token verification link sent to email targets.
  router.get(
    "/verify",
    validate({ query: verifyChannelQuerySchema }),
    controller.verifyByQuery,
  );

  router.use(requireAuthMiddleware);

  router.get("/", controller.list);
  router.post("/", validate({ body: createAlertChannelSchema }), controller.create);
  router.delete("/:id", validate({ params: alertChannelIdParamSchema }), controller.remove);
  router.post(
    "/:id/verify",
    validate({ params: alertChannelIdParamSchema, body: verifyChannelBodySchema }),
    controller.verifyByBody,
  );
  router.post(
    "/:id/resend-verification",
    validate({ params: alertChannelIdParamSchema }),
    controller.resendVerification,
  );

  return router;
}
