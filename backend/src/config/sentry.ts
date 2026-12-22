import * as Sentry from "@sentry/node";
import type { Express } from "express";
import type { Env } from "./env";
import { redactLogValue } from "../utils/logger";

export function scrubSentryEvent<T extends {
  request?: {
    url?: string;
    query_string?: unknown;
    headers?: Record<string, unknown>;
    cookies?: unknown;
    data?: unknown;
    env?: Record<string, unknown>;
  };
  user?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  breadcrumbs?: Array<{ data?: Record<string, unknown>; message?: string }>;
}>(event: T): T {
  const cloned = { ...event };

  if (cloned.request) {
    cloned.request = {
      ...cloned.request,
      headers: "[REDACTED]" as unknown as Record<string, unknown>,
      cookies: "[REDACTED]",
      data: "[REDACTED]",
      ...(cloned.request.query_string !== undefined
        ? { query_string: redactLogValue(cloned.request.query_string) }
        : {}),
      ...(cloned.request.url !== undefined
        ? { url: redactLogValue(cloned.request.url) as string }
        : {}),
      ...(cloned.request.env !== undefined ? { env: undefined } : {}),
    };
  }

  if (cloned.user) {
    cloned.user = {
      id: cloned.user.id,
    };
  }

  if (cloned.extra) {
    cloned.extra = redactLogValue(cloned.extra) as Record<string, unknown>;
  }

  if (cloned.contexts) {
    cloned.contexts = redactLogValue(cloned.contexts) as Record<string, unknown>;
  }

  if (Array.isArray(cloned.breadcrumbs)) {
    cloned.breadcrumbs = cloned.breadcrumbs.map((b) => ({
      ...b,
      ...(b.message ? { message: redactLogValue(b.message) as string } : {}),
      ...(b.data ? { data: redactLogValue(b.data) as Record<string, unknown> } : {}),
    }));
  }

  return cloned;
}

let sentryInitialized = false;

export function initSentry(env: Env, serviceName: string): boolean {
  if (!env.SENTRY_DSN) {
    return false;
  }

  if (!sentryInitialized) {
    Sentry.init({
      dsn: env.SENTRY_DSN,
      environment: env.NODE_ENV,
      beforeSend(event) {
        return scrubSentryEvent(event as Parameters<typeof scrubSentryEvent>[0]) as typeof event;
      },
      beforeBreadcrumb(breadcrumb) {
        return {
          ...breadcrumb,
          ...(breadcrumb.message ? { message: redactLogValue(breadcrumb.message) as string } : {}),
          ...(breadcrumb.data
            ? { data: redactLogValue(breadcrumb.data) as Record<string, unknown> }
            : {}),
        };
      },
    });
    Sentry.setTag("service", serviceName);
    sentryInitialized = true;
  }

  return true;
}

export function attachSentryExpressErrorHandler(app: Express, env: Env): void {
  if (!env.SENTRY_DSN) return;
  initSentry(env, "driftwatch-api");
  Sentry.setupExpressErrorHandler(app);
}

export function reportWorkerException(env: Env, err: unknown): void {
  if (!env.SENTRY_DSN) return;
  initSentry(env, "driftwatch-worker");
  Sentry.captureException(err);
}
