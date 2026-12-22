import { z } from "zod";

export const ALLOWED_INTERVAL_SECONDS = [60, 300, 900, 1800, 3600] as const;

const headersRecordSchema = z
  .record(
    z.string().trim().min(1, "Header name cannot be empty").max(128, "Header name too long"),
    z.string().max(2048, "Header value too long"),
  )
  .refine((obj) => Object.keys(obj).length <= 20, {
    message: "At most 20 custom headers are allowed",
  });

const intervalSecondsSchema = z.coerce
  .number()
  .int()
  .refine((v) => (ALLOWED_INTERVAL_SECONDS as readonly number[]).includes(v), {
    message: "Interval must be 60, 300, 900, 1800, or 3600 seconds",
  });

const expectedStatusesSchema = z
  .array(z.coerce.number().int().min(100).max(599))
  .min(1, "At least one expected status code is required")
  .max(20, "At most 20 expected status codes are allowed");

export const createMonitorSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Monitor name is required")
    .max(100, "Monitor name must be at most 100 characters"),
  url: z.string().trim().url("Must be a valid http or https URL").max(2048),
  method: z.enum(["GET", "HEAD", "POST"]).default("GET"),
  headers: headersRecordSchema.optional(),
  body: z.string().max(10_000, "Request body must be at most 10,000 characters").nullable().optional(),
  expectedStatuses: expectedStatusesSchema.default([200]),
  intervalSeconds: intervalSecondsSchema.default(300),
  timeoutMs: z.coerce.number().int().min(1000).max(30_000).default(10_000),
  latencyThresholdMs: z.coerce.number().int().min(50).max(30_000).nullable().optional(),
  failureThreshold: z.coerce.number().int().min(1).max(10).default(3),
});

export const updateMonitorSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  url: z.string().trim().url().max(2048).optional(),
  method: z.enum(["GET", "HEAD", "POST"]).optional(),
  headers: headersRecordSchema.nullable().optional(),
  body: z.string().max(10_000).nullable().optional(),
  expectedStatuses: expectedStatusesSchema.optional(),
  intervalSeconds: intervalSecondsSchema.optional(),
  timeoutMs: z.coerce.number().int().min(1000).max(30_000).optional(),
  latencyThresholdMs: z.coerce.number().int().min(50).max(30_000).nullable().optional(),
  failureThreshold: z.coerce.number().int().min(1).max(10).optional(),
});

export const testMonitorSchema = z.object({
  url: z.string().trim().url("Must be a valid http or https URL").max(2048),
  method: z.enum(["GET", "HEAD", "POST"]).default("GET"),
  headers: headersRecordSchema.optional(),
  body: z.string().max(10_000).nullable().optional(),
  expectedStatuses: expectedStatusesSchema.default([200]),
  timeoutMs: z.coerce.number().int().min(1000).max(30_000).default(10_000),
  latencyThresholdMs: z.coerce.number().int().min(50).max(30_000).nullable().optional(),
});

export const monitorIdParamSchema = z.object({
  id: z.string().trim().min(1, "Monitor ID is required"),
});

export const listMonitorsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["PENDING", "UP", "DEGRADED", "DOWN", "PAUSED"]).optional(),
  method: z.enum(["GET", "HEAD", "POST"]).optional(),
  search: z.string().trim().max(100).optional(),
});

export const listMonitorChecksQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateMonitorInput = z.infer<typeof createMonitorSchema>;
export type UpdateMonitorInput = z.infer<typeof updateMonitorSchema>;
export type TestMonitorInput = z.infer<typeof testMonitorSchema>;
export type ListMonitorsQuery = z.infer<typeof listMonitorsQuerySchema>;
export type ListMonitorChecksQuery = z.infer<typeof listMonitorChecksQuerySchema>;
