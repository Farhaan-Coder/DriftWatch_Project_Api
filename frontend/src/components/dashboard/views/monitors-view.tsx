"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Lock,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { ApiError, type PaginationMeta } from "@/lib/api";
import { useDriftWatch } from "@/features/driftwatch/store";
import type {
  CheckRecord,
  HttpMethod,
  Monitor,
  MonitorFormInput,
  MonitorStatus,
} from "@/features/driftwatch/types";
import { Land, RiseTitle, Segmented, StatusPill } from "../corbel-primitives";

type MonitorFilter = "all" | MonitorStatus;
type MethodFilter = "all" | HttpMethod;

const PAGE_SIZE = 5;

export function MonitorsListView() {
  const router = useRouter();
  const {
    fetchMonitorsPage,
    toggleMonitorPause,
  } = useDriftWatch();
  const [statusFilter, setStatusFilter] = useState<MonitorFilter>("all");
  const [methodFilter, setMethodFilter] = useState<MethodFilter>("all");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Monitor[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [query]);

  const loadPage = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await fetchMonitorsPage({
          page,
          limit: PAGE_SIZE,
          status: statusFilter,
          method: methodFilter,
          search: debouncedQuery,
        });
        setItems(res.items);
        setPagination(res.pagination);
        if (res.pagination && page > res.pagination.totalPages && res.pagination.totalPages >= 1) {
          setPage(res.pagination.totalPages);
        }
      } catch (err) {
        if (!silent) {
          setError(err instanceof ApiError ? err.message : "Failed to load monitors");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [debouncedQuery, fetchMonitorsPage, methodFilter, page, statusFilter],
  );

  useEffect(() => {
    let active = true;
    const raf = requestAnimationFrame(() => {
      if (active) {
        void loadPage(false);
      }
    });
    const intervalId = window.setInterval(() => {
      if (active) {
        void loadPage(true);
      }
    }, 30_000);
    return () => {
      active = false;
      cancelAnimationFrame(raf);
      window.clearInterval(intervalId);
    };
  }, [loadPage]);

  const totalCount = pagination?.total ?? items.length;
  const totalPages = Math.max(1, pagination?.totalPages ?? 1);
  const currentPage = Math.min(page, totalPages);
  const startIdx = (currentPage - 1) * PAGE_SIZE;
  const hasFilters = statusFilter !== "all" || methodFilter !== "all" || query.trim() !== "";

  const handleResetOrRefresh = () => {
    if (hasFilters) {
      setStatusFilter("all");
      setMethodFilter("all");
      setQuery("");
      setDebouncedQuery("");
      setPage(1);
    } else {
      void loadPage(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="dw-faint font-mono text-[11px] uppercase tracking-[0.14em]">
            Monitoring / Inventory
          </p>
          <div className="mt-1">
            <RiseTitle text="Monitors" />
          </div>
          <p className="dw-muted mt-1.5 text-[13.5px]">
            Manage the endpoints and health checks in this workspace.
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

      {/* Filter & search bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-[280px]">
            <Search
              size={15}
              className="dw-faint pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search name or URL..."
              aria-label="Search monitors"
              className="dw-input pl-9 text-[13px]"
            />
          </div>

          <div className="relative">
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as MonitorFilter);
                setPage(1);
              }}
              className="dw-input h-10 w-auto cursor-pointer appearance-none pr-9 pl-3.5 text-[13px] font-medium"
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="up">Up</option>
              <option value="degraded">Degraded</option>
              <option value="down">Down</option>
              <option value="paused">Paused</option>
            </select>
            <ChevronDown
              size={14}
              className="dw-faint pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
            />
          </div>

          <div className="relative">
            <select
              aria-label="Filter by HTTP method"
              value={methodFilter}
              onChange={(e) => {
                setMethodFilter(e.target.value as MethodFilter);
                setPage(1);
              }}
              className="dw-input h-10 w-auto cursor-pointer appearance-none pr-9 pl-3.5 text-[13px] font-medium"
            >
              <option value="all">Method: All</option>
              <option value="GET">Method: GET</option>
              <option value="HEAD">Method: HEAD</option>
              <option value="POST">Method: POST</option>
            </select>
            <ChevronDown
              size={14}
              className="dw-faint pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
            />
          </div>

          <button
            type="button"
            onClick={handleResetOrRefresh}
            aria-label={hasFilters ? "Reset filters" : "Refresh monitors"}
            title={hasFilters ? "Reset filters" : "Refresh monitors"}
            className="grid h-10 w-10 place-items-center rounded-[14px] bg-[var(--cb-glass-2)] text-[var(--cb-muted)] shadow-[inset_0_0_0_1px_var(--cb-line-2)] transition-colors hover:bg-[var(--cb-glass-3)] hover:text-[var(--cb-text)]"
          >
            <RefreshCw size={15} />
          </button>
        </div>

        <p className="dw-faint font-mono text-[12px]">
          {hasFilters ? `${totalCount} matching monitors` : `${totalCount} monitors`}
        </p>
      </div>

      {/* Monitors Table */}
      <Land i={0} label="Monitors inventory" className="dw-pane overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="dw-well m-5 rounded-[18px] p-8 text-center">
            <p className="text-[14.5px] font-semibold">Loading monitors…</p>
            <p className="dw-muted mt-1 text-[12.5px]">
              Fetching your endpoints and latest check statuses.
            </p>
          </div>
        ) : error && items.length === 0 ? (
          <div className="dw-well m-5 rounded-[18px] p-8 text-center">
            <p className="text-[14.5px] font-semibold" style={{ color: "var(--cb-down)" }}>
              Unable to load monitors
            </p>
            <p className="dw-muted mt-1 text-[12.5px]">{error}</p>
            <button
              type="button"
              onClick={() => void loadPage(false)}
              className="dw-btn dw-btn-sm mt-4"
            >
              Retry
            </button>
          </div>
        ) : items.length === 0 && !hasFilters ? (
          <div className="dw-well m-5 rounded-[18px] p-8 text-center">
            <p className="text-[14.5px] font-semibold">No monitors yet</p>
            <p className="dw-muted mt-1 text-[12.5px]">
              Add your first endpoint to start scheduled availability and latency checks.
            </p>
            <button
              type="button"
              onClick={() => router.push("/monitors/new")}
              className="dw-btn dw-btn-ink dw-btn-sm mt-4"
            >
              <Plus size={14} /> Add monitor
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="dw-well m-5 rounded-[18px] p-8 text-center">
            <p className="text-[14.5px] font-semibold">No monitors match that filter</p>
            <p className="dw-muted mt-1 text-[12.5px]">
              Clear the search query or create a new endpoint monitor.
            </p>
            <button
              type="button"
              onClick={() => {
                setStatusFilter("all");
                setMethodFilter("all");
                setQuery("");
                setDebouncedQuery("");
                setPage(1);
              }}
              className="dw-btn dw-btn-sm mt-4"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--cb-line)] font-mono text-[10.5px] uppercase tracking-[0.11em] dw-faint">
                  <th className="px-5 py-3.5 font-semibold">Status</th>
                  <th className="px-4 py-3.5 font-semibold">Name / URL</th>
                  <th className="px-4 py-3.5 font-semibold">Method</th>
                  <th className="px-4 py-3.5 font-semibold">Latency</th>
                  <th className="px-4 py-3.5 font-semibold">Uptime</th>
                  <th className="px-4 py-3.5 font-semibold">Last check</th>
                  <th className="px-5 py-3.5 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--cb-line)] text-[13.5px]">
                {items.map((m) => (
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
                    <td className="px-4 py-4 font-mono text-[13px]">
                      {m.status === "paused" ? <span className="dw-faint">—</span> : m.uptime24h}
                    </td>
                    <td className="px-4 py-4 font-mono text-[12px] dw-muted">
                      {m.lastCheckAgo}
                    </td>
                    <td className="px-5 py-4" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            await toggleMonitorPause(m.id);
                            void loadPage(true);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--cb-muted)] transition-colors hover:bg-[var(--cb-well)] hover:text-[var(--cb-text)]"
                        >
                          {m.status === "paused" ? (
                            <>
                              <Play size={13} /> Resume
                            </>
                          ) : (
                            <>
                              <PauseCircle size={14} /> Pause
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Edit ${m.name}`}
                          title={`Edit ${m.name}`}
                          onClick={() => router.push(`/monitors/${m.id}/edit`)}
                          className="grid h-7 w-7 place-items-center rounded-lg text-[var(--cb-faint)] transition-colors hover:bg-[var(--cb-well)] hover:text-[var(--cb-text)]"
                        >
                          <Edit3 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Land>

      {/* Pagination footer */}
      {totalCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="dw-muted text-[12.5px]">
            Showing {startIdx + 1}–{Math.min(startIdx + items.length, totalCount)} of {totalCount}
          </p>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Previous page"
              disabled={currentPage <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--cb-glass-2)] text-[var(--cb-muted)] shadow-[inset_0_0_0_1px_var(--cb-line)] transition-colors hover:bg-[var(--cb-glass-3)] hover:text-[var(--cb-text)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ChevronLeft size={14} />
            </button>
            {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((n) => {
              const active = n === currentPage;
              return (
                <button
                  key={n}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  disabled={loading}
                  onClick={() => setPage(n)}
                  className={`grid h-8 min-w-8 place-items-center rounded-lg px-2.5 font-mono text-[12px] font-semibold transition-colors ${
                    active
                      ? "bg-[var(--cb-pill)] text-[var(--cb-on-pill)]"
                      : "bg-[var(--cb-glass-2)] text-[var(--cb-muted)] shadow-[inset_0_0_0_1px_var(--cb-line)] hover:bg-[var(--cb-glass-3)] hover:text-[var(--cb-text)]"
                  }`}
                >
                  {n}
                </button>
              );
            })}
            <button
              type="button"
              aria-label="Next page"
              disabled={currentPage >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--cb-glass-2)] text-[var(--cb-muted)] shadow-[inset_0_0_0_1px_var(--cb-line)] transition-colors hover:bg-[var(--cb-glass-3)] hover:text-[var(--cb-text)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function MonitorFormView({ monitorId }: { monitorId?: string }) {
  const {
    monitors,
    monitorsLoading,
    fetchMonitorDetail,
  } = useDriftWatch();
  const existing = monitorId ? monitors.find((m) => m.id === monitorId) : undefined;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fetchingDetail, setFetchingDetail] = useState(false);

  useEffect(() => {
    if (!monitorId || existing || monitorsLoading) return;
    let active = true;
    const raf = requestAnimationFrame(() => {
      if (active) {
        setFetchingDetail(true);
        setLoadError(null);
      }
    });
    void fetchMonitorDetail(monitorId)
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof ApiError ? err.message : "Failed to load monitor");
        }
      })
      .finally(() => {
        if (active) setFetchingDetail(false);
      });
    return () => {
      active = false;
      cancelAnimationFrame(raf);
    };
  }, [existing, fetchMonitorDetail, monitorId, monitorsLoading]);

  if (monitorId && !existing && (monitorsLoading || fetchingDetail)) {
    return (
      <div className="dw-pane p-8 text-center">
        <p className="text-[15px] font-semibold">Loading monitor configuration…</p>
      </div>
    );
  }

  if (monitorId && !existing && loadError) {
    return (
      <div className="dw-pane p-8 text-center">
        <p className="text-[15px] font-semibold" style={{ color: "var(--cb-down)" }}>
          Unable to load monitor
        </p>
        <p className="dw-muted mt-1 text-[13px]">{loadError}</p>
      </div>
    );
  }

  return <MonitorFormInner key={existing?.id ?? "new"} existing={existing} />;
}

function MonitorFormInner({
  existing,
}: {
  existing: ReturnType<typeof useDriftWatch>["monitors"][number] | undefined;
}) {
  const router = useRouter();
  const { createMonitor, updateMonitor, deleteMonitor, runTestCheck } = useDriftWatch();

  const [name, setName] = useState(existing?.name ?? "");
  const [url, setUrl] = useState(existing?.url ?? "");
  const [method, setMethod] = useState<HttpMethod>(existing?.method ?? "GET");
  const [authHeader, setAuthHeader] = useState(
    existing?.headers.find((h) => h.key.toLowerCase() === "authorization")?.value ?? "",
  );
  const [bodyJson, setBodyJson] = useState(existing?.bodyJson ?? "");
  const [expectedCodes, setExpectedCodes] = useState(existing?.expectedCodes ?? "200");
  const [timeoutSec, setTimeoutSec] = useState(existing?.timeoutSec ?? 10);
  const [intervalMin, setIntervalMin] = useState(existing?.intervalMin ?? 5);
  const [latencyThresholdMs, setLatencyThresholdMs] = useState(
    existing?.latencyThresholdMs ?? 500,
  );
  const [failureThreshold, setFailureThreshold] = useState(existing?.failureThreshold ?? 3);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<CheckRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const buildInput = (): MonitorFormInput => ({
    name,
    url,
    method,
    expectedCodes,
    timeoutSec,
    intervalMin,
    latencyThresholdMs,
    failureThreshold,
    headers: authHeader.trim()
      ? [{ key: "Authorization", value: authHeader.trim(), masked: true }]
      : [],
    bodyJson,
  });

  const handleTestNow = async () => {
    if (!/^https?:\/\//i.test(url.trim())) {
      setErrorMsg("Enter a valid http:// or https:// URL before testing.");
      return;
    }
    setTesting(true);
    setErrorMsg(null);
    try {
      const result = await runTestCheck(buildInput());
      setTestResult(result);
    } catch (err) {
      setTestResult(null);
      setErrorMsg(err instanceof ApiError ? err.message : "Test check failed");
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !/^https?:\/\//i.test(url.trim())) {
      setErrorMsg("Enter a monitor name and a valid http:// or https:// URL.");
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const payload = buildInput();
      if (existing) {
        await updateMonitor(existing.id, payload);
        router.push(`/monitors/${existing.id}`);
      } else {
        const created = await createMonitor(payload);
        router.push(`/monitors/${created.id}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to save monitor");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existing) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteMonitor(existing.id);
      router.push("/monitors");
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "Failed to delete monitor");
      setDeleting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div>
        <button
          type="button"
          onClick={() => router.push("/monitors")}
          className="dw-muted mb-3 inline-flex items-center gap-1.5 text-[13px] font-medium hover:text-[var(--cb-text)]"
        >
          ← All monitors
        </button>
        <p className="dw-faint font-mono text-[11px] uppercase tracking-[0.14em]">
          Monitors / Configuration
        </p>
        <div className="mt-1">
          <RiseTitle text={existing ? `Edit ${existing.name}` : "Add monitor"} />
        </div>
        <p className="dw-muted mt-1.5 text-[13.5px]">
          Define the request and decide what counts as a healthy response.
        </p>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-[16px] px-4 py-3 text-[13px] font-medium"
          style={{ color: "var(--cb-down)", background: "var(--cb-down-soft)" }}
        >
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left: Request configuration */}
        <Land i={0} label="Request" className="dw-pane space-y-4 p-6 xl:col-span-6">
          <div>
            <h2 className="text-[16px] font-semibold">Request</h2>
            <p className="dw-muted mt-0.5 text-[12.5px]">
              DriftWatch sends this request on every check.
            </p>
          </div>

          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold">Monitor name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="dw-input text-[13.5px]"
              required
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-semibold">Endpoint URL</span>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="dw-input font-mono text-[13px]"
              required
            />
          </label>

          <div className="space-y-1.5">
            <span className="text-[12.5px] font-semibold">HTTP method</span>
            <div>
              <Segmented<HttpMethod>
                label="HTTP method"
                value={method}
                onChange={setMethod}
                small
                items={[
                  { id: "GET", label: "GET" },
                  { id: "HEAD", label: "HEAD" },
                  { id: "POST", label: "POST" },
                ]}
              />
            </div>
          </div>

          {method === "POST" && (
            <div
              className="flex items-start gap-2.5 rounded-[14px] p-3.5 text-[12.5px] shadow-[inset_0_0_0_1px_rgba(217,119,6,0.28)]"
              style={{ color: "var(--cb-warn)", background: "var(--cb-warn-soft)" }}
            >
              <TriangleAlert size={16} className="mt-0.5 flex-none" />
              <div>
                <p className="font-semibold">POST requests can change data</p>
                <p className="mt-0.5 opacity-90">
                  Use a dedicated test endpoint or set the dry-run flag to avoid creating real
                  orders.
                </p>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <span className="text-[12.5px] font-semibold">Request headers</span>
            <label className="block space-y-1">
              <span className="dw-muted text-[12px]">Authorization</span>
              <div className="relative">
                <Lock
                  size={14}
                  className="dw-faint pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
                />
                <input
                  type="text"
                  value={authHeader}
                  onChange={(e) => setAuthHeader(e.target.value)}
                  className="dw-input pl-9 font-mono text-[12.5px]"
                />
              </div>
            </label>
            <p className="dw-faint text-[11.5px]">Secret values are masked after you save.</p>
          </div>

          {method === "POST" && (
            <label className="block space-y-1.5">
              <span className="flex items-center justify-between text-[12.5px] font-semibold">
                <span>Request body</span>
                <span className="dw-faint font-mono text-[11px]">JSON</span>
              </span>
              <textarea
                rows={3}
                value={bodyJson}
                onChange={(e) => setBodyJson(e.target.value)}
                className="dw-textarea font-mono text-[12.5px]"
              />
            </label>
          )}
        </Land>

        {/* Right: Check rules + Test now */}
        <div className="space-y-4 xl:col-span-6">
          <Land i={1} label="Check rules" className="dw-pane space-y-4 p-6">
            <div>
              <h2 className="text-[16px] font-semibold">Check rules</h2>
              <p className="dw-muted mt-0.5 text-[12.5px]">
                Choose the cadence and thresholds for this endpoint.
              </p>
            </div>

            <label className="block space-y-1.5">
              <span className="text-[12.5px] font-semibold">Expected status codes</span>
              <input
                type="text"
                value={expectedCodes}
                onChange={(e) => setExpectedCodes(e.target.value)}
                className="dw-input font-mono text-[13px]"
              />
              <span className="dw-faint block text-[11.5px]">
                Separate multiple codes with commas.
              </span>
            </label>

            <div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="flex items-center justify-between text-[12.5px] font-semibold">
                    <span>Timeout</span>
                    <span className="dw-faint font-mono text-[11px]">1–30 s</span>
                  </span>
                  <div className="relative">
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={timeoutSec}
                      onChange={(e) => setTimeoutSec(Number(e.target.value) || 10)}
                      className="dw-input pr-8 font-mono text-[13px]"
                    />
                    <span className="dw-faint pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 font-mono text-[12px]">
                      s
                    </span>
                  </div>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-[12.5px] font-semibold">Check interval</span>
                  <div className="relative">
                    <select
                      value={intervalMin}
                      onChange={(e) => setIntervalMin(Number(e.target.value))}
                      className="dw-input cursor-pointer appearance-none pr-9 text-[13px]"
                    >
                      {[1, 5, 15, 30, 60].map((v) => (
                        <option
                          key={v}
                          value={v}
                          className="bg-[var(--cb-surface)] text-[var(--cb-text)]"
                        >
                          {v === 1 ? "1 minute" : `${v} minutes`}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={14}
                      className="dw-faint pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
                    />
                  </div>
                </label>
              </div>
              <p className="dw-faint mt-1.5 text-[11.5px]">
                Available intervals: 1, 5, 15, 30, or 60 minutes.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-[12.5px] font-semibold">Latency threshold</span>
                <div className="relative">
                  <input
                    type="number"
                    min={50}
                    max={10000}
                    value={latencyThresholdMs}
                    onChange={(e) => setLatencyThresholdMs(Number(e.target.value) || 500)}
                    className="dw-input pr-10 font-mono text-[13px]"
                  />
                  <span className="dw-faint pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 font-mono text-[12px]">
                    ms
                  </span>
                </div>
              </label>

              <label className="block space-y-1.5">
                <span className="text-[12.5px] font-semibold">Failure threshold</span>
                <div className="relative">
                  <select
                    value={failureThreshold}
                    onChange={(e) => setFailureThreshold(Number(e.target.value))}
                    className="dw-input cursor-pointer appearance-none pr-9 text-[13px]"
                  >
                    {[1, 2, 3, 5].map((v) => (
                      <option
                        key={v}
                        value={v}
                        className="bg-[var(--cb-surface)] text-[var(--cb-text)]"
                      >
                        {v === 1 ? "1 check" : `${v} consecutive checks`}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={14}
                    className="dw-faint pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
                  />
                </div>
              </label>
            </div>
          </Land>

          <Land i={2} label="Test now" className="dw-pane space-y-3 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-semibold">Test now</h2>
                <p className="dw-muted mt-0.5 text-[12.5px]">
                  Run one check without saving configuration.
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestNow}
                disabled={testing}
                className="dw-btn dw-btn-sm"
              >
                <Play size={13} /> {testing ? "Testing…" : "Test now"}
              </button>
            </div>

            <div className="dw-well rounded-[14px] px-4 py-3 font-mono text-[12.5px] shadow-[inset_0_0_0_1px_var(--cb-line)]">
              {testResult ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    style={{
                      color: testResult.status === "up" ? "var(--cb-up)" : "var(--cb-down)",
                    }}
                  >
                    {testResult.message}
                  </span>
                  <span className="dw-faint">{testResult.timestampUtc} UTC</span>
                </div>
              ) : (
                <span className="dw-faint">&lt;/&gt; No test result yet.</span>
              )}
            </div>
          </Land>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <div>
              {existing && (
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={deleting || saving}
                  className="dw-btn text-[var(--cb-down)]"
                >
                  <Trash2 size={14} /> {deleting ? "Deleting…" : "Delete monitor"}
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => router.back()}
                className="dw-btn"
              >
                Cancel
              </button>
              <button type="submit" disabled={saving || deleting} className="dw-btn dw-btn-ink">
                <Check size={15} /> {saving ? "Saving…" : "Save monitor"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}
