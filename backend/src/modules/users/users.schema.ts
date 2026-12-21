import { z } from "zod";

export const deleteAccountSchema = z.object({
  confirmText: z.string().min(1, "Confirmation text is required"),
});

export const sessionIdParamSchema = z.object({
  id: z.string().min(1, "Session ID is required"),
});

export const revokeAllSessionsQuerySchema = z.object({
  keepCurrent: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
export type SessionIdParam = z.infer<typeof sessionIdParamSchema>;
export type RevokeAllSessionsQuery = z.infer<typeof revokeAllSessionsQuerySchema>;
