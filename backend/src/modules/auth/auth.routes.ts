import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/errors";
import {
  loginSchema,
  oauthCallbackQuerySchema,
  registerSchema,
} from "./auth.schema";
import type { createAuthController } from "./auth.controller";

export function createAuthRouter(
  controller: ReturnType<typeof createAuthController>,
  authRateLimitMax = 20,
): Router {
  const router = Router();

  const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: authRateLimitMax,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler(_req, _res, next) {
      next(
        new AppError(
          429,
          "RATE_LIMIT_EXCEEDED",
          "Too many authentication attempts, please try again later",
        ),
      );
    },
  });

  router.post("/register", authRateLimiter, validate({ body: registerSchema }), controller.register);
  router.post("/login", authRateLimiter, validate({ body: loginSchema }), controller.login);
  router.post("/refresh", authRateLimiter, controller.refresh);
  router.post("/logout", controller.logout);
  router.get("/providers", controller.providers);
  router.get("/github", authRateLimiter, controller.githubStart);
  router.get(
    "/github/callback",
    authRateLimiter,
    validate({ query: oauthCallbackQuerySchema }),
    controller.githubCallback,
  );
  router.get("/google", authRateLimiter, controller.googleStart);
  router.get(
    "/google/callback",
    authRateLimiter,
    validate({ query: oauthCallbackQuerySchema }),
    controller.googleCallback,
  );

  return router;
}
