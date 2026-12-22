import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/errors";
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
  createRateLimitMax = 20,
): Router {
  const router = Router();

  const createRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: createRateLimitMax,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id ?? "anonymous",
    handler(_req, _res, next) {
      next(
        new AppError(
          429,
          "RATE_LIMIT_EXCEEDED",
          "Too many alert channel requests, please wait a moment before trying again",
        ),
      );
    },
  });

  // Public signed-token verification link sent to email targets.
  router.get(
    "/verify",
    validate({ query: verifyChannelQuerySchema }),
    controller.verifyByQuery,
  );

  router.use(requireAuthMiddleware);

  router.get("/", controller.list);
  router.post("/", createRateLimiter, validate({ body: createAlertChannelSchema }), controller.create);
  router.delete("/:id", validate({ params: alertChannelIdParamSchema }), controller.remove);
  router.post(
    "/:id/verify",
    validate({ params: alertChannelIdParamSchema, body: verifyChannelBodySchema }),
    controller.verifyByBody,
  );
  router.post(
    "/:id/resend-verification",
    createRateLimiter,
    validate({ params: alertChannelIdParamSchema }),
    controller.resendVerification,
  );

  return router;
}
