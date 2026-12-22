import "dotenv/config";
import { z } from "zod";

const optionalNonEmptyString = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().min(1).optional(),
);

const optionalUrl = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().url().optional(),
);

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),

  DATABASE_URL: z.string().url("DATABASE_URL must be a valid PostgreSQL connection URL"),
  REDIS_URL: z.string().url("REDIS_URL must be a valid Redis connection URL"),

  JWT_ACCESS_SECRET: z
    .string()
    .min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32, "JWT_REFRESH_SECRET must be at least 32 characters"),
  ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "ENCRYPTION_KEY must be a 64-character hex string (32 bytes)"),

  CLIENT_URL: z.string().url().default("http://localhost:3000"),
  CORS_ORIGINS: z.string().min(1).default("http://localhost:3000"),

  SMTP_HOST: z.string().min(1).default("localhost"),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_USER: optionalNonEmptyString,
  SMTP_PASS: optionalNonEmptyString,
  EMAIL_FROM: z.string().email().default("alerts@driftwatch.local"),

  GITHUB_CLIENT_ID: optionalNonEmptyString,
  GITHUB_CLIENT_SECRET: optionalNonEmptyString,
  GITHUB_CALLBACK_URL: optionalUrl,

  GOOGLE_CLIENT_ID: optionalNonEmptyString,
  GOOGLE_CLIENT_SECRET: optionalNonEmptyString,
  GOOGLE_CALLBACK_URL: optionalUrl,

  ALLOW_PRIVATE_TARGETS: z.preprocess((val) => {
    if (val === undefined || val === "") return false;
    if (val === true || val === "true") return true;
    if (val === false || val === "false") return false;
    return val;
  }, z.boolean()),

  SENTRY_DSN: optionalUrl,
}).superRefine((data, ctx) => {
  if (data.NODE_ENV === "production" && data.ALLOW_PRIVATE_TARGETS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["ALLOW_PRIVATE_TARGETS"],
      message: "ALLOW_PRIVATE_TARGETS must be false when NODE_ENV=production",
    });
  }
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(raw: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const fields = result.error.flatten().fieldErrors;
    throw new Error(`Invalid backend environment configuration: ${JSON.stringify(fields)}`);
  }
  return result.data;
}

export function isGithubOAuthEnabled(config: Env): boolean {
  return Boolean(
    config.GITHUB_CLIENT_ID && config.GITHUB_CLIENT_SECRET && config.GITHUB_CALLBACK_URL,
  );
}

export function isGoogleOAuthEnabled(config: Env): boolean {
  return Boolean(
    config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET && config.GOOGLE_CALLBACK_URL,
  );
}

export function getCorsOrigins(config: Env): string[] {
  return config.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}
