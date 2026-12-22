export type MonitorStatus = "pending" | "up" | "degraded" | "down" | "paused";
export type HttpMethod = "GET" | "HEAD" | "POST";
export type IncidentKind = "availability" | "latency" | "schema";
export type IncidentState = "open" | "acknowledged" | "resolved";
export type SchemaChangeKind = "missing" | "added" | "type_changed";
export type ThemeMode = "light" | "dark";
export type DashboardNavId = "dashboard" | "monitors" | "incidents" | "settings";

export interface MonitorHeaderEntry {
  key: string;
  value: string;
  masked?: boolean;
}

export interface SchemaFieldDiff {
  id: string;
  path: string;
  kind: SchemaChangeKind;
  summary: string;
  beforeType?: string;
  afterType?: string;
  accepted?: boolean;
}

export interface SchemaDiffSummary {
  schemaVersionId: string;
  version: number;
  diffs: SchemaFieldDiff[];
  totalDiffs: number;
}

export interface SchemaVersionRecord {
  id: string;
  monitorId: string;
  version: number;
  schema: Record<string, unknown>;
  baselineSample: unknown;
  isActive: boolean;
  createdAt: string;
}

export interface CheckRecord {
  id: string;
  timestampUtc: string;
  status: MonitorStatus;
  httpCode: number | null;
  latencyMs: number | null;
  message: string;
  schemaVersion: number;
  schemaVersionId?: string | null;
  schemaDiff?: SchemaDiffSummary | null;
  latencyAnomaly?: boolean;
  schemaDrift?: boolean;
  failureSample?: {
    errorType?: string;
    message?: string;
    bodyPreview?: unknown;
    truncated?: boolean;
  } | null;
}

export interface LatencySeriesPoint {
  label: string;
  timestamp?: string;
  avgMs: number;
  p95Ms: number;
}

export interface DashboardSummary {
  monitors: {
    total: number;
    pending: number;
    up: number;
    degraded: number;
    down: number;
    paused: number;
  };
  openIncidents: number;
}

export interface MonitorStats {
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
    series: LatencySeriesPoint[];
  };
}

export interface Monitor {
  id: string;
  name: string;
  url: string;
  method: HttpMethod;
  status: MonitorStatus;
  latencyMs: number | null;
  avgLatencyMs: number;
  p95LatencyMs: number;
  uptime24h: string;
  uptime7d: string;
  uptime30d: string;
  lastCheckAgo: string;
  expectedCodes: string;
  timeoutSec: number;
  intervalMin: number;
  latencyThresholdMs: number;
  failureThreshold: number;
  headers: MonitorHeaderEntry[];
  bodyJson: string;
  hasBody?: boolean;
  baselineVersion: number;
  latestVersion: number;
  schemaDiffs: SchemaFieldDiff[];
  latencySeries: LatencySeriesPoint[];
  uptimeBars: {
    "24h": ("up" | "degraded" | "down")[];
    "7d": ("up" | "degraded" | "down")[];
    "30d": ("up" | "degraded" | "down")[];
  };
  recentChecks: CheckRecord[];
}

export interface IncidentTimelineEntry {
  id: string;
  timeUtc: string;
  text: string;
  actor: string;
}

export interface Incident {
  id: string;
  code: string;
  title: string;
  monitorId: string;
  monitorName: string;
  kind: IncidentKind;
  state: IncidentState;
  timeUtc: string;
  startedAgo: string;
  summary: string;
  diffs?: SchemaFieldDiff[];
  latencyDetails?: {
    latencyMs?: number | null;
    thresholdMs?: number | null;
    medianMs?: number | null;
    baselineSamples?: number | null;
  };
  timeline: IncidentTimelineEntry[];
}

export interface AlertChannel {
  id: string;
  kind: "email" | "webhook" | "slack";
  label: string;
  target: string;
  verified: boolean;
  lastDelivery?: string;
}

export interface ActiveSession {
  id: string;
  device: string;
  location: string;
  lastActive: string;
  current: boolean;
  createdAt?: string;
  expiresAt?: string;
}

export interface SessionUser {
  id?: string;
  name: string;
  email: string;
  githubConnected?: boolean;
  googleConnected?: boolean;
  createdAt?: string;
  provider?: string;
}

export interface ToastNotice {
  id: number;
  text: string;
  tone?: "neutral" | "success" | "warn";
}

export interface MonitorFormInput {
  name: string;
  url: string;
  method: HttpMethod;
  expectedCodes: string;
  timeoutSec: number;
  intervalMin: number;
  latencyThresholdMs: number;
  failureThreshold: number;
  headers: MonitorHeaderEntry[];
  bodyJson: string;
}
