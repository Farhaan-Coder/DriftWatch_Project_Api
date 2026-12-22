import { clearAccessToken, getAccessToken, setAccessToken } from "../auth/tokenStore";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  githubConnected: boolean;
  googleConnected: boolean;
  createdAt: string;
}

export interface RefreshResponseData {
  accessToken: string;
  user: AuthUser;
}

interface ApiErrorBody {
  success?: false;
  error?: {
    code?: string;
    message?: string;
    fields?: Record<string, string[]>;
  };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string[]>;

  constructor(
    status: number,
    code: string,
    message: string,
    fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

let refreshInFlight: Promise<RefreshResponseData | null> | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export async function refreshAccessToken(): Promise<RefreshResponseData | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const res = await fetch("/api/v1/auth/refresh", {
        method: "POST",
        credentials: "include",
      });

      if (!res.ok) {
        clearAccessToken();
        return null;
      }

      const json = (await res.json()) as { success?: boolean; data?: RefreshResponseData };
      if (!json?.data?.accessToken || !json.data.user) {
        clearAccessToken();
        return null;
      }

      setAccessToken(json.data.accessToken);
      return json.data;
    } catch {
      clearAccessToken();
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ApiResponseWithMeta<T> {
  data: T;
  pagination?: PaginationMeta;
}

export interface ApiFetchOptions extends RequestInit {
  skipAuthRefresh?: boolean;
}

async function parseError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
  const code = body?.error?.code || "INTERNAL_ERROR";
  const fields = body?.error?.fields;
  let message = body?.error?.message || `Request failed (${res.status})`;

  if (fields && Object.keys(fields).length > 0) {
    const firstFieldErrors = Object.values(fields).flat();
    if (firstFieldErrors[0]) {
      message = firstFieldErrors[0];
    }
  }

  return new ApiError(res.status, code, message, fields);
}

export async function apiFetchWithMeta<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<ApiResponseWithMeta<T>> {
  const { skipAuthRefresh = false, headers: customHeaders, ...rest } = options;

  const buildHeaders = (): Headers => {
    const headers = new Headers(customHeaders);
    const token = getAccessToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    if (rest.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return headers;
  };

  let res: Response;
  try {
    res = await fetch(path, {
      ...rest,
      headers: buildHeaders(),
      credentials: "include",
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "Unable to reach the server. Please try again.");
  }

  if (res.status === 401 && !skipAuthRefresh) {
    const errorPeek = (await res.clone().json().catch(() => null)) as ApiErrorBody | null;
    const code = errorPeek?.error?.code;

    if (code === "TOKEN_EXPIRED" || code === "UNAUTHORIZED") {
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        const retryRes = await fetch(path, {
          ...rest,
          headers: buildHeaders(),
          credentials: "include",
        });
        if (!retryRes.ok) {
          throw await parseError(retryRes);
        }
        return (await retryRes.json()) as ApiResponseWithMeta<T>;
      }

      unauthorizedHandler?.();
    }
  }

  if (!res.ok) {
    throw await parseError(res);
  }

  return (await res.json()) as ApiResponseWithMeta<T>;
}

export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const json = await apiFetchWithMeta<T>(path, options);
  return json.data;
}
