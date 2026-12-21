import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";
import { AppError } from "../utils/errors";

interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

function normalizeFieldErrors(raw: Record<string, string[] | undefined>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [key, messages] of Object.entries(raw)) {
    if (messages && messages.length > 0) {
      out[key] = messages;
    }
  }
  return out;
}

export function validate(schemas: ValidationSchemas) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const validated: Record<string, unknown> = {};

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        next(
          new AppError(
            400,
            "VALIDATION_ERROR",
            "Validation failed",
            normalizeFieldErrors(result.error.flatten().fieldErrors as Record<string, string[] | undefined>),
          ),
        );
        return;
      }
      validated.params = result.data;
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        next(
          new AppError(
            400,
            "VALIDATION_ERROR",
            "Validation failed",
            normalizeFieldErrors(result.error.flatten().fieldErrors as Record<string, string[] | undefined>),
          ),
        );
        return;
      }
      validated.query = result.data;
    }

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body);
      if (!result.success) {
        next(
          new AppError(
            400,
            "VALIDATION_ERROR",
            "Validation failed",
            normalizeFieldErrors(result.error.flatten().fieldErrors as Record<string, string[] | undefined>),
          ),
        );
        return;
      }
      req.body = result.data;
      validated.body = result.data;
    }

    res.locals.validated = validated;
    next();
  };
}
