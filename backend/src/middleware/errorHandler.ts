import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/errors";
import { logError } from "../utils/logger";

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.fields ? { fields: err.fields } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    const rawFields = err.flatten().fieldErrors as Record<string, string[] | undefined>;
    const fields: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(rawFields)) {
      if (v && v.length > 0) fields[k] = v;
    }
    res.status(400).json({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Validation failed",
        fields,
      },
    });
    return;
  }

  if (err instanceof SyntaxError && "status" in err && err.status === 400) {
    res.status(400).json({
      success: false,
      error: {
        code: "INVALID_REQUEST",
        message: "Malformed JSON request body",
      },
    });
    return;
  }

  if (err instanceof Error && "type" in err && (err as { type?: string }).type === "entity.too.large") {
    res.status(413).json({
      success: false,
      error: {
        code: "INVALID_REQUEST",
        message: "Request body exceeds maximum allowed size",
      },
    });
    return;
  }

  if (err instanceof Error) {
    logError("driftwatch-api", "Unhandled request error", {
      method: req.method,
      path: req.path,
      errorName: err.name,
      errorMessage: err.message,
    });
  }

  res.status(500).json({
    success: false,
    error: {
      code: "INTERNAL_ERROR",
      message: "An unexpected error occurred",
    },
  });
}
