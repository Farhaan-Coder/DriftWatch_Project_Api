"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Clock, Code2, Mail, TriangleAlert } from "lucide-react";
import { ApiError, type PaginationMeta } from "@/lib/api";
import { useDriftWatch } from "@/features/driftwatch/store";
import type {
  Incident,
  IncidentKind,
  IncidentState,
  IncidentTimelineEntry,
} from "@/features/driftwatch/types";
import { Land, RiseTitle, Segmented } from "../corbel-primitives";

type IncidentTab = "open" | "resolved";
const INCIDENTS_PAGE_SIZE = 10;

function KindPill({ kind }: { kind: IncidentKind }) {
  if (kind === "availability") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold"
        style={{ color: "var(--cb-down)", background: "var(--cb-down-soft)" }}
      >
        <TriangleAlert size={12} /> Availability
      </span>
    );
  }
  if (kind === "latency") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold"
        style={{ color: "var(--cb-warn)", background: "var(--cb-warn-soft)" }}
      >
        <Clock size={12} /> Latency
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--cb-well)] px-2.5 py-1 text-[11.5px] font-semibold shadow-[inset_0_0_0_1px_var(--cb-line)]">
      <Code2 size={12} /> Schema
    </span>
  );
}

function StatePill({ state }: { state: IncidentState }) {
  if (state === "open") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-0.5 text-[11.5px] font-semibold"
        style={{ color: "var(--cb-down)", background: "var(--cb-down-soft)" }}
      >
        <TriangleAlert size={11} /> Open
      </span>
    );
  }
  if (state === "acknowledged") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-0.5 text-[11.5px] font-semibold"
        style={{ color: "var(--cb-warn)", background: "var(--cb-warn-soft)" }}
      >
        <Clock size={11} /> Acknowledged
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-0.5 text-[11.5px] font-semibold"
      style={{ color: "var(--cb-up)", background: "var(--cb-up-soft)" }}
    >
      <Check size={11} /> Resolved
    </span>
  );
}

function TimelineIcon({ entry }: { entry: IncidentTimelineEntry }) {
  if (entry.actor === "Notifier" || entry.text.toLowerCase().includes("alert")) {
    return <Mail size={14} />;
  }
  if (entry.actor === "Probe" || entry.text.toLowerCase().includes("first failed")) {
    return <Clock size={14} />;
  }
  return <TriangleAlert size={14} />;
}

export function IncidentsView() {
  const searchParams = useSearchParams();
  const requestedId = searchParams.get("id");
  const {
    dashboardSummary,
    fetchIncidentsPage,
    acknowledgeIncident,
  } = useDriftWatch();
  const [tab, setTab] = useState<IncidentTab>("open");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Incident[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acknowledging, setAcknowledging] = useState(false);
  const [selectedId, setSelectedId] = useState<string>(requestedId || "");

  const loadPage = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await fetchIncidentsPage({
          page,
          limit: INCIDENTS_PAGE_SIZE,
          state: tab === "open" ? "active" : "resolved",
        });
        setItems(res.items);
        setPagination(res.pagination);
        if (res.pagination && page > res.pagination.totalPages && res.pagination.totalPages >= 1) {
          setPage(res.pagination.totalPages);
        }
      } catch (err) {
        if (!silent) {
          setError(err instanceof ApiError ? err.message : "Failed to load incidents");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [fetchIncidentsPage, page, tab],
  );

  useEffect(() => {
    let active = true;
    const raf = requestAnimationFrame(() => {
      if (active) void loadPage(false);
    });
    const intervalId = window.setInterval(() => {
      if (active) void loadPage(true);
    }, 30_000);
    return () => {
      active = false;
      cancelAnimationFrame(raf);
      window.clearInterval(intervalId);
    };
  }, [loadPage]);

  const activeIncident =
    items.find((inc) => inc.id === selectedId) ??
    items.find((inc) => inc.id === requestedId) ??
    items[0] ??
    null;

  const totalPages = Math.max(1, pagination?.totalPages ?? 1);
  const openCountLabel =
    tab === "open" && pagination
      ? `Open (${pagination.total})`
      : dashboardSummary
        ? `Open (${dashboardSummary.openIncidents})`
        : "Open";
  const resolvedCountLabel =
    tab === "resolved" && pagination ? `Resolved (${pagination.total})` : "Resolved";

  return (
    <div className="space-y-5">
      <div>
        <p className="dw-faint font-mono text-[11px] uppercase tracking-[0.14em]">
          Response / Incidents
        </p>
        <div className="mt-1">
          <RiseTitle text="Incidents" />
        </div>
        <p className="dw-muted mt-1.5 text-[13.5px]">
          Review availability, latency, and schema events across your monitored APIs.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented<IncidentTab>
          label="Incident state"
          value={tab}
          onChange={(next) => {
            setTab(next);
            setPage(1);
            setSelectedId("");
          }}
          items={[
            { id: "open", label: openCountLabel },
            { id: "resolved", label: resolvedCountLabel },
          ]}
        />

        <span className="dw-faint font-mono text-[12px]">Times in your local time zone</span>
      </div>

      {loading && items.length === 0 ? (
        <Land i={0} className="dw-pane p-10 text-center">
          <p className="text-[15px] font-semibold">Loading incidents…</p>
          <p className="dw-muted mt-1 text-[13px]">Fetching incident history and alert deliveries.</p>
        </Land>
      ) : error && items.length === 0 ? (
        <Land i={0} className="dw-pane p-10 text-center">
          <p className="text-[15px] font-semibold" style={{ color: "var(--cb-down)" }}>
            Unable to load incidents
          </p>
          <p className="dw-muted mt-1 text-[13px]">{error}</p>
          <button
            type="button"
            onClick={() => void loadPage(false)}
            className="dw-btn dw-btn-sm mt-4"
          >
            Retry
          </button>
        </Land>
      ) : items.length === 0 ? (
        <Land i={0} className="dw-pane p-10 text-center">
          <Check size={24} className="mx-auto" style={{ color: "var(--cb-up)" }} />
          <p className="mt-3 text-[15px] font-semibold">No {tab} incidents</p>
          <p className="dw-muted mt-1 text-[13px]">
            All endpoints in this queue are healthy.
          </p>
        </Land>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Needs attention selector */}
          <Land i={0} label="Needs attention" className="dw-pane space-y-3.5 p-5 xl:col-span-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold">
                  {tab === "open" ? "Needs attention" : "Resolved events"}
                </h2>
                <p className="dw-muted mt-0.5 text-[12.5px]">
                  Grouped by monitor and incident type.
                </p>
              </div>
              {pagination && pagination.totalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Previous incidents page"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--cb-well)] text-[var(--cb-muted)] disabled:opacity-40"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span className="dw-faint px-1 font-mono text-[11px]">
                    {page}/{totalPages}
                  </span>
                  <button
                    type="button"
                    aria-label="Next incidents page"
                    disabled={page >= totalPages || loading}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--cb-well)] text-[var(--cb-muted)] disabled:opacity-40"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              {items.map((inc) => {
                const selected = activeIncident?.id === inc.id;
                return (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => setSelectedId(inc.id)}
                    className={`w-full rounded-[14px] p-4 text-left transition-all ${
                      selected
                        ? "bg-[var(--cb-glass-3)] shadow-[inset_0_0_0_1.5px_var(--cb-line-2)] [.dw[data-theme=dark]_&]:bg-white/[0.08]"
                        : "dw-well shadow-[inset_0_0_0_1px_var(--cb-line)] hover:bg-[var(--cb-surface-2)]"
                    }`}
                  >
                    <KindPill kind={inc.kind} />
                    <p className="mt-2.5 text-[14px] font-semibold">{inc.title}</p>
                    <p className="dw-faint mt-1 font-mono text-[11.5px]">
                      {inc.code} · {inc.timeUtc}
                    </p>
                  </button>
                );
              })}
            </div>
          </Land>

          {/* Detail + Timeline */}
          <Land i={1} label="Incident details" className="dw-pane p-6 xl:col-span-7">
            {activeIncident && (
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-[var(--cb-well)] px-2.5 py-0.5 font-mono text-[11.5px] font-semibold dw-muted shadow-[inset_0_0_0_1px_var(--cb-line)]">
                    {activeIncident.code}
                  </span>
                  <StatePill state={activeIncident.state} />
                </div>

                <h2 className="mt-3 text-[22px] font-semibold tracking-[-0.02em]">
                  {activeIncident.title}
                </h2>
                <p className="dw-muted mt-1.5 text-[13.5px]">{activeIncident.summary}</p>

                {activeIncident.kind === "schema" &&
                  activeIncident.diffs &&
                  activeIncident.diffs.length > 0 && (
                    <div className="dw-well mt-4 divide-y divide-[var(--cb-line)] overflow-hidden rounded-[14px] shadow-[inset_0_0_0_1px_var(--cb-line)]">
                      {activeIncident.diffs.map((diff) => {
                        const badge =
                          diff.kind === "missing"
                            ? { sym: "-", text: "Missing", color: "var(--cb-down)" }
                            : diff.kind === "added"
                              ? { sym: "+", text: "Added", color: "var(--cb-up)" }
                              : { sym: "~", text: "Type changed", color: "var(--cb-warn)" };

                        return (
                          <div
                            key={diff.id}
                            className="flex items-center justify-between gap-3 px-4 py-2.5"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                className="w-4 shrink-0 text-center font-mono text-[13px] font-bold"
                                style={{ color: badge.color }}
                              >
                                {badge.sym}
                              </span>
                              <div className="min-w-0">
                                <p className="truncate font-mono text-[12.5px] font-semibold">
                                  {diff.path}
                                </p>
                                <p className="dw-faint font-mono text-[11px]">
                                  {diff.beforeType && diff.afterType
                                    ? `${diff.beforeType} → ${diff.afterType}`
                                    : diff.summary}
                                </p>
                              </div>
                            </div>
                            <span
                              className="shrink-0 text-[11.5px] font-semibold"
                              style={{ color: badge.color }}
                            >
                              {badge.text}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                {activeIncident.kind === "latency" && activeIncident.latencyDetails && (
                  <div className="dw-well mt-4 flex flex-wrap gap-4 rounded-[14px] px-4 py-3 font-mono text-[12px] shadow-[inset_0_0_0_1px_var(--cb-line)]">
                    {activeIncident.latencyDetails.latencyMs != null && (
                      <span>Observed: {activeIncident.latencyDetails.latencyMs} ms</span>
                    )}
                    {activeIncident.latencyDetails.thresholdMs != null && (
                      <span>Threshold: {activeIncident.latencyDetails.thresholdMs} ms</span>
                    )}
                    {activeIncident.latencyDetails.medianMs != null && (
                      <span>
                        3x median baseline: {activeIncident.latencyDetails.medianMs * 3} ms (median{" "}
                        {activeIncident.latencyDetails.medianMs} ms across{" "}
                        {activeIncident.latencyDetails.baselineSamples ?? 0} samples)
                      </span>
                    )}
                  </div>
                )}

                {activeIncident.state !== "resolved" && (
                  <div className="mt-5 flex flex-wrap items-center gap-2.5">
                    {activeIncident.state === "open" ? (
                      <button
                        type="button"
                        disabled={acknowledging}
                        onClick={async () => {
                          setAcknowledging(true);
                          try {
                            await acknowledgeIncident(activeIncident.id);
                            await loadPage(true);
                          } finally {
                            setAcknowledging(false);
                          }
                        }}
                        className="dw-btn dw-btn-ink"
                      >
                        <Check size={15} /> {acknowledging ? "Acknowledging…" : "Acknowledge"}
                      </button>
                    ) : (
                      <span className="dw-well rounded-full px-3.5 py-2 text-[12px] font-medium dw-muted shadow-[inset_0_0_0_1px_var(--cb-line)]">
                        Acknowledged · Resolves automatically after 2 consecutive healthy checks
                      </span>
                    )}
                  </div>
                )}

                <div className="mt-6 border-t border-[var(--cb-line)] pt-5">
                  <h3 className="text-[15px] font-semibold">Timeline</h3>
                  <p className="dw-muted mt-0.5 text-[12px]">
                    Events appear in reverse chronological order.
                  </p>

                  <div className="mt-4 space-y-4">
                    {activeIncident.timeline.map((ev) => (
                      <div key={ev.id} className="flex items-start justify-between gap-4">
                        <div className="flex items-start gap-3">
                          <span className="grid h-8 w-8 flex-none place-items-center rounded-full bg-[var(--cb-well)] dw-muted shadow-[inset_0_0_0_1px_var(--cb-line)]">
                            <TimelineIcon entry={ev} />
                          </span>
                          <div>
                            <p className="text-[13.5px] font-semibold">
                              {ev.text.split(" · ")[0]}
                            </p>
                            <p className="dw-muted mt-0.5 text-[12.5px]">
                              {ev.text.split(" · ")[1] ?? ev.actor}
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-[12px] dw-faint">{ev.timeUtc}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </Land>
        </div>
      )}
    </div>
  );
}
