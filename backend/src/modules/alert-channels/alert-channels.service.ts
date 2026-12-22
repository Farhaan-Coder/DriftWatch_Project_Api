import crypto from "node:crypto";
import type { AlertChannel, PrismaClient } from "@prisma/client";
import type { Env } from "../../config/env";
import { buildVerificationEmail, type EmailSender } from "../../services/email";
import { validateTargetUrl } from "../../services/ssrfGuard";
import { decryptString, encryptString } from "../../utils/encryption";
import { AppError } from "../../utils/errors";
import { assertOwned } from "../../utils/ownership";
import { constantTimeEqual } from "../../utils/tokenCompare";
import type { CreateAlertChannelInput } from "./alert-channels.schema";

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ALERT_CHANNELS_PER_USER = 20;

export interface PublicAlertChannel {
  id: string;
  type: AlertChannel["type"];
  target: string;
  verified: boolean;
  verifiedAt: Date | null;
  hasSecret: boolean;
  lastDeliveryStatus: string | null;
  lastDeliveryAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function maskEmailTarget(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

function maskWebhookTarget(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.protocol}//${u.host}/••••`;
  } catch {
    return "https://••••";
  }
}

function maskTarget(type: AlertChannel["type"], encryptedTarget: string, encryptionKey: string): string {
  try {
    const plaintext = decryptString(encryptedTarget, encryptionKey);
    return type === "EMAIL" ? maskEmailTarget(plaintext) : maskWebhookTarget(plaintext);
  } catch {
    return "••••";
  }
}

function signVerificationToken(payload: { channelId: string; userId: string; exp: number }, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body, "utf8").digest("base64url");
  return `${body}.${sig}`;
}

function verifyVerificationToken(
  token: string,
  secret: string,
): { channelId: string; userId: string; exp: number } {
  const parts = token.split(".");
  if (parts.length !== 2) {
    throw new AppError(400, "INVALID_REQUEST", "Invalid verification token");
  }

  const [body, sig] = parts;
  const expectedSig = crypto.createHmac("sha256", secret).update(body, "utf8").digest("base64url");
  if (!constantTimeEqual(sig, expectedSig)) {
    throw new AppError(400, "INVALID_REQUEST", "Invalid verification token");
  }

  let parsed: { channelId?: string; userId?: string; exp?: number };
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      channelId?: string;
      userId?: string;
      exp?: number;
    };
  } catch {
    throw new AppError(400, "INVALID_REQUEST", "Invalid verification token");
  }

  if (!parsed.channelId || !parsed.userId || !parsed.exp || Date.now() > parsed.exp) {
    throw new AppError(400, "INVALID_REQUEST", "Verification token has expired");
  }

  return { channelId: parsed.channelId, userId: parsed.userId, exp: parsed.exp };
}

function toPublicChannel(
  channel: AlertChannel,
  encryptionKey: string,
  lastDelivery?: { status: string; createdAt: Date } | null,
): PublicAlertChannel {
  return {
    id: channel.id,
    type: channel.type,
    target: maskTarget(channel.type, channel.encryptedTarget, encryptionKey),
    verified: Boolean(channel.verifiedAt),
    verifiedAt: channel.verifiedAt,
    hasSecret: Boolean(channel.encryptedSecret),
    lastDeliveryStatus: lastDelivery?.status ?? null,
    lastDeliveryAt: lastDelivery?.createdAt ?? null,
    createdAt: channel.createdAt,
    updatedAt: channel.updatedAt,
  };
}

export function createAlertChannelsService(
  prisma: PrismaClient,
  env: Env,
  emailSender: EmailSender,
) {
  function buildVerifyUrl(channelId: string, userId: string): string {
    const token = signVerificationToken(
      { channelId, userId, exp: Date.now() + VERIFICATION_TTL_MS },
      env.JWT_ACCESS_SECRET,
    );
    return `${env.CLIENT_URL}/api/v1/alert-channels/verify?token=${encodeURIComponent(token)}`;
  }

  return {
    createVerificationTokenForChannel(channelId: string, userId: string): string {
      return signVerificationToken(
        { channelId, userId, exp: Date.now() + VERIFICATION_TTL_MS },
        env.JWT_ACCESS_SECRET,
      );
    },

    async listChannels(userId: string): Promise<PublicAlertChannel[]> {
      const channels = await prisma.alertChannel.findMany({
        where: { userId },
        include: {
          deliveries: {
            select: { status: true, createdAt: true },
            orderBy: { createdAt: "desc" },
            take: 1,
          },
        },
        orderBy: { createdAt: "desc" },
      });

      return channels.map((ch) =>
        toPublicChannel(ch, env.ENCRYPTION_KEY, ch.deliveries[0] ?? null),
      );
    },

    async createChannel(userId: string, input: CreateAlertChannelInput) {
      const count = await prisma.alertChannel.count({ where: { userId } });
      if (count >= MAX_ALERT_CHANNELS_PER_USER) {
        throw new AppError(
          403,
          "FORBIDDEN",
          `Maximum of ${MAX_ALERT_CHANNELS_PER_USER} alert channels per user reached`,
        );
      }

      if (input.type === "WEBHOOK") {
        validateTargetUrl(input.target, env.ALLOW_PRIVATE_TARGETS);
        const rawSecret = input.secret ?? crypto.randomBytes(32).toString("hex");
        const created = await prisma.alertChannel.create({
          data: {
            userId,
            type: "WEBHOOK",
            encryptedTarget: encryptString(input.target, env.ENCRYPTION_KEY),
            encryptedSecret: encryptString(rawSecret, env.ENCRYPTION_KEY),
            verifiedAt: new Date(),
          },
        });

        return {
          ...toPublicChannel(created, env.ENCRYPTION_KEY),
          // Returned once on creation so user can verify HMAC-SHA256 webhook signatures.
          signingSecret: rawSecret,
        };
      }

      const normalizedEmail = input.target.trim().toLowerCase();
      const created = await prisma.alertChannel.create({
        data: {
          userId,
          type: "EMAIL",
          encryptedTarget: encryptString(normalizedEmail, env.ENCRYPTION_KEY),
          encryptedSecret: null,
          verifiedAt: null,
        },
      });

      const verifyUrl = buildVerifyUrl(created.id, userId);
      await emailSender.sendEmail(buildVerificationEmail({ to: normalizedEmail, verifyUrl }));

      return toPublicChannel(created, env.ENCRYPTION_KEY);
    },

    async deleteChannel(userId: string, channelId: string): Promise<{ id: string; deleted: true }> {
      const existing = await prisma.alertChannel.findFirst({
        where: { id: channelId, userId },
      });
      const owned = assertOwned(existing, "Alert channel");
      await prisma.alertChannel.delete({ where: { id: owned.id } });
      return { id: owned.id, deleted: true };
    },

    async verifyChannelToken(token: string, expectedChannelId?: string, expectedUserId?: string) {
      const claims = verifyVerificationToken(token, env.JWT_ACCESS_SECRET);
      if (expectedChannelId && claims.channelId !== expectedChannelId) {
        throw new AppError(400, "INVALID_REQUEST", "Verification token does not match channel");
      }
      if (expectedUserId && claims.userId !== expectedUserId) {
        throw new AppError(404, "NOT_FOUND", "Alert channel not found");
      }

      const channel = await prisma.alertChannel.findFirst({
        where: { id: claims.channelId, userId: claims.userId },
      });
      const owned = assertOwned(channel, "Alert channel");

      const updated =
        owned.verifiedAt !== null
          ? owned
          : await prisma.alertChannel.update({
              where: { id: owned.id },
              data: { verifiedAt: new Date() },
            });

      return toPublicChannel(updated, env.ENCRYPTION_KEY);
    },

    async resendVerification(userId: string, channelId: string): Promise<{ sent: boolean }> {
      const existing = await prisma.alertChannel.findFirst({
        where: { id: channelId, userId },
      });
      const owned = assertOwned(existing, "Alert channel");

      if (owned.type !== "EMAIL") {
        throw new AppError(400, "INVALID_REQUEST", "Only email channels require verification");
      }
      if (owned.verifiedAt !== null) {
        return { sent: false };
      }

      const email = decryptString(owned.encryptedTarget, env.ENCRYPTION_KEY);
      const verifyUrl = buildVerifyUrl(owned.id, userId);
      await emailSender.sendEmail(buildVerificationEmail({ to: email, verifyUrl }));
      return { sent: true };
    },
  };
}
