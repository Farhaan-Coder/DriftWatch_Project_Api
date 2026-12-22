"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { Check, Pause, TriangleAlert, X, XCircle } from "lucide-react";
import type { MonitorStatus } from "@/features/driftwatch/types";

export const EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
export const IN_OUT: [number, number, number, number] = [0.65, 0, 0.35, 1];

export const CORBEL_MONO_CSS = `
.dw{
  --cb-bg:#efefed;--cb-mesh-a:#e1e1de;--cb-mesh-b:#f9f9f7;--cb-mesh-c:#e6e6e3;
  --cb-glass:rgba(255,255,255,.64);--cb-glass-2:rgba(255,255,255,.78);--cb-glass-3:rgba(255,255,255,.94);--cb-rim:rgba(255,255,255,.92);
  --cb-float:#fcfcfb;--cb-surface:#fcfcfb;--cb-surface-2:rgba(255,255,255,.68);
  --cb-well:rgba(17,17,17,.06);--cb-line:rgba(17,17,17,.09);--cb-line-2:rgba(17,17,17,.17);
  --cb-shadow:0 1px 0 rgba(255,255,255,.8) inset,0 22px 44px -30px rgba(0,0,0,.22);
  --cb-shadow-pop:0 24px 60px -18px rgba(20,40,56,.26),0 2px 6px rgba(20,40,56,.08);
  --cb-text:#121212;--cb-muted:#4f4f4c;--cb-faint:#6b6b66;
  --cb-primary:#121212;--cb-primary-2:#a3a39e;--cb-primary-ink:#121212;--cb-primary-soft:#e4e4e1;
  --cb-pill:#121212;--cb-on-pill:#f6f6f4;--cb-dock:#121212;--cb-on-dock:#f6f6f4;
  --cb-hatch:rgba(0,0,0,.16);--cb-hatch-bg:rgba(0,0,0,.035);
  --cb-up:#15803d;--cb-up-soft:rgba(22,163,74,.12);
  --cb-warn:#b45309;--cb-warn-soft:rgba(217,119,6,.13);
  --cb-down:#b91c1c;--cb-down-soft:rgba(220,38,38,.12);
  --cb-paused:#52524e;--cb-paused-soft:rgba(17,17,17,.08);
  color-scheme:light;color:var(--cb-text);background:var(--cb-bg);
  font-size:14px;font-weight:500;line-height:1.45;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;
}
.dw[data-theme="dark"]{
  --cb-bg:#0b0b0b;--cb-mesh-a:rgba(255,255,255,.055);--cb-mesh-b:rgba(255,255,255,.025);--cb-mesh-c:rgba(255,255,255,.04);
  --cb-glass:rgba(255,255,255,.045);--cb-glass-2:rgba(255,255,255,.08);--cb-glass-3:#202020;--cb-rim:rgba(255,255,255,.08);
  --cb-float:#1a1a1a;--cb-surface:#161616;--cb-surface-2:rgba(255,255,255,.06);
  --cb-well:rgba(255,255,255,.07);--cb-line:rgba(255,255,255,.09);--cb-line-2:rgba(255,255,255,.17);
  --cb-shadow:0 1px 0 rgba(255,255,255,.05) inset,0 24px 48px -30px rgba(0,0,0,.85);
  --cb-shadow-pop:0 24px 60px -18px rgba(0,0,0,.75),0 0 0 1px rgba(255,255,255,.09);
  --cb-text:#ededeb;--cb-muted:#a9a9a5;--cb-faint:#8e8e8a;
  --cb-primary:#ededeb;--cb-primary-2:#6c6c68;--cb-primary-ink:#ffffff;--cb-primary-soft:rgba(255,255,255,.1);
  --cb-pill:#ededeb;--cb-on-pill:#111111;--cb-dock:rgba(255,255,255,.08);--cb-on-dock:#ededeb;
  --cb-hatch:rgba(255,255,255,.2);--cb-hatch-bg:rgba(255,255,255,.04);
  --cb-up:#4ade80;--cb-up-soft:rgba(74,222,128,.13);
  --cb-warn:#fbbf24;--cb-warn-soft:rgba(251,191,36,.13);
  --cb-down:#f87171;--cb-down-soft:rgba(248,113,113,.13);
  --cb-paused:#a9a9a5;--cb-paused-soft:rgba(255,255,255,.08);
  color-scheme:dark;
}
.dw *,.dw *::before,.dw *::after{box-sizing:border-box}
.dw button{cursor:pointer}
.dw :focus-visible{outline:2px solid var(--cb-text);outline-offset:2px}
.dw-muted{color:var(--cb-muted)}.dw-faint{color:var(--cb-faint)}
@layer components {
.dw-pane{position:relative;min-width:0;border-radius:22px;background:var(--cb-glass);box-shadow:inset 0 0 0 1px var(--cb-rim),var(--cb-shadow)}
.dw-float{background:var(--cb-float);box-shadow:var(--cb-shadow-pop),inset 0 0 0 1px var(--cb-line)}
.dw-well{background:var(--cb-well)}
.dw-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:40px;padding:0 16px;border-radius:999px;background:var(--cb-glass-2);box-shadow:inset 0 0 0 1px var(--cb-line-2);color:var(--cb-text);font-weight:600;font-size:13.5px;white-space:nowrap;transition:background-color .2s,color .2s,transform .15s}
.dw-btn:hover{background:var(--cb-glass-3)}
.dw-btn-ink{background:var(--cb-pill);color:var(--cb-on-pill);box-shadow:none}
.dw-btn-ink:hover{opacity:.9}
.dw-btn-ghost{background:transparent;box-shadow:none;color:var(--cb-muted)}
.dw-btn-ghost:hover{background:var(--cb-well);color:var(--cb-text)}
.dw-btn-sm{height:34px;padding:0 13px;font-size:12.5px}
:where(.dw-input){padding:0 14px}
.dw-input{width:100%;height:40px;border:0;border-radius:14px;background:var(--cb-glass-2);box-shadow:inset 0 0 0 1px var(--cb-line-2);color:var(--cb-text);font:inherit;transition:box-shadow .2s}
.dw-input::placeholder{color:var(--cb-faint)}
.dw-input:focus{outline:none;box-shadow:inset 0 0 0 1.5px var(--cb-text)}
.dw-textarea{width:100%;padding:12px 14px;border:0;border-radius:14px;background:var(--cb-glass-2);box-shadow:inset 0 0 0 1px var(--cb-line-2);color:var(--cb-text);font:inherit;transition:box-shadow .2s}
.dw-textarea:focus{outline:none;box-shadow:inset 0 0 0 1.5px var(--cb-text)}
}
.dw-hatch{background:repeating-linear-gradient(-45deg,var(--cb-hatch) 0 2px,transparent 2px 7px),var(--cb-hatch-bg)}
.dw-lens{background:linear-gradient(180deg,var(--cb-primary-2),var(--cb-primary) 40%,var(--cb-primary-ink));box-shadow:inset 0 1px 0 rgba(255,255,255,.35)}
.dw-tip{background:var(--cb-pill);color:var(--cb-on-pill);box-shadow:var(--cb-shadow-pop)}
.dw-mesh i{position:absolute;border-radius:50%;filter:blur(60px);opacity:.95}
.dw-mesh i:nth-child(1){width:62vmax;height:62vmax;left:-18vmax;top:-24vmax;background:radial-gradient(closest-side,var(--cb-mesh-a),transparent);animation:dw-drift-a 26s ease-in-out infinite alternate}
.dw-mesh i:nth-child(2){width:70vmax;height:70vmax;right:-24vmax;bottom:-30vmax;background:radial-gradient(closest-side,var(--cb-mesh-b),transparent);animation:dw-drift-b 32s ease-in-out infinite alternate}
.dw-mesh i:nth-child(3){width:46vmax;height:46vmax;right:8vmax;top:-16vmax;background:radial-gradient(closest-side,var(--cb-mesh-c),transparent);animation:dw-drift-c 22s ease-in-out infinite alternate}
@keyframes dw-drift-a{to{transform:translate3d(8vmax,6vmax,0) scale(1.08)}}
@keyframes dw-drift-b{to{transform:translate3d(-7vmax,-5vmax,0) scale(1.1)}}
@keyframes dw-drift-c{to{transform:translate3d(-6vmax,7vmax,0) scale(.92)}}
.dw-dock-btn{position:relative;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;opacity:.74;transition:opacity .2s,background-color .2s}
.dw-dock-btn:hover,.dw-dock-btn:focus-visible,.dw-dock-btn[aria-current="page"],.dw-dock-btn[aria-expanded="true"]{opacity:1;background:rgba(255,255,255,.15)}
.dw-dock-btn:focus-visible{outline-color:var(--cb-on-dock)}
.dw-dock-btn[aria-current="page"]::after{content:'';position:absolute;right:3px;top:50%;width:5px;height:5px;margin-top:-2.5px;border-radius:50%;background:currentColor}
.dw-tipr{position:absolute;left:calc(100% + 14px);top:50%;translate:0 -50%;padding:6px 10px;border-radius:10px;background:var(--cb-float);color:var(--cb-text);box-shadow:var(--cb-shadow-pop);font-size:12.5px;font-weight:600;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .18s}
.dw-dock-btn:hover .dw-tipr,.dw-dock-btn:focus-visible .dw-tipr{opacity:1}
@media (max-width:1023.98px){
  .dw-dock-btn[aria-current="page"]::after{right:auto;left:50%;top:auto;bottom:3px;margin:0 0 0 -2.5px}
  .dw-tipr{display:none}
}
.dw-noscroll{scrollbar-width:none}.dw-noscroll::-webkit-scrollbar{display:none}
.dw-row{transition:background-color .15s}
.dw-row:hover{background:var(--cb-surface-2)}
@media (prefers-reduced-motion:reduce){.dw-mesh i{animation:none}}
::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal}
`;

export function Count({
  value,
  format = (n) => Math.round(n).toLocaleString("en-US"),
  duration = 1.1,
  delay = 0,
  className,
}: {
  value: number;
  format?: (n: number) => string;
  duration?: number;
  delay?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(value);
  const text = useTransform(mv, (v) => format(v));
  const hasMounted = useRef(false);
  useEffect(() => {
    if (reduce) {
      mv.set(value);
      return;
    }
    if (!hasMounted.current) {
      hasMounted.current = true;
      mv.set(Math.max(0, Math.round(value * 0.72)));
    }
    const c = animate(mv, value, { duration: Math.min(duration, 0.75), delay, ease: [0.33, 1, 0.68, 1] });
    return () => c.stop();
  }, [value, duration, delay, reduce, mv]);
  return <motion.span className={className}>{text}</motion.span>;
}

export function RiseTitle({ text }: { text: string }) {
  const words = text.split(" ");
  let n = 0;
  return (
    <h1
      aria-label={text}
      className="whitespace-nowrap text-[28px] font-semibold leading-[1.06] tracking-[-0.025em] lg:text-[clamp(28px,2.3vw,36px)]"
    >
      {words.map((w, wi) => (
        <span key={`${text}-${wi}`} aria-hidden="true">
          <span className="inline-block overflow-hidden pb-[0.16em] align-top -mb-[0.16em]">
            {[...w].map((c, ci) => {
              const d = n++ * 0.018;
              return (
                <motion.span
                  key={ci}
                  className="inline-block"
                  initial={{ y: "110%" }}
                  animate={{ y: 0 }}
                  transition={{ duration: 0.75, ease: EXPO, delay: d }}
                >
                  {c}
                </motion.span>
              );
            })}
          </span>
          {wi < words.length - 1 ? " " : null}
        </span>
      ))}
    </h1>
  );
}

export function Land({
  i = 0,
  className = "",
  children,
  as = "section",
  label,
}: {
  i?: number;
  className?: string;
  children: ReactNode;
  as?: "section" | "div";
  label?: string;
}) {
  const Comp = as === "section" ? motion.section : motion.div;
  return (
    <Comp
      aria-label={label}
      className={className}
      initial={{ opacity: 0, y: 14, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.45, ease: EXPO, delay: 0.02 + i * 0.04 }}
    >
      {children}
    </Comp>
  );
}

export function Segmented<T extends string>({
  items,
  value,
  onChange,
  label,
  small = false,
  counts,
}: {
  items: { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  small?: boolean;
  counts?: Partial<Record<T, number>>;
}) {
  const i = Math.max(0, items.findIndex((x) => x.id === value));
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const n = (i + (e.key === "ArrowRight" ? 1 : items.length - 1)) % items.length;
    const next = items[n];
    if (!next) return;
    onChange(next.id);
    const btn = e.currentTarget.querySelectorAll("button")[n];
    btn?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKey}
      className="dw-well relative inline-grid auto-cols-fr grid-flow-col rounded-full p-[3px]"
    >
      <span
        className="pointer-events-none absolute inset-y-[3px] left-[3px]"
        style={{ width: `calc((100% - 6px) / ${items.length})` }}
        aria-hidden="true"
      >
        <motion.span
          className="block h-full rounded-full bg-[var(--cb-glass-3)] shadow-[0_2px_8px_rgba(0,0,0,.09)] [.dw[data-theme=dark]_&]:bg-white/15"
          initial={false}
          animate={{ x: `${i * 100}%` }}
          transition={{ duration: 0.45, ease: EXPO }}
        />
      </span>
      {items.map((it) => {
        const on = it.id === value;
        const n = counts?.[it.id];
        return (
          <button
            key={it.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(it.id)}
            className={`relative z-[1] inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition-colors ${
              small ? "h-7 px-3 text-xs" : "h-8 px-3.5 text-[12.5px]"
            } ${on ? "" : "dw-muted hover:text-[var(--cb-text)]"}`}
          >
            {it.label}
            {n !== undefined && (
              <span
                className={`min-w-5 rounded-full px-1.5 text-center text-[11px] font-semibold leading-[18px] ${
                  on
                    ? "bg-[var(--cb-pill)] text-[var(--cb-on-pill)]"
                    : "dw-well dw-faint"
                }`}
              >
                {n}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export interface PillNavItem<T extends string> {
  id: T;
  label: string;
  count?: number;
  attrs?: ButtonHTMLAttributes<HTMLButtonElement>;
}

export function PillTabs<T extends string>({
  items,
  value,
  onSelect,
  label,
}: {
  items: PillNavItem<T>[];
  value: T;
  onSelect: (v: T) => void;
  label: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const l = useMotionValue(0);
  const r = useMotionValue(0);
  const t = useMotionValue(0);
  const b = useMotionValue(0);
  const op = useMotionValue(0);
  const clip = useTransform([l, r, t, b], ([a, c, d, e]) => `inset(${d}px ${c}px ${e}px ${a}px round 999px)`);
  const prev = useRef<[number, number] | null>(null);
  const reduce = useReducedMotion();

  const place = useCallback(
    (animated: boolean) => {
      const box = track.current;
      if (!box) return;
      const el = box.querySelector<HTMLElement>(`[data-tab="${value}"]`);
      if (!el || !el.offsetWidth) {
        animate(op, 0, { duration: 0.2 });
        prev.current = null;
        return;
      }
      const W = box.scrollWidth;
      const H = box.offsetHeight;
      const L0 = el.offsetLeft;
      const R0 = W - (el.offsetLeft + el.offsetWidth);
      t.set(el.offsetTop);
      b.set(H - (el.offsetTop + el.offsetHeight));
      const p = prev.current;
      prev.current = [L0, R0];
      if (!animated || reduce || !p) {
        l.set(L0);
        r.set(R0);
        animate(op, 1, { duration: p || !animated ? 0 : 0.25 });
        return;
      }
      animate(op, 1, { duration: 0.2 });
      const right = L0 > p[0];
      animate(l, L0, { duration: right ? 0.5 : 0.35, ease: right ? IN_OUT : [0.22, 1, 0.36, 1] });
      animate(r, R0, { duration: right ? 0.35 : 0.5, ease: right ? [0.22, 1, 0.36, 1] : IN_OUT });
    },
    [value, reduce, l, r, t, b, op]
  );

  useLayoutEffect(() => {
    place(true);
  }, [place]);

  useEffect(() => {
    const box = track.current;
    if (!box) return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(box);
    return () => ro.disconnect();
  }, [place]);

  const row = (copy: boolean) =>
    items.map((it) => {
      const on = it.id === value;
      const inner = (
        <>
          {it.label}
          {it.count ? (
            <span
              className={`min-w-5 rounded-full px-1.5 text-center text-[11px] font-bold leading-4 ${
                copy ? "bg-white/20 [.dw[data-theme=dark]_&]:bg-black/15" : "dw-well"
              }`}
            >
              {it.count}
            </span>
          ) : null}
        </>
      );
      const cls = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-[13.5px] font-semibold";
      return copy ? (
        <span key={it.id} className={cls}>
          {inner}
        </span>
      ) : (
        <button
          key={it.id}
          type="button"
          data-tab={it.id}
          aria-current={on ? "page" : undefined}
          {...it.attrs}
          onClick={() => onSelect(it.id)}
          className={`${cls} relative z-[1] transition-colors ${on ? "" : "hover:bg-[var(--cb-well)]"}`}
        >
          {inner}
        </button>
      );
    });

  return (
    <nav
      aria-label={label}
      className="dw-noscroll min-w-0 max-w-full overflow-x-auto rounded-full bg-[var(--cb-glass)] shadow-[inset_0_0_0_1px_var(--cb-rim)]"
    >
      <div ref={track} className="relative flex w-max gap-0.5 p-1">
        {row(false)}
        <motion.span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[2] flex gap-0.5 bg-[var(--cb-pill)] p-1 text-[var(--cb-on-pill)]"
          style={{ clipPath: clip, opacity: op }}
        >
          {row(true)}
        </motion.span>
      </div>
    </nav>
  );
}

export function StatusPill({ status }: { status: MonitorStatus }) {
  const cfg: Record<
    MonitorStatus,
    { label: string; color: string; bg: string; Icon: typeof Check }
  > = {
    pending: {
      label: "Pending",
      color: "var(--cb-muted)",
      bg: "var(--cb-well)",
      Icon: Pause,
    },
    up: { label: "Up", color: "var(--cb-up)", bg: "var(--cb-up-soft)", Icon: Check },
    degraded: {
      label: "Degraded",
      color: "var(--cb-warn)",
      bg: "var(--cb-warn-soft)",
      Icon: TriangleAlert,
    },
    down: { label: "Down", color: "var(--cb-down)", bg: "var(--cb-down-soft)", Icon: XCircle },
    paused: {
      label: "Paused",
      color: "var(--cb-paused)",
      bg: "var(--cb-paused-soft)",
      Icon: Pause,
    },
  };
  const { label, color, bg, Icon } = cfg[status];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold"
      style={{ color, background: bg }}
    >
      <Icon size={12} strokeWidth={2.2} aria-hidden="true" />
      {label}
    </span>
  );
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`relative h-[26px] w-11 flex-none rounded-full transition-colors ${
        checked ? "bg-[var(--cb-pill)]" : "dw-well"
      }`}
    >
      <span
        className={`absolute left-[3px] top-[3px] h-5 w-5 rounded-full bg-[var(--cb-float)] shadow-[0_1px_4px_rgba(0,0,0,.22)] transition-transform duration-300 ${
          checked ? "translate-x-[18px]" : ""
        }`}
      />
    </button>
  );
}

export function Sheet({
  open,
  onClose,
  title,
  sub,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  sub?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex justify-end max-sm:items-end max-sm:justify-center"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            className="fixed inset-0 bg-black/35 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            className="dw-float relative z-10 flex h-full w-full max-w-[440px] flex-col rounded-l-[24px] p-6 max-sm:h-auto max-sm:max-h-[86dvh] max-sm:rounded-b-none max-sm:rounded-t-[24px]"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.45, ease: EXPO }}
          >
            <header className="flex items-start justify-between gap-3 border-b border-[var(--cb-line)] pb-4">
              <div>
                <h2 className="text-[19px] font-semibold tracking-[-0.015em]">{title}</h2>
                {sub && <p className="dw-muted mt-0.5 text-[12.5px]">{sub}</p>}
              </div>
              <button
                type="button"
                aria-label="Close panel"
                onClick={onClose}
                className="grid h-9 w-9 place-items-center rounded-full bg-[var(--cb-well)] hover:bg-[var(--cb-line)]"
              >
                <X size={16} />
              </button>
            </header>
            <div className="mt-4 flex-1 overflow-y-auto pr-1">{children}</div>
          </motion.aside>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
