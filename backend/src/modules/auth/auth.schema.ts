import { z } from "zod";

export const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters")
    .max(100, "Full name must be at most 100 characters"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address")
    .max(255, "Email must be at most 255 characters"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
});

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address")
    .max(255),
  password: z.string().min(1, "Password is required").max(128),
});

export const oauthCallbackQuerySchema = z.object({
  code: z.string().min(1, "Authorization code is required").optional(),
  state: z.string().min(1, "OAuth state is required").optional(),
  error: z.string().min(1).optional(),
  error_description: z.string().optional(),
});

export const githubCallbackQuerySchema = oauthCallbackQuerySchema;

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type OAuthCallbackQuery = z.infer<typeof oauthCallbackQuerySchema>;
export type GithubCallbackQuery = OAuthCallbackQuery;
