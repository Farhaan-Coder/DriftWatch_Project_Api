export type LogLevel = "info" | "warn" | "error";

const SENSITIVE_KEY_PATTERN =
  /^(authorization|proxy-authorization|cookie|set-cookie|token|access_?token|refresh_?token|id_?token|password|passwd|secret|client_?secret|api_?key|apikey|x-api-key|private_?key|credentials?|signingsecret|encryptedheaders|encryptedbody|rawresponse|bodypreview|failuresample|baselinesample|headers|body|data)$/i;

export function redactLogValue(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactLogValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactLogValue(entry, depth + 1);
      }
    }
    return out;
  }
  if (typeof value === "string") {
    return value
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
      .replace(/([?&](?:token|code|state|access_token|refresh_token)=)[^&\s]+/gi, "$1[REDACTED]");
  }
  return value;
}

export function formatLogEntry(
  level: LogLevel,
  service: string,
  message: string,
  meta?: Record<string, unknown>,
): string {
  const safeMeta =
    meta && Object.keys(meta).length > 0
      ? (redactLogValue(meta) as Record<string, unknown>)
      : undefined;

  return JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    service,
    message: redactLogValue(message),
    ...(safeMeta ? { meta: safeMeta } : {}),
  });
}

export function logInfo(service: string, message: string, meta?: Record<string, unknown>): void {
  process.stdout.write(`${formatLogEntry("info", service, message, meta)}\n`);
}

export function logWarn(service: string, message: string, meta?: Record<string, unknown>): void {
  process.stderr.write(`${formatLogEntry("warn", service, message, meta)}\n`);
}

export function logError(service: string, message: string, meta?: Record<string, unknown>): void {
  process.stderr.write(`${formatLogEntry("error", service, message, meta)}\n`);
}
