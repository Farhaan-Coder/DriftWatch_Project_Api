"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/auth/AuthProvider";
import { apiFetch, apiFetchWithMeta, ApiError, type PaginationMeta } from "@/lib/api";
import type {
  ActiveSession,
  AlertChannel,
  CheckRecord,
  HttpMethod,
  Incident,
  LatencySeriesPoint,
  Monitor,
  MonitorFormInput,
  MonitorStatus,
  SessionUser,
  ThemeMode,
  ToastNotice,
} from "./types";

const THEME_KEY = "driftwatch_theme";
const MASK_SENTINEL = "••••••••";

interface BackendMonitor {
  id: string;
  name: string;
  url: string;
  method: HttpMethod;
  headers: Record<string, string>;
  body: string | null;
  hasBody: boolean;
  expectedStatuses: number[];
  intervalSeconds: number;
  timeoutMs: number;
  latencyThresholdMs: number | null;
  failureThreshold: number;
  status: "PENDING" | "UP" | "DEGRADED" | "DOWN" | "PAUSED";
  isPaused: boolean;
  lastCheckedAt: string | null;
  lastLatencyMs: number | null;
  uptime24h: number | null;
  createdAt: string;
  updatedAt: string;
}

interface BackendCheckResult {
  id: string;
  monitorId: string;
  checkedAt: string;
  outcome: "UP" | "DEGRADED" | "DOWN";
  statusCode: number | null;
  latencyMs: number;
  errorType: string | null;
  responseBytes: number | null;
  schemaVersionId: string | null;
}

interface BackendTestCheckResult {
  checkedAt: string;
  outcome: "UP" | "DEGRADED" | "DOWN";
  statusCode: number | null;
  latencyMs: number;
  errorType: string | null;
  responseBytes: number | null;
  message: string;
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return "Never";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 5) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function toCheckRecord(item: BackendCheckResult): CheckRecord {
  const timestampUtc = new Date(item.checkedAt).toISOString().slice(11, 19);
  const status: MonitorStatus =
    item.outcome === "UP" ? "up" : item.outcome === "DEGRADED" ? "degraded" : "down";
  const message = item.errorType
    ? `${item.errorType}${item.statusCode ? ` (HTTP ${item.statusCode})` : ""}`
    : `HTTP ${item.statusCode ?? "—"}`;
  return {
    id: item.id,
    timestampUtc,
    status,
    httpCode: item.statusCode,
    latencyMs: item.latencyMs,
    message,
    schemaVersion: 1,
  };
}

function deriveMetricsFromChecks(checks: CheckRecord[]): {
  avgLatencyMs: number;
  p95LatencyMs: number;
  latencySeries: LatencySeriesPoint[];
  uptimeBars: Monitor["uptimeBars"];
} {
  const latencies = checks
    .map((c) => c.latencyMs)
    .filter((n): n is number => n !== null && Number.isFinite(n));
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((acc, v) => acc + v, 0) / latencies.length)
      : 0;
  const sorted = [...latencies].sort((a, b) => a - b);
  const p95LatencyMs =
    sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;

  const chronological = [...checks].reverse();
  const latencySeries: LatencySeriesPoint[] = chronological.map((c) => ({
    label: c.timestampUtc.slice(0, 5),
    avgMs: c.latencyMs ?? 0,
    p95Ms: c.latencyMs ?? 0,
  }));

  const bars = chronological.map((c): "up" | "degraded" | "down" =>
    c.status === "down" ? "down" : c.status === "degraded" ? "degraded" : "up",
  );

  return {
    avgLatencyMs,
    p95LatencyMs,
    latencySeries,
    uptimeBars: {
      "24h": bars,
      "7d": bars,
      "30d": bars,
    },
  };
}

function toFrontendMonitor(m: BackendMonitor, checks: CheckRecord[] = []): Monitor {
  const status = m.status.toLowerCase() as MonitorStatus;
  const derived = deriveMetricsFromChecks(checks);
  const uptimeStr = m.uptime24h !== null ? `${m.uptime24h}%` : "—";
  return {
    id: m.id,
    name: m.name,
    url: m.url,
    method: m.method,
    status,
    latencyMs: m.lastLatencyMs ?? checks[0]?.latencyMs ?? null,
    avgLatencyMs: derived.avgLatencyMs || (m.lastLatencyMs ?? 0),
    p95LatencyMs: derived.p95LatencyMs || (m.lastLatencyMs ?? 0),
    uptime24h: uptimeStr,
    uptime7d: uptimeStr,
    uptime30d: uptimeStr,
    lastCheckAgo: status === "paused" ? "Paused" : formatRelativeTime(m.lastCheckedAt),
    expectedCodes: m.expectedStatuses.join(", "),
    timeoutSec: Math.max(1, Math.round(m.timeoutMs / 1000)),
    intervalMin: Math.max(1, Math.round(m.intervalSeconds / 60)),
    latencyThresholdMs: m.latencyThresholdMs ?? 500,
    failureThreshold: m.failureThreshold,
    headers: Object.entries(m.headers ?? {}).map(([key, value]) => ({
      key,
      value,
      masked: true,
    })),
    bodyJson: m.body ?? "",
    hasBody: m.hasBody,
    baselineVersion: 1,
    latestVersion: 1,
    schemaDiffs: [],
    latencySeries: derived.latencySeries,
    uptimeBars: derived.uptimeBars,
    recentChecks: checks,
  };
}

function parseExpectedStatuses(raw: string): number[] {
  const parsed = raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= 100 && n <= 599);
  return parsed.length > 0 ? parsed : [200];
}

function buildMonitorPayload(input: MonitorFormInput, isUpdate: boolean) {
  const headers: Record<string, string> = {};
  let hasUnmaskedHeaders = false;
  for (const entry of input.headers) {
    const key = entry.key.trim();
    const val = entry.value.trim();
    if (!key || !val) continue;
    if (val === MASK_SENTINEL || val === "Bearer •••••••••••••") continue;
    headers[key] = val;
    hasUnmaskedHeaders = true;
  }

  const trimmedBody = input.bodyJson.trim();
  const bodyWasMasked = trimmedBody === MASK_SENTINEL;

  return {
    name: input.name.trim(),
    url: input.url.trim(),
    method: input.method,
    expectedStatuses: parseExpectedStatuses(input.expectedCodes),
    intervalSeconds: input.intervalMin * 60,
    timeoutMs: input.timeoutSec * 1000,
    latencyThresholdMs: input.latencyThresholdMs,
    failureThreshold: input.failureThreshold,
    ...(isUpdate
      ? hasUnmaskedHeaders
        ? { headers }
        : input.headers.length === 0
          ? { headers: {} }
          : {}
      : hasUnmaskedHeaders
        ? { headers }
        : {}),
    ...(input.method === "POST"
      ? isUpdate
        ? bodyWasMasked
          ? {}
          : { body: input.bodyJson || null }
        : trimmedBody && !bodyWasMasked
          ? { body: input.bodyJson }
          : {}
      : isUpdate
        ? { body: null }
        : {}),
  };
}

interface BackendDelivery {
  id: string;
  channelId: string;
  channelType: "EMAIL" | "WEBHOOK" | null;
  event: "OPENED" | "RESOLVED";
  status: "PENDING" | "SENT" | "FAILED";
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

interface BackendIncident {
  id: string;
  monitorId: string;
  monitorName: string;
  monitorUrl: string;
  type: "AVAILABILITY" | "LATENCY" | "SCHEMA";
  state: "open" | "acknowledged" | "resolved";
  startedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  details: Record<string, unknown> | null;
  deliveries?: BackendDelivery[];
}

interface BackendAlertChannel {
  id: string;
  type: "EMAIL" | "WEBHOOK";
  target: string;
  verified: boolean;
  verifiedAt: string | null;
  hasSecret: boolean;
  lastDeliveryStatus: string | null;
  lastDeliveryAt: string | null;
  signingSecret?: string;
}

function formatUtcShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(11, 16);
}

function formatDateTimeUtc(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(5, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

function toFrontendIncident(inc: BackendIncident): Incident {
  const kind = inc.type.toLowerCase() as Incident["kind"];
  const details = inc.details ?? {};
  const detailMessage =
    typeof details.message === "string"
      ? details.message
      : `${inc.monitorName} ${kind} incident`;

  const title =
    kind === "availability"
      ? `${inc.monitorName} availability failure`
      : kind === "latency"
        ? `${inc.monitorName} high latency`
        : `${inc.monitorName} schema changed`;

  const timeline: Incident["timeline"] = [];
  if (inc.resolvedAt) {
    timeline.push({
      id: `${inc.id}-resolved`,
      timeUtc: formatUtcShort(inc.resolvedAt),
      text: "Incident resolved · 2 consecutive healthy checks recorded.",
      actor: "Worker",
    });
  }
  if (inc.acknowledgedAt) {
    timeline.push({
      id: `${inc.id}-ack`,
      timeUtc: formatUtcShort(inc.acknowledgedAt),
      text: "Incident acknowledged · Operator confirmed alert.",
      actor: "Operator",
    });
  }
  for (const d of inc.deliveries ?? []) {
    const channelLabel = d.channelType === "EMAIL" ? "Email" : "Webhook";
    const statusText =
      d.status === "SENT"
        ? `${channelLabel} alert delivered (${d.event.toLowerCase()})`
        : d.status === "FAILED"
          ? `${channelLabel} delivery failed after ${d.attempts} attempts${d.lastError ? `: ${d.lastError}` : ""}`
          : `${channelLabel} delivery pending (attempt ${d.attempts})`;
    timeline.push({
      id: d.id,
      timeUtc: formatUtcShort(d.updatedAt || d.createdAt),
      text: `Alert delivery · ${statusText}`,
      actor: "Notifier",
    });
  }
  timeline.push({
    id: `${inc.id}-opened`,
    timeUtc: formatUtcShort(inc.startedAt),
    text: `Incident opened · ${detailMessage}`,
    actor: "Worker",
  });

  return {
    id: inc.id,
    code: `INC-${inc.id.slice(-4).toUpperCase()}`,
    title,
    monitorId: inc.monitorId,
    monitorName: inc.monitorName,
    kind,
    state: inc.state,
    timeUtc: formatDateTimeUtc(inc.startedAt),
    startedAgo: formatRelativeTime(inc.startedAt),
    summary: detailMessage,
    timeline,
  };
}

function toFrontendChannel(ch: BackendAlertChannel): AlertChannel {
  const kind = ch.type === "EMAIL" ? "email" : "webhook";
  const lastDelivery = ch.lastDeliveryStatus
    ? `Last delivery ${ch.lastDeliveryStatus.toLowerCase()}${ch.lastDeliveryAt ? ` · ${formatRelativeTime(ch.lastDeliveryAt)}` : ""}`
    : ch.verified
      ? "Ready for incident notifications."
      : "Check your email inbox (or Mailpit) to verify this address.";

  return {
    id: ch.id,
    kind,
    label: kind === "email" ? "Email alert" : "Webhook (HMAC-SHA256)",
    target: ch.target,
    verified: ch.verified,
    lastDelivery,
  };
}

interface BackendSessionItem {
  id: string;
  userAgent: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

function formatSessionItem(item: BackendSessionItem): ActiveSession {
  const created = new Date(item.createdAt);
  const formattedTime = Number.isNaN(created.getTime())
    ? item.createdAt
    : created.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
  return {
    id: item.id,
    device: item.userAgent || "Browser session",
    location: item.current ? "Active session" : "Signed-in session",
    lastActive: item.current ? `Started ${formattedTime}` : `Created ${formattedTime}`,
    current: item.current,
    createdAt: item.createdAt,
    expiresAt: item.expiresAt,
  };
}

interface DriftWatchContextValue {
  user: SessionUser | null;
  sessionReady: boolean;
  sessionsLoading: boolean;
  monitorsLoading: boolean;
  monitorsError: string | null;
  incidentsLoading: boolean;
  incidentsError: string | null;
  channelsLoading: boolean;
  channelsError: string | null;
  theme: ThemeMode;
  setTheme: (next: ThemeMode) => void;
  monitors: Monitor[];
  incidents: Incident[];
  channels: AlertChannel[];
  sessions: ActiveSession[];
  toasts: ToastNotice[];
  toast: (text: string, tone?: ToastNotice["tone"]) => void;
  refreshMonitors: () => Promise<void>;
  refreshIncidents: () => Promise<void>;
  refreshChannels: () => Promise<void>;
  fetchMonitorDetail: (id: string) => Promise<Monitor>;
  fetchMonitorChecks: (
    id: string,
    page?: number,
    limit?: number,
  ) => Promise<{ items: CheckRecord[]; pagination?: PaginationMeta }>;
  toggleMonitorPause: (id: string) => Promise<void>;
  createMonitor: (input: MonitorFormInput) => Promise<Monitor>;
  updateMonitor: (id: string, input: MonitorFormInput) => Promise<Monitor>;
  deleteMonitor: (id: string) => Promise<void>;
  runTestCheck: (input: MonitorFormInput) => Promise<CheckRecord>;
  captureBaseline: (monitorId: string) => void;
  acceptSchemaChanges: (monitorId: string) => void;
  acknowledgeIncident: (incidentId: string) => Promise<void>;
  addChannel: (
    target: string,
    kind: "email" | "webhook",
    secret?: string,
  ) => Promise<{ signingSecret?: string }>;
  resendChannelVerification: (id: string) => Promise<void>;
  removeChannel: (id: string) => Promise<void>;
  revokeSession: (id: string) => Promise<void>;
  revokeOtherSessions: () => Promise<void>;
  refreshSessions: () => Promise<void>;
  exportWorkspaceJson: () => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: (confirmText: string) => Promise<void>;
}

const DriftWatchContext = createContext<DriftWatchContextValue | null>(null);

export function DriftWatchProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const auth = useAuth();
  const [theme, setThemeState] = useState<ThemeMode>("light");
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [monitorsLoading, setMonitorsLoading] = useState(false);
  const [monitorsError, setMonitorsError] = useState<string | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [incidentsLoading, setIncidentsLoading] = useState(false);
  const [incidentsError, setIncidentsError] = useState<string | null>(null);
  const [channels, setChannels] = useState<AlertChannel[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(false);
  const [channelsError, setChannelsError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const toastSeq = useRef(0);

  const user = useMemo<SessionUser | null>(() => {
    if (!auth.user) return null;
    return {
      id: auth.user.id,
      name: auth.user.name,
      email: auth.user.email,
      githubConnected: auth.user.githubConnected,
      googleConnected: auth.user.googleConnected,
      createdAt: auth.user.createdAt,
      provider: auth.user.googleConnected
        ? "google"
        : auth.user.githubConnected
          ? "github"
          : "password",
    };
  }, [auth.user]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      try {
        const savedTheme = window.localStorage.getItem(THEME_KEY);
        if (savedTheme === "dark" || savedTheme === "light") {
          setThemeState(savedTheme);
        }
      } catch {
        // ignore storage errors
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const refreshSessions = useCallback(async () => {
    if (!auth.isAuthenticated) {
      setSessions([]);
      return;
    }
    setSessionsLoading(true);
    try {
      const list = await apiFetch<BackendSessionItem[]>("/api/v1/users/me/sessions");
      setSessions(list.map(formatSessionItem));
    } catch {
      setSessions([]);
    } finally {
      setSessionsLoading(false);
    }
  }, [auth.isAuthenticated]);

  useEffect(() => {
    let active = true;
    if (!auth.isAuthenticated) {
      const raf = requestAnimationFrame(() => {
        if (active) setSessions([]);
      });
      return () => {
        active = false;
        cancelAnimationFrame(raf);
      };
    }

    const raf = requestAnimationFrame(() => {
      if (active) setSessionsLoading(true);
    });
    apiFetch<BackendSessionItem[]>("/api/v1/users/me/sessions")
      .then((list) => {
        if (active) setSessions(list.map(formatSessionItem));
      })
      .catch(() => {
        if (active) setSessions([]);
      })
      .finally(() => {
        if (active) setSessionsLoading(false);
      });

    return () => {
      active = false;
      cancelAnimationFrame(raf);
    };
  }, [auth.isAuthenticated]);

  const refreshMonitors = useCallback(async () => {
    if (!auth.isAuthenticated) {
      setMonitors([]);
      setMonitorsError(null);
      return;
    }
    setMonitorsLoading(true);
    setMonitorsError(null);
    try {
      const list = await apiFetch<BackendMonitor[]>("/api/v1/monitors?limit=100");
      setMonitors((prev) => {
        const prevMap = new Map(prev.map((m) => [m.id, m]));
        return list.map((bm) => toFrontendMonitor(bm, prevMap.get(bm.id)?.recentChecks ?? []));
      });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to load monitors";
      setMonitorsError(message);
    } finally {
      setMonitorsLoading(false);
    }
  }, [auth.isAuthenticated]);

  useEffect(() => {
    let active = true;
    if (!auth.isAuthenticated) {
      const raf = requestAnimationFrame(() => {
        if (active) {
          setMonitors([]);
          setMonitorsError(null);
          setMonitorsLoading(false);
        }
      });
      return () => {
        active = false;
        cancelAnimationFrame(raf);
      };
    }

    const raf = requestAnimationFrame(() => {
      if (active) {
        setMonitorsLoading(true);
        setMonitorsError(null);
      }
    });

    apiFetch<BackendMonitor[]>("/api/v1/monitors?limit=100")
      .then((list) => {
        if (!active) return;
        setMonitors((prev) => {
          const prevMap = new Map(prev.map((m) => [m.id, m]));
          return list.map((bm) => toFrontendMonitor(bm, prevMap.get(bm.id)?.recentChecks ?? []));
        });
      })
      .catch((err) => {
        if (!active) return;
        setMonitorsError(err instanceof ApiError ? err.message : "Failed to load monitors");
      })
      .finally(() => {
        if (active) setMonitorsLoading(false);
      });

    const intervalId = window.setInterval(() => {
      void apiFetch<BackendMonitor[]>("/api/v1/monitors?limit=100")
        .then((list) => {
          if (!active) return;
          setMonitors((prev) => {
            const prevMap = new Map(prev.map((m) => [m.id, m]));
            return list.map((bm) => toFrontendMonitor(bm, prevMap.get(bm.id)?.recentChecks ?? []));
          });
        })
        .catch(() => {
          // keep last state on background poll errors
        });
    }, 30_000);

    return () => {
      active = false;
      cancelAnimationFrame(raf);
      window.clearInterval(intervalId);
    };
  }, [auth.isAuthenticated]);

  const refreshIncidents = useCallback(async () => {
    if (!auth.isAuthenticated) {
      setIncidents([]);
      setIncidentsError(null);
      return;
    }
    setIncidentsLoading(true);
    setIncidentsError(null);
    try {
      const list = await apiFetch<BackendIncident[]>("/api/v1/incidents?limit=50");
      setIncidents(list.map(toFrontendIncident));
    } catch (err) {
      setIncidentsError(err instanceof ApiError ? err.message : "Failed to load incidents");
    } finally {
      setIncidentsLoading(false);
    }
  }, [auth.isAuthenticated]);

  const refreshChannels = useCallback(async () => {
    if (!auth.isAuthenticated) {
      setChannels([]);
      setChannelsError(null);
      return;
    }
    setChannelsLoading(true);
    setChannelsError(null);
    try {
      const list = await apiFetch<BackendAlertChannel[]>("/api/v1/alert-channels");
      setChannels(list.map(toFrontendChannel));
    } catch (err) {
      setChannelsError(err instanceof ApiError ? err.message : "Failed to load alert channels");
    } finally {
      setChannelsLoading(false);
    }
  }, [auth.isAuthenticated]);

  useEffect(() => {
    let active = true;
    if (!auth.isAuthenticated) {
      const raf = requestAnimationFrame(() => {
        if (active) {
          setIncidents([]);
          setIncidentsError(null);
          setIncidentsLoading(false);
          setChannels([]);
          setChannelsError(null);
          setChannelsLoading(false);
        }
      });
      return () => {
        active = false;
        cancelAnimationFrame(raf);
      };
    }

    const raf = requestAnimationFrame(() => {
      if (active) {
        setIncidentsLoading(true);
        setIncidentsError(null);
        setChannelsLoading(true);
        setChannelsError(null);
      }
    });

    apiFetch<BackendIncident[]>("/api/v1/incidents?limit=50")
      .then((list) => {
        if (active) setIncidents(list.map(toFrontendIncident));
      })
      .catch((err) => {
        if (active) {
          setIncidentsError(err instanceof ApiError ? err.message : "Failed to load incidents");
        }
      })
      .finally(() => {
        if (active) setIncidentsLoading(false);
      });

    apiFetch<BackendAlertChannel[]>("/api/v1/alert-channels")
      .then((list) => {
        if (active) setChannels(list.map(toFrontendChannel));
      })
      .catch((err) => {
        if (active) {
          setChannelsError(
            err instanceof ApiError ? err.message : "Failed to load alert channels",
          );
        }
      })
      .finally(() => {
        if (active) setChannelsLoading(false);
      });

    const intervalId = window.setInterval(() => {
      void apiFetch<BackendIncident[]>("/api/v1/incidents?limit=50")
        .then((list) => {
          if (active) setIncidents(list.map(toFrontendIncident));
        })
        .catch(() => {
          // preserve current incidents on background poll errors
        });
    }, 30_000);

    return () => {
      active = false;
      cancelAnimationFrame(raf);
      window.clearInterval(intervalId);
    };
  }, [auth.isAuthenticated]);

  const toast = useCallback((text: string, tone: ToastNotice["tone"] = "neutral") => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev, { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3400);
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const fetchMonitorChecks = useCallback(
    async (
      id: string,
      page = 1,
      limit = 20,
    ): Promise<{ items: CheckRecord[]; pagination?: PaginationMeta }> => {
      const res = await apiFetchWithMeta<BackendCheckResult[]>(
        `/api/v1/monitors/${id}/checks?page=${page}&limit=${limit}`,
      );
      return {
        items: res.data.map(toCheckRecord),
        pagination: res.pagination,
      };
    },
    [],
  );

  const fetchMonitorDetail = useCallback(
    async (id: string): Promise<Monitor> => {
      const [bm, checksRes] = await Promise.all([
        apiFetch<BackendMonitor>(`/api/v1/monitors/${id}`),
        apiFetchWithMeta<BackendCheckResult[]>(`/api/v1/monitors/${id}/checks?page=1&limit=24`),
      ]);
      const checks = checksRes.data.map(toCheckRecord);
      const mapped = toFrontendMonitor(bm, checks);
      setMonitors((prev) => {
        const exists = prev.some((m) => m.id === mapped.id);
        return exists ? prev.map((m) => (m.id === mapped.id ? mapped : m)) : [mapped, ...prev];
      });
      return mapped;
    },
    [],
  );

  const toggleMonitorPause = useCallback(
    async (id: string) => {
      const existing = monitors.find((m) => m.id === id);
      if (!existing) return;
      const action = existing.status === "paused" ? "resume" : "pause";
      try {
        const updated = await apiFetch<BackendMonitor>(`/api/v1/monitors/${id}/${action}`, {
          method: "POST",
        });
        const mapped = toFrontendMonitor(updated, existing.recentChecks);
        setMonitors((prev) => prev.map((m) => (m.id === id ? mapped : m)));
        toast(
          action === "pause" ? `${mapped.name} paused` : `${mapped.name} resumed`,
          "success",
        );
      } catch (err) {
        toast(err instanceof ApiError ? err.message : "Failed to update monitor state", "warn");
      }
    },
    [monitors, toast]
  );

  const createMonitor = useCallback(
    async (input: MonitorFormInput): Promise<Monitor> => {
      const payload = buildMonitorPayload(input, false);
      const created = await apiFetch<BackendMonitor>("/api/v1/monitors", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const mapped = toFrontendMonitor(created);
      setMonitors((prev) => [mapped, ...prev]);
      toast(`Monitor "${mapped.name}" saved`, "success");
      return mapped;
    },
    [toast]
  );

  const updateMonitor = useCallback(
    async (id: string, input: MonitorFormInput): Promise<Monitor> => {
      const payload = buildMonitorPayload(input, true);
      const updated = await apiFetch<BackendMonitor>(`/api/v1/monitors/${id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      const existing = monitors.find((m) => m.id === id);
      const mapped = toFrontendMonitor(updated, existing?.recentChecks ?? []);
      setMonitors((prev) => prev.map((m) => (m.id === id ? mapped : m)));
      toast(`Monitor "${mapped.name}" updated`, "success");
      return mapped;
    },
    [monitors, toast]
  );

  const deleteMonitor = useCallback(
    async (id: string) => {
      await apiFetch<{ id: string; deleted: boolean }>(`/api/v1/monitors/${id}`, {
        method: "DELETE",
      });
      setMonitors((prev) => prev.filter((m) => m.id !== id));
      toast("Monitor deleted", "success");
    },
    [toast]
  );

  const runTestCheck = useCallback(async (input: MonitorFormInput): Promise<CheckRecord> => {
    const payload = buildMonitorPayload(input, false);
    const res = await apiFetch<BackendTestCheckResult>("/api/v1/monitors/test", {
      method: "POST",
      body: JSON.stringify({
        url: payload.url,
        method: payload.method,
        headers: payload.headers,
        body: payload.body,
        expectedStatuses: payload.expectedStatuses,
        timeoutMs: payload.timeoutMs,
        latencyThresholdMs: payload.latencyThresholdMs,
      }),
    });
    return {
      id: `test-${Date.now()}`,
      timestampUtc: new Date(res.checkedAt).toISOString().slice(11, 19),
      status: res.outcome === "UP" ? "up" : res.outcome === "DEGRADED" ? "degraded" : "down",
      httpCode: res.statusCode,
      latencyMs: res.latencyMs,
      message: res.message,
      schemaVersion: 1,
    };
  }, []);

  const captureBaseline = useCallback(
    (monitorId: string) => {
      setMonitors((prev) =>
        prev.map((m) =>
          m.id === monitorId
            ? {
                ...m,
                baselineVersion: m.latestVersion,
                schemaDiffs: [],
                status: m.status === "degraded" && m.p95LatencyMs <= m.latencyThresholdMs ? "up" : m.status,
              }
            : m
        )
      );
      toast("Fresh schema baseline captured", "success");
    },
    [toast]
  );

  const acceptSchemaChanges = useCallback(
    (monitorId: string) => {
      setMonitors((prev) =>
        prev.map((m) =>
          m.id === monitorId
            ? {
                ...m,
                baselineVersion: m.latestVersion,
                schemaDiffs: [],
                status: m.status === "degraded" && m.p95LatencyMs <= m.latencyThresholdMs ? "up" : m.status,
              }
            : m
        )
      );
      setIncidents((prev) =>
        prev.map((inc) =>
          inc.monitorId === monitorId && inc.kind === "schema" && inc.state !== "resolved"
            ? {
                ...inc,
                state: "resolved",
                timeline: [
                  {
                    id: `t-${Date.now()}`,
                    timeUtc: new Date().toISOString().slice(11, 16),
                    text: "Incident resolved · Schema baseline promoted by operator.",
                    actor: user?.name ?? "Operator",
                  },
                  ...inc.timeline,
                ],
              }
            : inc
        )
      );
      toast("Schema diff accepted as new baseline", "success");
    },
    [toast, user?.name]
  );

  const acknowledgeIncident = useCallback(
    async (incidentId: string) => {
      try {
        const updated = await apiFetch<BackendIncident>(
          `/api/v1/incidents/${incidentId}/acknowledge`,
          { method: "POST" },
        );
        const mapped = toFrontendIncident(updated);
        setIncidents((prev) => prev.map((inc) => (inc.id === incidentId ? mapped : inc)));
        toast("Incident acknowledged", "success");
      } catch (err) {
        toast(err instanceof ApiError ? err.message : "Failed to acknowledge incident", "warn");
      }
    },
    [toast]
  );

  const addChannel = useCallback(
    async (
      target: string,
      kind: "email" | "webhook",
      secret?: string,
    ): Promise<{ signingSecret?: string }> => {
      const created = await apiFetch<BackendAlertChannel>("/api/v1/alert-channels", {
        method: "POST",
        body: JSON.stringify({
          type: kind === "email" ? "EMAIL" : "WEBHOOK",
          target: target.trim(),
          ...(kind === "webhook" && secret?.trim() ? { secret: secret.trim() } : {}),
        }),
      });
      setChannels((prev) => [toFrontendChannel(created), ...prev]);
      toast(
        kind === "email"
          ? "Verification email sent — check your inbox to activate"
          : "Webhook alert channel saved",
        "success",
      );
      return { signingSecret: created.signingSecret };
    },
    [toast]
  );

  const resendChannelVerification = useCallback(
    async (id: string) => {
      try {
        await apiFetch<{ sent: boolean }>(`/api/v1/alert-channels/${id}/resend-verification`, {
          method: "POST",
        });
        toast("Verification email resent", "success");
      } catch (err) {
        toast(
          err instanceof ApiError ? err.message : "Failed to resend verification email",
          "warn",
        );
      }
    },
    [toast]
  );

  const removeChannel = useCallback(
    async (id: string) => {
      try {
        await apiFetch<{ id: string; deleted: boolean }>(`/api/v1/alert-channels/${id}`, {
          method: "DELETE",
        });
        setChannels((prev) => prev.filter((ch) => ch.id !== id));
        toast("Alert channel removed", "success");
      } catch (err) {
        toast(err instanceof ApiError ? err.message : "Failed to remove alert channel", "warn");
      }
    },
    [toast]
  );

  const revokeSession = useCallback(
    async (id: string) => {
      try {
        await apiFetch<{ id: string; revoked: boolean }>(`/api/v1/users/me/sessions/${id}`, {
          method: "DELETE",
        });
        const target = sessions.find((s) => s.id === id);
        if (target?.current) {
          auth.clearSession();
          router.push("/login");
          return;
        }
        setSessions((prev) => prev.filter((s) => s.id !== id));
        toast("Session revoked", "success");
      } catch (err) {
        toast(err instanceof ApiError ? err.message : "Failed to revoke session", "warn");
      }
    },
    [auth, router, sessions, toast]
  );

  const revokeOtherSessions = useCallback(async () => {
    try {
      const result = await apiFetch<{ revokedCount: number }>(
        "/api/v1/users/me/sessions?keepCurrent=true",
        { method: "DELETE" },
      );
      setSessions((prev) => prev.filter((s) => s.current));
      toast(
        result.revokedCount > 0
          ? `Revoked ${result.revokedCount} other session${result.revokedCount === 1 ? "" : "s"}`
          : "No other active sessions to revoke",
        "success",
      );
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Failed to revoke sessions", "warn");
    }
  }, [toast]);

  const exportWorkspaceJson = useCallback(async () => {
    try {
      const payload = await apiFetch<Record<string, unknown>>("/api/v1/users/me/export");
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `driftwatch-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Account data export downloaded", "success");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Failed to export account data", "warn");
    }
  }, [toast]);

  const signOut = useCallback(async () => {
    await auth.logout();
    router.push("/login");
  }, [auth, router]);

  const deleteAccount = useCallback(
    async (confirmText: string) => {
      try {
        await apiFetch<{ deleted: boolean }>("/api/v1/users/me", {
          method: "DELETE",
          body: JSON.stringify({ confirmText }),
        });
        try {
          window.localStorage.removeItem(THEME_KEY);
        } catch {
          // ignore
        }
        auth.clearSession();
        toast("Account deleted — redirecting to home");
        router.push("/");
      } catch (err) {
        toast(err instanceof ApiError ? err.message : "Failed to delete account", "warn");
        throw err;
      }
    },
    [auth, router, toast]
  );

  const value = useMemo<DriftWatchContextValue>(
    () => ({
      user,
      sessionReady: !auth.isLoading,
      sessionsLoading,
      monitorsLoading,
      monitorsError,
      incidentsLoading,
      incidentsError,
      channelsLoading,
      channelsError,
      theme,
      setTheme,
      monitors,
      incidents,
      channels,
      sessions,
      toasts,
      toast,
      refreshMonitors,
      refreshIncidents,
      refreshChannels,
      fetchMonitorDetail,
      fetchMonitorChecks,
      toggleMonitorPause,
      createMonitor,
      updateMonitor,
      deleteMonitor,
      runTestCheck,
      captureBaseline,
      acceptSchemaChanges,
      acknowledgeIncident,
      addChannel,
      resendChannelVerification,
      removeChannel,
      revokeSession,
      revokeOtherSessions,
      refreshSessions,
      exportWorkspaceJson,
      signOut,
      deleteAccount,
    }),
    [
      acceptSchemaChanges,
      acknowledgeIncident,
      addChannel,
      auth.isLoading,
      captureBaseline,
      channels,
      channelsError,
      channelsLoading,
      createMonitor,
      deleteAccount,
      deleteMonitor,
      exportWorkspaceJson,
      fetchMonitorChecks,
      fetchMonitorDetail,
      incidents,
      incidentsError,
      incidentsLoading,
      monitors,
      monitorsError,
      monitorsLoading,
      refreshChannels,
      refreshIncidents,
      refreshMonitors,
      refreshSessions,
      removeChannel,
      resendChannelVerification,
      revokeOtherSessions,
      revokeSession,
      runTestCheck,
      sessions,
      sessionsLoading,
      setTheme,
      signOut,
      theme,
      toast,
      toasts,
      toggleMonitorPause,
      updateMonitor,
      user,
    ]
  );

  return <DriftWatchContext.Provider value={value}>{children}</DriftWatchContext.Provider>;
}

export function useDriftWatch() {
  const ctx = useContext(DriftWatchContext);
  if (!ctx) {
    throw new Error("useDriftWatch must be used inside DriftWatchProvider");
  }
  return ctx;
}
