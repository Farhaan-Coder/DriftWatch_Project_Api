import type { CheckOutcome, MonitorStatus, PrismaClient } from "@prisma/client";
import type { Env } from "../../config/env";
import { executeMonitorCheck } from "../../services/checker";
import type { safeFetch } from "../../services/ssrfGuard";
import { decryptJson, decryptString } from "../../utils/encryption";
import type { CheckScheduler } from "../scheduler";

export interface CheckProcessorDeps {
  prisma: PrismaClient;
  env: Env;
  scheduler?: CheckScheduler;
  safeFetchFn?: typeof safeFetch;
}

function outcomeToMonitorStatus(outcome: CheckOutcome): MonitorStatus {
  if (outcome === "UP") return "UP";
  if (outcome === "DEGRADED") return "DEGRADED";
  return "DOWN";
}

/**
 * Executes a scheduled monitor check and persists CheckResult + Monitor.status.
 * Target failures (HTTP 500, timeout, DNS/SSRF error, etc.) are valid CheckResults
 * and never throw so BullMQ does not treat a downed target as a failed job.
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

    return checkResult;
  });

  return saved;
}
