"use client";

import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import {
  Activity,
  Bell,
  ChevronDown,
  Clock,
  Globe,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Plus,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { DriftWatchLogo } from "@/components/ui/driftwatch-logo";
import { useDriftWatch } from "@/features/driftwatch/store";
import type { DashboardNavId } from "@/features/driftwatch/types";
import { CORBEL_MONO_CSS, EXPO, Sheet } from "./corbel-primitives";

function initialsOf(name: string) {
  return (
    name
      .replace(/&/g, "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase())
      .join("") || "MC"
  );
}

interface SidebarNavItem {
  id: DashboardNavId;
  label: string;
  Icon: typeof LayoutGrid;
  count?: number;
}

function SidebarNav({
  items,
  activeId,
  onSelect,
}: {
  items: SidebarNavItem[];
  activeId: DashboardNavId;
  onSelect: (id: DashboardNavId) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  const reduceMotion = useReducedMotion();
  const [pill, setPill] = useState<{ top: number; height: number; ready: boolean }>({
    top: 0,
    height: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const container = navRef.current;
    if (!container) return;
    const btn = container.querySelector<HTMLElement>(`[data-nav="${activeId}"]`);
    if (!btn) return;
    setPill({
      top: btn.offsetTop,
      height: btn.offsetHeight,
      ready: true,
    });
  }, [activeId]);

  useLayoutEffect(() => {
    measure();
    const container = navRef.current;
    if (!container) return;
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <nav
      ref={navRef}
      aria-label="Primary workspace navigation"
      className="relative space-y-1"
    >
      <motion.span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-0 rounded-[12px] bg-[var(--cb-pill)] shadow-[0_8px_20px_-10px_rgba(0,0,0,0.45)]"
        initial={false}
        animate={{
          y: pill.top,
          height: pill.height,
          opacity: pill.ready ? 1 : 0,
        }}
        transition={
          reduceMotion
            ? { duration: 0 }
            : {
                y: { duration: 0.34, ease: EXPO },
                height: { duration: 0.28, ease: EXPO },
                opacity: { duration: 0.15 },
              }
        }
      />

      {items.map(({ id, label, Icon, count }) => {
        const active = activeId === id;
        return (
          <button
            key={id}
            type="button"
            data-nav={id}
            aria-current={active ? "page" : undefined}
            onClick={() => onSelect(id)}
            className={`group relative z-10 flex w-full items-center justify-between rounded-[12px] px-3 py-2.5 text-[13.5px] transition-colors ${
              active
                ? "font-semibold text-[var(--cb-on-pill)] delay-[55ms] duration-250"
                : "dw-muted font-medium duration-150 hover:bg-[var(--cb-well)] hover:text-[var(--cb-text)]"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Icon
                size={16}
                strokeWidth={active ? 2.1 : 1.85}
                className={`shrink-0 transition-colors ${
                  active
                    ? "text-[var(--cb-on-pill)] delay-[55ms] duration-250"
                    : "dw-faint duration-150 group-hover:text-[var(--cb-text)]"
                }`}
              />
              <span>{label}</span>
            </span>

            {count ? (
              <span
                className={`min-w-5 rounded-full px-1.5 text-center font-mono text-[10.5px] font-semibold leading-[18px] transition-colors duration-200 ${
                  active
                    ? "bg-white/20 text-[var(--cb-on-pill)] [.dw[data-theme=dark]_&]:bg-black/15"
                    : "dw-well text-[var(--cb-text)]"
                }`}
              >
                {count}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}

export function DriftWatchShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, theme, setTheme, monitors, incidents, toasts, signOut } = useDriftWatch();
  const [notifOpen, setNotifOpen] = useState(false);
  const [unread, setUnread] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [pendingNav, setPendingNav] = useState<{
    target: DashboardNavId;
    fromPath: string;
  } | null>(null);
  const themeBtnRef = useRef<HTMLButtonElement>(null);

  const openIncidents = incidents.filter((inc) => inc.state !== "resolved");

  const activeNav: DashboardNavId = pathname.startsWith("/monitors")
    ? "monitors"
    : pathname.startsWith("/incidents")
    ? "incidents"
    : pathname.startsWith("/settings")
    ? "settings"
    : "dashboard";

  const visualNav: DashboardNavId =
    pendingNav && pendingNav.fromPath === pathname ? pendingNav.target : activeNav;

  const navItems: SidebarNavItem[] = [
    { id: "dashboard", label: "Dashboard", Icon: LayoutGrid },
    { id: "monitors", label: "Monitors", Icon: Activity },
    { id: "incidents", label: "Incidents", Icon: Bell, count: openIncidents.length || undefined },
    { id: "settings", label: "Settings", Icon: Settings },
  ];

  const activeLabel =
    activeNav === "dashboard"
      ? "Dashboard"
      : activeNav === "monitors"
      ? "Monitors"
      : activeNav === "incidents"
      ? "Incidents"
      : "Settings";

  const onSelectNav = useCallback(
    (id: DashboardNavId) => {
      const target =
        id === "dashboard"
          ? "/dashboard"
          : id === "monitors"
          ? "/monitors"
          : id === "incidents"
          ? "/incidents"
          : "/settings";
      if (target !== pathname) {
        setPendingNav({ target: id, fromPath: pathname });
      }
      setMobileNavOpen(false);
      router.push(target);
    },
    [pathname, router]
  );

  const flipTheme = useCallback(() => {
    const next = theme === "dark" ? "light" : "dark";
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void> };
    };
    const btn = themeBtnRef.current;
    if (!doc.startViewTransition || !btn || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setTheme(next);
      return;
    }
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const vt = doc.startViewTransition(() => {
      flushSync(() => setTheme(next));
    });
    vt.ready.then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${radius}px at ${x}px ${y}px)`,
          ],
        },
        { duration: 580, easing: "cubic-bezier(.2,.8,.2,1)", pseudoElement: "::view-transition-new(root)" }
      );
    });
  }, [theme, setTheme]);

  const ownerName = user?.name || "Account";
  const ownerSub = user?.email || "Owner";
  const initials = initialsOf(ownerName);

  const renderSidebar = () => (
    <div className="flex h-full flex-col justify-between">
      <div>
        {/* Brand header */}
        <div className="flex items-center justify-between px-4 pt-5 pb-4">
          <Link
            href="/"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Go to DriftWatch landing page"
            className="inline-flex items-center gap-2.5 rounded-xl px-1.5 py-1 text-left transition-opacity hover:opacity-85"
          >
            <DriftWatchLogo markSize={22} textClassName="text-[15.5px] font-semibold tracking-tight" />
          </Link>

          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileNavOpen(false)}
            className="grid h-8 w-8 place-items-center rounded-lg text-[var(--cb-muted)] hover:bg-[var(--cb-well)] lg:hidden"
          >
            <X size={16} />
          </button>
        </div>

        {/* Workspace selector */}
        <div className="relative px-3.5 pb-5">
          <button
            type="button"
            onClick={() => setWorkspaceOpen((v) => !v)}
            aria-expanded={workspaceOpen}
            className="flex w-full items-center justify-between gap-2.5 rounded-[14px] bg-[var(--cb-glass-2)] px-3 py-2.5 text-left shadow-[inset_0_0_0_1px_var(--cb-line)] transition-colors hover:bg-[var(--cb-glass-3)]"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--cb-well)] text-[11.5px] font-bold text-[var(--cb-text)] shadow-[inset_0_0_0_1px_var(--cb-line)]">
                N
              </span>
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-[13px] font-semibold">Northstar</span>
                <span className="dw-faint block truncate text-[11px]">Production</span>
              </span>
            </span>
            <ChevronDown
              size={14}
              className={`dw-faint shrink-0 transition-transform duration-200 ${
                workspaceOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          <AnimatePresence>
            {workspaceOpen && (
              <motion.div
                initial={{ opacity: 0, y: -4, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.98 }}
                transition={{ duration: 0.18, ease: EXPO }}
                className="dw-float absolute inset-x-3.5 top-[58px] z-30 rounded-[14px] p-1.5"
              >
                <div className="flex items-center justify-between rounded-[10px] bg-[var(--cb-well)] px-2.5 py-2 text-[12px]">
                  <div>
                    <p className="font-semibold">Northstar</p>
                    <p className="dw-faint text-[11px]">Production · {monitors.length} monitors</p>
                  </div>
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ background: "var(--cb-up)" }}
                    aria-hidden="true"
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Workspace navigation */}
        <div className="px-3.5">
          <p className="dw-faint mb-2 px-3 font-mono text-[10.5px] uppercase tracking-[0.14em]">
            Workspace
          </p>
          <SidebarNav items={navItems} activeId={visualNav} onSelect={onSelectNav} />
        </div>
      </div>

      {/* Sidebar user footer */}
      <div className="border-t border-[var(--cb-line)] p-3.5">
        <div className="flex items-center justify-between gap-2 rounded-[12px] px-1.5 py-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--cb-pill)] text-[11px] font-bold text-[var(--cb-on-pill)]">
              {initials}
            </span>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[13px] font-semibold">{ownerName}</div>
              <div className="dw-faint truncate text-[11px]">{ownerSub}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            title="Sign out"
            aria-label="Sign out"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--cb-muted)] transition-colors hover:bg-[var(--cb-well)] hover:text-[var(--cb-text)]"
          >
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="dw relative min-h-dvh overflow-x-clip bg-[var(--cb-bg)]" data-theme={theme}>
        <style>{CORBEL_MONO_CSS}</style>

        {/* Corbel soft monochrome atmospheric mesh */}
        <div className="dw-mesh pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>

        <div className="relative z-10 flex min-h-dvh">
          {/* Desktop persistent sidebar */}
          <aside
            aria-label="Workspace sidebar"
            className="hidden w-[236px] shrink-0 border-r border-[var(--cb-line)] bg-[var(--cb-glass)] backdrop-blur-xl lg:sticky lg:top-0 lg:block lg:h-dvh"
          >
            {renderSidebar()}
          </aside>

          {/* Mobile slide-over sidebar */}
          <AnimatePresence>
            {mobileNavOpen && (
              <div className="fixed inset-0 z-50 flex lg:hidden">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setMobileNavOpen(false)}
                  className="fixed inset-0 bg-black/40 backdrop-blur-sm"
                />
                <motion.aside
                  initial={{ x: "-100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "-100%" }}
                  transition={{ duration: 0.35, ease: EXPO }}
                  aria-label="Mobile workspace sidebar"
                  className="dw-float relative z-10 h-full w-[256px] border-r border-[var(--cb-line)]"
                >
                  {renderSidebar()}
                </motion.aside>
              </div>
            )}
          </AnimatePresence>

          {/* Main column */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Top bar */}
            <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-[var(--cb-line)] bg-[var(--cb-glass)] px-4 backdrop-blur-xl sm:px-6 lg:px-8">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  aria-label="Open navigation menu"
                  onClick={() => setMobileNavOpen(true)}
                  className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--cb-well)] text-[var(--cb-text)] lg:hidden"
                >
                  <Menu size={16} />
                </button>

                <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
                  <Plus size={13} className="dw-faint hidden shrink-0 sm:inline-block" />
                  <span className="dw-muted truncate">Production</span>
                  <span className="dw-faint">/</span>
                  <span className="truncate font-semibold">{activeLabel}</span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="hidden items-center gap-1.5 rounded-lg bg-[var(--cb-glass-2)] px-2.5 py-1.5 text-[11.5px] font-medium shadow-[inset_0_0_0_1px_var(--cb-line)] sm:inline-flex">
                  <Globe size={12} className="dw-faint" />
                  <span className="dw-muted">US East · EU West</span>
                </span>

                <button
                  type="button"
                  aria-label="Notifications"
                  aria-expanded={notifOpen}
                  onClick={() => {
                    setNotifOpen(true);
                    setUnread(false);
                  }}
                  className="relative grid h-8 w-8 place-items-center rounded-lg text-[var(--cb-muted)] transition-colors hover:bg-[var(--cb-well)] hover:text-[var(--cb-text)]"
                >
                  <Bell size={15} />
                  {unread && (
                    <span
                      className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-amber-400"
                      aria-hidden="true"
                    />
                  )}
                </button>

                <button
                  ref={themeBtnRef}
                  type="button"
                  aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                  onClick={flipTheme}
                  className="grid h-8 w-8 place-items-center rounded-lg text-[var(--cb-muted)] transition-colors hover:bg-[var(--cb-well)] hover:text-[var(--cb-text)]"
                >
                  {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
                </button>
              </div>
            </header>

            {/* Route content */}
            <main className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
              {children}
            </main>
          </div>
        </div>

        {/* Notifications Drawer */}
        <Sheet
          open={notifOpen}
          onClose={() => setNotifOpen(false)}
          title="Recent alerts"
          sub="Live delivery log across your production endpoints"
        >
          <div className="space-y-3">
            {openIncidents.map((inc) => (
              <button
                key={inc.id}
                type="button"
                onClick={() => {
                  setNotifOpen(false);
                  router.push(`/incidents?id=${inc.id}`);
                }}
                className="dw-pane block w-full p-4 text-left transition-transform hover:-translate-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold dw-muted">{inc.code}</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] dw-faint">
                    <Clock size={11} /> {inc.startedAgo}
                  </span>
                </div>
                <p className="mt-1 text-[13.5px] font-semibold">{inc.title}</p>
                <p className="dw-muted mt-0.5 text-[12.5px]">{inc.summary}</p>
              </button>
            ))}
          </div>
        </Sheet>

        {/* Floating Toasts */}
        <div
          aria-live="polite"
          className="pointer-events-none fixed bottom-5 right-5 z-50 flex flex-col items-end gap-2"
        >
          <AnimatePresence>
            {toasts.map((item) => (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, y: 12, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.96 }}
                transition={{ duration: 0.3, ease: EXPO }}
                className="dw-tip pointer-events-auto rounded-full px-4 py-2 text-[12.5px] font-semibold"
              >
                {item.text}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
