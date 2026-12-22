import type { AlertDelivery, Incident, PrismaClient } from "@prisma/client";
import { assertOwned } from "../../utils/ownership";
import { AppError } from "../../utils/errors";
import type { ListIncidentsQuery } from "./incidents.schema";

export type IncidentState = "open" | "acknowledged" | "resolved";

export function deriveIncidentState(
  incident: Pick<Incident, "acknowledgedAt" | "resolvedAt">,
): IncidentState {
  if (incident.resolvedAt !== null) return "resolved";
  if (incident.acknowledgedAt !== null) return "acknowledged";
  return "open";
}

function toPublicIncident(
  incident: Incident & {
    monitor: { id: string; name: string; url: string };
    deliveries?: Array<AlertDelivery & { channel?: { type: string } }>;
  },
) {
  return {
    id: incident.id,
    monitorId: incident.monitorId,
    monitorName: incident.monitor.name,
    monitorUrl: incident.monitor.url,
    type: incident.type,
    state: deriveIncidentState(incident),
    startedAt: incident.startedAt,
    acknowledgedAt: incident.acknowledgedAt,
    resolvedAt: incident.resolvedAt,
    details: incident.details,
    ...(incident.deliveries
      ? {
          deliveries: incident.deliveries.map((d) => ({
            id: d.id,
            channelId: d.channelId,
            channelType: d.channel?.type ?? null,
            event: d.event,
            status: d.status,
            attempts: d.attempts,
            lastError: d.lastError,
            createdAt: d.createdAt,
            updatedAt: d.updatedAt,
          })),
        }
      : {}),
  };
}

export function createIncidentsService(prisma: PrismaClient) {
  return {
    async listIncidents(userId: string, query: ListIncidentsQuery) {
      const stateFilter =
        query.state === "open"
          ? { resolvedAt: null, acknowledgedAt: null }
          : query.state === "acknowledged"
            ? { resolvedAt: null, acknowledgedAt: { not: null } }
            : query.state === "resolved"
              ? { resolvedAt: { not: null } }
              : query.state === "active"
                ? { resolvedAt: null }
                : {};

      const where = {
        monitor: { userId, deletedAt: null },
        ...(query.type ? { type: query.type } : {}),
        ...(query.monitorId ? { monitorId: query.monitorId } : {}),
        ...stateFilter,
      };

      const skip = (query.page - 1) * query.limit;
      const [total, items] = await Promise.all([
        prisma.incident.count({ where }),
        prisma.incident.findMany({
          where,
          include: {
            monitor: {
              select: { id: true, name: true, url: true },
            },
            deliveries: {
              include: {
                channel: { select: { type: true } },
              },
              orderBy: { createdAt: "desc" },
            },
          },
          orderBy: { startedAt: "desc" },
          skip,
          take: query.limit,
        }),
      ]);

      const totalPages = Math.max(1, Math.ceil(total / query.limit));
      return {
        items: items.map(toPublicIncident),
        pagination: {
          total,
          page: query.page,
          limit: query.limit,
          totalPages,
        },
      };
    },

    async getIncident(userId: string, incidentId: string) {
      const incident = await prisma.incident.findFirst({
        where: {
          id: incidentId,
          monitor: { userId, deletedAt: null },
        },
        include: {
          monitor: {
            select: { id: true, name: true, url: true },
          },
          deliveries: {
            include: {
              channel: { select: { type: true } },
            },
            orderBy: { createdAt: "desc" },
          },
        },
      });

      return toPublicIncident(assertOwned(incident, "Incident"));
    },

    async acknowledgeIncident(userId: string, incidentId: string) {
      const existing = await prisma.incident.findFirst({
        where: {
          id: incidentId,
          monitor: { userId, deletedAt: null },
        },
        include: {
          monitor: {
            select: { id: true, name: true, url: true },
          },
          deliveries: {
            include: {
              channel: { select: { type: true } },
            },
            orderBy: { createdAt: "desc" },
          },
        },
      });

      const owned = assertOwned(existing, "Incident");

      if (owned.resolvedAt !== null) {
        throw new AppError(
          400,
          "INVALID_REQUEST",
          "Cannot acknowledge an incident that is already resolved",
        );
      }

      if (owned.acknowledgedAt !== null) {
        return toPublicIncident(owned);
      }

      const updated = await prisma.incident.update({
        where: { id: owned.id },
        data: { acknowledgedAt: new Date() },
        include: {
          monitor: {
            select: { id: true, name: true, url: true },
          },
          deliveries: {
            include: {
              channel: { select: { type: true } },
            },
            orderBy: { createdAt: "desc" },
          },
        },
      });

      return toPublicIncident(updated);
    },
  };
}
