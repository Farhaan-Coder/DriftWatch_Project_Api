import type {
  AlertEvent,
  CheckOutcome,
  IncidentType,
  MonitorStatus,
  PrismaClient,
} from "@prisma/client";
import type { Env } from "../../config/env";
import { executeMonitorCheck } from "../../services/checker";
import type { safeFetch } from "../../services/ssrfGuard";
import { decryptJson, decryptString } from "../../utils/encryption";
import type { CheckScheduler } from "../scheduler";

export const LATENCY_ANOMALY_CONSECUTIVE = 3;
export const INCIDENT_RESOLVE_CONSECUTIVE = 2;

export interface PendingAlertDispatch {
  incidentId: string;
  event: AlertEvent;
}

export interface CheckProcessorDeps {
  prisma: PrismaClient;
  env: Env;
  scheduler?: CheckScheduler;
  safeFetchFn?: typeof safeFetch;
  enqueueAlert?: (dispatch: PendingAlertDispatch) => Promise<void>;
}

function outcomeToMonitorStatus(outcome: CheckOutcome): MonitorStatus {
  if (outcome === "UP") return "UP";
  if (outcome === "DEGRADED") return "DEGRADED";
  return "DOWN";
}

function hasConsecutive<T>(items: T[], count: number, predicate: (item: T) => boolean): boolean {
  if (items.length < count) return false;
  for (let i = 0; i < count; i++) {
    if (!predicate(items[i])) return false;
  }
  return true;
}

/**
 * Executes a scheduled monitor check and updates CheckResult, Monitor.status,
 * and Incident open/resolve transitions inside a single DB transaction.
 */
export async function processMonitorCheckJob(
  deps: CheckProcessorDeps,
  monitorId: string,
) {
  const monitor = await deps.prisma.monitor.findFirst({
    where: { id: monitorId, deletedAt: null },
  });

  if (!monitor || monitor.isPaused) {
    if (deps.scheduler) {
      await deps.scheduler.removeMonitor(monitorId);
    }
    return null;
  }

  let headers: Record<string, string> | undefined;
  if (monitor.encryptedHeaders) {
    headers = decryptJson<Record<string, string>>(
      monitor.encryptedHeaders,
      deps.env.ENCRYPTION_KEY,
    );
  }

  let body: string | undefined;
  if (monitor.encryptedBody) {
    body = decryptString(monitor.encryptedBody, deps.env.ENCRYPTION_KEY);
  }

  const result = await executeMonitorCheck({
    url: monitor.url,
    method: monitor.method,
    headers,
    body,
    expectedStatuses: monitor.expectedStatuses,
    timeoutMs: monitor.timeoutMs,
    latencyThresholdMs: monitor.latencyThresholdMs,
    allowPrivateTargets: deps.env.ALLOW_PRIVATE_TARGETS,
    safeFetchFn: deps.safeFetchFn,
  });

  const nextStatus = outcomeToMonitorStatus(result.outcome);
  const alertsToEnqueue: PendingAlertDispatch[] = [];

  const saved = await deps.prisma.$transaction(async (tx) => {
    const checkResult = await tx.checkResult.create({
      data: {
        monitorId: monitor.id,
        checkedAt: result.checkedAt,
        outcome: result.outcome,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        errorType: result.errorType,
        responseBytes: result.responseBytes,
        failureSample: result.failureSample ? (result.failureSample as object) : undefined,
      },
    });

    await tx.monitor.update({
      where: { id: monitor.id },
      data: { status: nextStatus },
    });

    const historyLimit = Math.max(
      monitor.failureThreshold,
      LATENCY_ANOMALY_CONSECUTIVE,
      INCIDENT_RESOLVE_CONSECUTIVE,
    );

    const [recentChecks, openIncidents] = await Promise.all([
      tx.checkResult.findMany({
        where: { monitorId: monitor.id },
        select: { outcome: true, errorType: true },
        orderBy: { checkedAt: "desc" },
        take: historyLimit,
      }),
      tx.incident.findMany({
        where: { monitorId: monitor.id, resolvedAt: null },
        select: { id: true, type: true },
      }),
    ]);

    const openByType = new Map<IncidentType, { id: string; type: IncidentType }>();
    for (const inc of openIncidents) {
      if (!openByType.has(inc.type)) {
        openByType.set(inc.type, inc);
      }
    }

    // 1. Availability incident state machine
    const openAvail = openByType.get("AVAILABILITY");
    if (!openAvail) {
      if (
        hasConsecutive(recentChecks, monitor.failureThreshold, (c) => c.outcome === "DOWN")
      ) {
        const created = await tx.incident.create({
          data: {
            monitorId: monitor.id,
            type: "AVAILABILITY",
            startedAt: result.checkedAt,
            details: {
              message: result.message,
              statusCode: result.statusCode,
              errorType: result.errorType,
              consecutiveFailures: monitor.failureThreshold,
            },
          },
        });
        alertsToEnqueue.push({ incidentId: created.id, event: "OPENED" });
      }
    } else if (
      hasConsecutive(recentChecks, INCIDENT_RESOLVE_CONSECUTIVE, (c) => c.outcome !== "DOWN")
    ) {
      await tx.incident.update({
        where: { id: openAvail.id },
        data: { resolvedAt: result.checkedAt },
      });
      alertsToEnqueue.push({ incidentId: openAvail.id, event: "RESOLVED" });
    }

    // 2. Latency incident state machine
    const openLatency = openByType.get("LATENCY");
    if (!openLatency) {
      if (
        hasConsecutive(
          recentChecks,
          LATENCY_ANOMALY_CONSECUTIVE,
          (c) => c.outcome === "DEGRADED" && c.errorType === "HIGH_LATENCY",
        )
      ) {
        const created = await tx.incident.create({
          data: {
            monitorId: monitor.id,
            type: "LATENCY",
            startedAt: result.checkedAt,
            details: {
              message: result.message,
              latencyMs: result.latencyMs,
              thresholdMs: monitor.latencyThresholdMs,
              consecutiveChecks: LATENCY_ANOMALY_CONSECUTIVE,
            },
          },
        });
        alertsToEnqueue.push({ incidentId: created.id, event: "OPENED" });
      }
    } else if (
      hasConsecutive(recentChecks, INCIDENT_RESOLVE_CONSECUTIVE, (c) => c.outcome === "UP")
    ) {
      await tx.incident.update({
        where: { id: openLatency.id },
        data: { resolvedAt: result.checkedAt },
      });
      alertsToEnqueue.push({ incidentId: openLatency.id, event: "RESOLVED" });
    }

    return checkResult;
  });

  if (deps.enqueueAlert && alertsToEnqueue.length > 0) {
    for (const dispatch of alertsToEnqueue) {
      await deps.enqueueAlert(dispatch);
    }
  }

  return saved;
}
