export type ErrorCode =
  | "VALIDATION_ERROR"
  | "INVALID_REQUEST"
  | "BLOCKED_TARGET"
  | "UNSAFE_SCHEMA"
  | "INVALID_SCHEMA"
  | "CAPTURE_FAILED"
  | "NON_JSON_RESPONSE"
  | "NO_DRIFT_TO_ACCEPT"
  | "CONFIRM_TEXT_MISMATCH"
  | "UNAUTHORIZED"
  | "TOKEN_EXPIRED"
  | "TOKEN_INVALID"
  | "REFRESH_TOKEN_INVALID"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMIT_EXCEEDED"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly fields?: Record<string, string[]>;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.fields = fields;
  }
}
