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
import { apiFetch, ApiError } from "@/lib/api";
import type {
  ActiveSession,
  AlertChannel,
  CheckRecord,
  Incident,
  Monitor,
  MonitorFormInput,
  MonitorStatus,
  SessionUser,
  ThemeMode,
  ToastNotice,
} from "./types";

const THEME_KEY = "driftwatch_theme";

function makeSeries(baseAvg: number, baseP95: number, seed: number) {
  const labels = [
    "00:00",
    "01:00",
    "02:00",
    "03:00",
    "04:00",
    "05:00",
    "06:00",
    "07:00",
    "08:00",
    "09:00",
    "10:00",
    "11:00",
    "12:00",
    "13:00",
    "14:00",
    "15:00",
    "16:00",
    "17:00",
    "18:00",
    "19:00",
    "20:00",
    "21:00",
    "22:00",
    "23:00",
  ];
  return labels.map((label, idx) => {
    const wave = Math.sin((idx + seed) * 0.7) * 0.18 + Math.cos((idx + seed) * 0.35) * 0.1;
    const spike = idx === 6 ? 0.35 : idx === 15 ? 0.24 : 0;
    const avgMs = Math.max(24, Math.round(baseAvg * (1 + wave + spike * 0.6)));
    const p95Ms = Math.max(avgMs + 18, Math.round(baseP95 * (0.78 + wave * 0.55 + spike)));
    return { label, avgMs, p95Ms };
  });
}

function makeBars(
  count: number,
  degradedIdx: number[],
  downIdx: number[] = []
): ("up" | "degraded" | "down")[] {
  return Array.from({ length: count }, (_, i) => {
    if (downIdx.includes(i)) return "down";
    if (degradedIdx.includes(i)) return "degraded";
    return "up";
  });
}

const INITIAL_MONITORS: Monitor[] = [
  {
    id: "checkout-api",
    name: "Checkout API",
    url: "https://api.northstar.dev/v1/checkout",
    method: "POST",
    status: "degraded",
    latencyMs: 428,
    avgLatencyMs: 164,
    p95LatencyMs: 428,
    uptime24h: "99.86%",
    uptime7d: "99.92%",
    uptime30d: "99.94%",
    lastCheckAgo: "18s ago",
    expectedCodes: "200, 204",
    timeoutSec: 10,
    intervalMin: 5,
    latencyThresholdMs: 500,
    failureThreshold: 3,
    headers: [{ key: "Authorization", value: "Bearer dw_live_98a7c1e2", masked: true }],
    bodyJson: '{ "dry_run": true, "cart_id": "probe-cart" }',
    baselineVersion: 12,
    latestVersion: 13,
    schemaDiffs: [
      {
        id: "sd-1",
        path: "$.payment.currency",
        kind: "missing",
        summary: "string → absent",
        beforeType: "string",
        afterType: "absent",
      },
      {
        id: "sd-2",
        path: "$.payment.fee_cents",
        kind: "added",
        summary: "absent → integer",
        beforeType: "absent",
        afterType: "integer",
      },
      {
        id: "sd-3",
        path: "$.order.total",
        kind: "type_changed",
        summary: "number → string",
        beforeType: "number",
        afterType: "string",
      },
    ],
    latencySeries: makeSeries(164, 428, 1),
    uptimeBars: {
      "24h": makeBars(24, [15, 16, 17, 19]),
      "7d": makeBars(28, [8, 22, 23, 25]),
      "30d": makeBars(30, [4, 18, 26, 28, 29]),
    },
    recentChecks: [
      {
        id: "chk-1",
        timestampUtc: "12:45:00",
        status: "degraded",
        httpCode: 200,
        latencyMs: 428,
        message: "Schema drift detected on 3 fields",
        schemaVersion: 13,
      },
      {
        id: "chk-2",
        timestampUtc: "12:40:00",
        status: "degraded",
        httpCode: 200,
        latencyMs: 417,
        message: "Schema drift detected on 3 fields",
        schemaVersion: 13,
      },
      {
        id: "chk-3",
        timestampUtc: "12:35:00",
        status: "degraded",
        httpCode: 200,
        latencyMs: 395,
        message: "Schema drift detected on 3 fields",
        schemaVersion: 13,
      },
      {
        id: "chk-4",
        timestampUtc: "12:30:00",
        status: "up",
        httpCode: 200,
        latencyMs: 151,
        message: "Response matched baseline v12",
        schemaVersion: 12,
      },
      {
        id: "chk-5",
        timestampUtc: "12:25:00",
        status: "up",
        httpCode: 200,
        latencyMs: 157,
        message: "Response matched baseline v12",
        schemaVersion: 12,
      },
    ],
  },
  {
    id: "auth-api",
    name: "Auth API",
    url: "https://auth.northstar.dev/healthz",
    method: "GET",
    status: "up",
    latencyMs: 82,
    avgLatencyMs: 74,
    p95LatencyMs: 124,
    uptime24h: "100%",
    uptime7d: "100%",
    uptime30d: "99.99%",
    lastCheckAgo: "24s ago",
    expectedCodes: "200",
    timeoutSec: 5,
    intervalMin: 1,
    latencyThresholdMs: 250,
    failureThreshold: 3,
    headers: [{ key: "X-Probe-Region", value: "global", masked: false }],
    bodyJson: "",
    baselineVersion: 7,
    latestVersion: 7,
    schemaDiffs: [],
    latencySeries: makeSeries(74, 124, 3),
    uptimeBars: {
      "24h": makeBars(24, []),
      "7d": makeBars(28, []),
      "30d": makeBars(30, [11]),
    },
    recentChecks: [
      {
        id: "a-1",
        timestampUtc: "12:45:00",
        status: "up",
        httpCode: 200,
        latencyMs: 82,
        message: "Healthy",
        schemaVersion: 7,
      },
      {
        id: "a-2",
        timestampUtc: "12:44:00",
        status: "up",
        httpCode: 200,
        latencyMs: 76,
        message: "Healthy",
        schemaVersion: 7,
      },
    ],
  },
  {
    id: "billing-api",
    name: "Billing API",
    url: "https://billing.northstar.dev/health",
    method: "GET",
    status: "down",
    latencyMs: null,
    avgLatencyMs: 210,
    p95LatencyMs: 640,
    uptime24h: "98.70%",
    uptime7d: "99.41%",
    uptime30d: "99.68%",
    lastCheckAgo: "32s ago",
    expectedCodes: "200",
    timeoutSec: 10,
    intervalMin: 1,
    latencyThresholdMs: 450,
    failureThreshold: 3,
    headers: [{ key: "Authorization", value: "Bearer dw_bill_6610a", masked: true }],
    bodyJson: "",
    baselineVersion: 4,
    latestVersion: 4,
    schemaDiffs: [],
    latencySeries: makeSeries(210, 520, 5),
    uptimeBars: {
      "24h": makeBars(24, [], [21, 22, 23]),
      "7d": makeBars(28, [12], [26, 27]),
      "30d": makeBars(30, [10, 19], [28, 29]),
    },
    recentChecks: [
      {
        id: "b-1",
        timestampUtc: "12:42:00",
        status: "down",
        httpCode: 503,
        latencyMs: 1120,
        message: "HTTP 503 Service Unavailable (us-east-1)",
        schemaVersion: 4,
      },
      {
        id: "b-2",
        timestampUtc: "12:41:00",
        status: "down",
        httpCode: 503,
        latencyMs: 1040,
        message: "HTTP 503 Service Unavailable (eu-west-1)",
        schemaVersion: 4,
      },
      {
        id: "b-3",
        timestampUtc: "12:40:00",
        status: "down",
        httpCode: 503,
        latencyMs: 990,
        message: "HTTP 503 Service Unavailable (us-east-1)",
        schemaVersion: 4,
      },
    ],
  },
  {
    id: "search-api",
    name: "Search API",
    url: "https://search.northstar.dev/health",
    method: "GET",
    status: "degraded",
    latencyMs: 765,
    avgLatencyMs: 390,
    p95LatencyMs: 765,
    uptime24h: "99.96%",
    uptime7d: "99.94%",
    uptime30d: "99.95%",
    lastCheckAgo: "40s ago",
    expectedCodes: "200",
    timeoutSec: 10,
    intervalMin: 5,
    latencyThresholdMs: 500,
    failureThreshold: 3,
    headers: [],
    bodyJson: "",
    baselineVersion: 9,
    latestVersion: 9,
    schemaDiffs: [],
    latencySeries: makeSeries(390, 765, 7),
    uptimeBars: {
      "24h": makeBars(24, [18, 20, 21, 22, 23]),
      "7d": makeBars(28, [20, 24, 27]),
      "30d": makeBars(30, [14, 27, 29]),
    },
    recentChecks: [
      {
        id: "s-1",
        timestampUtc: "12:44:00",
        status: "degraded",
        httpCode: 200,
        latencyMs: 765,
        message: "Latency exceeded 500 ms threshold",
        schemaVersion: 9,
      },
    ],
  },
  {
    id: "webhooks-api",
    name: "Webhooks Dispatcher",
    url: "https://hooks.northstar.dev/v1/ready",
    method: "GET",
    status: "up",
    latencyMs: 112,
    avgLatencyMs: 98,
    p95LatencyMs: 158,
    uptime24h: "100%",
    uptime7d: "99.98%",
    uptime30d: "99.97%",
    lastCheckAgo: "48s ago",
    expectedCodes: "200",
    timeoutSec: 8,
    intervalMin: 5,
    latencyThresholdMs: 400,
    failureThreshold: 3,
    headers: [],
    bodyJson: "",
    baselineVersion: 3,
    latestVersion: 3,
    schemaDiffs: [],
    latencySeries: makeSeries(98, 158, 9),
    uptimeBars: {
      "24h": makeBars(24, []),
      "7d": makeBars(28, []),
      "30d": makeBars(30, [6]),
    },
    recentChecks: [],
  },
  {
    id: "inventory-api",
    name: "Inventory Service",
    url: "https://inventory.northstar.dev/v2/status",
    method: "GET",
    status: "up",
    latencyMs: 136,
    avgLatencyMs: 121,
    p95LatencyMs: 210,
    uptime24h: "100%",
    uptime7d: "100%",
    uptime30d: "99.96%",
    lastCheckAgo: "54s ago",
    expectedCodes: "200",
    timeoutSec: 10,
    intervalMin: 5,
    latencyThresholdMs: 450,
    failureThreshold: 3,
    headers: [],
    bodyJson: "",
    baselineVersion: 5,
    latestVersion: 5,
    schemaDiffs: [],
    latencySeries: makeSeries(121, 210, 11),
    uptimeBars: {
      "24h": makeBars(24, []),
      "7d": makeBars(28, []),
      "30d": makeBars(30, []),
    },
    recentChecks: [],
  },
  {
    id: "notifications-api",
    name: "Notifications Worker",
    url: "https://notify.northstar.dev/health",
    method: "HEAD",
    status: "up",
    latencyMs: 61,
    avgLatencyMs: 54,
    p95LatencyMs: 88,
    uptime24h: "100%",
    uptime7d: "100%",
    uptime30d: "100%",
    lastCheckAgo: "1m ago",
    expectedCodes: "200, 204",
    timeoutSec: 5,
    intervalMin: 5,
    latencyThresholdMs: 300,
    failureThreshold: 3,
    headers: [],
    bodyJson: "",
    baselineVersion: 2,
    latestVersion: 2,
    schemaDiffs: [],
    latencySeries: makeSeries(54, 88, 13),
    uptimeBars: {
      "24h": makeBars(24, []),
      "7d": makeBars(28, []),
      "30d": makeBars(30, []),
    },
    recentChecks: [],
  },
  {
    id: "analytics-ingest",
    name: "Analytics Ingest",
    url: "https://events.northstar.dev/v1/ping",
    method: "GET",
    status: "up",
    latencyMs: 95,
    avgLatencyMs: 89,
    p95LatencyMs: 145,
    uptime24h: "100%",
    uptime7d: "99.95%",
    uptime30d: "99.91%",
    lastCheckAgo: "1m ago",
    expectedCodes: "200",
    timeoutSec: 10,
    intervalMin: 15,
    latencyThresholdMs: 350,
    failureThreshold: 3,
    headers: [],
    bodyJson: "",
    baselineVersion: 6,
    latestVersion: 6,
    schemaDiffs: [],
    latencySeries: makeSeries(89, 145, 15),
    uptimeBars: {
      "24h": makeBars(24, []),
      "7d": makeBars(28, [3]),
      "30d": makeBars(30, [9, 10]),
    },
    recentChecks: [],
  },
  {
    id: "legacy-export",
    name: "Legacy CSV Export",
    url: "https://exports.northstar.dev/v1/health",
    method: "GET",
    status: "paused",
    latencyMs: null,
    avgLatencyMs: 310,
    p95LatencyMs: 490,
    uptime24h: "99.20%",
    uptime7d: "99.20%",
    uptime30d: "98.80%",
    lastCheckAgo: "Paused 2h ago",
    expectedCodes: "200",
    timeoutSec: 20,
    intervalMin: 30,
    latencyThresholdMs: 800,
    failureThreshold: 3,
    headers: [],
    bodyJson: "",
    baselineVersion: 1,
    latestVersion: 1,
    schemaDiffs: [],
    latencySeries: makeSeries(310, 490, 17),
    uptimeBars: {
      "24h": makeBars(24, []),
      "7d": makeBars(28, []),
      "30d": makeBars(30, []),
    },
    recentChecks: [],
  },
];

const INITIAL_INCIDENTS: Incident[] = [
  {
    id: "inc-184",
    code: "INC-0184",
    title: "Billing API returned 503",
    monitorId: "billing-api",
    monitorName: "Billing API",
    kind: "availability",
    state: "open",
    timeUtc: "21 Dec, 12:42",
    startedAgo: "12:42 UTC",
    summary: "3 consecutive HTTP 503 responses detected from us-east-1 and eu-west-1.",
    timeline: [
      {
        id: "t-1",
        timeUtc: "12:43",
        text: "Alert delivered · Email delivered to oncall@northstar.dev.",
        actor: "Notifier",
      },
      {
        id: "t-2",
        timeUtc: "12:42",
        text: "Incident opened · Failure threshold reached: 3 consecutive checks.",
        actor: "Worker",
      },
      {
        id: "t-3",
        timeUtc: "12:32",
        text: "First failed check · GET /health returned HTTP 503 in us-east-1.",
        actor: "Probe",
      },
    ],
  },
  {
    id: "inc-183",
    code: "INC-0183",
    title: "Search p95 exceeded 500 ms",
    monitorId: "search-api",
    monitorName: "Search API",
    kind: "latency",
    state: "open",
    timeUtc: "21 Dec, 12:28",
    startedAgo: "12:28 UTC",
    summary: "Rolling p95 latency climbed to 765 ms against the 500 ms threshold.",
    timeline: [
      {
        id: "t-4",
        timeUtc: "12:29",
        text: "Alert delivered · Slack notification sent to #ops-latency.",
        actor: "Notifier",
      },
      {
        id: "t-5",
        timeUtc: "12:28",
        text: "Incident opened · Rolling p95 exceeded 500 ms for 3 consecutive windows.",
        actor: "Worker",
      },
    ],
  },
  {
    id: "inc-182",
    code: "INC-0182",
    title: "Checkout response fields changed",
    monitorId: "checkout-api",
    monitorName: "Checkout API",
    kind: "schema",
    state: "open",
    timeUtc: "21 Dec, 11:54",
    startedAgo: "11:54 UTC",
    summary: "3 JSON schema differences detected between Baseline v12 and Latest v13.",
    timeline: [
      {
        id: "t-6",
        timeUtc: "11:55",
        text: "Alert delivered · Email sent to oncall@northstar.dev.",
        actor: "Notifier",
      },
      {
        id: "t-7",
        timeUtc: "11:54",
        text: "Schema drift · $.payment.currency missing, $.payment.fee_cents added, $.order.total type changed.",
        actor: "Diff Engine",
      },
    ],
  },
  {
    id: "inc-179",
    code: "INC-0179",
    title: "Auth API TLS handshake spike",
    monitorId: "auth-api",
    monitorName: "Auth API",
    kind: "latency",
    state: "resolved",
    timeUtc: "20 Dec, 18:10",
    startedAgo: "Yesterday",
    summary: "Latency recovered to 82 ms after edge certificate cache warmed.",
    timeline: [
      {
        id: "t-8",
        timeUtc: "18:24",
        text: "Incident resolved · 3 healthy checks below 250 ms.",
        actor: "Worker",
      },
      {
        id: "t-9",
        timeUtc: "18:10",
        text: "Incident opened · p95 latency hit 342 ms in eu-west-1.",
        actor: "Probe",
      },
    ],
  },
  {
    id: "inc-176",
    code: "INC-0176",
    title: "Inventory Service timeout",
    monitorId: "inventory-api",
    monitorName: "Inventory Service",
    kind: "availability",
    state: "resolved",
    timeUtc: "19 Dec, 09:14",
    startedAgo: "2 days ago",
    summary: "Upstream read replica failover completed and HTTP 200 restored.",
    timeline: [
      {
        id: "t-10",
        timeUtc: "09:22",
        text: "Incident resolved · Endpoint responding in 128 ms.",
        actor: "Worker",
      },
      {
        id: "t-11",
        timeUtc: "09:14",
        text: "Incident opened · Timeout after 10,000 ms across 3 probes.",
        actor: "Probe",
      },
    ],
  },
];

const INITIAL_CHANNELS: AlertChannel[] = [
  {
    id: "ch-1",
    kind: "email",
    label: "On-call email",
    target: "oncall@northstar.dev",
    verified: true,
    lastDelivery: "Test alert delivered today at 09:00 UTC.",
  },
  {
    id: "ch-2",
    kind: "webhook",
    label: "Incident webhook",
    target: "https://hooks.northstar.dev/driftwatch",
    verified: false,
    lastDelivery: "Confirm receipt of the verification ping to enable delivery.",
  },
];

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
  theme: ThemeMode;
  setTheme: (next: ThemeMode) => void;
  monitors: Monitor[];
  incidents: Incident[];
  channels: AlertChannel[];
  sessions: ActiveSession[];
  toasts: ToastNotice[];
  toast: (text: string, tone?: ToastNotice["tone"]) => void;
  toggleMonitorPause: (id: string) => void;
  createMonitor: (input: MonitorFormInput) => Monitor;
  updateMonitor: (id: string, input: MonitorFormInput) => void;
  deleteMonitor: (id: string) => void;
  runTestCheck: (input: MonitorFormInput) => Promise<CheckRecord>;
  captureBaseline: (monitorId: string) => void;
  acceptSchemaChanges: (monitorId: string) => void;
  acknowledgeIncident: (incidentId: string) => void;
  resolveIncident: (incidentId: string) => void;
  addChannel: (label: string, target: string, kind: AlertChannel["kind"]) => void;
  verifyChannel: (id: string) => void;
  removeChannel: (id: string) => void;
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
  const [monitors, setMonitors] = useState<Monitor[]>(INITIAL_MONITORS);
  const [incidents, setIncidents] = useState<Incident[]>(INITIAL_INCIDENTS);
  const [channels, setChannels] = useState<AlertChannel[]>(INITIAL_CHANNELS);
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

  const toggleMonitorPause = useCallback(
    (id: string) => {
      setMonitors((prev) =>
        prev.map((m) => {
          if (m.id !== id) return m;
          if (m.status !== "paused") {
            toast(`${m.name} paused`, "success");
            return {
              ...m,
              status: "paused",
              lastCheckAgo: "Paused just now",
            };
          }
          const openForMonitor = incidents.filter(
            (inc) => inc.monitorId === m.id && inc.state !== "resolved"
          );
          const resumedStatus: MonitorStatus = openForMonitor.some(
            (inc) => inc.kind === "availability"
          )
            ? "down"
            : openForMonitor.length > 0
            ? "degraded"
            : "up";
          toast(`${m.name} resumed`, "success");
          return {
            ...m,
            status: resumedStatus,
            lastCheckAgo: "Just now",
          };
        })
      );
    },
    [incidents, toast]
  );

  const createMonitor = useCallback(
    (input: MonitorFormInput): Monitor => {
      const slugBase = input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const id = `${slugBase || "monitor"}-${Math.floor(100 + (monitors.length + 1) * 7)}`;
      const created: Monitor = {
        id,
        name: input.name.trim(),
        url: input.url.trim(),
        method: input.method,
        status: "up",
        latencyMs: 118,
        avgLatencyMs: 118,
        p95LatencyMs: 164,
        uptime24h: "100%",
        uptime7d: "100%",
        uptime30d: "100%",
        lastCheckAgo: "Just now",
        expectedCodes: input.expectedCodes,
        timeoutSec: input.timeoutSec,
        intervalMin: input.intervalMin,
        latencyThresholdMs: input.latencyThresholdMs,
        failureThreshold: input.failureThreshold,
        headers: input.headers,
        bodyJson: input.bodyJson,
        baselineVersion: 1,
        latestVersion: 1,
        schemaDiffs: [],
        latencySeries: makeSeries(118, 164, monitors.length + 4),
        uptimeBars: {
          "24h": makeBars(24, []),
          "7d": makeBars(28, []),
          "30d": makeBars(30, []),
        },
        recentChecks: [
          {
            id: `chk-${Date.now()}`,
            timestampUtc: new Date().toISOString().slice(11, 19),
            status: "up",
            httpCode: 200,
            latencyMs: 118,
            message: "Initial baseline v1 captured",
            schemaVersion: 1,
          },
        ],
      };
      setMonitors((prev) => [created, ...prev]);
      toast(`Monitor "${created.name}" saved`, "success");
      return created;
    },
    [monitors.length, toast]
  );

  const updateMonitor = useCallback(
    (id: string, input: MonitorFormInput) => {
      setMonitors((prev) =>
        prev.map((m) =>
          m.id === id
            ? {
                ...m,
                name: input.name.trim(),
                url: input.url.trim(),
                method: input.method,
                expectedCodes: input.expectedCodes,
                timeoutSec: input.timeoutSec,
                intervalMin: input.intervalMin,
                latencyThresholdMs: input.latencyThresholdMs,
                failureThreshold: input.failureThreshold,
                headers: input.headers,
                bodyJson: input.bodyJson,
              }
            : m
        )
      );
      toast(`Monitor "${input.name}" updated`, "success");
    },
    [toast]
  );

  const deleteMonitor = useCallback(
    (id: string) => {
      setMonitors((prev) => prev.filter((m) => m.id !== id));
      toast("Monitor deleted");
    },
    [toast]
  );

  const runTestCheck = useCallback(async (input: MonitorFormInput): Promise<CheckRecord> => {
    await new Promise((resolve) => window.setTimeout(resolve, 420));
    const codes = input.expectedCodes
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    const expectedCode = codes[0] ?? 200;
    const isHttps = /^https?:\/\//i.test(input.url.trim());
    const simulatedMs = Math.max(48, Math.min(input.latencyThresholdMs - 40, 142));
    return {
      id: `test-${Date.now()}`,
      timestampUtc: new Date().toISOString().slice(11, 19),
      status: isHttps ? "up" : "down",
      httpCode: isHttps ? expectedCode : 400,
      latencyMs: isHttps ? simulatedMs : null,
      message: isHttps
        ? `${input.method} ${input.url.trim()} returned HTTP ${expectedCode} in ${simulatedMs} ms · Schema valid`
        : "Invalid URL scheme — expected http:// or https://",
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
    (incidentId: string) => {
      setIncidents((prev) =>
        prev.map((inc) =>
          inc.id === incidentId
            ? {
                ...inc,
                state: "acknowledged",
                timeline: [
                  {
                    id: `t-${Date.now()}`,
                    timeUtc: new Date().toISOString().slice(11, 16),
                    text: `Incident acknowledged by ${user?.name ?? "Maya Chen"}.`,
                    actor: user?.name ?? "Operator",
                  },
                  ...inc.timeline,
                ],
              }
            : inc
        )
      );
      toast("Incident acknowledged", "success");
    },
    [toast, user?.name]
  );

  const resolveIncident = useCallback(
    (incidentId: string) => {
      const target = incidents.find((inc) => inc.id === incidentId);
      setIncidents((prev) =>
        prev.map((inc) =>
          inc.id === incidentId
            ? {
                ...inc,
                state: "resolved",
                timeline: [
                  {
                    id: `t-${Date.now()}`,
                    timeUtc: new Date().toISOString().slice(11, 16),
                    text: `Incident marked resolved by ${user?.name ?? "Maya Chen"}.`,
                    actor: user?.name ?? "Operator",
                  },
                  ...inc.timeline,
                ],
              }
            : inc
        )
      );

      if (target) {
        const remainingForMonitor = incidents.filter(
          (inc) =>
            inc.id !== incidentId &&
            inc.monitorId === target.monitorId &&
            inc.state !== "resolved"
        );
        setMonitors((prev) =>
          prev.map((m) => {
            if (m.id !== target.monitorId) return m;
            const nextSchema =
              target.kind === "schema"
                ? { baselineVersion: m.latestVersion, schemaDiffs: [] }
                : {};
            if (m.status === "paused") {
              return { ...m, ...nextSchema };
            }
            const nextStatus: MonitorStatus = remainingForMonitor.some(
              (inc) => inc.kind === "availability"
            )
              ? "down"
              : remainingForMonitor.length > 0
              ? "degraded"
              : "up";
            return {
              ...m,
              ...nextSchema,
              status: nextStatus,
              latencyMs:
                nextStatus === "up" && m.latencyMs === null ? m.avgLatencyMs : m.latencyMs,
              lastCheckAgo: "Just now",
            };
          })
        );
      }
      toast("Incident resolved", "success");
    },
    [incidents, toast, user?.name]
  );

  const addChannel = useCallback(
    (label: string, target: string, kind: AlertChannel["kind"]) => {
      const next: AlertChannel = {
        id: `ch-${Date.now()}`,
        kind,
        label: label.trim() || (kind === "email" ? "Alert email" : "Webhook endpoint"),
        target: target.trim(),
        verified: false,
        lastDelivery: "Confirm receipt of the verification ping to enable delivery.",
      };
      setChannels((prev) => [...prev, next]);
      toast("Alert channel added — pending verification", "success");
    },
    [toast]
  );

  const verifyChannel = useCallback(
    (id: string) => {
      setChannels((prev) =>
        prev.map((ch) =>
          ch.id === id
            ? {
                ...ch,
                verified: true,
                lastDelivery: "Verification ping delivered just now.",
              }
            : ch
        )
      );
      toast("Alert channel verified", "success");
    },
    [toast]
  );

  const removeChannel = useCallback(
    (id: string) => {
      setChannels((prev) => prev.filter((ch) => ch.id !== id));
      toast("Alert channel removed");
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
      theme,
      setTheme,
      monitors,
      incidents,
      channels,
      sessions,
      toasts,
      toast,
      toggleMonitorPause,
      createMonitor,
      updateMonitor,
      deleteMonitor,
      runTestCheck,
      captureBaseline,
      acceptSchemaChanges,
      acknowledgeIncident,
      resolveIncident,
      addChannel,
      verifyChannel,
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
      createMonitor,
      deleteAccount,
      deleteMonitor,
      exportWorkspaceJson,
      incidents,
      monitors,
      refreshSessions,
      removeChannel,
      resolveIncident,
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
      verifyChannel,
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
