import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../utils/errors";

export function createUsersService(prisma: PrismaClient) {
  return {
    async getProfile(userId: string) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          githubId: true,
          googleId: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      if (!user) {
        throw new AppError(404, "NOT_FOUND", "User not found");
      }

      return {
        id: user.id,
        name: user.name,
        email: user.email,
        githubConnected: Boolean(user.githubId),
        googleConnected: Boolean(user.googleId),
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      };
    },

    async deleteAccount(userId: string, confirmText: string): Promise<void> {
      if (confirmText !== "DELETE") {
        throw new AppError(
          400,
          "CONFIRM_TEXT_MISMATCH",
          'Please type "DELETE" to confirm account deletion',
        );
      }

      const existing = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      if (!existing) {
        throw new AppError(404, "NOT_FOUND", "User not found");
      }

      await prisma.user.delete({ where: { id: userId } });
    },

    async exportUserData(userId: string) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          githubId: true,
          googleId: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      if (!user) {
        throw new AppError(404, "NOT_FOUND", "User not found");
      }

      const [monitors, incidents, alertChannels, sessions] = await Promise.all([
        prisma.monitor.findMany({
          where: { userId, deletedAt: null },
          select: {
            id: true,
            name: true,
            url: true,
            method: true,
            expectedStatuses: true,
            intervalSeconds: true,
            timeoutMs: true,
            latencyThresholdMs: true,
            failureThreshold: true,
            status: true,
            isPaused: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { createdAt: "desc" },
        }),
        prisma.incident.findMany({
          where: { monitor: { userId } },
          select: {
            id: true,
            monitorId: true,
            type: true,
            startedAt: true,
            acknowledgedAt: true,
            resolvedAt: true,
            details: true,
          },
          orderBy: { startedAt: "desc" },
        }),
        prisma.alertChannel.findMany({
          where: { userId },
          select: {
            id: true,
            type: true,
            verifiedAt: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: { createdAt: "desc" },
        }),
        prisma.session.findMany({
          where: { userId },
          select: {
            id: true,
            userAgent: true,
            createdAt: true,
            expiresAt: true,
            revokedAt: true,
          },
          orderBy: { createdAt: "desc" },
        }),
      ]);

      return {
        exportedAt: new Date().toISOString(),
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          githubConnected: Boolean(user.githubId),
          googleConnected: Boolean(user.googleId),
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
        monitors,
        incidents,
        alertChannels,
        sessions,
      };
    },

    async listSessions(userId: string, currentSessionId: string) {
      const now = new Date();
      const sessions = await prisma.session.findMany({
        where: {
          userId,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        select: {
          id: true,
          userAgent: true,
          createdAt: true,
          expiresAt: true,
        },
        orderBy: { createdAt: "desc" },
      });

      return sessions.map((session) => ({
        id: session.id,
        userAgent: session.userAgent ?? "Unknown device",
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
        current: session.id === currentSessionId,
      }));
    },

    async revokeAllSessions(
      userId: string,
      currentSessionId: string,
      keepCurrent: boolean,
    ): Promise<{ revokedCount: number; clearedCurrent: boolean }> {
      const result = await prisma.session.updateMany({
        where: {
          userId,
          revokedAt: null,
          ...(keepCurrent ? { id: { not: currentSessionId } } : {}),
        },
        data: { revokedAt: new Date() },
      });

      return {
        revokedCount: result.count,
        clearedCurrent: !keepCurrent,
      };
    },

    async revokeSessionById(
      userId: string,
      sessionId: string,
      currentSessionId: string,
    ): Promise<{ id: string; revoked: true; clearedCurrent: boolean }> {
      const session = await prisma.session.findFirst({
        where: {
          id: sessionId,
          userId,
        },
        select: { id: true, revokedAt: true },
      });

      if (!session) {
        throw new AppError(404, "NOT_FOUND", "Session not found");
      }

      if (!session.revokedAt) {
        await prisma.session.update({
          where: { id: session.id },
          data: { revokedAt: new Date() },
        });
      }

      return {
        id: session.id,
        revoked: true,
        clearedCurrent: session.id === currentSessionId,
      };
    },
  };
}
