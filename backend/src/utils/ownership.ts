import type { PrismaClient } from "@prisma/client";
import { AppError } from "./errors";

/**
 * Ensures a resource record exists; returns 404 for both missing and cross-user records.
 */
export function assertOwned<T>(record: T | null | undefined, resourceName = "Resource"): T {
  if (!record) {
    throw new AppError(404, "NOT_FOUND", `${resourceName} not found`);
  }
  return record;
}

/**
 * Loads an active (non-deleted) monitor scoped strictly by userId.
 */
export async function findOwnedMonitor(
  prisma: PrismaClient,
  userId: string,
  monitorId: string,
) {
  const monitor = await prisma.monitor.findFirst({
    where: {
      id: monitorId,
      userId,
      deletedAt: null,
    },
  });

  return assertOwned(monitor, "Monitor");
}
