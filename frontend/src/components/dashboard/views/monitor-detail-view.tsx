"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Code2, Edit3, PauseCircle, Play } from "lucide-react";
import { ApiError, type PaginationMeta } from "@/lib/api";
import { useDriftWatch } from "@/features/driftwatch/store";
import type { CheckRecord, MonitorStats } from "@/features/driftwatch/types";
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
      if (active) void loadChecksPage(1);
    });
    return () => {
      active = false;
      cancelAnimationFrame(raf);
    };
  }, [loadChecksPage]);

  useEffect(() => {
    let active = true;
    const intervalId = window.setInterval(() => {
      if (active) {
        void loadChecksPage(checksPage, true);
        void fetchMonitorDetail(monitorId).catch(() => {
          // ignore transient poll error
        });
      }
    }, 30_000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [checksPage, fetchMonitorDetail, loadChecksPage, monitorId]);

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
          <div>
            <h2 className="text-[16px] font-semibold">Response schema</h2>
            <p className="dw-muted mt-0.5 text-[12.5px]">
              Compare the latest successful response with your baseline.
            </p>
          </div>

          <div className="dw-well mt-4 flex items-center gap-3 rounded-[14px] p-5 shadow-[inset_0_0_0_1px_var(--cb-line)]">
            <Code2 size={18} className="shrink-0 dw-muted" />
            <div>
              <p className="text-[13.5px] font-semibold">No baseline captured yet</p>
              <p className="dw-muted mt-0.5 text-[12.5px]">
                Schema baseline capture and diff detection will be available once JSON drift tracking is enabled.
              </p>
            </div>
          </div>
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
