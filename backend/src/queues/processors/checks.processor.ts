import type {
  AlertEvent,
  CheckOutcome,
  IncidentType,
  MonitorStatus,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import type { Env } from "../../config/env";
import { buildFailureSample, executeMonitorCheck } from "../../services/checker";
import {
  type CompactSchemaDiff,
  type JsonSchemaObject,
  validateResponseAgainstSchema,
} from "../../services/schemaEngine";
import type { safeFetch } from "../../services/ssrfGuard";
import { decryptJson, decryptString } from "../../utils/encryption";
import type { CheckScheduler } from "../scheduler";

export const LATENCY_ANOMALY_CONSECUTIVE = 3;
export const LATENCY_BASELINE_MIN_SAMPLES = 30;
export const LATENCY_BASELINE_WINDOW = 100;
export const LATENCY_MEDIAN_MULTIPLIER = 3;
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
    if (!predicate(items[i]!)) return false;
  }
  return true;
}

export function computeMedianLatency(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid]!;
  }
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function isLatencyAnomalyCheck(c: {
  outcome: CheckOutcome;
  errorType: string | null;
  latencyAnomaly?: boolean;
}): boolean {
  return (
    c.latencyAnomaly === true ||
    (c.outcome === "DEGRADED" &&
      (c.errorType === "HIGH_LATENCY" || c.errorType === "SCHEMA_AND_LATENCY"))
  );
}

function isSchemaDriftCheck(c: {
  outcome: CheckOutcome;
  errorType: string | null;
  schemaDrift?: boolean;
}): boolean {
  return (
    c.schemaDrift === true ||
    (c.outcome === "DEGRADED" &&
      (c.errorType === "SCHEMA_DRIFT" || c.errorType === "SCHEMA_AND_LATENCY"))
  );
}

/**
 * Executes a scheduled monitor check and updates CheckResult, Monitor.status,
 * and Incident open/resolve transitions (AVAILABILITY, LATENCY, SCHEMA) inside
 * a single DB transaction.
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

  const activeSchema = deps.prisma.schemaVersion
    ? await deps.prisma.schemaVersion.findFirst({
        where: { monitorId: monitor.id, isActive: true },
        orderBy: { version: "desc" },
      })
    : null;

  const result = await executeMonitorCheck({
    url: monitor.url,
    method: monitor.method,
    headers,
    body,
    expectedStatuses: monitor.expectedStatuses,
    timeoutMs: monitor.timeoutMs,
    latencyThresholdMs: monitor.latencyThresholdMs,
    allowPrivateTargets: deps.env.ALLOW_PRIVATE_TARGETS,
    includeRawResponse: Boolean(activeSchema),
    safeFetchFn: deps.safeFetchFn,
  });

  const alertsToEnqueue: PendingAlertDispatch[] = [];

  const saved = await deps.prisma.$transaction(async (tx) => {
    let latencyAnomaly = false;
    let schemaDrift = false;
    let medianLatency: number | null = null;
    let baselineSamples = 0;
    let schemaVersionId: string | undefined;
    let compactSchemaDiff: CompactSchemaDiff | undefined;

    if (result.outcome !== "DOWN") {
      // Query last 100 successful checks (UP or DEGRADED) prior to this check for 3x median anomaly rule (FR-20)
      const recentWindow = await tx.checkResult.findMany({
        where: { monitorId: monitor.id },
        select: { outcome: true, latencyMs: true },
        orderBy: { checkedAt: "desc" },
        take: 150,
      });

      const successfulLatencies = recentWindow
        .filter((r) => r.outcome === "UP" || r.outcome === "DEGRADED")
        .slice(0, LATENCY_BASELINE_WINDOW)
        .map((r) => r.latencyMs);

      baselineSamples = successfulLatencies.length;
      if (baselineSamples >= LATENCY_BASELINE_MIN_SAMPLES) {
        medianLatency = computeMedianLatency(successfulLatencies);
      }

      const thresholdBreached =
        monitor.latencyThresholdMs !== null && result.latencyMs > monitor.latencyThresholdMs;
      const medianSpike =
        medianLatency !== null &&
        medianLatency > 0 &&
        result.latencyMs > LATENCY_MEDIAN_MULTIPLIER * medianLatency;

      latencyAnomaly = thresholdBreached || medianSpike;

      if (activeSchema) {
        schemaVersionId = activeSchema.id;
        const schemaCheck = validateResponseAgainstSchema(
          activeSchema.schema as JsonSchemaObject,
          result.rawBodyBytes,
        );
        if (!schemaCheck.valid) {
          schemaDrift = true;
          compactSchemaDiff = {
            schemaVersionId: activeSchema.id,
            version: activeSchema.version,
            diffs: schemaCheck.diffs.slice(0, 50),
            totalDiffs: schemaCheck.diffs.length,
          };
        }
      }
    }

    const finalOutcome: CheckOutcome =
      result.outcome === "DOWN"
        ? "DOWN"
        : latencyAnomaly || schemaDrift
          ? "DEGRADED"
          : "UP";

    const finalErrorType =
      finalOutcome === "DOWN"
        ? result.errorType
        : schemaDrift && latencyAnomaly
          ? "SCHEMA_AND_LATENCY"
          : schemaDrift
            ? "SCHEMA_DRIFT"
            : latencyAnomaly
              ? "HIGH_LATENCY"
              : null;

    let finalMessage = result.message;
    if (finalOutcome !== "DOWN" && (latencyAnomaly || schemaDrift)) {
      const reasons: string[] = [];
      if (latencyAnomaly) {
        if (monitor.latencyThresholdMs !== null && result.latencyMs > monitor.latencyThresholdMs) {
          reasons.push(
            `latency ${result.latencyMs} ms exceeded ${monitor.latencyThresholdMs} ms threshold`,
          );
        } else if (medianLatency !== null) {
          reasons.push(
            `latency ${result.latencyMs} ms exceeded 3x baseline median (${Math.round(medianLatency)} ms)`,
          );
        }
      }
      if (schemaDrift && compactSchemaDiff) {
        reasons.push(
          `schema drift vs v${compactSchemaDiff.version} (${compactSchemaDiff.totalDiffs} difference${compactSchemaDiff.totalDiffs === 1 ? "" : "s"})`,
        );
      }
      finalMessage = `HTTP ${result.statusCode} · ${reasons.join("; ")}`;
    }

    const finalFailureSample =
      finalOutcome === "UP"
        ? undefined
        : (result.failureSample ??
          buildFailureSample(
            finalErrorType ?? "DEGRADED",
            finalMessage,
            result.statusCode,
            result.contentType ?? null,
            result.rawBodyBytes,
          ));

    const checkResult = await tx.checkResult.create({
      data: {
        monitorId: monitor.id,
        checkedAt: result.checkedAt,
        outcome: finalOutcome,
        statusCode: result.statusCode,
        latencyMs: result.latencyMs,
        errorType: finalErrorType,
        responseBytes: result.responseBytes,
        failureSample: finalFailureSample ? (finalFailureSample as unknown as Prisma.InputJsonValue) : undefined,
        schemaVersionId,
        schemaDiff: compactSchemaDiff ? (compactSchemaDiff as unknown as Prisma.InputJsonValue) : undefined,
        latencyAnomaly,
        schemaDrift,
      },
    });

    const nextStatus = outcomeToMonitorStatus(finalOutcome);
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
        select: { outcome: true, errorType: true, latencyAnomaly: true, schemaDrift: true },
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
      if (hasConsecutive(recentChecks, monitor.failureThreshold, (c) => c.outcome === "DOWN")) {
        const created = await tx.incident.create({
          data: {
            monitorId: monitor.id,
            type: "AVAILABILITY",
            startedAt: result.checkedAt,
            details: {
              message: finalMessage,
              statusCode: result.statusCode,
              errorType: finalErrorType,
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

    // 2. Latency anomaly incident state machine (FR-20)
    const openLatency = openByType.get("LATENCY");
    if (!openLatency) {
      if (hasConsecutive(recentChecks, LATENCY_ANOMALY_CONSECUTIVE, isLatencyAnomalyCheck)) {
        const created = await tx.incident.create({
          data: {
            monitorId: monitor.id,
            type: "LATENCY",
            startedAt: result.checkedAt,
            details: {
              message: finalMessage,
              latencyMs: result.latencyMs,
              thresholdMs: monitor.latencyThresholdMs,
              medianMs: medianLatency !== null ? Math.round(medianLatency) : null,
              baselineSamples,
              consecutiveChecks: LATENCY_ANOMALY_CONSECUTIVE,
            },
          },
        });
        alertsToEnqueue.push({ incidentId: created.id, event: "OPENED" });
      }
    } else if (
      hasConsecutive(
        recentChecks,
        INCIDENT_RESOLVE_CONSECUTIVE,
        (c) => c.outcome !== "DOWN" && !isLatencyAnomalyCheck(c),
      )
    ) {
      await tx.incident.update({
        where: { id: openLatency.id },
        data: { resolvedAt: result.checkedAt },
      });
      alertsToEnqueue.push({ incidentId: openLatency.id, event: "RESOLVED" });
    }

    // 3. Schema drift incident state machine (FR-15, FR-19)
    const openSchema = openByType.get("SCHEMA");
    if (!openSchema) {
      if (hasConsecutive(recentChecks, monitor.failureThreshold, isSchemaDriftCheck)) {
        const created = await tx.incident.create({
          data: {
            monitorId: monitor.id,
            type: "SCHEMA",
            startedAt: result.checkedAt,
            details: {
              message: finalMessage,
              schemaVersionId: compactSchemaDiff?.schemaVersionId ?? schemaVersionId ?? null,
              version: compactSchemaDiff?.version ?? activeSchema?.version ?? null,
              diffs: (compactSchemaDiff?.diffs ?? []) as unknown as Prisma.InputJsonValue,
              consecutiveFailures: monitor.failureThreshold,
            },
          },
        });
        alertsToEnqueue.push({ incidentId: created.id, event: "OPENED" });
      }
    } else if (
      hasConsecutive(
        recentChecks,
        INCIDENT_RESOLVE_CONSECUTIVE,
        (c) => c.outcome !== "DOWN" && !isSchemaDriftCheck(c),
      )
    ) {
      await tx.incident.update({
        where: { id: openSchema.id },
        data: { resolvedAt: result.checkedAt },
      });
      alertsToEnqueue.push({ incidentId: openSchema.id, event: "RESOLVED" });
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
