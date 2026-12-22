import type { Prisma, PrismaClient } from "@prisma/client";
import type { Env } from "../../config/env";
import type { PendingAlertDispatch } from "../../queues/processors/checks.processor";
import { executeMonitorCheck } from "../../services/checker";
import {
  inferJsonSchema,
  sanitizeBaselineSample,
  validateAndHardenSchema,
} from "../../services/schemaEngine";
import type { safeFetch } from "../../services/ssrfGuard";
import { decryptJson, decryptString } from "../../utils/encryption";
import { AppError } from "../../utils/errors";
import { findOwnedMonitor } from "../../utils/ownership";
import type { SchemaActionBody } from "./schemas.schema";

export interface PublicSchemaVersion {
  id: string;
  monitorId: string;
  version: number;
  schema: unknown;
  baselineSample: unknown;
  isActive: boolean;
  createdAt: Date;
}

export function createSchemasService(
  prisma: PrismaClient,
  env: Env,
  safeFetchFn?: typeof safeFetch,
  enqueueAlert?: (dispatch: PendingAlertDispatch) => Promise<void>,
) {
  async function saveNewActiveVersion(
    monitorId: string,
    schema: Record<string, unknown>,
    baselineSample: unknown,
    resolveOpenSchemaIncident: boolean,
  ): Promise<{ created: PublicSchemaVersion; resolvedIncidentId: string | null }> {
    return prisma.$transaction(async (tx) => {
      const latest = await tx.schemaVersion.findFirst({
        where: { monitorId },
        orderBy: { version: "desc" },
        select: { version: true },
      });

      const nextVersion = (latest?.version ?? 0) + 1;

      await tx.schemaVersion.updateMany({
        where: { monitorId, isActive: true },
        data: { isActive: false },
      });

      const created = await tx.schemaVersion.create({
        data: {
          monitorId,
          version: nextVersion,
          schema: schema as Prisma.InputJsonValue,
          baselineSample:
            baselineSample === null || baselineSample === undefined
              ? undefined
              : (baselineSample as Prisma.InputJsonValue),
          isActive: true,
        },
      });

      let resolvedIncidentId: string | null = null;
      if (resolveOpenSchemaIncident) {
        const openSchemaInc = await tx.incident.findFirst({
          where: {
            monitorId,
            type: "SCHEMA",
            resolvedAt: null,
          },
          select: { id: true },
        });

        if (openSchemaInc) {
          await tx.incident.update({
            where: { id: openSchemaInc.id },
            data: { resolvedAt: new Date() },
          });
          resolvedIncidentId = openSchemaInc.id;
        }

        const [monitor, otherOpenIncident] = await Promise.all([
          tx.monitor.findFirst({
            where: { id: monitorId, deletedAt: null },
            select: { status: true, isPaused: true },
          }),
          tx.incident.findFirst({
            where: { monitorId, resolvedAt: null },
            select: { id: true },
          }),
        ]);

        if (monitor && !monitor.isPaused && monitor.status === "DEGRADED" && !otherOpenIncident) {
          await tx.monitor.update({
            where: { id: monitorId },
            data: { status: "UP" },
          });
        }
      }

      return { created, resolvedIncidentId };
    });
  }

  return {
    async listSchemas(userId: string, monitorId: string): Promise<PublicSchemaVersion[]> {
      const monitor = await findOwnedMonitor(prisma, userId, monitorId);
      const versions = await prisma.schemaVersion.findMany({
        where: { monitorId: monitor.id },
        orderBy: { version: "desc" },
      });
      return versions;
    },

    async executeAction(
      userId: string,
      monitorId: string,
      body: SchemaActionBody,
    ): Promise<PublicSchemaVersion> {
      const monitor = await findOwnedMonitor(prisma, userId, monitorId);

      if (body.action === "capture") {
        const headers = monitor.encryptedHeaders
          ? decryptJson<Record<string, string>>(monitor.encryptedHeaders, env.ENCRYPTION_KEY)
          : undefined;
        const reqBody = monitor.encryptedBody
          ? decryptString(monitor.encryptedBody, env.ENCRYPTION_KEY)
          : undefined;

        const checkRes = await executeMonitorCheck({
          url: monitor.url,
          method: monitor.method,
          headers,
          body: reqBody,
          expectedStatuses: monitor.expectedStatuses,
          timeoutMs: monitor.timeoutMs,
          latencyThresholdMs: monitor.latencyThresholdMs,
          allowPrivateTargets: env.ALLOW_PRIVATE_TARGETS,
          includeRawResponse: true,
          safeFetchFn,
        });

        if (checkRes.errorType === "BLOCKED_TARGET") {
          throw new AppError(400, "BLOCKED_TARGET", checkRes.message);
        }

        if (checkRes.outcome === "DOWN" || !checkRes.rawBodyBytes) {
          throw new AppError(
            400,
            "CAPTURE_FAILED",
            checkRes.message || "Target did not return an expected response",
          );
        }

        const rawText = new TextDecoder("utf-8", { fatal: false }).decode(checkRes.rawBodyBytes).trim();
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText) as unknown;
        } catch {
          throw new AppError(
            400,
            "NON_JSON_RESPONSE",
            "Target response is not valid JSON; cannot infer schema baseline",
          );
        }

        const inferredSchema = inferJsonSchema(parsed);
        const baselineSample = sanitizeBaselineSample(parsed);
        const { created } = await saveNewActiveVersion(
          monitor.id,
          inferredSchema,
          baselineSample,
          false,
        );
        return created;
      }

      if (body.action === "save") {
        const { schema } = validateAndHardenSchema(body.schema);
        const existingActive = await prisma.schemaVersion.findFirst({
          where: { monitorId: monitor.id, isActive: true },
          select: { baselineSample: true },
        });
        const { created } = await saveNewActiveVersion(
          monitor.id,
          schema,
          existingActive?.baselineSample ?? null,
          false,
        );
        return created;
      }

      // action === "accept": promote latest drifted JSON sample into a new active baseline version
      const latestDriftedCheck = await prisma.checkResult.findFirst({
        where: {
          monitorId: monitor.id,
          schemaDrift: true,
        },
        orderBy: { checkedAt: "desc" },
        select: { failureSample: true },
      });

      const sampleObj =
        latestDriftedCheck?.failureSample &&
        typeof latestDriftedCheck.failureSample === "object"
          ? (latestDriftedCheck.failureSample as { bodyPreview?: unknown })
          : null;

      if (!sampleObj || sampleObj.bodyPreview === undefined || typeof sampleObj.bodyPreview === "string") {
        throw new AppError(
          400,
          "NO_DRIFT_TO_ACCEPT",
          "No valid JSON schema drift response sample is available to accept as a baseline",
        );
      }

      const nextSchema = inferJsonSchema(sampleObj.bodyPreview);
      const nextBaselineSample = sanitizeBaselineSample(sampleObj.bodyPreview);
      const { created, resolvedIncidentId } = await saveNewActiveVersion(
        monitor.id,
        nextSchema,
        nextBaselineSample,
        true,
      );

      if (resolvedIncidentId && enqueueAlert) {
        await enqueueAlert({ incidentId: resolvedIncidentId, event: "RESOLVED" });
      }

      return created;
    },
  };
}
