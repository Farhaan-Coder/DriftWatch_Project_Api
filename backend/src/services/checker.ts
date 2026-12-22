import type { CheckOutcome, HttpMethod } from "@prisma/client";
import { AppError } from "../utils/errors";
import { safeFetch, type SafeFetchOptions } from "./ssrfGuard";

export const MAX_FAILURE_SAMPLE_BYTES = 64 * 1024; // 64 KB

const SENSITIVE_KEY_PATTERN =
  /^(authorization|proxy-authorization|cookie|set-cookie|token|access_token|refresh_token|id_token|password|passwd|secret|client_secret|api_key|apikey|x-api-key|private_key)$/i;

export interface CheckTargetInput {
  url: string;
  method: HttpMethod;
  headers?: Record<string, string>;
  body?: string;
  expectedStatuses: number[];
  timeoutMs: number;
  latencyThresholdMs?: number | null;
  allowPrivateTargets?: boolean;
  safeFetchFn?: typeof safeFetch;
  fetchOptions?: Pick<SafeFetchOptions, "lookup" | "fetchImpl" | "createDispatcher">;
}

export interface FailureSample {
  errorType: string;
  message: string;
  statusCode?: number | null;
  contentType?: string | null;
  bodyPreview?: string | unknown;
  truncated?: boolean;
}

export interface CheckExecutionResult {
  checkedAt: Date;
  outcome: CheckOutcome;
  statusCode: number | null;
  latencyMs: number;
  errorType: string | null;
  responseBytes: number | null;
  failureSample: FailureSample | null;
  message: string;
}

function redactObject(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => redactObject(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactObject(entry, depth + 1);
      }
    }
    return out;
  }
  if (typeof value === "string") {
    return value.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]");
  }
  return value;
}

function buildFailureSample(
  errorType: string,
  message: string,
  statusCode: number | null,
  contentType: string | null,
  bodyBytes?: Uint8Array,
): FailureSample {
  const sample: FailureSample = {
    errorType,
    message,
    statusCode,
    contentType,
  };

  if (!bodyBytes || bodyBytes.byteLength === 0) {
    return sample;
  }

  const maxPreviewBytes = Math.min(bodyBytes.byteLength, 48 * 1024);
  const rawText = new TextDecoder("utf-8", { fatal: false }).decode(
    bodyBytes.subarray(0, maxPreviewBytes),
  );
  const wasTruncated = bodyBytes.byteLength > maxPreviewBytes;

  if (!wasTruncated && contentType?.toLowerCase().includes("json")) {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      const redacted = redactObject(parsed);
      const serialized = JSON.stringify(redacted);
      if (Buffer.byteLength(serialized, "utf8") <= MAX_FAILURE_SAMPLE_BYTES - 1024) {
        sample.bodyPreview = redacted;
        sample.truncated = false;
        return sample;
      }
    } catch {
      // Fall back to text preview when invalid JSON.
    }
  }

  const redactedText = rawText.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]");
  const capped = Buffer.from(redactedText, "utf8")
    .subarray(0, MAX_FAILURE_SAMPLE_BYTES - 1024)
    .toString("utf8");
  sample.bodyPreview = capped;
  sample.truncated = wasTruncated || capped.length < redactedText.length;

  return sample;
}

function classifyFetchError(err: unknown): { errorType: string; message: string; isBlocked: boolean } {
  if (err instanceof AppError && err.code === "BLOCKED_TARGET") {
    return { errorType: "BLOCKED_TARGET", message: err.message, isBlocked: true };
  }

  if (err instanceof Error) {
    if (err.message === "RESPONSE_TOO_LARGE") {
      return {
        errorType: "RESPONSE_TOO_LARGE",
        message: "Response exceeded 1 MB size limit",
        isBlocked: false,
      };
    }
    if (err.message === "TOO_MANY_REDIRECTS") {
      return {
        errorType: "TOO_MANY_REDIRECTS",
        message: "Exceeded maximum of 3 redirects",
        isBlocked: false,
      };
    }
    if (err.message === "REDIRECT_WITHOUT_LOCATION") {
      return {
        errorType: "INVALID_REDIRECT",
        message: "Redirect response missing Location header",
        isBlocked: false,
      };
    }
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return {
        errorType: "TIMEOUT",
        message: "Request timed out",
        isBlocked: false,
      };
    }
    return {
      errorType: "NETWORK_ERROR",
      message: err.message || "Network request failed",
      isBlocked: false,
    };
  }

  return { errorType: "NETWORK_ERROR", message: "Network request failed", isBlocked: false };
}

/**
 * Runs a single HTTP check against a target using ssrfGuard and classifies
 * outcome as UP, DEGRADED, or DOWN.
 */
export async function executeMonitorCheck(
  input: CheckTargetInput,
): Promise<CheckExecutionResult> {
  const checkedAt = new Date();
  const start = performance.now();
  const fetchFn = input.safeFetchFn ?? safeFetch;

  const requestHeaders: Record<string, string> = {
    "User-Agent": "DriftWatch-Probe/1.0",
    ...(input.headers ?? {}),
  };

  if (input.method === "POST" && input.body && !requestHeaders["Content-Type"] && !requestHeaders["content-type"]) {
    requestHeaders["Content-Type"] = "application/json";
  }

  try {
    const res = await fetchFn(input.url, {
      method: input.method,
      headers: requestHeaders,
      body: input.method === "POST" ? input.body : undefined,
      timeoutMs: input.timeoutMs,
      allowPrivateTargets: input.allowPrivateTargets ?? false,
      ...input.fetchOptions,
    });

    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    const contentType = res.headers.get("content-type");
    const statusOk = input.expectedStatuses.includes(res.statusCode);

    if (!statusOk) {
      const message = `Unexpected HTTP ${res.statusCode} (expected ${input.expectedStatuses.join(", ")})`;
      return {
        checkedAt,
        outcome: "DOWN",
        statusCode: res.statusCode,
        latencyMs,
        errorType: "UNEXPECTED_STATUS",
        responseBytes: res.byteLength,
        failureSample: buildFailureSample(
          "UNEXPECTED_STATUS",
          message,
          res.statusCode,
          contentType,
          res.bodyBytes,
        ),
        message,
      };
    }

    if (input.latencyThresholdMs && latencyMs > input.latencyThresholdMs) {
      const message = `HTTP ${res.statusCode} in ${latencyMs} ms exceeded ${input.latencyThresholdMs} ms threshold`;
      return {
        checkedAt,
        outcome: "DEGRADED",
        statusCode: res.statusCode,
        latencyMs,
        errorType: "HIGH_LATENCY",
        responseBytes: res.byteLength,
        failureSample: buildFailureSample(
          "HIGH_LATENCY",
          message,
          res.statusCode,
          contentType,
          res.bodyBytes,
        ),
        message,
      };
    }

    return {
      checkedAt,
      outcome: "UP",
      statusCode: res.statusCode,
      latencyMs,
      errorType: null,
      responseBytes: res.byteLength,
      failureSample: null,
      message: `${input.method} ${input.url} returned HTTP ${res.statusCode} in ${latencyMs} ms`,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    const classified = classifyFetchError(err);

    return {
      checkedAt,
      outcome: "DOWN",
      statusCode: null,
      latencyMs,
      errorType: classified.errorType,
      responseBytes: null,
      failureSample: buildFailureSample(classified.errorType, classified.message, null, null),
      message: classified.message,
    };
  }
}
