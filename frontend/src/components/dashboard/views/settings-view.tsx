"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Clock,
  Download,
  Link2,
  Mail,
  Monitor as MonitorIcon,
  Plus,
  Trash2,
} from "lucide-react";
import { ApiError } from "@/lib/api";
import { useDriftWatch } from "@/features/driftwatch/store";
import { Land, RiseTitle, Segmented } from "../corbel-primitives";

export function SettingsView() {
  const {
    user,
    channels,
    channelsLoading,
    channelsError,
    refreshChannels,
    sessions,
    sessionsLoading,
    addChannel,
    resendChannelVerification,
    removeChannel,
    revokeSession,
    revokeOtherSessions,
    exportWorkspaceJson,
    deleteAccount,
    toast,
  } = useDriftWatch();

  const [addingChannel, setAddingChannel] = useState(false);
  const [channelKind, setChannelKind] = useState<"email" | "webhook">("email");
  const [channelTarget, setChannelTarget] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [savingChannel, setSavingChannel] = useState(false);
  const [channelFormError, setChannelFormError] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);

  const otherSessionCount = sessions.filter((s) => !s.current).length;

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("channel_verified") === "1") {
        toast("Email alert channel verified", "success");
        void refreshChannels();
        params.delete("channel_verified");
        const nextSearch = params.toString();
        const nextUrl = nextSearch
          ? `${window.location.pathname}?${nextSearch}`
          : window.location.pathname;
        window.history.replaceState({}, "", nextUrl);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [refreshChannels, toast]);

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!channelTarget.trim()) return;
    setSavingChannel(true);
    setChannelFormError(null);
    try {
      const res = await addChannel(channelTarget, channelKind, webhookSecret);
      setChannelTarget("");
      setWebhookSecret("");
      setAddingChannel(false);
      if (res.signingSecret) {
        setRevealedSecret(res.signingSecret);
      }
    } catch (err) {
      setChannelFormError(err instanceof ApiError ? err.message : "Failed to save alert channel");
    } finally {
      setSavingChannel(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <p className="dw-faint font-mono text-[11px] uppercase tracking-[0.14em]">
          Workspace / Preferences
        </p>
        <div className="mt-1">
          <RiseTitle text="Settings" />
        </div>
        <p className="dw-muted mt-1.5 text-[13.5px]">
          Manage alerts, active sessions, and account data.
        </p>
      </div>

      {/* Top Grid: Alert channels + Active sessions */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Land i={0} label="Alert channels" className="dw-pane space-y-4 p-6 xl:col-span-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold">Alert channels</h2>
              <p className="dw-muted mt-0.5 text-[12.5px]">
                Verified channels receive availability, latency, and schema notifications.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAddingChannel((v) => !v)}
              className="dw-btn dw-btn-ghost dw-btn-sm"
            >
              <Plus size={14} /> Add channel
            </button>
          </div>

          {addingChannel && (
            <form
              onSubmit={handleAddChannel}
              className="dw-well space-y-3 rounded-[14px] p-4 shadow-[inset_0_0_0_1px_var(--cb-line)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Segmented<"email" | "webhook">
                  label="Channel type"
                  value={channelKind}
                  onChange={(next) => {
                    setChannelKind(next);
                    setChannelFormError(null);
                  }}
                  small
                  items={[
                    { id: "email", label: "Email" },
                    { id: "webhook", label: "Webhook" },
                  ]}
                />
              </div>
              {channelFormError && (
                <p className="text-[12px] font-medium" style={{ color: "var(--cb-down)" }}>
                  {channelFormError}
                </p>
              )}
              <input
                type={channelKind === "email" ? "email" : "url"}
                required
                placeholder={
                  channelKind === "email"
                    ? "alerts@company.dev"
                    : "https://hooks.company.dev/driftwatch"
                }
                value={channelTarget}
                onChange={(e) => setChannelTarget(e.target.value)}
                className="dw-input font-mono text-[12.5px]"
              />
              {channelKind === "webhook" && (
                <input
                  type="text"
                  minLength={16}
                  placeholder="Optional HMAC secret (16+ chars, auto-generated if empty)"
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                  className="dw-input font-mono text-[12.5px]"
                />
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAddingChannel(false);
                    setChannelFormError(null);
                  }}
                  className="dw-btn dw-btn-ghost dw-btn-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingChannel}
                  className="dw-btn dw-btn-ink dw-btn-sm"
                >
                  {savingChannel ? "Saving…" : "Save channel"}
                </button>
              </div>
            </form>
          )}

          {revealedSecret && (
            <div className="dw-well rounded-[14px] p-4 shadow-[inset_0_0_0_1px_var(--cb-line-2)]">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[13px] font-semibold">Webhook signing secret (shown once)</p>
                  <p className="dw-muted mt-0.5 text-[12px]">
                    Verify <span className="font-mono">X-DriftWatch-Signature</span> (HMAC-SHA256
                    of <span className="font-mono">timestamp.body</span>):
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRevealedSecret(null)}
                  className="dw-btn dw-btn-ghost dw-btn-sm"
                >
                  Dismiss
                </button>
              </div>
              <p className="mt-2 break-all rounded-lg bg-[var(--cb-surface)] px-3 py-2 font-mono text-[12px]">
                {revealedSecret}
              </p>
            </div>
          )}

          <div className="space-y-3">
            {channelsLoading && channels.length === 0 ? (
              <div className="dw-well rounded-[14px] px-4 py-3.5 text-[13px] dw-muted shadow-[inset_0_0_0_1px_var(--cb-line)]">
                Loading alert channels...
              </div>
            ) : channelsError && channels.length === 0 ? (
              <div className="dw-well rounded-[14px] p-4 shadow-[inset_0_0_0_1px_var(--cb-line)]">
                <p className="text-[13px] font-semibold" style={{ color: "var(--cb-down)" }}>
                  Unable to load alert channels
                </p>
                <p className="dw-muted mt-0.5 text-[12px]">{channelsError}</p>
                <button
                  type="button"
                  onClick={() => void refreshChannels()}
                  className="dw-btn dw-btn-sm mt-2.5"
                >
                  Retry
                </button>
              </div>
            ) : channels.length === 0 ? (
              <div className="dw-well rounded-[14px] px-4 py-3.5 text-[13px] dw-muted shadow-[inset_0_0_0_1px_var(--cb-line)]">
                No alert channels configured yet. Add an email or webhook channel to receive alerts.
              </div>
            ) : (
              channels.map((ch) => (
                <div
                  key={ch.id}
                  className="dw-well rounded-[14px] p-4 shadow-[inset_0_0_0_1px_var(--cb-line)]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 dw-muted">
                        {ch.kind === "email" ? <Mail size={15} /> : <Link2 size={15} />}
                      </span>
                      <div>
                        <p className="text-[14px] font-semibold">{ch.label}</p>
                        <p className="dw-muted mt-0.5 font-mono text-[12px]">{ch.target}</p>
                        {ch.lastDelivery && (
                          <p className="dw-faint mt-1.5 text-[11.5px]">{ch.lastDelivery}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {ch.verified ? (
                        <span
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold"
                          style={{ color: "var(--cb-up)", background: "var(--cb-up-soft)" }}
                        >
                          <Check size={12} /> Verified
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void resendChannelVerification(ch.id)}
                          title="Resend verification email"
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition-opacity hover:opacity-85"
                          style={{ color: "var(--cb-warn)", background: "var(--cb-warn-soft)" }}
                        >
                          <Clock size={12} /> Resend verification
                        </button>
                      )}

                      <button
                        type="button"
                        aria-label={`Remove ${ch.label}`}
                        onClick={() => void removeChannel(ch.id)}
                        className="grid h-7 w-7 place-items-center rounded-lg dw-faint hover:bg-[var(--cb-surface-2)] hover:text-[var(--cb-down)]"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </Land>

        <Land i={1} label="Active sessions" className="dw-pane space-y-4 p-6 xl:col-span-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold">Active sessions</h2>
              <p className="dw-muted mt-0.5 text-[12.5px]">
                {user
                  ? `Signed in as ${user.name} (${user.email}).`
                  : "Review where your account is signed in."}
              </p>
            </div>
            {otherSessionCount > 0 && (
              <button
                type="button"
                onClick={() => void revokeOtherSessions()}
                className="dw-btn dw-btn-ghost dw-btn-sm"
              >
                Revoke others
              </button>
            )}
          </div>

          <div className="space-y-3">
            {sessionsLoading && sessions.length === 0 ? (
              <div className="dw-well rounded-[14px] px-4 py-3.5 text-[13px] dw-muted shadow-[inset_0_0_0_1px_var(--cb-line)]">
                Loading active sessions...
              </div>
            ) : sessions.length === 0 ? (
              <div className="dw-well rounded-[14px] px-4 py-3.5 text-[13px] dw-muted shadow-[inset_0_0_0_1px_var(--cb-line)]">
                No active sessions found.
              </div>
            ) : (
              sessions.map((sess) => (
                <div
                  key={sess.id}
                  className="dw-well flex items-center justify-between gap-3 rounded-[14px] px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--cb-line)]"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <MonitorIcon size={16} className="mt-1 shrink-0 dw-muted" />
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-semibold">{sess.device}</p>
                      <p className="dw-faint text-[12px]">
                        {sess.location} · {sess.lastActive}
                      </p>
                    </div>
                  </div>
                  {sess.current ? (
                    <span className="shrink-0 rounded-md bg-[var(--cb-pill)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--cb-on-pill)]">
                      Current
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void revokeSession(sess.id)}
                      className="dw-btn dw-btn-sm shrink-0 rounded-lg"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </Land>
      </div>

      {/* Bottom Grid: Export data + Delete account */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Land i={2} label="Export data" className="dw-pane flex flex-col justify-between gap-4 p-6">
          <div>
            <h2 className="text-[16px] font-semibold">Export data</h2>
            <p className="dw-muted mt-1 text-[13px]">
              Download your account profile, monitors, check history, and incidents as a JSON archive.
            </p>
          </div>
          <div>
            <button
              type="button"
              onClick={() => void exportWorkspaceJson()}
              className="dw-btn dw-btn-sm rounded-xl px-4"
            >
              <Download size={14} /> Request export
            </button>
          </div>
        </Land>

        <Land i={3} label="Delete account" className="dw-pane flex flex-col justify-between gap-4 p-6">
          <div>
            <h2 className="text-[16px] font-semibold">Delete account</h2>
            <p className="dw-muted mt-1 text-[13px]">
              {user
                ? `Permanently delete ${user.email} and all monitoring data.`
                : "Permanently delete your account and its monitoring data."}
            </p>
          </div>
          <div>
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="inline-flex h-9 items-center justify-center rounded-xl px-4 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90"
              style={{ background: "var(--cb-down)" }}
            >
              Delete account
            </button>
          </div>
        </Land>
      </div>

      {/* Delete confirmation dialog */}
      {confirmDeleteOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm account deletion"
        >
          <div className="dw-float w-full max-w-[420px] rounded-[22px] p-6">
            <h3 className="text-[18px] font-semibold">Confirm account deletion</h3>
            <p className="dw-muted mt-1.5 text-[13px]">
              Type <span className="font-mono font-semibold text-[var(--cb-text)]">DELETE</span> to
              permanently remove your monitors, check history, and alert channels.
            </p>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="DELETE"
              className="dw-input mt-4 font-mono text-[13.5px]"
            />
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteOpen(false);
                  setConfirmText("");
                }}
                className="dw-btn dw-btn-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmText !== "DELETE" || deleting}
                onClick={async () => {
                  setDeleting(true);
                  try {
                    await deleteAccount(confirmText);
                  } catch {
                    setDeleting(false);
                  }
                }}
                className="inline-flex h-9 items-center justify-center rounded-full px-4 text-[12.5px] font-semibold text-white disabled:opacity-40"
                style={{ background: "var(--cb-down)" }}
              >
                {deleting ? "Deleting..." : "Confirm delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
