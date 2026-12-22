import { z } from "zod";

export const listIncidentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  state: z.enum(["open", "acknowledged", "resolved", "active"]).optional(),
  type: z.enum(["AVAILABILITY", "LATENCY", "SCHEMA"]).optional(),
  monitorId: z.string().trim().min(1).optional(),
});

export const incidentIdParamSchema = z.object({
  id: z.string().trim().min(1, "Incident ID is required"),
});

export type ListIncidentsQuery = z.infer<typeof listIncidentsQuerySchema>;
export type IncidentIdParam = z.infer<typeof incidentIdParamSchema>;
