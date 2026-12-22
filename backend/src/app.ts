import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express, Router } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import type { PrismaClient } from "@prisma/client";
import { checkDbHealth, getPrisma } from "./config/db";
import { getCorsOrigins, getEnv, type Env } from "./config/env";
import { openApiSpec } from "./config/openapi";
import { checkRedisHealth } from "./config/redis";
import { errorHandler } from "./middleware/errorHandler";
import { createRequireAuth } from "./middleware/requireAuth";
import { createAuthController } from "./modules/auth/auth.controller";
import { createAuthRouter } from "./modules/auth/auth.routes";
import {
  createAuthService,
  defaultGitHubOAuthClient,
  defaultGoogleOAuthClient,
  type GitHubOAuthClient,
  type GoogleOAuthClient,
} from "./modules/auth/auth.service";
import { createUsersController } from "./modules/users/users.controller";
import { createUsersRouter } from "./modules/users/users.routes";
import { createUsersService } from "./modules/users/users.service";
import { AppError } from "./utils/errors";
import { sendSuccess } from "./utils/response";

export interface AppDependencies {
  checkDb?: () => Promise<boolean>;
  checkRedis?: () => Promise<boolean>;
  env?: Env;
  prisma?: PrismaClient;
  githubOAuthClient?: GitHubOAuthClient;
  googleOAuthClient?: GoogleOAuthClient;
  authRateLimitMax?: number;
}

export function createApp(deps: AppDependencies = {}): Express {
  const env = deps.env ?? getEnv();
  const checkDb = deps.checkDb ?? checkDbHealth;
  const checkRedis = deps.checkRedis ?? checkRedisHealth;
  const requireAuthMiddleware = createRequireAuth(env.JWT_ACCESS_SECRET);

  const resolvePrisma = (): PrismaClient => deps.prisma ?? getPrisma();

  // Lazily resolve Prisma only when an auth/users route actually executes,
  // preserving DB-less health/middleware unit tests.
  const lazyPrisma = new Proxy({} as PrismaClient, {
    get(_target, prop, receiver) {
      const client = resolvePrisma();
      const value = Reflect.get(client, prop, receiver);
      return typeof value === "function" ? value.bind(client) : value;
    },
  });

  const authService = createAuthService(
    lazyPrisma,
    env,
    deps.githubOAuthClient ?? defaultGitHubOAuthClient,
    deps.googleOAuthClient ?? defaultGoogleOAuthClient,
  );
  const authController = createAuthController(authService, env);
  const usersService = createUsersService(lazyPrisma);
  const usersController = createUsersController(usersService);

  const app = express();
  app.set("trust proxy", 1);

  app.use(helmet());

  const allowedOrigins = new Set(getCorsOrigins(env));
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, "FORBIDDEN", "Origin not allowed by CORS"));
      },
      credentials: true,
    }),
  );

  app.use(express.json({ limit: "10kb" }));
  app.use(cookieParser());

  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      max: 120,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler(_req, _res, next) {
        next(new AppError(429, "RATE_LIMIT_EXCEEDED", "Too many requests, please try again later"));
      },
    }),
  );

  app.get("/health", (_req, res) => {
    sendSuccess(res, {
      status: "ok",
      service: "driftwatch-api",
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/ready", async (_req, res) => {
    const [postgres, redis] = await Promise.all([checkDb(), checkRedis()]);
    const healthy = postgres && redis;

    res.status(healthy ? 200 : 503).json({
      success: healthy,
      data: {
        status: healthy ? "ready" : "degraded",
        dependencies: {
          postgres: postgres ? "up" : "down",
          redis: redis ? "up" : "down",
        },
      },
    });
  });

  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));

  const v1 = Router();
  v1.get("/", (_req, res) => {
    sendSuccess(res, { name: "DriftWatch API", version: "1.0.0" });
  });
  v1.get("/protected-ping", requireAuthMiddleware, (_req, res) => {
    sendSuccess(res, { ok: true });
  });

  v1.use("/auth", createAuthRouter(authController, deps.authRateLimitMax));
  v1.use("/users", createUsersRouter(usersController, requireAuthMiddleware));

  app.use("/api/v1", v1);

  app.use((_req, _res, next) => {
    next(new AppError(404, "NOT_FOUND", "Route not found"));
  });

  app.use(errorHandler);

  return app;
}
