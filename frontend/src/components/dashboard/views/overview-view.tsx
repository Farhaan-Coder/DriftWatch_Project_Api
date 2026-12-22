"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Clock,
  Code2,
  PauseCircle,
  Plus,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { ApiError } from "@/lib/api";
import { useDriftWatch } from "@/features/driftwatch/store";
import type {
  IncidentKind,
  LatencySeriesPoint,
  MonitorStats,
} from "@/features/driftwatch/types";
import { Count, EXPO, Land, RiseTitle, Segmented, StatusPill } from "../corbel-primitives";

export function LatencyBarChart({
  series,
  thresholdMs,
  avgMs,
  p95Ms,
  title,
  sub,
  onDetails,
}: {
  series: LatencySeriesPoint[];
  thresholdMs: number;
  avgMs: number;
  p95Ms: number;
  title: string;
  sub: string;
  onDetails?: () => void;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const activeIdx = hoverIdx ?? series.length - 1;
  const maxVal = Math.max(thresholdMs * 1.25, ...series.map((d) => d.p95Ms), 100);
  const thresholdBottomPct = Math.min(96, Math.max(8, (thresholdMs / maxVal) * 100));
  const activePoint = series[activeIdx] ?? series[series.length - 1];

  return (
    <div className="flex h-full flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.015em]">{title}</h2>
          <p className="dw-muted mt-0.5 text-[12.5px]">{sub}</p>
        </div>
        {onDetails && (
          <button
            type="button"
            onClick={onDetails}
            className="dw-btn dw-btn-ghost dw-btn-sm inline-flex items-center gap-1"
          >
            <ChevronRight size={14} /> Details
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-baseline gap-6">
        <div>
          <p className="text-[28px] font-semibold leading-none tracking-[-0.025em]">
            <Count value={avgMs} format={(n) => `${Math.round(n)} ms`} />
          </p>
          <p className="dw-faint mt-1.5 font-mono text-[10.5px] tracking-[0.12em]">AVERAGE</p>
        </div>
        <div>
          <p className="text-[28px] font-semibold leading-none tracking-[-0.025em]">
            <Count value={p95Ms} format={(n) => `${Math.round(n)} ms`} />
          </p>
          <p className="dw-faint mt-1.5 font-mono text-[10.5px] tracking-[0.12em]">P95</p>
        </div>
      </div>

      {/* Interactive Corbel bar chart with travelling monochrome lens + threshold line */}
      <div
        className="relative mt-2 flex h-[176px] flex-col justify-end pt-8"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Dashed threshold indicator */}
        <div
          className="pointer-events-none absolute inset-x-0 z-10 flex items-center border-t border-dashed border-amber-500/75"
          style={{ bottom: `calc(${thresholdBottomPct}% + 22px)` }}
        >
          <span className="mr-auto -mt-5 rounded-full bg-[var(--cb-glass-3)] px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-600 shadow-sm [.dw[data-theme=dark]_&]:text-amber-400">
            {thresholdMs} ms threshold
          </span>
        </div>

        {/* Floating dark Corbel tooltip */}
        {activePoint && (
          <div className="pointer-events-none absolute right-0 top-0 z-20 flex items-center gap-2 rounded-full dw-tip px-3 py-1 font-mono text-[11px]">
            <span>{activePoint.label} UTC</span>
            <span className="opacity-60">·</span>
            <span>avg {activePoint.avgMs} ms</span>
            <span className="opacity-60">·</span>
            <span>p95 {activePoint.p95Ms} ms</span>
          </div>
        )}

        <div className="relative z-[2] flex h-[132px] items-end gap-1.5">
          {series.map((pt, idx) => {
            const p95Pct = Math.max(8, Math.round((pt.p95Ms / maxVal) * 100));
            const avgPct = Math.max(5, Math.round((pt.avgMs / maxVal) * 100));
            const isSelected = idx === activeIdx;
            const isOverThreshold = pt.p95Ms > thresholdMs;

            return (
              <button
                key={pt.label}
                type="button"
                aria-label={`${pt.label} UTC: average ${pt.avgMs} ms, p95 ${pt.p95Ms} ms`}
                onMouseEnter={() => setHoverIdx(idx)}
                onFocus={() => setHoverIdx(idx)}
                className="group relative flex h-full flex-1 items-end justify-center focus:outline-none"
              >
                <div className="relative flex h-full w-full items-end">
                  {/* P95 hatched background bar */}
                  <motion.div
                    initial={{ scaleY: 0.65 }}
                    animate={{ scaleY: 1 }}
                    transition={{ duration: 0.5, ease: EXPO, delay: 0.01 * idx }}
                    style={{ height: `${p95Pct}%`, transformOrigin: "bottom" }}
                    className={`w-full rounded-t-[6px] transition-opacity ${
                      isSelected ? "dw-lens" : "dw-hatch opacity-85 group-hover:opacity-100"
                    }`}
                  />
                  {/* Average foreground core */}
                  {!isSelected && (
                    <motion.div
                      initial={{ scaleY: 0.65 }}
                      animate={{ scaleY: 1 }}
                      transition={{ duration: 0.5, ease: EXPO, delay: 0.01 * idx }}
                      style={{ height: `${avgPct}%`, transformOrigin: "bottom" }}
                      className="pointer-events-none absolute inset-x-[20%] bottom-0 rounded-t-[4px] bg-[var(--cb-primary)] opacity-85"
                    />
                  )}
                  {isOverThreshold && (
                    <span
                      className="absolute -top-2 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full"
                      style={{ background: "var(--cb-warn)" }}
                    />
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-2 flex items-center justify-between font-mono text-[10.5px] dw-faint">
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>Now</span>
        </div>
      </div>
    </div>
  );
}

type ChartRange = "24h" | "7d" | "30d";

function buildSmoothLinePath(
  points: { x: number; y: number }[],
  minY: number,
  maxY: number,
  tension = 0.24
): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    return `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  }
  const clamp = (val: number) => Math.max(minY, Math.min(maxY, val));
  let d = `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;

    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = clamp(p1.y + (p2.y - p0.y) * tension);
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = clamp(p2.y - (p3.y - p1.y) * tension);

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export function LatencyAreaChart({
  series,
  thresholdMs,
  avgMs,
  p95Ms,
  title,
  sub,
  range: controlledRange,
  onRangeChange,
  loading = false,
  error = null,
  onRetry,
  onDetails,
}: {
  series: LatencySeriesPoint[];
  thresholdMs: number;
  avgMs: number | null;
  p95Ms: number | null;
  title: string;
  sub: string;
  range?: ChartRange;
  onRangeChange?: (next: ChartRange) => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onDetails?: () => void;
}) {
  const p95GradId = useId();
  const avgGradId = useId();
  const [internalRange, setInternalRange] = useState<ChartRange>("24h");
  const range = controlledRange ?? internalRange;
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const activeSeries = series;
  const isSinglePoint = activeSeries.length === 1;

  const W = 640;
  const H = 166;
  const padX = 6;
  const padTop = 12;
  const padBottom = 6;
  const plotW = W - padX * 2;
  const plotH = H - padTop - padBottom;
  const baselineY = padTop + plotH;

  const maxVal = Math.max(thresholdMs * 1.25, ...activeSeries.map((d) => d.p95Ms * 1.15), 100);
  const yOf = (val: number) =>
    padTop + plotH - Math.max(0, Math.min(1, val / maxVal)) * plotH;
  const xOf = (idx: number) =>
    isSinglePoint
      ? padX + plotW / 2
      : activeSeries.length === 0
        ? padX
        : padX + (idx / (activeSeries.length - 1)) * plotW;

  const p95Coords = activeSeries.map((pt, idx) => ({
    x: xOf(idx),
    y: yOf(pt.p95Ms),
    pt,
  }));
  const avgCoords = activeSeries.map((pt, idx) => ({
    x: xOf(idx),
    y: yOf(pt.avgMs),
    pt,
  }));

  const p95Line = isSinglePoint ? "" : buildSmoothLinePath(p95Coords, padTop, baselineY);
  const avgLine = isSinglePoint ? "" : buildSmoothLinePath(avgCoords, padTop, baselineY);

  const p95Area =
    !isSinglePoint && p95Coords[0] && p95Coords[p95Coords.length - 1]
      ? `${p95Line} L ${p95Coords[p95Coords.length - 1]!.x.toFixed(1)} ${baselineY.toFixed(1)} L ${p95Coords[0]!.x.toFixed(1)} ${baselineY.toFixed(1)} Z`
      : "";
  const avgArea =
    !isSinglePoint && avgCoords[0] && avgCoords[avgCoords.length - 1]
      ? `${avgLine} L ${avgCoords[avgCoords.length - 1]!.x.toFixed(1)} ${baselineY.toFixed(1)} L ${avgCoords[0]!.x.toFixed(1)} ${baselineY.toFixed(1)} Z`
      : "";

  const thresholdY = yOf(thresholdMs);
  const activeP95 = hoverIdx !== null ? p95Coords[hoverIdx] : null;
  const activeAvg = hoverIdx !== null ? avgCoords[hoverIdx] : null;

  const hGridRatios = [0.2, 0.45, 0.7, 0.95];
  const axisLabels = useMemo(() => {
    if (activeSeries.length === 0) {
      return range === "24h"
        ? ["24h ago", "12h ago", "Now"]
        : range === "7d"
          ? ["7d ago", "3d ago", "Now"]
          : ["30d ago", "15d ago", "Now"];
    }
    if (activeSeries.length === 1) {
      return [activeSeries[0]!.label];
    }
    const desired = Math.min(5, activeSeries.length);
    const picked: string[] = [];
    for (let i = 0; i < desired; i++) {
      const idx = Math.round((i / (desired - 1)) * (activeSeries.length - 1));
      picked.push(activeSeries[idx]!.label);
    }
    return picked;
  }, [activeSeries, range]);

  return (
    <div className="flex h-full flex-col justify-between gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.015em]">{title}</h2>
          <p className="dw-muted mt-0.5 text-[12.5px]">{sub}</p>
        </div>

        <div className="flex items-center gap-2">
          <Segmented<ChartRange>
            label="Latency time range"
            value={range}
            onChange={(next) => {
              if (onRangeChange) {
                onRangeChange(next);
              } else {
                setInternalRange(next);
              }
              setHoverIdx(null);
            }}
            small
            items={[
              { id: "24h", label: "24h" },
              { id: "7d", label: "7d" },
              { id: "30d", label: "30d" },
            ]}
          />
          {onDetails && (
            <button
              type="button"
              onClick={onDetails}
              className="dw-btn dw-btn-ghost dw-btn-sm inline-flex items-center gap-1"
            >
              <ChevronRight size={14} /> Details
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-7">
          <div>
            <p className="text-[26px] font-semibold leading-none tracking-[-0.025em]">
              {avgMs === null ? (
                <span className="dw-faint">—</span>
              ) : (
                <Count value={avgMs} format={(n) => `${Math.round(n)} ms`} />
              )}
            </p>
            <p className="dw-faint mt-1.5 inline-flex items-center gap-1.5 font-mono text-[10.5px] tracking-[0.12em]">
              <span className="h-2 w-2 rounded-full border-[1.5px] border-[var(--cb-muted)] bg-[var(--cb-surface)]" />
              AVERAGE
            </p>
          </div>
          <div>
            <p className="text-[26px] font-semibold leading-none tracking-[-0.025em]">
              {p95Ms === null ? (
                <span className="dw-faint">—</span>
              ) : (
                <Count value={p95Ms} format={(n) => `${Math.round(n)} ms`} />
              )}
            </p>
            <p className="dw-faint mt-1.5 inline-flex items-center gap-1.5 font-mono text-[10.5px] tracking-[0.12em]">
              <span className="h-2 w-2 rounded-full bg-[var(--cb-primary)]" />
              P95
            </p>
          </div>
        </div>

        <span className="dw-faint inline-flex items-center gap-1.5 font-mono text-[10.5px]">
          <span
            className="inline-block w-3 border-t border-dashed"
            style={{ borderColor: "var(--cb-warn)" }}
          />
          {thresholdMs} ms threshold
        </span>
      </div>

      {error && activeSeries.length === 0 ? (
        <div className="dw-well rounded-[14px] p-6 text-center">
          <p className="text-[13.5px] font-semibold" style={{ color: "var(--cb-down)" }}>
            Unable to load latency stats
          </p>
          <p className="dw-muted mt-1 text-[12px]">{error}</p>
          {onRetry && (
            <button type="button" onClick={onRetry} className="dw-btn dw-btn-sm mt-3">
              Retry
            </button>
          )}
        </div>
      ) : loading && activeSeries.length === 0 ? (
        <div className="dw-well rounded-[14px] p-6 text-center text-[13px] dw-muted">
          Loading {range} latency samples…
        </div>
      ) : activeSeries.length === 0 ? (
        <div className="dw-well rounded-[14px] p-6 text-center text-[13px] dw-muted">
          No latency samples recorded for the {range} window yet.
        </div>
      ) : (
        <div className="relative mt-1" onMouseLeave={() => setHoverIdx(null)}>
          {activeP95 && activeAvg && (
            <div className="dw-float pointer-events-none absolute right-0 -top-9 z-20 flex items-center gap-3 rounded-xl px-3 py-1.5 font-mono text-[11px]">
              <span className="font-semibold">{activeP95.pt.label}</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--cb-primary)]" />
              <span className="dw-muted">P95</span>
              <span
                className="font-semibold"
                style={{
                  color:
                    activeP95.pt.p95Ms > thresholdMs ? "var(--cb-warn)" : undefined,
                }}
              >
                {activeP95.pt.p95Ms} ms
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full border-[1.5px] border-[var(--cb-muted)] bg-[var(--cb-surface)]" />
              <span className="dw-muted">Avg</span>
              <span className="font-semibold">{activeAvg.pt.avgMs} ms</span>
            </span>
          </div>
        )}

        <div className="relative h-[168px] w-full">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="h-full w-full overflow-visible"
            aria-label={`${title} ${range} average and p95 latency area chart`}
          >
            <defs>
              <linearGradient id={p95GradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--cb-primary)" stopOpacity="0.42" />
                <stop offset="65%" stopColor="var(--cb-primary)" stopOpacity="0.14" />
                <stop offset="100%" stopColor="var(--cb-primary)" stopOpacity="0.02" />
              </linearGradient>
              <linearGradient id={avgGradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--cb-primary)" stopOpacity="0.26" />
                <stop offset="100%" stopColor="var(--cb-primary)" stopOpacity="0.03" />
              </linearGradient>
            </defs>

            {/* Subtle dotted horizontal gridlines */}
            {hGridRatios.map((r) => {
              const y = padTop + plotH * r;
              return (
                <line
                  key={`h-${r}`}
                  x1={padX}
                  x2={W - padX}
                  y1={y}
                  y2={y}
                  stroke="var(--cb-line)"
                  strokeWidth="1"
                  strokeDasharray="2 4"
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}

            {/* Threshold dotted line */}
            <line
              x1={padX}
              x2={W - padX}
              y1={thresholdY}
              y2={thresholdY}
              stroke="var(--cb-warn)"
              strokeOpacity="0.7"
              strokeWidth="1.25"
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />

            {/* Outer P95 smooth gradient area & curve */}
            {p95Area && (
              <motion.path
                key={`p95-area-${range}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.45, ease: EXPO }}
                d={p95Area}
                fill={`url(#${p95GradId})`}
              />
            )}
            {p95Line && (
              <motion.path
                key={`p95-line-${range}`}
                initial={{ pathLength: 0.2, opacity: 0.4 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.65, ease: EXPO }}
                d={p95Line}
                fill="none"
                stroke="var(--cb-primary)"
                strokeWidth="1.75"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            )}

            {/* Inner Average smooth gradient area & curve */}
            {avgArea && (
              <motion.path
                key={`avg-area-${range}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.5, ease: EXPO }}
                d={avgArea}
                fill={`url(#${avgGradId})`}
              />
            )}
            {avgLine && (
              <motion.path
                key={`avg-line-${range}`}
                initial={{ pathLength: 0.2, opacity: 0.4 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.7, ease: EXPO }}
                d={avgLine}
                fill="none"
                stroke="var(--cb-muted)"
                strokeOpacity="0.8"
                strokeWidth="1.4"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            )}

            {/* Dotted vertical hover guide */}
            {activeP95 && (
              <line
                x1={activeP95.x}
                x2={activeP95.x}
                y1={padTop}
                y2={baselineY}
                stroke="var(--cb-line-2)"
                strokeWidth="1.25"
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>

          {/* Dotted point markers along both curves */}
          <div className="pointer-events-none absolute inset-0">
            {avgCoords.map((c, idx) => {
              const isSelected = idx === hoverIdx;
              const isProminent = isSelected || isSinglePoint;
              return (
                <span
                  key={`avg-dot-${idx}-${c.pt.label}`}
                  style={{
                    left: `${(c.x / W) * 100}%`,
                    top: `${(c.y / H) * 100}%`,
                  }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] bg-transparent transition-all duration-150 ${
                    isProminent ? "h-3.5 w-3.5" : "h-2.5 w-2.5 opacity-75"
                  } ${
                    isSelected
                      ? "border-[var(--cb-primary)] ring-3 ring-[var(--cb-well)]"
                      : "border-[var(--cb-muted)]"
                  }`}
                />
              );
            })}
            {p95Coords.map((c, idx) => {
              const isSelected = idx === hoverIdx;
              const isProminent = isSelected || isSinglePoint;
              const isOver = c.pt.p95Ms > thresholdMs;
              return (
                <span
                  key={`p95-dot-${idx}-${c.pt.label}`}
                  style={{
                    left: `${(c.x / W) * 100}%`,
                    top: `${(c.y / H) * 100}%`,
                    background: isOver ? "var(--cb-warn)" : "var(--cb-primary)",
                  }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-150 ${
                    isProminent ? "h-2 w-2" : "h-1.5 w-1.5 opacity-85"
                  } ${isSelected ? "ring-2 ring-[var(--cb-surface)]" : ""}`}
                />
              );
            })}
          </div>

          <div className="absolute inset-0 z-10 flex">
            {activeSeries.map((pt, idx) => (
              <button
                key={`${range}-${pt.label}-${idx}`}
                type="button"
                aria-label={`${pt.label}: average ${pt.avgMs} ms, p95 ${pt.p95Ms} ms`}
                onMouseEnter={() => setHoverIdx(idx)}
                onFocus={() => setHoverIdx(idx)}
                className="h-full flex-1 bg-transparent focus:outline-none"
              />
            ))}
          </div>
        </div>

          <div
            className={`mt-2 flex items-center font-mono text-[10.5px] dw-faint ${
              isSinglePoint ? "justify-center" : "justify-between"
            }`}
          >
            {axisLabels.map((lbl, idx) => (
              <span key={`${lbl}-${idx}`}>{lbl}</span>
            ))}
          </div>
          {isSinglePoint && (
            <p className="mt-1.5 text-center text-[11.5px] dw-faint">
              Collecting more checks — trend curve appears once 2+ time points are recorded.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function IncidentLeadingIcon({ kind }: { kind: IncidentKind }) {
  if (kind === "availability") {
    return (
      <span
        className="grid h-6 w-6 shrink-0 place-items-center rounded-full"
        style={{ color: "var(--cb-down)", background: "var(--cb-down-soft)" }}
      >
        <XCircle size={13} strokeWidth={2.2} />
      </span>
    );
  }
  if (kind === "latency") {
    return (
      <span
        className="grid h-6 w-6 shrink-0 place-items-center rounded-full"
        style={{ color: "var(--cb-warn)", background: "var(--cb-warn-soft)" }}
      >
        <Clock size={13} strokeWidth={2.2} />
      </span>
    );
  }
  return (
    <span className="dw-well grid h-6 w-6 shrink-0 place-items-center rounded-full text-[var(--cb-text)]">
      <Code2 size={13} strokeWidth={2.1} />
    </span>
  );
}

function IncidentKindBadge({ kind }: { kind: IncidentKind }) {
  if (kind === "availability") {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold"
        style={{ color: "var(--cb-down)", background: "var(--cb-down-soft)" }}
      >
        <TriangleAlert size={12} /> Availability
      </span>
    );
  }
  if (kind === "latency") {
    return (
      <span
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold"
        style={{ color: "var(--cb-warn)", background: "var(--cb-warn-soft)" }}
      >
        <Clock size={12} /> Latency
      </span>
    );
  }
  return (
    <span className="dw-well inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold text-[var(--cb-text)] shadow-[inset_0_0_0_1px_var(--cb-line)]">
      Schema
    </span>
  );
}

export function OverviewView() {
  const router = useRouter();
  const {
    dashboardSummary,
    dashboardSummaryError,
    refreshDashboardSummary,
    monitors,
    monitorsLoading,
    monitorsError,
    refreshMonitors,
    incidents,
    incidentsLoading,
    incidentsError,
    refreshIncidents,
    fetchMonitorStats,
  } = useDriftWatch();

  const [chartRange, setChartRange] = useState<ChartRange>("24h");
  const [primaryStats, setPrimaryStats] = useState<MonitorStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);

  const upCount = dashboardSummary?.monitors.up ?? 0;
  const degradedCount = dashboardSummary?.monitors.degraded ?? 0;
  const downCount = dashboardSummary?.monitors.down ?? 0;
  const pausedCount = dashboardSummary?.monitors.paused ?? 0;

  const openIncidents = incidents.filter((inc) => inc.state !== "resolved");
  const openIncidentsCount = dashboardSummary?.openIncidents ?? openIncidents.length;
  const primaryMonitor = monitors[0];
  const primaryMonitorId = primaryMonitor?.id ?? null;
  const featuredMonitors = monitors.slice(0, 4);

  const loadPrimaryStats = useCallback(async () => {
    if (!primaryMonitorId) {
      setPrimaryStats(null);
      setStatsError(null);
      return;
    }
    setStatsLoading(true);
    setStatsError(null);
    try {
      const next = await fetchMonitorStats(primaryMonitorId, chartRange);
      setPrimaryStats(next);
    } catch (err) {
      setStatsError(err instanceof ApiError ? err.message : "Failed to load latency stats");
    } finally {
      setStatsLoading(false);
    }
  }, [chartRange, fetchMonitorStats, primaryMonitorId]);

  useEffect(() => {
    let active = true;
    if (!primaryMonitorId) {
      const raf = requestAnimationFrame(() => {
        if (active) {
          setPrimaryStats(null);
          setStatsError(null);
          setStatsLoading(false);
        }
      });
      return () => {
        active = false;
        cancelAnimationFrame(raf);
      };
    }

    const raf = requestAnimationFrame(() => {
      if (active) {
        setStatsLoading(true);
        setStatsError(null);
      }
    });

    fetchMonitorStats(primaryMonitorId, chartRange)
      .then((next) => {
        if (active) setPrimaryStats(next);
      })
      .catch((err) => {
        if (active) {
          setStatsError(err instanceof ApiError ? err.message : "Failed to load latency stats");
        }
      })
      .finally(() => {
        if (active) setStatsLoading(false);
      });

    const intervalId = window.setInterval(() => {
      void fetchMonitorStats(primaryMonitorId, chartRange)
        .then((next) => {
          if (active) setPrimaryStats(next);
        })
        .catch(() => {
          // keep current chart data on transient background poll failure
        });
    }, 30_000);

    return () => {
      active = false;
      cancelAnimationFrame(raf);
      window.clearInterval(intervalId);
    };
  }, [chartRange, fetchMonitorStats, primaryMonitorId]);

  const summaryCards = [
    {
      label: "Up",
      count: upCount,
      hint: "Checks passing",
      color: "var(--cb-up)",
      Icon: CheckCircle2,
    },
    {
      label: "Degraded",
      count: degradedCount,
      hint: "Threshold or schema change",
      color: "var(--cb-warn)",
      Icon: TriangleAlert,
    },
    {
      label: "Down",
      count: downCount,
      hint: "Endpoint unavailable",
      color: "var(--cb-down)",
      Icon: XCircle,
    },
    {
      label: "Paused",
      count: pausedCount,
      hint: "Checks suspended",
      color: "var(--cb-paused)",
      Icon: PauseCircle,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="dw-faint font-mono text-[11px] uppercase tracking-[0.14em]">
            Monitoring / Overview
          </p>
          <div className="mt-1">
            <RiseTitle text="Dashboard" />
          </div>
          <p className="dw-muted mt-1.5 text-[13.5px]">
            Here&apos;s what&apos;s happening across your production APIs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => router.push("/monitors/new")}
          className="dw-btn dw-btn-ink"
        >
          <Plus size={15} /> Add monitor
        </button>
      </div>

      {/* Summary error banner if summary endpoint fails */}
      {dashboardSummaryError && !dashboardSummary && (
        <div className="dw-pane flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div>
            <p className="text-[13px] font-semibold" style={{ color: "var(--cb-down)" }}>
              Unable to load dashboard summary
            </p>
            <p className="dw-muted text-[12px]">{dashboardSummaryError}</p>
          </div>
          <button
            type="button"
            onClick={() => void refreshDashboardSummary()}
            className="dw-btn dw-btn-sm"
          >
            Retry
          </button>
        </div>
      )}

      {/* 4 Status KPI Cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {summaryCards.map(({ label, count, hint, color, Icon }, i) => (
          <Land
            key={label}
            i={i}
            label={label}
            className="dw-pane p-5 transition-transform duration-300 hover:-translate-y-0.5"
          >
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color }}>
              <Icon size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>{label}</span>
            </div>
            <p className="mt-3.5 text-[34px] font-semibold leading-none tracking-[-0.03em]">
              <Count value={count} />
            </p>
            <p className="dw-muted mt-2.5 text-[12.5px]">{hint}</p>
          </Land>
        ))}
      </div>

      {/* Middle grid: Checkout latency (7 cols) + Open incidents (5 cols) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Land i={4} label="Monitor latency" className="dw-pane p-6 xl:col-span-7">
          {primaryMonitor ? (
            <LatencyAreaChart
              series={primaryStats?.latency.series ?? []}
              thresholdMs={primaryMonitor.latencyThresholdMs}
              avgMs={primaryStats?.latency.avgMs ?? null}
              p95Ms={primaryStats?.latency.p95Ms ?? null}
              range={chartRange}
              onRangeChange={setChartRange}
              loading={statsLoading}
              error={statsError}
              onRetry={() => void loadPrimaryStats()}
              title={`${primaryMonitor.name} latency`}
              sub={`Last ${chartRange} · checks every ${primaryMonitor.intervalMin} min`}
              onDetails={() => router.push(`/monitors/${primaryMonitor.id}`)}
            />
          ) : (
            <div className="flex h-full flex-col justify-between gap-4">
              <div>
                <h2 className="text-[16px] font-semibold tracking-[-0.015em]">
                  Latency overview
                </h2>
                <p className="dw-muted mt-0.5 text-[12.5px]">
                  Response time samples appear once scheduled checks complete.
                </p>
              </div>
              <div className="dw-well rounded-[16px] p-6 text-center text-[13px] dw-muted">
                Add a monitor to start collecting latency samples.
              </div>
            </div>
          )}
        </Land>

        <Land i={5} label="Open incidents" className="dw-pane flex flex-col p-6 xl:col-span-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold tracking-[-0.015em]">Open incidents</h2>
              <p className="dw-muted mt-0.5 text-[12.5px]">
                {openIncidentsCount} need attention
              </p>
            </div>
            <button
              type="button"
              onClick={() => router.push("/incidents")}
              className="dw-btn dw-btn-ghost dw-btn-sm"
            >
              View all
            </button>
          </div>

          <div className="mt-4 flex flex-1 flex-col gap-2.5">
            {incidentsLoading && incidents.length === 0 ? (
              <div className="dw-well flex flex-1 flex-col items-center justify-center rounded-[16px] p-6 text-center">
                <p className="text-[13.5px] font-semibold">Loading incidents…</p>
                <p className="dw-muted mt-0.5 text-[12px]">Checking active availability and latency alerts.</p>
              </div>
            ) : incidentsError && incidents.length === 0 ? (
              <div className="dw-well flex flex-1 flex-col items-center justify-center rounded-[16px] p-6 text-center">
                <p className="text-[13.5px] font-semibold" style={{ color: "var(--cb-down)" }}>
                  Unable to load incidents
                </p>
                <p className="dw-muted mt-0.5 text-[12px]">{incidentsError}</p>
                <button
                  type="button"
                  onClick={() => void refreshIncidents()}
                  className="dw-btn dw-btn-sm mt-3"
                >
                  Retry
                </button>
              </div>
            ) : openIncidents.length === 0 ? (
              <div className="dw-well flex flex-1 flex-col items-center justify-center rounded-[16px] p-6 text-center">
                <CheckCircle2 size={20} style={{ color: "var(--cb-up)" }} />
                <p className="mt-2 text-[13.5px] font-semibold">All systems operational</p>
                <p className="dw-muted mt-0.5 text-[12px]">No open incidents right now.</p>
              </div>
            ) : (
              openIncidents.map((inc) => (
                <button
                  key={inc.id}
                  type="button"
                  onClick={() => router.push(`/incidents?id=${inc.id}`)}
                  className="dw-well dw-row flex w-full items-center justify-between gap-3 rounded-[14px] px-3.5 py-3 text-left shadow-[inset_0_0_0_1px_var(--cb-line)]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <IncidentLeadingIcon kind={inc.kind} />
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-semibold">{inc.title}</p>
                      <p className="dw-faint mt-0.5 font-mono text-[11px]">
                        {inc.startedAgo} · {inc.code}
                      </p>
                    </div>
                  </div>
                  <IncidentKindBadge kind={inc.kind} />
                </button>
              ))
            )}
          </div>
        </Land>
      </div>

      {/* Bottom Monitor overview section */}
      <Land i={6} label="Monitor overview" className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold tracking-[-0.015em]">Monitor overview</h2>
            <p className="dw-muted mt-0.5 text-[12.5px]">
              Latest results across {dashboardSummary?.monitors.total ?? monitors.length} production endpoints.
            </p>
          </div>
          <button
            type="button"
            onClick={() => router.push("/monitors")}
            className="dw-btn dw-btn-sm"
          >
            <ArrowRight size={14} /> All monitors
          </button>
        </div>

        <div className="dw-pane overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--cb-line)] font-mono text-[10.5px] uppercase tracking-[0.11em] dw-faint">
                  <th className="px-5 py-3.5 font-semibold">Status</th>
                  <th className="px-4 py-3.5 font-semibold">Name / URL</th>
                  <th className="px-4 py-3.5 font-semibold">Method</th>
                  <th className="px-4 py-3.5 font-semibold">Latency</th>
                  <th className="px-4 py-3.5 font-semibold">Uptime</th>
                  <th className="px-5 py-3.5 font-semibold">Last check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cb-line)] text-[13.5px]">
                {monitorsLoading && monitors.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-[13px] dw-muted">
                      Loading monitors…
                    </td>
                  </tr>
                ) : monitorsError && monitors.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center">
                      <p className="text-[13.5px] font-semibold" style={{ color: "var(--cb-down)" }}>
                        Unable to load monitors
                      </p>
                      <p className="dw-muted mt-1 text-[12px]">{monitorsError}</p>
                      <button
                        type="button"
                        onClick={() => void refreshMonitors()}
                        className="dw-btn dw-btn-sm mt-3"
                      >
                        Retry
                      </button>
                    </td>
                  </tr>
                ) : featuredMonitors.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-[13px] dw-muted">
                      No monitors configured yet. Click &ldquo;Add monitor&rdquo; to create one.
                    </td>
                  </tr>
                ) : (
                  featuredMonitors.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => router.push(`/monitors/${m.id}`)}
                    className="dw-row cursor-pointer"
                  >
                    <td className="px-5 py-4">
                      <StatusPill status={m.status} />
                    </td>
                    <td className="px-4 py-4">
                      <div className="font-semibold">{m.name}</div>
                      <div className="dw-faint mt-0.5 font-mono text-[11.5px]">
                        {m.url.replace(/^https?:\/\//, "")}
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <span className="rounded-md bg-[var(--cb-well)] px-2.5 py-1 font-mono text-[11px] font-semibold dw-muted shadow-[inset_0_0_0_1px_var(--cb-line)]">
                        {m.method}
                      </span>
                    </td>
                    <td className="px-4 py-4 font-mono text-[13px] font-medium">
                      {m.latencyMs !== null ? (
                        <span
                          style={{
                            color:
                              m.latencyMs > m.latencyThresholdMs
                                ? "var(--cb-warn)"
                                : undefined,
                          }}
                        >
                          {m.latencyMs} ms
                        </span>
                      ) : (
                        <span className="dw-faint">—</span>
                      )}
                    </td>
                    <td className="px-4 py-4 font-mono text-[13px]">{m.uptime24h}</td>
                    <td className="px-5 py-4 font-mono text-[12px] dw-muted">
                      {m.lastCheckAgo}
                    </td>
                  </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Land>
    </div>
  );
}
