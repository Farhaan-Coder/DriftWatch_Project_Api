import { z } from "zod";

export const createAlertChannelSchema = z
  .object({
    type: z.enum(["EMAIL", "WEBHOOK"]),
    target: z.string().trim().min(1, "Target is required").max(2048),
    secret: z
      .string()
      .min(16, "Webhook secret must be at least 16 characters")
      .max(256, "Webhook secret must be at most 256 characters")
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === "EMAIL") {
      const emailCheck = z.string().email().safeParse(data.target.toLowerCase());
      if (!emailCheck.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["target"],
          message: "Please enter a valid email address",
        });
      }
    } else if (data.type === "WEBHOOK") {
      const urlCheck = z.string().url().safeParse(data.target);
      if (!urlCheck.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["target"],
          message: "Please enter a valid webhook URL",
        });
      }
    }
  });

export const alertChannelIdParamSchema = z.object({
  id: z.string().trim().min(1, "Alert channel ID is required"),
});

export const verifyChannelQuerySchema = z.object({
  token: z.string().min(1, "Verification token is required"),
});

export const verifyChannelBodySchema = z.object({
  token: z.string().min(1, "Verification token is required"),
});

export type CreateAlertChannelInput = z.infer<typeof createAlertChannelSchema>;
export type AlertChannelIdParam = z.infer<typeof alertChannelIdParamSchema>;
export type VerifyChannelQuery = z.infer<typeof verifyChannelQuerySchema>;
export type VerifyChannelBody = z.infer<typeof verifyChannelBodySchema>;
