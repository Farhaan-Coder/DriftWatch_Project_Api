import { z } from "zod";

const serverEnvSchema = z.object({
  API_INTERNAL_URL: z.string().url().default("http://localhost:4000"),
});

const clientEnvSchema = z.object({
  NEXT_PUBLIC_APP_NAME: z.string().min(1).default("DriftWatch"),
});

export function validateServerEnv(raw: Record<string, string | undefined> = process.env) {
  const parsed = serverEnvSchema.safeParse({
    API_INTERNAL_URL: raw.API_INTERNAL_URL || undefined,
  });

  if (!parsed.success) {
    throw new Error(
      `Invalid frontend server environment: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`,
    );
  }

  return parsed.data;
}

export function getClientEnv(raw: Record<string, string | undefined> = process.env) {
  const parsed = clientEnvSchema.safeParse({
    NEXT_PUBLIC_APP_NAME: raw.NEXT_PUBLIC_APP_NAME || undefined,
  });

  if (!parsed.success) {
    throw new Error(
      `Invalid frontend client environment: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`,
    );
  }

  return parsed.data;
}
