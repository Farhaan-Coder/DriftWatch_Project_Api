"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check, Clock, Code2, Mail, TriangleAlert } from "lucide-react";
import { useDriftWatch } from "@/features/driftwatch/store";
import type { IncidentKind, IncidentState, IncidentTimelineEntry } from "@/features/driftwatch/types";
import { Land, RiseTitle, Segmented } from "../corbel-primitives";

type IncidentTab = "open" | "resolved";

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
    incidents,
    incidentsLoading,
    incidentsError,
    refreshIncidents,
    acknowledgeIncident,
  } = useDriftWatch();
  const [tab, setTab] = useState<IncidentTab>("open");
  const [acknowledging, setAcknowledging] = useState(false);
  const [selectedId, setSelectedId] = useState<string>(
    requestedId || incidents[0]?.id || ""
  );

  const openList = useMemo(
    () => incidents.filter((inc) => inc.state !== "resolved"),
    [incidents]
  );
  const resolvedList = useMemo(
    () => incidents.filter((inc) => inc.state === "resolved"),
    [incidents]
  );
  const currentList = tab === "open" ? openList : resolvedList;
  const activeIncident =
    currentList.find((inc) => inc.id === selectedId) ??
    currentList.find((inc) => inc.id === requestedId) ??
    currentList[0] ??
    null;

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
            const targetList = next === "open" ? openList : resolvedList;
            if (targetList[0]) setSelectedId(targetList[0].id);
          }}
          items={[
            { id: "open", label: `Open (${openList.length})` },
            { id: "resolved", label: `Resolved (${resolvedList.length})` },
          ]}
        />

        <span className="dw-faint font-mono text-[12px]">Times in UTC</span>
      </div>

      {incidentsLoading && incidents.length === 0 ? (
        <Land i={0} className="dw-pane p-10 text-center">
          <p className="text-[15px] font-semibold">Loading incidents…</p>
          <p className="dw-muted mt-1 text-[13px]">Fetching incident history and alert deliveries.</p>
        </Land>
      ) : incidentsError && incidents.length === 0 ? (
        <Land i={0} className="dw-pane p-10 text-center">
          <p className="text-[15px] font-semibold" style={{ color: "var(--cb-down)" }}>
            Unable to load incidents
          </p>
          <p className="dw-muted mt-1 text-[13px]">{incidentsError}</p>
          <button
            type="button"
            onClick={() => void refreshIncidents()}
            className="dw-btn dw-btn-sm mt-4"
          >
            Retry
          </button>
        </Land>
      ) : currentList.length === 0 ? (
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
            <div>
              <h2 className="text-[16px] font-semibold">
                {tab === "open" ? "Needs attention" : "Resolved events"}
              </h2>
              <p className="dw-muted mt-0.5 text-[12.5px]">
                Grouped by monitor and incident type.
              </p>
            </div>

            <div className="space-y-2.5">
              {currentList.map((inc) => {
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
