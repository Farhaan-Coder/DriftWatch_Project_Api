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
import { usePathname, useRouter } from "next/navigation";
import { isProtectedRoute, useAuth } from "@/auth/AuthProvider";
import { apiFetch, apiFetchWithMeta, ApiError, type PaginationMeta } from "@/lib/api";
import type {
  ActiveSession,
  AlertChannel,
  CheckRecord,
  DashboardSummary,
  HttpMethod,
  Incident,
  Monitor,
  MonitorFormInput,
  MonitorStats,
  MonitorStatus,
  SchemaFieldDiff,
  SchemaVersionRecord,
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

interface BackendSchemaDiffEntry {
  path: string;
  kind: "missing" | "added" | "type_changed";
  summary: string;
  beforeType?: string;
  afterType?: string;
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
  failureSample?: {
    errorType?: string;
    message?: string;
    bodyPreview?: unknown;
    truncated?: boolean;
  } | null;
  schemaVersionId: string | null;
  schemaDiff?: {
    schemaVersionId: string;
    version: number;
    diffs: BackendSchemaDiffEntry[];
    totalDiffs: number;
  } | null;
  latencyAnomaly?: boolean;
  schemaDrift?: boolean;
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

interface BackendMonitorStats {
  monitorId: string;
  range: "24h" | "7d" | "30d";
  uptime: {
    "24h": number | null;
    "7d": number | null;
    "30d": number | null;
  };
  uptimeBars: {
    "24h": ("up" | "degraded" | "down")[];
    "7d": ("up" | "degraded" | "down")[];
    "30d": ("up" | "degraded" | "down")[];
  };
  latency: {
    avgMs: number | null;
    p95Ms: number | null;
    completedChecks: number;
    series: Array<{
      timestamp: string;
      avgMs: number;
      p95Ms: number;
      totalChecks: number;
      status: "up" | "degraded" | "down";
    }>;
  };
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

function formatSeriesLabel(iso: string, range: "24h" | "7d" | "30d"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (range === "24h") {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  if (range === "7d") {
    return d.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function toCheckRecord(item: BackendCheckResult): CheckRecord {
  const d = new Date(item.checkedAt);
  const timestampUtc = Number.isNaN(d.getTime())
    ? item.checkedAt
    : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const status: MonitorStatus =
    item.outcome === "UP" ? "up" : item.outcome === "DEGRADED" ? "degraded" : "down";
  const message = item.errorType
    ? `${item.errorType}${item.statusCode ? ` (HTTP ${item.statusCode})` : ""}`
    : `HTTP ${item.statusCode ?? "—"}`;
  const mappedDiff = item.schemaDiff
    ? {
        schemaVersionId: item.schemaDiff.schemaVersionId,
        version: item.schemaDiff.version,
        totalDiffs: item.schemaDiff.totalDiffs,
        diffs: item.schemaDiff.diffs.map((entry, idx) => ({
          id: `${item.id}-diff-${idx}`,
          path: entry.path,
          kind: entry.kind,
          summary: entry.summary,
          beforeType: entry.beforeType,
          afterType: entry.afterType,
        })),
      }
    : null;
  return {
    id: item.id,
    timestampUtc,
    status,
    httpCode: item.statusCode,
    latencyMs: item.latencyMs,
    message,
    schemaVersion: mappedDiff?.version ?? 1,
    schemaVersionId: item.schemaVersionId,
    schemaDiff: mappedDiff,
    latencyAnomaly: item.latencyAnomaly,
    schemaDrift: item.schemaDrift,
    failureSample: item.failureSample ?? null,
  };
}

function toFrontendMonitor(m: BackendMonitor, checks: CheckRecord[] = []): Monitor {
  const status = m.status.toLowerCase() as MonitorStatus;
  const uptimeStr = m.uptime24h !== null ? `${m.uptime24h}%` : "—";
  return {
    id: m.id,
    name: m.name,
    url: m.url,
    method: m.method,
    status,
    latencyMs: m.lastLatencyMs ?? checks[0]?.latencyMs ?? null,
    avgLatencyMs: 0,
    p95LatencyMs: 0,
    uptime24h: uptimeStr,
    uptime7d: "—",
    uptime30d: "—",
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
    latencySeries: [],
    uptimeBars: { "24h": [], "7d": [], "30d": [] },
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

function formatLocalTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatLocalDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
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
      timeUtc: formatLocalTimeShort(inc.resolvedAt),
      text: "Incident resolved · 2 consecutive healthy checks recorded.",
      actor: "Worker",
    });
  }
  if (inc.acknowledgedAt) {
    timeline.push({
      id: `${inc.id}-ack`,
      timeUtc: formatLocalTimeShort(inc.acknowledgedAt),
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
      timeUtc: formatLocalTimeShort(d.updatedAt || d.createdAt),
      text: `Alert delivery · ${statusText}`,
      actor: "Notifier",
    });
  }
  timeline.push({
    id: `${inc.id}-opened`,
    timeUtc: formatLocalTimeShort(inc.startedAt),
    text: `Incident opened · ${detailMessage}`,
    actor: "Worker",
  });

  const rawDiffs = Array.isArray(details.diffs)
    ? (details.diffs as BackendSchemaDiffEntry[])
    : [];
  const diffs: SchemaFieldDiff[] = rawDiffs.map((entry, idx) => ({
    id: `${inc.id}-diff-${idx}`,
    path: String(entry.path ?? "$"),
    kind: entry.kind === "missing" || entry.kind === "added" ? entry.kind : "type_changed",
    summary: String(entry.summary ?? "Schema difference detected"),
    beforeType: typeof entry.beforeType === "string" ? entry.beforeType : undefined,
    afterType: typeof entry.afterType === "string" ? entry.afterType : undefined,
  }));

  const latencyDetails =
    kind === "latency"
      ? {
          latencyMs: typeof details.latencyMs === "number" ? details.latencyMs : null,
          thresholdMs: typeof details.thresholdMs === "number" ? details.thresholdMs : null,
          medianMs: typeof details.medianMs === "number" ? details.medianMs : null,
          baselineSamples:
            typeof details.baselineSamples === "number" ? details.baselineSamples : null,
        }
      : undefined;

  return {
    id: inc.id,
    code: `INC-${inc.id.slice(-4).toUpperCase()}`,
    title,
    monitorId: inc.monitorId,
    monitorName: inc.monitorName,
    kind,
    state: inc.state,
    timeUtc: formatLocalDateTime(inc.startedAt),
    startedAgo: formatRelativeTime(inc.startedAt),
    summary: detailMessage,
    diffs,
    latencyDetails,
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
  dashboardSummary: DashboardSummary | null;
  dashboardSummaryLoading: boolean;
  dashboardSummaryError: string | null;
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
  refreshDashboardSummary: () => Promise<void>;
  refreshMonitors: () => Promise<void>;
  refreshIncidents: () => Promise<void>;
  refreshChannels: () => Promise<void>;
  fetchMonitorsPage: (params?: {
    page?: number;
    limit?: number;
    status?: string;
    method?: string;
    search?: string;
  }) => Promise<{ items: Monitor[]; pagination?: PaginationMeta }>;
  fetchIncidentsPage: (params?: {
    page?: number;
    limit?: number;
    state?: "open" | "acknowledged" | "resolved" | "active";
  }) => Promise<{ items: Incident[]; pagination?: PaginationMeta }>;
  fetchMonitorDetail: (id: string) => Promise<Monitor>;
  fetchMonitorStats: (id: string, range?: "24h" | "7d" | "30d") => Promise<MonitorStats>;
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
  fetchMonitorSchemas: (monitorId: string) => Promise<SchemaVersionRecord[]>;
  captureMonitorSchema: (monitorId: string) => Promise<SchemaVersionRecord>;
  saveMonitorSchema: (
    monitorId: string,
    schema: Record<string, unknown>,
  ) => Promise<SchemaVersionRecord>;
  acceptMonitorSchema: (monitorId: string) => Promise<SchemaVersionRecord>;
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
  const pathname = usePathname();
  const auth = useAuth();
  const canFetchDashboard =
    auth.isAuthenticated && !auth.isLoading && isProtectedRoute(pathname);
  const [theme, setThemeState] = useState<ThemeMode>("light");
  const [dashboardSummary, setDashboardSummary] = useState<DashboardSummary | null>(null);
  const [dashboardSummaryLoading, setDashboardSummaryLoading] = useState(false);
  const [dashboardSummaryError, setDashboardSummaryError] = useState<string | null>(null);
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
    if (!canFetchDashboard) {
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
  }, [canFetchDashboard]);

  useEffect(() => {
    let active = true;
    if (!canFetchDashboard) {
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
  }, [canFetchDashboard]);

  const refreshDashboardSummary = useCallback(async () => {
    if (!canFetchDashboard) {
      setDashboardSummary(null);
      setDashboardSummaryError(null);
      return;
    }
    setDashboardSummaryLoading(true);
    setDashboardSummaryError(null);
    try {
      const summary = await apiFetch<DashboardSummary>("/api/v1/dashboard/summary");
      setDashboardSummary(summary);
    } catch (err) {
      setDashboardSummaryError(
        err instanceof ApiError ? err.message : "Failed to load dashboard summary",
      );
    } finally {
      setDashboardSummaryLoading(false);
    }
  }, [canFetchDashboard]);

  useEffect(() => {
    let active = true;
    if (!canFetchDashboard) {
      const raf = requestAnimationFrame(() => {
        if (active) {
          setDashboardSummary(null);
          setDashboardSummaryError(null);
          setDashboardSummaryLoading(false);
        }
      });
      return () => {
        active = false;
        cancelAnimationFrame(raf);
      };
    }

    const raf = requestAnimationFrame(() => {
      if (active) {
        setDashboardSummaryLoading(true);
        setDashboardSummaryError(null);
      }
    });

    apiFetch<DashboardSummary>("/api/v1/dashboard/summary")
      .then((summary) => {
        if (active) setDashboardSummary(summary);
      })
      .catch((err) => {
        if (active) {
          setDashboardSummaryError(
            err instanceof ApiError ? err.message : "Failed to load dashboard summary",
          );
        }
      })
      .finally(() => {
        if (active) setDashboardSummaryLoading(false);
      });

    const intervalId = window.setInterval(() => {
      void apiFetch<DashboardSummary>("/api/v1/dashboard/summary")
        .then((summary) => {
          if (active) setDashboardSummary(summary);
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
  }, [canFetchDashboard]);

  const refreshMonitors = useCallback(async () => {
    if (!canFetchDashboard) {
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
  }, [canFetchDashboard]);

  useEffect(() => {
    let active = true;
    if (!canFetchDashboard) {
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
  }, [canFetchDashboard]);

  const refreshIncidents = useCallback(async () => {
    if (!canFetchDashboard) {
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
  }, [canFetchDashboard]);

  const refreshChannels = useCallback(async () => {
    if (!canFetchDashboard) {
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
  }, [canFetchDashboard]);

  useEffect(() => {
    let active = true;
    if (!canFetchDashboard) {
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
  }, [canFetchDashboard]);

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

  const fetchMonitorsPage = useCallback(
    async (params?: {
      page?: number;
      limit?: number;
      status?: string;
      method?: string;
      search?: string;
    }): Promise<{ items: Monitor[]; pagination?: PaginationMeta }> => {
      const qs = new URLSearchParams();
      qs.set("page", String(params?.page ?? 1));
      qs.set("limit", String(params?.limit ?? 10));
      if (params?.status && params.status !== "all") {
        qs.set("status", params.status.toUpperCase());
      }
      if (params?.method && params.method !== "all") {
        qs.set("method", params.method);
      }
      if (params?.search && params.search.trim().length > 0) {
        qs.set("search", params.search.trim());
      }
      const res = await apiFetchWithMeta<BackendMonitor[]>(
        `/api/v1/monitors?${qs.toString()}`,
      );
      return {
        items: res.data.map((bm) => toFrontendMonitor(bm)),
        pagination: res.pagination,
      };
    },
    [],
  );

  const fetchIncidentsPage = useCallback(
    async (params?: {
      page?: number;
      limit?: number;
      state?: "open" | "acknowledged" | "resolved" | "active";
    }): Promise<{ items: Incident[]; pagination?: PaginationMeta }> => {
      const qs = new URLSearchParams();
      qs.set("page", String(params?.page ?? 1));
      qs.set("limit", String(params?.limit ?? 10));
      if (params?.state) {
        qs.set("state", params.state);
      }
      const res = await apiFetchWithMeta<BackendIncident[]>(
        `/api/v1/incidents?${qs.toString()}`,
      );
      return {
        items: res.data.map(toFrontendIncident),
        pagination: res.pagination,
      };
    },
    [],
  );

  const fetchMonitorStats = useCallback(
    async (id: string, range: "24h" | "7d" | "30d" = "24h"): Promise<MonitorStats> => {
      const raw = await apiFetch<BackendMonitorStats>(
        `/api/v1/monitors/${id}/stats?range=${range}`,
      );
      return {
        monitorId: raw.monitorId,
        range: raw.range,
        uptime: raw.uptime,
        uptimeBars: raw.uptimeBars,
        latency: {
          avgMs: raw.latency.avgMs,
          p95Ms: raw.latency.p95Ms,
          completedChecks: raw.latency.completedChecks,
          series: raw.latency.series.map((pt) => ({
            label: formatSeriesLabel(pt.timestamp, raw.range),
            timestamp: pt.timestamp,
            avgMs: pt.avgMs,
            p95Ms: pt.p95Ms,
          })),
        },
      };
    },
    [],
  );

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
      const bm = await apiFetch<BackendMonitor>(`/api/v1/monitors/${id}`);
      const mapped = toFrontendMonitor(bm);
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
        void refreshDashboardSummary();
        toast(
          action === "pause" ? `${mapped.name} paused` : `${mapped.name} resumed`,
          "success",
        );
      } catch (err) {
        toast(err instanceof ApiError ? err.message : "Failed to update monitor state", "warn");
      }
    },
    [monitors, refreshDashboardSummary, toast]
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
      void refreshDashboardSummary();
      toast(`Monitor "${mapped.name}" saved`, "success");
      return mapped;
    },
    [refreshDashboardSummary, toast]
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
      void refreshDashboardSummary();
      toast(`Monitor "${mapped.name}" updated`, "success");
      return mapped;
    },
    [monitors, refreshDashboardSummary, toast]
  );

  const deleteMonitor = useCallback(
    async (id: string) => {
      await apiFetch<{ id: string; deleted: boolean }>(`/api/v1/monitors/${id}`, {
        method: "DELETE",
      });
      setMonitors((prev) => prev.filter((m) => m.id !== id));
      void refreshDashboardSummary();
      toast("Monitor deleted", "success");
    },
    [refreshDashboardSummary, toast]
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
      timestampUtc: new Date(res.checkedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
      status: res.outcome === "UP" ? "up" : res.outcome === "DEGRADED" ? "degraded" : "down",
      httpCode: res.statusCode,
      latencyMs: res.latencyMs,
      message: res.message,
      schemaVersion: 1,
    };
  }, []);

  const fetchMonitorSchemas = useCallback(
    async (monitorId: string): Promise<SchemaVersionRecord[]> => {
      return apiFetch<SchemaVersionRecord[]>(`/api/v1/monitors/${monitorId}/schemas`);
    },
    [],
  );

  const captureMonitorSchema = useCallback(
    async (monitorId: string): Promise<SchemaVersionRecord> => {
      const created = await apiFetch<SchemaVersionRecord>(
        `/api/v1/monitors/${monitorId}/schemas`,
        {
          method: "POST",
          body: JSON.stringify({ action: "capture" }),
        },
      );
      void refreshMonitors();
      void refreshDashboardSummary();
      toast(`Captured schema baseline v${created.version}`, "success");
      return created;
    },
    [refreshDashboardSummary, refreshMonitors, toast],
  );

  const saveMonitorSchema = useCallback(
    async (
      monitorId: string,
      schema: Record<string, unknown>,
    ): Promise<SchemaVersionRecord> => {
      const created = await apiFetch<SchemaVersionRecord>(
        `/api/v1/monitors/${monitorId}/schemas`,
        {
          method: "POST",
          body: JSON.stringify({ action: "save", schema }),
        },
      );
      toast(`Saved schema version v${created.version}`, "success");
      return created;
    },
    [toast],
  );

  const acceptMonitorSchema = useCallback(
    async (monitorId: string): Promise<SchemaVersionRecord> => {
      const created = await apiFetch<SchemaVersionRecord>(
        `/api/v1/monitors/${monitorId}/schemas`,
        {
          method: "POST",
          body: JSON.stringify({ action: "accept" }),
        },
      );
      void refreshMonitors();
      void refreshIncidents();
      void refreshDashboardSummary();
      toast(`Accepted schema drift as v${created.version}`, "success");
      return created;
    },
    [refreshDashboardSummary, refreshIncidents, refreshMonitors, toast],
  );

  const captureBaseline = useCallback(
    (monitorId: string) => {
      void captureMonitorSchema(monitorId);
    },
    [captureMonitorSchema]
  );

  const acceptSchemaChanges = useCallback(
    (monitorId: string) => {
      void acceptMonitorSchema(monitorId);
    },
    [acceptMonitorSchema]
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
      dashboardSummary,
      dashboardSummaryLoading,
      dashboardSummaryError,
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
      refreshDashboardSummary,
      refreshMonitors,
      refreshIncidents,
      refreshChannels,
      fetchMonitorsPage,
      fetchIncidentsPage,
      fetchMonitorDetail,
      fetchMonitorStats,
      fetchMonitorChecks,
      toggleMonitorPause,
      createMonitor,
      updateMonitor,
      deleteMonitor,
      runTestCheck,
      fetchMonitorSchemas,
      captureMonitorSchema,
      saveMonitorSchema,
      acceptMonitorSchema,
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
      acceptMonitorSchema,
      acceptSchemaChanges,
      acknowledgeIncident,
      addChannel,
      auth.isLoading,
      captureBaseline,
      captureMonitorSchema,
      channels,
      channelsError,
      channelsLoading,
      createMonitor,
      dashboardSummary,
      dashboardSummaryError,
      dashboardSummaryLoading,
      deleteAccount,
      deleteMonitor,
      exportWorkspaceJson,
      fetchIncidentsPage,
      fetchMonitorChecks,
      fetchMonitorDetail,
      fetchMonitorSchemas,
      fetchMonitorStats,
      fetchMonitorsPage,
      incidents,
      incidentsError,
      incidentsLoading,
      monitors,
      monitorsError,
      monitorsLoading,
      refreshChannels,
      refreshDashboardSummary,
      refreshIncidents,
      refreshMonitors,
      refreshSessions,
      removeChannel,
      resendChannelVerification,
      revokeOtherSessions,
      revokeSession,
      runTestCheck,
      saveMonitorSchema,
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
