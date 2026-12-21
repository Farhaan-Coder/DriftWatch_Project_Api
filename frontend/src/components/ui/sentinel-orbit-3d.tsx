"use client"

import React from "react"
import {
  Activity,
  BellRing,
  CreditCard,
  KeyRound,
  Package,
  Users,
  type LucideIcon,
} from "lucide-react"
import { DriftWatchMark } from "@/components/ui/driftwatch-logo"

type EndpointStatus = "up" | "changed" | "down"

type CheckEvent = {
  id: number
  name: string
  method: "GET" | "POST"
  path: string
  status: EndpointStatus
  code: string
  latency: string
  summary: string
  bars: number[]
}

type EndpointTile = {
  id: string
  name: string
  route: string
  method: "GET" | "POST"
  status: EndpointStatus
  detail: string
  icon: LucideIcon
  x: number
  y: number
}

export type SentinelOrbit3DProps = {
  /** `"auto"` follows the `.dark` root class or system preference; defaults to `"light"` to match the DriftWatch editorial palette. */
  theme?: "light" | "dark" | "auto"
  className?: string
}

const STATUS_COLOR: Record<EndpointStatus, string> = {
  up: "#16a34a",
  changed: "#d97706",
  down: "#dc2626",
}

const PROBE_NODES: {
  id: string
  x: number
  y: number
  label: string
  tooltip: string
  status: EndpointStatus
  icon: LucideIcon
}[] = [
  { id: "auth", x: 58, y: 34, label: "Auth", tooltip: "POST /auth · 42ms", status: "up", icon: KeyRound },
  { id: "payments", x: 106, y: 19, label: "Payments", tooltip: "POST /payments · 55ms", status: "up", icon: CreditCard },
  { id: "orders", x: 154, y: 36, label: "Orders", tooltip: "GET /orders · schema drift", status: "changed", icon: Package },
  { id: "users", x: 48, y: 96, label: "Users", tooltip: "GET /users · 38ms", status: "up", icon: Users },
  { id: "webhooks", x: 148, y: 116, label: "Webhooks", tooltip: "POST /webhooks · 19ms", status: "up", icon: BellRing },
]

const CHECK_STREAM: Omit<CheckEvent, "id">[] = [
  {
    name: "Auth",
    method: "POST",
    path: "/auth",
    status: "up",
    code: "200 OK",
    latency: "42ms",
    summary: "Schema verified",
    bars: [28, 36, 32, 42, 39, 44],
  },
  {
    name: "Payments",
    method: "POST",
    path: "/payments",
    status: "up",
    code: "200 OK",
    latency: "55ms",
    summary: "Signature valid",
    bars: [34, 48, 40, 55, 51, 46],
  },
  {
    name: "Orders",
    method: "GET",
    path: "/orders",
    status: "changed",
    code: "DRIFT",
    latency: "148ms",
    summary: "user.id: int → string",
    bars: [30, 38, 54, 72, 66, 84],
  },
  {
    name: "Users",
    method: "GET",
    path: "/users",
    status: "up",
    code: "200 OK",
    latency: "38ms",
    summary: "Payload matches",
    bars: [26, 30, 28, 38, 34, 32],
  },
  {
    name: "Webhooks",
    method: "POST",
    path: "/webhooks",
    status: "down",
    code: "503 ALERT",
    latency: "Timeout",
    summary: "Alert dispatched",
    bars: [24, 32, 48, 86, 94, 98],
  },
  {
    name: "Webhooks",
    method: "POST",
    path: "/webhooks",
    status: "up",
    code: "RECOVERED",
    latency: "19ms",
    summary: "Incident resolved",
    bars: [86, 62, 40, 26, 22, 19],
  },
]

const HUB_TILES: EndpointTile[] = [
  { id: "auth", name: "Auth", route: "/auth", method: "POST", status: "up", detail: "200 OK · 42ms", icon: KeyRound, x: 60, y: 34 },
  { id: "users", name: "Users", route: "/users", method: "GET", status: "up", detail: "200 OK · 38ms", icon: Users, x: 60, y: 110 },
  { id: "payments", name: "Payments", route: "/payments", method: "POST", status: "up", detail: "200 OK · 55ms", icon: CreditCard, x: 240, y: 34 },
  { id: "orders", name: "Orders", route: "/orders", method: "GET", status: "changed", detail: "drift · user.id", icon: Package, x: 240, y: 110 },
]

const LATENCY_SERIES = [42, 48, 44, 62, 54, 78, 66, 92, 84, 118, 134, 142]
const SLO_INDEX = 8

/* ------------------------------------------------------------------ utils */

function clamp(v: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, v))
}

function chartPaths(values: number[], w: number, h: number, pad: number) {
  const n = values.length
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const span = hi - lo || 1
  const pts = values.map(
    (v, i) =>
      [
        pad + (n < 2 ? 0 : (i / (n - 1)) * (w - pad * 2)),
        h - pad - ((v - lo) / span) * (h - pad * 2),
      ] as [number, number],
  )
  let line = ""
  pts.forEach(([x, y], i) => {
    if (i === 0) {
      line = `M${x.toFixed(1)},${y.toFixed(1)}`
      return
    }
    const [px, py] = pts[i - 1]
    const cx = (px + x) / 2
    line += ` C${cx.toFixed(1)},${py.toFixed(1)} ${cx.toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${y.toFixed(1)}`
  })
  const area = n
    ? `${line} L${pts[n - 1][0].toFixed(1)},${h - pad} L${pts[0][0].toFixed(1)},${h - pad} Z`
    : ""
  return { line, area, points: pts }
}

function nearestIndex(xs: number[], x: number): number {
  let best = 0
  for (let i = 1; i < xs.length; i++) {
    if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i
  }
  return best
}

/* ------------------------------------------------------ 3D canvas backdrop */

// Perspective-projected rotating wireframe icosahedron + inclined telemetry rings.
function TelemetryField3D({
  pointerRef,
  dark,
  reduced,
}: {
  pointerRef: React.MutableRefObject<{ x: number; y: number }>
  dark: boolean
  reduced: boolean
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null)

  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const phi = (1 + Math.sqrt(5)) / 2
    const rawVerts: [number, number, number][] = [
      [-1, phi, 0],
      [1, phi, 0],
      [-1, -phi, 0],
      [1, -phi, 0],
      [0, -1, phi],
      [0, 1, phi],
      [0, -1, -phi],
      [0, 1, -phi],
      [phi, 0, -1],
      [phi, 0, 1],
      [-phi, 0, -1],
      [-phi, 0, 1],
    ]
    const norm = Math.hypot(1, phi)
    const verts = rawVerts.map(([x, y, z]) => [x / norm, y / norm, z / norm] as [number, number, number])

    const edges: [number, number][] = []
    for (let i = 0; i < verts.length; i++) {
      for (let j = i + 1; j < verts.length; j++) {
        const d = Math.hypot(
          verts[i][0] - verts[j][0],
          verts[i][1] - verts[j][1],
          verts[i][2] - verts[j][2],
        )
        if (d < 1.15) edges.push([i, j])
      }
    }

    let raf = 0
    let t = 0
    let sx = 0
    let sy = 0
    let w = 0
    let h = 0

    const resize = () => {
      const dpr = window.devicePixelRatio || 1
      const rect = canvas.getBoundingClientRect()
      w = rect.width
      h = rect.height
      canvas.width = Math.max(1, Math.floor(w * dpr))
      canvas.height = Math.max(1, Math.floor(h * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    resize()
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null
    ro?.observe(canvas)

    const project = (x: number, y: number, z: number, cx: number, cy: number, radius: number) => {
      const fov = 3.2
      const scale = fov / (fov + z)
      return {
        x: cx + x * radius * scale,
        y: cy + y * radius * scale,
        z,
        scale,
      }
    }

    const rotate = (p: [number, number, number], ax: number, ay: number): [number, number, number] => {
      const cosY = Math.cos(ay)
      const sinY = Math.sin(ay)
      const x1 = p[0] * cosY - p[2] * sinY
      const z1 = p[0] * sinY + p[2] * cosY
      const cosX = Math.cos(ax)
      const sinX = Math.sin(ax)
      const y2 = p[1] * cosX - z1 * sinX
      const z2 = p[1] * sinX + z1 * cosX
      return [x1, y2, z2]
    }

    const drawFrame = () => {
      if (!w || !h) return
      ctx.clearRect(0, 0, w, h)

      sx += (pointerRef.current.x - sx) * 0.06
      sy += (pointerRef.current.y - sy) * 0.06

      const cx = w * 0.5
      const cy = h * 0.5
      const radius = Math.min(w, h) * 0.56
      const ink = dark ? "245, 245, 244" : "24, 23, 20"

      const ax = 0.35 + t * 0.16 + sy * 0.25
      const ay = t * 0.22 + sx * 0.35

      const projected = verts.map((v) => {
        const r = rotate(v, ax, ay)
        return project(r[0], r[1], r[2], cx, cy, radius)
      })

      ctx.lineWidth = 1
      for (const [i, j] of edges) {
        const a = projected[i]
        const b = projected[j]
        const depth = clamp((a.z + b.z + 2) / 4, 0.1, 1)
        ctx.strokeStyle = `rgba(${ink}, ${(0.06 + depth * 0.11).toFixed(3)})`
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }

      // Two inclined 3D orbital telemetry rings + travelling beacon pulses
      const ringConfigs = [
        { tiltX: 1.08 + sy * 0.18, tiltY: 0.35 + sx * 0.2, rMul: 1.18, speed: 0.55 },
        { tiltX: -0.92 + sy * 0.15, tiltY: -0.5 + sx * 0.18, rMul: 1.02, speed: -0.42 },
      ]

      ringConfigs.forEach((ring, idx) => {
        const steps = 64
        ctx.beginPath()
        for (let s = 0; s <= steps; s++) {
          const ang = (s / steps) * Math.PI * 2
          const raw: [number, number, number] = [
            Math.cos(ang) * ring.rMul,
            Math.sin(ang) * ring.rMul,
            0,
          ]
          const r = rotate(raw, ring.tiltX, ring.tiltY + t * 0.08 * (idx ? -1 : 1))
          const p = project(r[0], r[1], r[2], cx, cy, radius)
          if (s === 0) ctx.moveTo(p.x, p.y)
          else ctx.lineTo(p.x, p.y)
        }
        ctx.strokeStyle = `rgba(${ink}, 0.11)`
        ctx.stroke()

        // Orbiting telemetry nodes
        for (let k = 0; k < 2; k++) {
          const ang = t * ring.speed + k * Math.PI
          const raw: [number, number, number] = [
            Math.cos(ang) * ring.rMul,
            Math.sin(ang) * ring.rMul,
            0,
          ]
          const r = rotate(raw, ring.tiltX, ring.tiltY + t * 0.08 * (idx ? -1 : 1))
          const p = project(r[0], r[1], r[2], cx, cy, radius)
          const alpha = clamp(0.24 + (1 - p.z) * 0.22, 0.14, 0.55)
          ctx.fillStyle = `rgba(${ink}, ${alpha.toFixed(3)})`
          ctx.beginPath()
          ctx.arc(p.x, p.y, 2.6 * p.scale, 0, Math.PI * 2)
          ctx.fill()
        }
      })

      for (const p of projected) {
        const alpha = clamp(0.12 + (1 - p.z) * 0.14, 0.08, 0.34)
        ctx.fillStyle = `rgba(${ink}, ${alpha.toFixed(3)})`
        ctx.beginPath()
        ctx.arc(p.x, p.y, 2.2 * p.scale, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    const tick = () => {
      t += 0.012
      drawFrame()
      if (!reduced) raf = requestAnimationFrame(tick)
    }

    drawFrame()
    if (!reduced) raf = requestAnimationFrame(tick)

    return () => {
      ro?.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [pointerRef, dark, reduced])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  )
}

/* ----------------------------------------------------------- main export */

export default function SentinelOrbit3D({ theme = "light", className = "" }: SentinelOrbit3DProps) {
  const uid = "so" + React.useId().replace(/[^a-zA-Z0-9]/g, "")
  const stageRef = React.useRef<HTMLDivElement>(null)
  const pointerRef = React.useRef({ x: 0, y: 0 })

  const [dark, setDark] = React.useState(theme === "dark")
  const [reduced, setReduced] = React.useState(false)

  React.useEffect(() => {
    if (typeof window === "undefined") return
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)")
    const scheme = window.matchMedia?.("(prefers-color-scheme: dark)")

    const sync = () => {
      setReduced(Boolean(motion?.matches))
      if (theme === "auto") {
        const hasDarkClass = document.documentElement.classList.contains("dark")
        setDark(hasDarkClass || Boolean(scheme?.matches))
      } else {
        setDark(theme === "dark")
      }
    }

    sync()
    motion?.addEventListener?.("change", sync)
    scheme?.addEventListener?.("change", sync)
    return () => {
      motion?.removeEventListener?.("change", sync)
      scheme?.removeEventListener?.("change", sync)
    }
  }, [theme])

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    pointerRef.current.x = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1)
    pointerRef.current.y = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1)
    if (stageRef.current) {
      const gx = (50 + pointerRef.current.x * 28).toFixed(1)
      const gy = (50 + pointerRef.current.y * 28).toFixed(1)
      stageRef.current.style.setProperty("--so-gx", `${gx}%`)
      stageRef.current.style.setProperty("--so-gy", `${gy}%`)
    }
  }

  const onPointerLeave = () => {
    pointerRef.current.x = 0
    pointerRef.current.y = 0
    if (stageRef.current) {
      stageRef.current.style.setProperty("--so-gx", "50%")
      stageRef.current.style.setProperty("--so-gy", "50%")
    }
  }

  return (
    <div
      className={`so-root ${className}`}
      data-theme={dark ? "dark" : "light"}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      <style>{SO_CSS}</style>

      {/* Deepest 3D projection field */}
      <TelemetryField3D pointerRef={pointerRef} dark={dark} reduced={reduced} />

      <div className="so-shell">
        <div ref={stageRef} className="so-stage">
          <section className="so-frame-shell" aria-label="DriftWatch live monitoring preview">
            <div className="so-head">
              <span className="so-tag">
                DriftWatch · Live Telemetry
              </span>
              <h2 className="so-h2">
                <span>Know before</span>
                <span>
                  <span className="so-muted">your users</span> do.
                </span>
              </h2>
              <p className="so-sub">
                Uptime, response time, and JSON schema drift checks — verified in real time.
              </p>
            </div>

            <div className="so-bento">
              <PipelineFlowCard3D uid={uid} reduced={reduced} />
              <EndpointHubCard3D reduced={reduced} />
              <LatencyInsightsCard3D uid={uid} reduced={reduced} />
            </div>

            <div className="so-foot">
              <span>60s check cadence</span>
              <span aria-hidden="true">·</span>
              <span>AES-256-GCM encrypted headers</span>
              <span aria-hidden="true">·</span>
              <span>Sample telemetry</span>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------- helpers */

function Brackets() {
  return (
    <>
      <span className="so-c so-c-tl" aria-hidden="true" />
      <span className="so-c so-c-tr" aria-hidden="true" />
      <span className="so-c so-c-bl" aria-hidden="true" />
      <span className="so-c so-c-br" aria-hidden="true" />
    </>
  )
}

function TiltFrame3D({
  children,
  className = "",
}: {
  children: React.ReactNode
  className?: string
  reduced?: boolean
}) {
  return (
    <div className={`so-frame so-frame-hover ${className}`}>
      <Brackets />
      {children}
    </div>
  )
}

/* ---------------------------------------------------- card 1: 3d pipeline */

function PipelineFlowCard3D({ uid, reduced }: { uid: string; reduced: boolean }) {
  const [tick, setTick] = React.useState(0)
  const [side, setSide] = React.useState<"" | "left" | "right">("")

  React.useEffect(() => {
    if (reduced) return
    const timer = setInterval(() => setTick((t) => t + 1), 2600)
    return () => clearInterval(timer)
  }, [reduced])

  const reportBase = 142 + tick
  const activeNodeIndex = tick % PROBE_NODES.length

  const L1 = "M119,71 C188,71 206,84 252,84"
  const L2 = "M119,77 C182,77 202,100 252,100"
  const R1 = "M388,84 C416,84 422,74 446,74"
  const R2 = "M388,100 C416,100 422,110 446,110"

  const rays = `${uid}rays`
  const glow = `${uid}glow`

  const stackIndices = [2, 1, 0]

  return (
    <TiltFrame3D className="so-wide" reduced={reduced}>
      <div className="so-card so-card-wide">
        <div className="so-diagram-wrap">
          <svg
            className="so-diagram"
            viewBox="0 0 640 164"
            role="img"
            aria-label="Scheduled endpoint probes flow through DriftWatch into check and incident reports"
          >
            <defs>
              <radialGradient id={glow} cx="320" cy="96" r="190" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="var(--so-raise)" stopOpacity="1" />
                <stop offset="1" stopColor="var(--so-raise)" stopOpacity="0" />
              </radialGradient>
              <linearGradient id={rays} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--so-line-strong)" stopOpacity=".5" />
                <stop offset="1" stopColor="var(--so-line-strong)" stopOpacity="0" />
              </linearGradient>
            </defs>

            <rect x="0" y="0" width="640" height="164" fill={`url(#${glow})`} />

            {[-58, -34, -12, 12, 34, 58].map((a, i) => {
              const x1 = (320 + Math.sin((a * Math.PI) / 180) * 240).toFixed(1)
              const y1 = (96 - Math.cos((a * Math.PI) / 180) * 240).toFixed(1)
              const x2 = (320 + Math.sin(((a + 6) * Math.PI) / 180) * 240).toFixed(1)
              const y2 = (96 - Math.cos(((a + 6) * Math.PI) / 180) * 240).toFixed(1)
              return (
                <path
                  key={i}
                  d={`M320,96 L${x1},${y1} L${x2},${y2}Z`}
                  fill={`url(#${rays})`}
                  opacity=".45"
                />
              )
            })}

            {/* Endpoint probe constellation */}
            <g onMouseEnter={() => setSide("left")} onMouseLeave={() => setSide("")}>
              <rect x="18" y="4" width="174" height="148" fill="transparent" />
              {PROBE_NODES.map((m, i) => (
                <line
                  key={`line-${m.id}`}
                  x1={m.x}
                  y1={m.y}
                  x2="106"
                  y2="74"
                  stroke={i === activeNodeIndex ? "var(--so-ink)" : "var(--so-line-strong)"}
                  strokeDasharray="2 3"
                  strokeOpacity={i === activeNodeIndex ? 0.75 : 0.7}
                />
              ))}

              {/* Edge worker node */}
              <g transform="translate(93,61)">
                <rect width="26" height="26" rx="6" className="so-node" />
                <Activity x={6} y={6} width={14} height={14} color="var(--so-ink)" />
              </g>

              {PROBE_NODES.map((m, i) => {
                const Icon = m.icon
                const isActive = i === activeNodeIndex
                const tipBelow = m.y < 44
                const tipWidth = m.tooltip.length * 4.5 + 14
                return (
                  <g key={m.id} className="so-av" tabIndex={0} role="img" aria-label={m.tooltip}>
                    <circle
                      cx={m.x}
                      cy={m.y}
                      r="12"
                      fill="var(--so-raise)"
                      stroke={isActive ? "var(--so-ink)" : "var(--so-line-strong)"}
                      strokeWidth={isActive ? "1.4" : "1"}
                    />
                    <Icon x={m.x - 5.5} y={m.y - 5.5} width={11} height={11} color="var(--so-ink)" />
                    <circle
                      cx={m.x + 9}
                      cy={m.y + 8}
                      r="2.8"
                      fill={STATUS_COLOR[m.status]}
                      stroke="var(--so-paper)"
                      strokeWidth="1.2"
                      className={isActive && !reduced ? "so-presence" : undefined}
                    />
                    <g
                      className="so-av-tip"
                      transform={`translate(${m.x}, ${tipBelow ? m.y + 22 : m.y - 18})`}
                    >
                      <rect
                        x={-tipWidth / 2}
                        y="-8"
                        width={tipWidth}
                        height="14"
                        rx="3"
                        fill="var(--so-inv)"
                      />
                      <text
                        x="0"
                        y="1.5"
                        textAnchor="middle"
                        fontSize="7"
                        fill="var(--so-inv-ink)"
                        fontFamily="var(--so-mono)"
                      >
                        {m.tooltip}
                      </text>
                    </g>
                  </g>
                )
              })}
            </g>

            {/* Telemetry flow bezier lines */}
            {[L1, L2].map((d, i) => (
              <path
                key={d}
                d={d}
                className={`so-flow ${side === "left" ? "so-flow-on" : ""} ${i ? "so-dash" : ""}`}
              />
            ))}
            {[R1, R2].map((d, i) => (
              <path
                key={d}
                d={d}
                className={`so-flow ${side === "right" ? "so-flow-on" : ""} ${i ? "so-dash" : ""}`}
              />
            ))}

            {!reduced &&
              [L1, L2, R1, R2].map((d, i) => {
                const dur = `${2.1 + (i % 2) * 0.55}s`
                const begin = `-${(i * 0.55).toFixed(2)}s`
                return (
                  <circle key={`pkt-${i}`} cx="0" cy="0" r="2.3" opacity="0" className="so-pkt">
                    <animateMotion dur={dur} begin={begin} repeatCount="indefinite" path={d} />
                    <animate
                      attributeName="opacity"
                      values="0;1;1;0"
                      keyTimes="0;0.08;0.92;1"
                      dur={dur}
                      begin={begin}
                      repeatCount="indefinite"
                    />
                  </circle>
                )
              })}

            {/* Subtle 3D orbital gyro rings around the central hub */}
            <g opacity=".5" aria-hidden="true">
              <ellipse
                cx="320"
                cy="92"
                rx="78"
                ry="27"
                fill="none"
                stroke="var(--so-line-strong)"
                strokeDasharray="2 4"
                transform="rotate(-11 320 92)"
              />
              <ellipse
                cx="320"
                cy="92"
                rx="78"
                ry="27"
                fill="none"
                stroke="var(--so-line-strong)"
                strokeDasharray="2 4"
                transform="rotate(11 320 92)"
              />
            </g>

            {/* Right hover hit zone */}
            <rect
              x="442"
              y="8"
              width="180"
              height="148"
              fill="transparent"
              onMouseEnter={() => setSide("right")}
              onMouseLeave={() => setSide("")}
            />
          </svg>

          {/* Crisp center Hub Chip with subtle orbital ring */}
          <div className="so-hub-chip-wrap" aria-hidden="true">
            <div className={`so-hub-halo ${reduced ? "" : "so-glow"}`} />
            <div className="so-hub-chip">
              <span className="so-hub-icon">
                <DriftWatchMark size={16} />
              </span>
              <span className="so-hub-label">DRIFTWATCH</span>
              <span className="so-hub-chev">›</span>
            </div>
          </div>

          {/* Crisp stepped Report Stack */}
          <div
            className="so-stack-3d"
            onMouseEnter={() => setSide("right")}
            onMouseLeave={() => setSide("")}
            aria-hidden="true"
          >
            {stackIndices.map((layer) => {
              const event = CHECK_STREAM[(tick - layer + CHECK_STREAM.length) % CHECK_STREAM.length]
              const checkNum = reportBase - layer
              const isFront = layer === 0
              return (
                <div
                  key={`${checkNum}-${layer === 0 ? "front" : layer}`}
                  className={`so-sheet-3d ${isFront && !reduced ? "so-sheet-in" : ""}`}
                  style={{
                    transform: `translate(${layer * 7}px, ${-layer * 6}px)`,
                    opacity: 1 - layer * 0.24,
                    zIndex: 3 - layer,
                  }}
                >
                  {isFront && (
                    <>
                      <div className="so-sheet-top">
                        <span className="so-sheet-id">CHECK #{checkNum}</span>
                        <span
                          className="so-sheet-badge"
                          style={{ color: STATUS_COLOR[event.status] }}
                        >
                          {event.code}
                        </span>
                      </div>
                      <div className="so-sheet-route">
                        <span>
                          {event.method} {event.path}
                        </span>
                        <span>{event.latency}</span>
                      </div>
                      <div className="so-sheet-bars">
                        {event.bars.map((val, j) => (
                          <span
                            key={j}
                            style={{
                              height: `${clamp(val, 16, 100)}%`,
                              opacity: 0.28 + j * 0.13,
                              backgroundColor:
                                j === event.bars.length - 1 && event.status !== "up"
                                  ? STATUS_COLOR[event.status]
                                  : "var(--so-ink)",
                            }}
                          />
                        ))}
                      </div>
                      <div className="so-sheet-note">{event.summary}</div>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        <div className="so-wide-copy">
          <div>
            <h3>Scheduled Probes</h3>
            <p>Run automated HTTP checks every 60s across auth, payments, and core endpoints.</p>
          </div>
          <div>
            <h3>Schema &amp; Incident Reports</h3>
            <p>Catch status failures, latency spikes, and payload drift — alerts sent automatically.</p>
          </div>
        </div>
      </div>
    </TiltFrame3D>
  )
}

/* ------------------------------------------------- card 2: 3d endpoint hub */

function EndpointHubCard3D({ reduced }: { reduced: boolean }) {
  const [hover, setHover] = React.useState(-1)
  const [auto, setAuto] = React.useState(0)

  React.useEffect(() => {
    if (reduced || hover >= 0) return
    const timer = setInterval(() => setAuto((a) => (a + 1) % HUB_TILES.length), 1850)
    return () => clearInterval(timer)
  }, [reduced, hover])

  const activeIndex = hover >= 0 ? hover : reduced ? 3 : auto
  const activeTile = HUB_TILES[activeIndex]

  const tracePath = (t: EndpointTile) => {
    const dir = t.x < 150 ? -1 : 1
    return `M${150 + dir * 18},72 H${150 + dir * 46} V${t.y} H${t.x - dir * 16}`
  }

  return (
    <TiltFrame3D reduced={reduced}>
      <div className="so-card">
        <div className="so-hub-3d-stage">
          <svg
            className="so-diagram"
            viewBox="0 0 300 144"
            role="group"
            aria-label="Monitored endpoints connected to DriftWatch"
          >
            {HUB_TILES.map((tile, i) => (
              <path
                key={tile.id}
                d={tracePath(tile)}
                className={`so-flow ${activeIndex === i ? "so-flow-on" : ""}`}
              />
            ))}

            {!reduced && activeIndex >= 0 && (
              <circle key={activeTile.id} cx="0" cy="0" r="2.5" opacity="0" className="so-pkt">
                <animateMotion dur="1.15s" repeatCount="indefinite" path={tracePath(activeTile)} />
                <animate
                  attributeName="opacity"
                  values="0;1;1;0"
                  keyTimes="0;0.1;0.9;1"
                  dur="1.15s"
                  repeatCount="indefinite"
                />
              </circle>
            )}
          </svg>

          {/* Elevated center hub */}
          <div className="so-hub-center-3d" aria-hidden="true">
            <DriftWatchMark size={20} />
          </div>

          {/* 3D interactive endpoint tiles */}
          {HUB_TILES.map((tile, i) => {
            const Icon = tile.icon
            const isActive = activeIndex === i
            const isTop = tile.y < 72
            return (
              <button
                key={tile.id}
                type="button"
                className={`so-tile-3d ${isActive ? "so-tile-active" : ""}`}
                style={{
                  left: `${((tile.x / 300) * 100).toFixed(2)}%`,
                  top: `${((tile.y / 144) * 100).toFixed(2)}%`,
                  borderColor: isActive
                    ? tile.status === "up"
                      ? "var(--so-ink)"
                      : STATUS_COLOR[tile.status]
                    : undefined,
                }}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(-1)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(-1)}
                aria-label={`${tile.name} ${tile.route}: ${tile.detail}`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span
                  className="so-tile-dot"
                  style={{ backgroundColor: STATUS_COLOR[tile.status] }}
                />
                <span
                  className={`so-tile-label ${isTop ? "so-tile-label-top" : "so-tile-label-bot"}`}
                  style={{ opacity: isActive ? 1 : 0 }}
                >
                  {tile.method} {tile.route}
                </span>
              </button>
            )
          })}

          <div
            className="so-hub-readout"
            style={{
              color: activeTile.status === "up" ? "var(--so-muted)" : STATUS_COLOR[activeTile.status],
            }}
          >
            {activeTile.detail}
          </div>
        </div>

        <div className="so-copy-bottom">
          <h3>Endpoint &amp; Alert Hub</h3>
          <p>Monitor Auth, Payments, Orders, and Users in one unified control plane.</p>
        </div>
      </div>
    </TiltFrame3D>
  )
}

/* ---------------------------------------------- card 3: 3d latency chart */

function LatencyInsightsCard3D({ uid, reduced }: { uid: string; reduced: boolean }) {
  const [hover, setHover] = React.useState(-1)
  const [scan, setScan] = React.useState(LATENCY_SERIES.length - 1)
  const [drawn, setDrawn] = React.useState(reduced)

  React.useEffect(() => {
    const frame = requestAnimationFrame(() => setDrawn(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  React.useEffect(() => {
    if (reduced || hover >= 0) return
    const timer = setInterval(() => {
      setScan((prev) => (prev + 1) % LATENCY_SERIES.length)
    }, 1400)
    return () => clearInterval(timer)
  }, [reduced, hover])

  const W = 300
  const H = 128
  const { line, area, points } = chartPaths(LATENCY_SERIES, W, H, 14)
  const fillId = `${uid}area`
  const idx = hover >= 0 ? hover : reduced ? LATENCY_SERIES.length - 1 : scan
  const p = points[idx]
  const val = LATENCY_SERIES[idx]
  const isSlo = idx >= SLO_INDEX

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * W
    setHover(nearestIndex(points.map((q) => q[0]), x))
  }

  const tipLeftPct = clamp((p[0] / W) * 100, 17, 83).toFixed(2)
  const tipTopPct = ((p[1] / (H + 6)) * 100).toFixed(2)
  const placeBelow = p[1] < 34

  return (
    <TiltFrame3D reduced={reduced}>
      <div className="so-card" data-in={drawn}>
        <div className="so-chart-3d-wrap">
          <svg
            className="so-diagram so-chart"
            viewBox={`0 0 ${W} ${H + 6}`}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(-1)}
            role="img"
            aria-label="Response latency and SLO forecast chart"
          >
            <defs>
              <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--so-ink)" stopOpacity=".14" />
                <stop offset="1" stopColor="var(--so-ink)" stopOpacity="0" />
              </linearGradient>
            </defs>

            {[0.25, 0.5, 0.75].map((g) => (
              <line key={g} x1="14" x2={W - 14} y1={H * g} y2={H * g} stroke="var(--so-line)" />
            ))}

            <path d={area} fill={`url(#${fillId})`} />
            <path
              d={line}
              fill="none"
              stroke="var(--so-ink)"
              strokeWidth="1.5"
              pathLength={1}
              className="so-line-draw"
              opacity=".88"
            />

            <line
              x1={points[SLO_INDEX][0]}
              x2={points[SLO_INDEX][0]}
              y1="10"
              y2={H - 12}
              stroke="var(--so-line-strong)"
              strokeDasharray="2 3"
            />
            <text
              x={points[SLO_INDEX][0] - 4}
              y={H - 16}
              textAnchor="end"
              fontSize="7"
              fill="var(--so-faint)"
              fontFamily="var(--so-mono)"
            >
              FORECAST
            </text>

            <line
              x1={p[0]}
              x2={p[0]}
              y1="8"
              y2={H - 12}
              stroke="var(--so-ink)"
              strokeOpacity=".3"
            />

            {!reduced && (
              <circle
                cx={p[0]}
                cy={p[1]}
                r="7"
                fill={val > 100 ? STATUS_COLOR.changed : "var(--so-ink)"}
                opacity=".16"
                className="so-glow"
              />
            )}
            <circle
              cx={p[0]}
              cy={p[1]}
              r="3.2"
              fill="var(--so-raise)"
              stroke={val > 100 ? STATUS_COLOR.changed : "var(--so-ink)"}
              strokeWidth="1.6"
            />
          </svg>

          {/* Crisp floating readout badge */}
          <div
            className="so-chart-pill-3d"
            style={{
              left: `${tipLeftPct}%`,
              top: `${tipTopPct}%`,
              transform: placeBelow
                ? "translate(-50%, 10px)"
                : "translate(-50%, calc(-100% - 10px))",
            }}
            aria-hidden="true"
          >
            <span
              className="so-pill-dot"
              style={{
                backgroundColor: val > 100 ? STATUS_COLOR.changed : STATUS_COLOR.up,
              }}
            />
            <span>{isSlo ? `pred ${val}ms` : `chk ${idx + 1} · ${val}ms`}</span>
          </div>
        </div>

        <div className="so-copy-bottom">
          <h3>Latency &amp; Drift Insights</h3>
          <p>Spot response-time spikes and payload anomalies early before outages hit.</p>
        </div>
      </div>
    </TiltFrame3D>
  )
}

/* ---------------------------------------------------------------- styles */

const SO_CSS = `
.so-root {
  --so-page: var(--muted, #efeeec);
  --so-hatch: rgba(20, 19, 17, 0.055);
  --so-paper: rgba(252, 252, 251, 0.9);
  --so-card: var(--secondary, #f5f4f1);
  --so-raise: var(--card, #ffffff);
  --so-ink: var(--foreground, #1a1917);
  --so-soft: #3d3b37;
  --so-muted: var(--muted-foreground, #6f6c66);
  --so-faint: #9f9b94;
  --so-line: rgba(26, 25, 23, 0.11);
  --so-line-strong: rgba(26, 25, 23, 0.22);
  --so-bracket: rgba(26, 25, 23, 0.32);
  --so-inv: var(--foreground, #1a1917);
  --so-inv-ink: var(--primary-foreground, #fafaf9);
  --so-shadow: 0 2px 6px rgba(18, 17, 15, 0.04), 0 14px 30px -14px rgba(18, 17, 15, 0.14);
  --so-sans: var(--font-sans, "Instrument Sans", system-ui, sans-serif);
  --so-mono: var(--font-mono, "JetBrains Mono", ui-monospace, monospace);
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 100svh;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background-color: var(--so-page);
  background-image: repeating-linear-gradient(
    135deg,
    var(--so-hatch) 0 1px,
    transparent 1px 10px
  );
  color: var(--so-ink);
  font-family: var(--so-sans);
  padding: clamp(10px, 1.5vh, 18px) clamp(14px, 2vw, 24px);
}

.so-root[data-theme="dark"] {
  --so-page: #0c0c0b;
  --so-hatch: rgba(255, 255, 255, 0.045);
  --so-paper: rgba(19, 19, 18, 0.96);
  --so-card: #181817;
  --so-raise: #20201e;
  --so-ink: #f3f2ef;
  --so-soft: #cfcdc7;
  --so-muted: #939089;
  --so-faint: #63605a;
  --so-line: rgba(243, 242, 239, 0.11);
  --so-line-strong: rgba(243, 242, 239, 0.24);
  --so-bracket: rgba(243, 242, 239, 0.34);
  --so-inv: #f3f2ef;
  --so-inv-ink: #141413;
  --so-shadow: 0 2px 6px rgba(0, 0, 0, 0.35), 0 16px 36px -14px rgba(0, 0, 0, 0.65);
}

.so-shell {
  position: relative;
  z-index: 2;
  width: 100%;
  max-width: 700px;
  container-type: inline-size;
}

.so-stage {
  --so-gx: 50%;
  --so-gy: 50%;
}

.so-frame-shell {
  position: relative;
  background: rgba(252, 252, 251, 0.95);
  border: 1px solid var(--so-line);
  padding: clamp(14px, 2.3cqw, 22px);
  box-shadow: var(--so-shadow);
}

.so-root[data-theme="dark"] .so-frame-shell {
  background: rgba(19, 19, 18, 0.95);
}

.so-frame-shell::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(
    420px circle at var(--so-gx) var(--so-gy),
    rgba(255, 255, 255, 0.45),
    transparent 60%
  );
  opacity: 0.45;
}

.so-root[data-theme="dark"] .so-frame-shell::before {
  background: radial-gradient(
    420px circle at var(--so-gx) var(--so-gy),
    rgba(255, 255, 255, 0.06),
    transparent 60%
  );
}

.so-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 6px;
  margin-bottom: clamp(12px, 2cqw, 16px);
}

.so-tag {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 3px 10px;
  font-family: var(--so-mono);
  font-size: 10.5px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--so-soft);
  background: var(--so-card);
  border: 1px solid var(--so-line);
}

.so-h2 {
  font-family: var(--so-sans);
  font-size: clamp(23px, 3.8cqw, 30px);
  line-height: 1.1;
  letter-spacing: -0.025em;
  font-weight: 600;
}

.so-h2 > span {
  display: block;
}

.so-muted {
  color: var(--so-muted);
}

.so-sub {
  font-size: 12px;
  line-height: 1.4;
  color: var(--so-muted);
  max-width: 48ch;
}

.so-bento {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: clamp(10px, 2cqw, 16px);
}

@container (min-width: 460px) {
  .so-bento {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .so-wide {
    grid-column: 1 / -1;
  }
}

.so-frame {
  position: relative;
  display: flex;
  flex-direction: column;
}

.so-c {
  position: absolute;
  width: 10px;
  height: 10px;
  border-color: var(--so-bracket);
  border-style: solid;
  border-width: 0;
  pointer-events: none;
  z-index: 4;
  transition: border-color 0.25s, transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.so-c-tl { top: -4px; left: -4px; border-top-width: 1.5px; border-left-width: 1.5px; }
.so-c-tr { top: -4px; right: -4px; border-top-width: 1.5px; border-right-width: 1.5px; }
.so-c-bl { bottom: -4px; left: -4px; border-bottom-width: 1.5px; border-left-width: 1.5px; }
.so-c-br { bottom: -4px; right: -4px; border-bottom-width: 1.5px; border-right-width: 1.5px; }

.so-frame-hover:hover > .so-c { border-color: var(--so-ink); }
.so-frame-hover:hover > .so-c-tl { transform: translate(-2px, -2px); }
.so-frame-hover:hover > .so-c-tr { transform: translate(2px, -2px); }
.so-frame-hover:hover > .so-c-bl { transform: translate(-2px, 2px); }
.so-frame-hover:hover > .so-c-br { transform: translate(2px, 2px); }

.so-card {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: linear-gradient(180deg, var(--so-raise), var(--so-card));
  border: 1px solid var(--so-line);
  padding: clamp(10px, 1.6cqw, 14px);
  transition: border-color 0.28s, box-shadow 0.32s, transform 0.28s ease;
}

.so-card-wide {
  padding: 0 0 clamp(10px, 1.6cqw, 14px);
  gap: 6px;
}

.so-frame-hover:hover .so-card {
  border-color: var(--so-line-strong);
  box-shadow: var(--so-shadow);
  transform: translateY(-1px);
}

.so-card h3 {
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--so-ink);
  margin: 0;
}

.so-card p {
  font-size: 11.5px;
  line-height: 1.42;
  color: var(--so-muted);
  margin: 2px 0 0;
}

.so-copy-bottom {
  margin-top: auto;
}

.so-wide-copy {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px 18px;
  padding: 0 clamp(12px, 2cqw, 18px);
}

@container (min-width: 460px) {
  .so-wide-copy {
    grid-template-columns: 1fr 1fr;
  }
}

.so-diagram-wrap {
  position: relative;
  width: 100%;
}

.so-diagram {
  display: block;
  width: 100%;
  height: auto;
  overflow: visible;
}

.so-flow {
  stroke: var(--so-line-strong);
  fill: none;
  stroke-width: 1.25;
  transition: stroke 0.28s;
}

.so-flow-on { stroke: var(--so-ink); }
.so-dash { stroke-dasharray: 3 4; animation: so-dash 1.2s linear infinite; }
.so-pkt { fill: var(--so-ink); }

.so-node {
  fill: var(--so-raise);
  stroke: var(--so-line-strong);
}

.so-av {
  cursor: pointer;
  transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
  transform-box: fill-box;
  transform-origin: center;
}

.so-av:hover,
.so-av:focus-visible {
  transform: scale(1.16);
}

.so-av-tip {
  opacity: 0;
  transition: opacity 0.18s;
  pointer-events: none;
}

.so-av:hover .so-av-tip,
.so-av:focus-visible .so-av-tip {
  opacity: 1;
}

.so-presence {
  animation: so-pulse 2s ease-in-out infinite;
  transform-box: fill-box;
  transform-origin: center;
}

/* Center Hub Chip */
.so-hub-chip-wrap {
  position: absolute;
  left: 50%;
  top: 56%;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.so-hub-halo {
  position: absolute;
  inset: -4px;
  border-radius: 9px;
  border: 1px solid var(--so-line-strong);
}

.so-hub-chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--so-inv);
  color: var(--so-inv-ink);
  border: 1px solid var(--so-line-strong);
  box-shadow: 0 8px 20px -6px rgba(0, 0, 0, 0.25);
  white-space: nowrap;
}

.so-hub-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.92;
}

.so-hub-label {
  font-family: var(--so-mono);
  font-size: 8.5px;
  font-weight: 600;
  letter-spacing: 0.12em;
}

.so-hub-chev {
  font-size: 11px;
  line-height: 1;
  opacity: 0.65;
}

/* Stepped report stack */
.so-stack-3d {
  position: absolute;
  left: 69%;
  top: 14%;
  width: 24.5%;
  height: 74%;
}

.so-sheet-3d {
  position: absolute;
  inset: 0;
  border-radius: 4px;
  background: var(--so-raise);
  border: 1px solid var(--so-line-strong);
  padding: 7px 8px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  box-shadow: 0 8px 18px -10px rgba(0, 0, 0, 0.2);
  transition: transform 0.55s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.55s;
}

.so-sheet-in {
  animation: so-sheet-in 0.6s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

.so-sheet-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}

.so-sheet-id {
  font-family: var(--so-mono);
  font-size: 7.5px;
  color: var(--so-muted);
}

.so-sheet-badge {
  font-family: var(--so-mono);
  font-size: 7px;
  font-weight: 600;
}

.so-sheet-route {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-family: var(--so-mono);
  font-size: 7.5px;
  color: var(--so-ink);
  border-bottom: 1px solid var(--so-line);
  padding-bottom: 3px;
}

.so-sheet-bars {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  align-items: end;
  gap: 3px;
  height: 30%;
  min-height: 22px;
}

.so-sheet-bars > span {
  display: block;
  border-radius: 1px;
  transition: height 0.4s ease;
}

.so-sheet-note {
  font-family: var(--so-mono);
  font-size: 7px;
  color: var(--so-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Card 2: Endpoint Hub */
.so-hub-3d-stage {
  position: relative;
  width: 100%;
}

.so-hub-center-3d {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 34px;
  height: 34px;
  border-radius: 7px;
  background: var(--so-inv);
  color: var(--so-inv-ink);
  display: flex;
  align-items: center;
  justify-content: center;
  transform: translate(-50%, -50%);
  box-shadow: 0 8px 18px -6px rgba(0, 0, 0, 0.26);
  pointer-events: none;
}

.so-tile-3d {
  position: absolute;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: var(--so-raise);
  color: var(--so-ink);
  border: 1px solid var(--so-line-strong);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transform: translate(-50%, -50%);
  transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1), border-color 0.25s, box-shadow 0.25s;
}

.so-tile-3d:hover,
.so-tile-active {
  transform: translate(-50%, calc(-50% - 2px)) scale(1.06);
  box-shadow: 0 8px 16px -6px rgba(0, 0, 0, 0.22);
}

.so-tile-dot {
  position: absolute;
  top: -3px;
  right: -3px;
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  border: 1.5px solid var(--so-raise);
}

.so-tile-label {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  font-family: var(--so-mono);
  font-size: 7.5px;
  color: var(--so-soft);
  white-space: nowrap;
  pointer-events: none;
  transition: opacity 0.22s;
}

.so-tile-label-top { bottom: calc(100% + 4px); }
.so-tile-label-bot { top: calc(100% + 4px); }

.so-hub-readout {
  position: absolute;
  left: 50%;
  top: 74%;
  transform: translate(-50%, 0);
  font-family: var(--so-mono);
  font-size: 7.5px;
  white-space: nowrap;
  pointer-events: none;
}

/* Card 3: Chart */
.so-chart-3d-wrap {
  position: relative;
  width: 100%;
}

.so-chart {
  cursor: crosshair;
}

.so-line-draw {
  stroke-dasharray: 1;
  stroke-dashoffset: 1;
  transition: stroke-dashoffset 1.5s cubic-bezier(0.4, 0.1, 0.2, 1);
}

[data-in="true"] .so-line-draw {
  stroke-dashoffset: 0;
}

.so-chart-pill-3d {
  position: absolute;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: 3px;
  background: var(--so-inv);
  color: var(--so-inv-ink);
  font-family: var(--so-mono);
  font-size: 8px;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0 8px 16px -6px rgba(0, 0, 0, 0.28);
}

.so-pill-dot {
  width: 5px;
  height: 5px;
  border-radius: 9999px;
}

.so-glow {
  animation: so-pulse 2s ease-in-out infinite;
  transform-box: fill-box;
  transform-origin: center;
}

.so-foot {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-family: var(--so-mono);
  font-size: 10px;
  color: var(--so-muted);
}

@keyframes so-dash {
  to { stroke-dashoffset: -14; }
}

@keyframes so-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(1.3); }
}

@keyframes so-sheet-in {
  from {
    opacity: 0;
    transform: translate(12px, -10px);
  }
  to {
    opacity: 1;
    transform: translate(0, 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .so-stage,
  .so-frame,
  .so-tile-3d,
  .so-sheet-3d,
  .so-chart-pill-3d {
    transform: none !important;
    transition: none !important;
  }
  .so-dash,
  .so-presence,
  .so-glow,
  .so-sheet-in {
    animation: none !important;
  }
  .so-line-draw {
    transition: none;
    stroke-dashoffset: 0;
  }
}
`
