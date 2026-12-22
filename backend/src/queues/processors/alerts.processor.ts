import type { AlertEvent, PrismaClient } from "@prisma/client";
import type { Env } from "../../config/env";
import { buildIncidentAlertEmail, type EmailSender } from "../../services/email";
import { safeFetch } from "../../services/ssrfGuard";
import { decryptString } from "../../utils/encryption";
import { signWebhookPayload } from "../../utils/webhookSignature";

export interface AlertJobData {
  incidentId: string;
  event: AlertEvent;
}

export interface AlertProcessorDeps {
  prisma: PrismaClient;
  env: Env;
  emailSender: EmailSender;
  safeFetchFn?: typeof safeFetch;
}

export interface AlertAttemptContext {
  attemptNumber: number;
  maxAttempts: number;
}

/**
 * Delivers an OPENED or RESOLVED incident alert to all eligible channels
 * owned by the monitor's user:
 * - Email channels MUST have verifiedAt !== null
 * - Webhook channels are validated via ssrfGuard and signed with HMAC-SHA256
 * - Each channel delivery is tracked in AlertDelivery; already-SENT deliveries are skipped
 *   so BullMQ retries never duplicate alerts to channels that already succeeded.
 */
export async function processAlertJob(
  deps: AlertProcessorDeps,
  data: AlertJobData,
  ctx: AlertAttemptContext = { attemptNumber: 1, maxAttempts: 6 },
): Promise<{ sent: number; failed: number; skippedUnverified: number }> {
  const incident = await deps.prisma.incident.findUnique({
    where: { id: data.incidentId },
    include: {
      monitor: {
        select: {
          id: true,
          userId: true,
          name: true,
          url: true,
        },
      },
    },
  });

  if (!incident) {
    return { sent: 0, failed: 0, skippedUnverified: 0 };
  }

  const channels = await deps.prisma.alertChannel.findMany({
    where: { userId: incident.monitor.userId },
    orderBy: { createdAt: "asc" },
  });

  const fetchFn = deps.safeFetchFn ?? safeFetch;
  const detailsObj =
    incident.details && typeof incident.details === "object"
      ? (incident.details as Record<string, unknown>)
      : {};
  const summary =
    typeof detailsObj.message === "string"
      ? detailsObj.message
      : `${incident.type} incident ${data.event.toLowerCase()}`;
  const occurredAt =
    data.event === "RESOLVED" ? (incident.resolvedAt ?? new Date()) : incident.startedAt;

  let sent = 0;
  let failed = 0;
  let skippedUnverified = 0;
  let firstError: Error | null = null;

  for (const channel of channels) {
    // Email alerts may only go to verified addresses (PRD §7).
    if (channel.type === "EMAIL" && !channel.verifiedAt) {
      skippedUnverified++;
      continue;
    }

    const existingDelivery = await deps.prisma.alertDelivery.findFirst({
      where: {
        incidentId: incident.id,
        channelId: channel.id,
        event: data.event,
      },
    });

    if (existingDelivery?.status === "SENT") {
      continue;
    }

    const delivery =
      existingDelivery ??
      (await deps.prisma.alertDelivery.create({
        data: {
          incidentId: incident.id,
          channelId: channel.id,
          event: data.event,
          status: "PENDING",
          attempts: 0,
        },
      }));

    const nextAttempts = delivery.attempts + 1;

    try {
      const target = decryptString(channel.encryptedTarget, deps.env.ENCRYPTION_KEY);

      if (channel.type === "EMAIL") {
        const message = buildIncidentAlertEmail({
          to: target,
          monitorName: incident.monitor.name,
          monitorUrl: incident.monitor.url,
          incidentType: incident.type,
          event: data.event,
          summary,
          occurredAt,
        });
        await deps.emailSender.sendEmail(message);
      } else {
        const payload = JSON.stringify({
          event: data.event,
          incident: {
            id: incident.id,
            type: incident.type,
            startedAt: incident.startedAt.toISOString(),
            resolvedAt: incident.resolvedAt ? incident.resolvedAt.toISOString() : null,
            details: incident.details,
          },
          monitor: {
            id: incident.monitor.id,
            name: incident.monitor.name,
            url: incident.monitor.url,
          },
          sentAt: new Date().toISOString(),
        });

        const secret = channel.encryptedSecret
          ? decryptString(channel.encryptedSecret, deps.env.ENCRYPTION_KEY)
          : "";
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          "User-Agent": "DriftWatch-Webhook/1.0",
          "X-DriftWatch-Event": data.event,
        };

        if (secret) {
          const signed = signWebhookPayload(payload, secret);
          headers["X-DriftWatch-Timestamp"] = String(signed.timestamp);
          headers["X-DriftWatch-Signature"] = signed.headerValue;
        }

        const res = await fetchFn(target, {
          method: "POST",
          headers,
          body: payload,
          timeoutMs: 10_000,
          allowPrivateTargets: deps.env.ALLOW_PRIVATE_TARGETS,
        });

        if (res.statusCode < 200 || res.statusCode >= 300) {
          throw new Error(`Webhook returned HTTP ${res.statusCode}`);
        }
      }

      await deps.prisma.alertDelivery.update({
        where: { id: delivery.id },
        data: {
          status: "SENT",
          attempts: nextAttempts,
          lastError: null,
        },
      });
      sent++;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "Alert delivery failed";
      const isFinalAttempt = ctx.attemptNumber >= ctx.maxAttempts;

      await deps.prisma.alertDelivery.update({
        where: { id: delivery.id },
        data: {
          status: isFinalAttempt ? "FAILED" : "PENDING",
          attempts: nextAttempts,
          lastError: errorMessage.slice(0, 500),
        },
      });

      failed++;
      if (!firstError) {
        firstError = err instanceof Error ? err : new Error(errorMessage);
      }
    }
  }

  if (failed > 0 && firstError) {
    throw firstError;
  }

  return { sent, failed, skippedUnverified };
}
