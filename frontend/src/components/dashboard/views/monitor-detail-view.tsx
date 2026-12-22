"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Code2, Edit3, PauseCircle, Play } from "lucide-react";
import { ApiError, type PaginationMeta } from "@/lib/api";
import { useDriftWatch } from "@/features/driftwatch/store";
import type {
  CheckRecord,
  MonitorStats,
  SchemaVersionRecord,
} from "@/features/driftwatch/types";
import { Land, RiseTitle, Segmented, StatusPill } from "../corbel-primitives";
import { LatencyAreaChart } from "./overview-view";

type UptimeRange = "24h" | "7d" | "30d";

export function MonitorDetailView({ monitorId }: { monitorId: string }) {
  const router = useRouter();
  const {
    monitors,
    fetchMonitorDetail,
    fetchMonitorStats,
    fetchMonitorChecks,
    fetchMonitorSchemas,
    captureMonitorSchema,
    saveMonitorSchema,
    acceptMonitorSchema,
    toggleMonitorPause,
  } = useDriftWatch();
  const monitor = monitors.find((m) => m.id === monitorId);

  const [range, setRange] = useState<UptimeRange>("24h");
  const [loading, setLoading] = useState(!monitor);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stats, setStats] = useState<MonitorStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [checksPage, setChecksPage] = useState(1);
  const [checks, setChecks] = useState<CheckRecord[]>([]);
  const [checksMeta, setChecksMeta] = useState<PaginationMeta | undefined>(undefined);
  const [checksLoading, setChecksLoading] = useState(true);
  const [checksError, setChecksError] = useState<string | null>(null);
  const [schemas, setSchemas] = useState<SchemaVersionRecord[]>([]);
  const [schemasLoading, setSchemasLoading] = useState(true);
  const [schemasError, setSchemasError] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [schemaBusy, setSchemaBusy] = useState<"capture" | "save" | "accept" | null>(null);
  const [schemaActionError, setSchemaActionError] = useState<string | null>(null);
  const [editingSchema, setEditingSchema] = useState(false);
  const [schemaDraft, setSchemaDraft] = useState("");
  const [schemaJsonError, setSchemaJsonError] = useState<string | null>(null);
  const [showSample, setShowSample] = useState(false);

  const loadSchemas = useCallback(async (silent = false) => {
    if (!silent) {
      setSchemasLoading(true);
      setSchemasError(null);
    }
    try {
      const list = await fetchMonitorSchemas(monitorId);
      setSchemas(list);
      setSelectedVersionId((prev) => {
        if (prev && list.some((v) => v.id === prev)) return prev;
        return list.find((v) => v.isActive)?.id ?? list[0]?.id ?? null;
      });
    } catch (err) {
      if (!silent) {
        setSchemasError(err instanceof ApiError ? err.message : "Failed to load schemas");
      }
    } finally {
      if (!silent) setSchemasLoading(false);
    }
  }, [fetchMonitorSchemas, monitorId]);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await fetchMonitorDetail(monitorId);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to load monitor");
    } finally {
      setLoading(false);
    }
  }, [fetchMonitorDetail, monitorId]);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);
    setStatsError(null);
    try {
      const next = await fetchMonitorStats(monitorId, range);
      setStats(next);
    } catch (err) {
      setStatsError(err instanceof ApiError ? err.message : "Failed to load statistics");
    } finally {
      setStatsLoading(false);
    }
  }, [fetchMonitorStats, monitorId, range]);

  const loadChecksPage = useCallback(
    async (nextPage: number, silent = false) => {
      if (!silent) {
        setChecksLoading(true);
        setChecksError(null);
      }
      try {
        const res = await fetchMonitorChecks(monitorId, nextPage, 10);
        setChecks(res.items);
        setChecksMeta(res.pagination);
        setChecksPage(nextPage);
      } catch (err) {
        if (!silent) {
          setChecksError(err instanceof ApiError ? err.message : "Failed to load checks");
        }
      } finally {
        if (!silent) setChecksLoading(false);
      }
    },
    [fetchMonitorChecks, monitorId],
  );

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      void loadDetail();
    });
    return () => cancelAnimationFrame(raf);
  }, [loadDetail]);

  useEffect(() => {
    let active = true;
    const raf = requestAnimationFrame(() => {
      if (active) void loadStats();
    });
    const intervalId = window.setInterval(() => {
      if (active) {
        void fetchMonitorStats(monitorId, range)
          .then((next) => {
            if (active) setStats(next);
          })
          .catch(() => {
            // keep current stats on transient poll error
          });
      }
    }, 30_000);
    return () => {
      active = false;
      cancelAnimationFrame(raf);
      window.clearInterval(intervalId);
    };
  }, [fetchMonitorStats, loadStats, monitorId, range]);

  useEffect(() => {
    let active = true;
    const raf = requestAnimationFrame(() => {
      if (active) {
        void loadChecksPage(1);
        void loadSchemas();
      }
    });
    return () => {
      active = false;
      cancelAnimationFrame(raf);
    };
  }, [loadChecksPage, loadSchemas]);

  useEffect(() => {
    let active = true;
    const intervalId = window.setInterval(() => {
      if (active) {
        void loadChecksPage(checksPage, true);
        void loadSchemas(true);
        void fetchMonitorDetail(monitorId).catch(() => {
          // ignore transient poll error
        });
      }
    }, 30_000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [checksPage, fetchMonitorDetail, loadChecksPage, loadSchemas, monitorId]);

  const activeSchemaVersion = schemas.find((v) => v.isActive) ?? schemas[0] ?? null;
  const inspectedSchemaVersion =
    schemas.find((v) => v.id === selectedVersionId) ?? activeSchemaVersion;
  const latestDriftedCheck = checks.find((c) => c.schemaDrift && c.schemaDiff?.diffs?.length);
  const latestDiffs = checks[0]?.schemaDrift ? (checks[0].schemaDiff?.diffs ?? []) : [];

  const handleCaptureBaseline = async () => {
    setSchemaBusy("capture");
    setSchemaActionError(null);
    try {
      const created = await captureMonitorSchema(monitorId);
      setSelectedVersionId(created.id);
      setEditingSchema(false);
      await Promise.all([loadSchemas(true), loadChecksPage(1, true), loadDetail()]);
    } catch (err) {
      setSchemaActionError(err instanceof ApiError ? err.message : "Failed to capture baseline");
    } finally {
      setSchemaBusy(null);
    }
  };

  const handleStartEditSchema = () => {
    if (!inspectedSchemaVersion) return;
    setSchemaDraft(JSON.stringify(inspectedSchemaVersion.schema, null, 2));
    setSchemaJsonError(null);
    setSchemaActionError(null);
    setEditingSchema(true);
  };

  const handleSaveEditedSchema = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(schemaDraft);
    } catch (err) {
      setSchemaJsonError(err instanceof Error ? err.message : "Invalid JSON");
      return;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      setSchemaJsonError("Schema must be a JSON object");
      return;
    }
    setSchemaBusy("save");
    setSchemaActionError(null);
    try {
      const created = await saveMonitorSchema(monitorId, parsed as Record<string, unknown>);
      setSelectedVersionId(created.id);
      setEditingSchema(false);
      await loadSchemas(true);
    } catch (err) {
      setSchemaActionError(err instanceof ApiError ? err.message : "Failed to save schema");
    } finally {
      setSchemaBusy(null);
    }
  };

  const handleAcceptChange = async () => {
    setSchemaBusy("accept");
    setSchemaActionError(null);
    try {
      const created = await acceptMonitorSchema(monitorId);
      setSelectedVersionId(created.id);
      await Promise.all([loadSchemas(true), loadChecksPage(1, true), loadDetail()]);
    } catch (err) {
      setSchemaActionError(
        err instanceof ApiError ? err.message : "Failed to accept schema drift",
      );
    } finally {
      setSchemaBusy(null);
    }
  };

  if (loading && !monitor) {
    return (
      <div className="dw-pane p-8 text-center">
        <p className="text-[16px] font-semibold">Loading monitor…</p>
        <p className="dw-muted mt-1 text-[13px]">Fetching endpoint details and recent checks.</p>
      </div>
    );
  }

  if (errorMsg && !monitor) {
    return (
      <div className="dw-pane p-8 text-center">
        <p className="text-[16px] font-semibold" style={{ color: "var(--cb-down)" }}>
          Unable to load monitor
        </p>
        <p className="dw-muted mt-1 text-[13px]">{errorMsg}</p>
        <div className="mt-4 flex justify-center gap-2">
          <button type="button" onClick={() => router.push("/monitors")} className="dw-btn dw-btn-sm">
            ← Back to all monitors
          </button>
          <button type="button" onClick={() => void loadDetail()} className="dw-btn dw-btn-ink dw-btn-sm">
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!monitor) {
    return (
      <div className="dw-pane p-8 text-center">
        <p className="text-[16px] font-semibold">Monitor not found</p>
        <p className="dw-muted mt-1 text-[13px]">
          This monitor may have been removed or the URL is invalid.
        </p>
        <button
          type="button"
          onClick={() => router.push("/monitors")}
          className="dw-btn dw-btn-ink mt-4"
        >
          ← Back to all monitors
        </button>
      </div>
    );
  }

  const rawUptime = stats?.uptime[range];
  const uptimePct =
    rawUptime !== null && rawUptime !== undefined
      ? `${rawUptime}%`
      : statsLoading && !stats
        ? "…"
        : "—";
  const bars = stats?.uptimeBars[range] ?? [];

  return (
    <div className="space-y-5">
      <div>
        <button
          type="button"
          onClick={() => router.push("/monitors")}
          className="dw-muted mb-3 inline-flex items-center gap-1.5 text-[13px] font-medium hover:text-[var(--cb-text)]"
        >
          ← All monitors
        </button>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="dw-faint font-mono text-[11px] uppercase tracking-[0.14em]">
              Monitoring / Endpoint
            </p>
            <div className="mt-1">
              <RiseTitle text={monitor.name} />
            </div>
            <p className="dw-muted mt-1 font-mono text-[12.5px]">
              {monitor.method} {monitor.url}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <StatusPill status={monitor.status} />
            <button
              type="button"
              onClick={() => void toggleMonitorPause(monitor.id)}
              className="dw-btn dw-btn-sm"
            >
              {monitor.status === "paused" ? (
                <>
                  <Play size={13} /> Resume
                </>
              ) : (
                <>
                  <PauseCircle size={13} /> Pause
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => router.push(`/monitors/${monitor.id}/edit`)}
              className="dw-btn dw-btn-sm"
            >
              <Edit3 size={13} /> Edit monitor
            </button>
          </div>
        </div>
      </div>

      {/* Top row: Uptime (4 cols) + Latency (8 cols) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Land i={0} label="Uptime" className="dw-pane flex flex-col justify-between p-6 xl:col-span-4">
          <div>
            <h2 className="text-[16px] font-semibold">Uptime</h2>
            <p className="dw-muted mt-0.5 text-[12.5px]">Successful checks in this range.</p>
            <div className="mt-4">
              <Segmented<UptimeRange>
                label="Uptime range"
                value={range}
                onChange={setRange}
                small
                items={[
                  { id: "24h", label: "24h" },
                  { id: "7d", label: "7d" },
                  { id: "30d", label: "30d" },
                ]}
              />
            </div>
          </div>

          <div className="mt-6">
            {statsError && !stats ? (
              <div>
                <p className="text-[13px] font-semibold" style={{ color: "var(--cb-down)" }}>
                  Unable to load uptime
                </p>
                <p className="dw-muted mt-1 text-[12px]">{statsError}</p>
                <button type="button" onClick={() => void loadStats()} className="dw-btn dw-btn-sm mt-3">
                  Retry
                </button>
              </div>
            ) : (
              <>
                <p className="text-[34px] font-semibold leading-none tracking-[-0.03em]">
                  {uptimePct}
                </p>
                <div className="mt-4 flex items-center gap-1" role="img" aria-label={`Uptime ticks (${range})`}>
                  {bars.length === 0 ? (
                    <span className="dw-faint font-mono text-[12px]">
                      {statsLoading ? "Loading check history…" : "No completed checks yet"}
                    </span>
                  ) : (
                    bars.map((state, idx) => (
                      <span
                        key={idx}
                        title={`${range} bucket ${idx + 1}: ${state}`}
                        className="h-7 flex-1 rounded-[3px] transition-transform hover:scale-y-110"
                        style={{
                          background:
                            state === "down"
                              ? "var(--cb-down)"
                              : state === "degraded"
                              ? "var(--cb-warn)"
                              : "var(--cb-up)",
                          opacity: state === "up" ? 0.85 : 0.95,
                        }}
                      />
                    ))
                  )}
                </div>
                <div className="mt-2 flex items-center justify-between font-mono text-[11px] dw-faint">
                  <span>{range} ago</span>
                  <span>Now</span>
                </div>
              </>
            )}
          </div>
        </Land>

        <Land i={1} label="Latency" className="dw-pane p-6 xl:col-span-8">
          <LatencyAreaChart
            series={stats?.latency.series ?? []}
            thresholdMs={monitor.latencyThresholdMs}
            avgMs={stats?.latency.avgMs ?? null}
            p95Ms={stats?.latency.p95Ms ?? null}
            range={range}
            onRangeChange={setRange}
            loading={statsLoading}
            error={statsError}
            onRetry={() => void loadStats()}
            title="Latency"
            sub={`Response time across completed checks (${range}).`}
          />
        </Land>
      </div>

      {/* Bottom row: Response schema (7 cols) + Recent checks (5 cols) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Land i={2} label="Response schema" className="dw-pane p-6 xl:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold">Response schema</h2>
              <p className="dw-muted mt-0.5 text-[12.5px]">
                Validate JSON responses against your active schema baseline with Ajv.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={schemaBusy !== null}
                onClick={() => void handleCaptureBaseline()}
                className="dw-btn dw-btn-sm"
              >
                <Code2 size={14} /> {schemaBusy === "capture" ? "Capturing…" : "Capture baseline"}
              </button>
              {activeSchemaVersion && !editingSchema && (
                <button
                  type="button"
                  disabled={schemaBusy !== null}
                  onClick={handleStartEditSchema}
                  className="dw-btn dw-btn-sm"
                >
                  <Edit3 size={14} /> Edit schema
                </button>
              )}
              {latestDiffs.length > 0 && (
                <button
                  type="button"
                  disabled={schemaBusy !== null}
                  onClick={() => void handleAcceptChange()}
                  className="dw-btn dw-btn-ink dw-btn-sm"
                >
                  <Check size={14} /> {schemaBusy === "accept" ? "Accepting…" : "Accept change"}
                </button>
              )}
            </div>
          </div>

          {schemaActionError && (
            <div
              className="mt-3 rounded-[12px] px-3.5 py-2.5 text-[12.5px]"
              style={{ color: "var(--cb-down)", background: "var(--cb-down-soft)" }}
            >
              {schemaActionError}
            </div>
          )}

          {schemasLoading && schemas.length === 0 ? (
            <div className="dw-well mt-4 rounded-[14px] p-5 text-center text-[13px] dw-muted">
              Loading schema versions…
            </div>
          ) : schemasError && schemas.length === 0 ? (
            <div className="dw-well mt-4 rounded-[14px] p-5 text-center">
              <p className="text-[13px] font-semibold" style={{ color: "var(--cb-down)" }}>
                Unable to load schemas
              </p>
              <p className="dw-muted mt-1 text-[12px]">{schemasError}</p>
              <button
                type="button"
                onClick={() => void loadSchemas()}
                className="dw-btn dw-btn-sm mt-3"
              >
                Retry
              </button>
            </div>
          ) : !activeSchemaVersion ? (
            <div className="dw-well mt-4 flex items-center gap-3 rounded-[14px] p-5 shadow-[inset_0_0_0_1px_var(--cb-line)]">
              <Code2 size={18} className="shrink-0 dw-muted" />
              <div>
                <p className="text-[13.5px] font-semibold">No baseline captured yet</p>
                <p className="dw-muted mt-0.5 text-[12.5px]">
                  Click &ldquo;Capture baseline&rdquo; to infer a JSON Schema from a live response.
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {/* Version history selector */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {schemas.map((ver) => {
                    const selected = inspectedSchemaVersion?.id === ver.id;
                    return (
                      <button
                        key={ver.id}
                        type="button"
                        onClick={() => {
                          setSelectedVersionId(ver.id);
                          setEditingSchema(false);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-mono text-[11.5px] font-semibold transition-colors ${
                          selected
                            ? "bg-[var(--cb-pill)] text-[var(--cb-on-pill)]"
                            : "bg-[var(--cb-well)] text-[var(--cb-muted)] shadow-[inset_0_0_0_1px_var(--cb-line)] hover:text-[var(--cb-text)]"
                        }`}
                      >
                        v{ver.version}
                        {ver.isActive ? " · active" : ""}
                      </button>
                    );
                  })}
                </div>
                {inspectedSchemaVersion && (
                  <span className="dw-faint font-mono text-[11px]">
                    {new Date(inspectedSchemaVersion.createdAt).toLocaleString()}
                  </span>
                )}
              </div>

              {/* Latest drift path diff */}
              {latestDiffs.length > 0 ? (
                <div className="dw-well divide-y divide-[var(--cb-line)] overflow-hidden rounded-[14px] shadow-[inset_0_0_0_1px_var(--cb-line)]">
                  {latestDiffs.map((diff) => {
                    const badge =
                      diff.kind === "missing"
                        ? { sym: "-", text: "Missing", color: "var(--cb-down)" }
                        : diff.kind === "added"
                          ? { sym: "+", text: "Added", color: "var(--cb-up)" }
                          : { sym: "~", text: "Type changed", color: "var(--cb-warn)" };

                    return (
                      <div
                        key={diff.id}
                        className="flex items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className="w-4 shrink-0 text-center font-mono text-[13px] font-bold"
                            style={{ color: badge.color }}
                          >
                            {badge.sym}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-mono text-[13px] font-semibold">{diff.path}</p>
                            <p className="dw-faint mt-0.5 font-mono text-[11.5px]">
                              {diff.beforeType && diff.afterType
                                ? `${diff.beforeType} → ${diff.afterType}`
                                : diff.summary}
                            </p>
                          </div>
                        </div>
                        <span
                          className="shrink-0 text-[12px] font-semibold"
                          style={{ color: badge.color }}
                        >
                          {badge.text}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="dw-well flex items-center justify-between gap-3 rounded-[14px] px-4 py-3 shadow-[inset_0_0_0_1px_var(--cb-line)]">
                  <div className="flex items-center gap-2.5">
                    <Check size={16} style={{ color: "var(--cb-up)" }} />
                    <span className="text-[13px] font-semibold">
                      {checks.length === 0
                        ? `Baseline v${activeSchemaVersion.version} saved — waiting for next check`
                        : latestDriftedCheck && checks[0]?.status === "up"
                          ? `Latest check matches active schema v${activeSchemaVersion.version}`
                          : `Response matches active schema v${activeSchemaVersion.version}`}
                    </span>
                  </div>
                </div>
              )}

              {/* Edit mode or read-only JSON Schema viewer (strictly plain text) */}
              {editingSchema ? (
                <div className="space-y-2.5">
                  <textarea
                    value={schemaDraft}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSchemaDraft(val);
                      try {
                        const parsed = JSON.parse(val);
                        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
                          setSchemaJsonError("Schema must be a JSON object");
                        } else {
                          setSchemaJsonError(null);
                        }
                      } catch (err) {
                        setSchemaJsonError(err instanceof Error ? err.message : "Invalid JSON");
                      }
                    }}
                    rows={12}
                    spellCheck={false}
                    aria-label="Edit JSON Schema"
                    className="dw-input w-full font-mono text-[12px] leading-relaxed"
                  />
                  {schemaJsonError && (
                    <p className="font-mono text-[11.5px]" style={{ color: "var(--cb-down)" }}>
                      JSON error: {schemaJsonError}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(schemaJsonError) || schemaBusy !== null}
                      onClick={() => void handleSaveEditedSchema()}
                      className="dw-btn dw-btn-ink dw-btn-sm"
                    >
                      {schemaBusy === "save" ? "Saving…" : "Save schema"}
                    </button>
                    <button
                      type="button"
                      disabled={schemaBusy !== null}
                      onClick={() => {
                        setEditingSchema(false);
                        setSchemaJsonError(null);
                        setSchemaActionError(null);
                      }}
                      className="dw-btn dw-btn-sm"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : inspectedSchemaVersion ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="dw-faint font-mono text-[11px] uppercase tracking-[0.08em]">
                      JSON Schema v{inspectedSchemaVersion.version}
                    </span>
                    {inspectedSchemaVersion.baselineSample !== null &&
                      inspectedSchemaVersion.baselineSample !== undefined && (
                        <button
                          type="button"
                          onClick={() => setShowSample((v) => !v)}
                          className="dw-muted font-mono text-[11px] hover:text-[var(--cb-text)]"
                        >
                          {showSample ? "Hide redacted sample" : "View redacted sample"}
                        </button>
                      )}
                  </div>
                  <pre className="dw-well max-h-60 overflow-auto rounded-[14px] p-3.5 font-mono text-[11.5px] leading-relaxed shadow-[inset_0_0_0_1px_var(--cb-line)]">
                    {JSON.stringify(inspectedSchemaVersion.schema, null, 2)}
                  </pre>
                  {showSample &&
                    inspectedSchemaVersion.baselineSample !== null &&
                    inspectedSchemaVersion.baselineSample !== undefined && (
                      <pre className="dw-well max-h-48 overflow-auto rounded-[14px] p-3.5 font-mono text-[11.5px] leading-relaxed shadow-[inset_0_0_0_1px_var(--cb-line)]">
                        {typeof inspectedSchemaVersion.baselineSample === "string"
                          ? inspectedSchemaVersion.baselineSample
                          : JSON.stringify(inspectedSchemaVersion.baselineSample, null, 2)}
                      </pre>
                    )}
                </div>
              ) : null}
            </div>
          )}
        </Land>

        <Land i={3} label="Recent checks" className="dw-pane p-6 xl:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[16px] font-semibold">Recent checks</h2>
              <p className="dw-muted mt-0.5 text-[12.5px]">Latest results · Local time</p>
            </div>
            {checksMeta && checksMeta.totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Previous checks page"
                  disabled={checksPage <= 1 || checksLoading}
                  onClick={() => void loadChecksPage(checksPage - 1)}
                  className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--cb-well)] text-[var(--cb-muted)] disabled:opacity-40"
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="dw-faint px-1 font-mono text-[11px]">
                  {checksPage}/{checksMeta.totalPages}
                </span>
                <button
                  type="button"
                  aria-label="Next checks page"
                  disabled={checksPage >= checksMeta.totalPages || checksLoading}
                  onClick={() => void loadChecksPage(checksPage + 1)}
                  className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--cb-well)] text-[var(--cb-muted)] disabled:opacity-40"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>

          {checksLoading && checks.length === 0 ? (
            <div className="dw-well mt-4 rounded-[14px] p-5 text-center text-[13px] dw-muted">
              Loading check history…
            </div>
          ) : checksError && checks.length === 0 ? (
            <div className="dw-well mt-4 rounded-[14px] p-5 text-center">
              <p className="text-[13px] font-semibold" style={{ color: "var(--cb-down)" }}>
                Unable to load checks
              </p>
              <p className="dw-muted mt-1 text-[12px]">{checksError}</p>
              <button
                type="button"
                onClick={() => void loadChecksPage(checksPage)}
                className="dw-btn dw-btn-sm mt-3"
              >
                Retry
              </button>
            </div>
          ) : checks.length === 0 ? (
            <div className="dw-well mt-4 rounded-[14px] p-5 text-center text-[13px] dw-muted">
              Checks run automatically on the configured {monitor.intervalMin}m cadence.
            </div>
          ) : (
            <div className="mt-4 divide-y divide-[var(--cb-line)]">
              {checks.map((chk) => (
                <div
                  key={chk.id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-[12px] dw-muted">{chk.timestampUtc}</span>
                    <StatusPill status={chk.status} />
                  </div>
                  <span className="font-mono text-[12px] font-medium dw-muted">
                    {chk.httpCode ?? "—"} / {chk.latencyMs !== null ? `${chk.latencyMs} ms` : "—"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Land>
      </div>
    </div>
  );
}
