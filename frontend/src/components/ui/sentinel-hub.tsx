"use client"

// Login panel animation: DriftWatch health-checks four sample APIs.
import { useEffect, useState } from "react"
import { CreditCard, KeyRound, Package, Users, type LucideIcon } from "lucide-react"
import { DriftWatchMark } from "@/components/ui/driftwatch-logo"

type Status = "up" | "changed" | "down"

const COLOR: Record<Status, string> = { up: "#16a34a", changed: "#d97706", down: "#dc2626" }

const APIS: { name: string; path: string; icon: LucideIcon; x: number; y: number }[] = [
  { name: "Auth", path: "/auth", icon: KeyRound, x: 70, y: 70 },
  { name: "Payments", path: "/payments", icon: CreditCard, x: 330, y: 70 },
  { name: "Orders", path: "/orders", icon: Package, x: 330, y: 270 },
  { name: "Users", path: "/users", icon: Users, x: 70, y: 270 },
]

// One entry per check, visiting the APIs in order. Each problem recovers on the next visit.
const SCRIPT: Status[] = ["up", "up", "changed", "up", "up", "down", "up", "up", "up", "up", "up", "up"]

const MESSAGE: Record<Status, string> = {
  up: "200 OK, 120 ms",
  changed: "Schema changed: user.id is now a string",
  down: "503, alert sent",
}

// Elbow path from the hub to a node
const route = (x: number, y: number) =>
  `M${x < 200 ? 170 : 230},170 H${x < 200 ? 120 : 280} V${y} H${x < 200 ? x + 24 : x - 24}`

export default function SentinelHub() {
  const [step, setStep] = useState(0)
  const [done, setDone] = useState(false)
  const [statuses, setStatuses] = useState<Status[]>(["up", "up", "up", "up"])
  const [reduced, setReduced] = useState(false)

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    const sync = () => setReduced(query.matches)
    sync()
    query.addEventListener("change", sync)
    return () => query.removeEventListener("change", sync)
  }, [])

  useEffect(() => {
    if (reduced) return
    const node = step % APIS.length
    const reset = requestAnimationFrame(() => setDone(false))
    const result = setTimeout(() => {
      setDone(true)
      setStatuses((prev) => prev.map((s, i) => (i === node ? SCRIPT[step % SCRIPT.length] : s)))
    }, 1200)
    const next = setTimeout(() => setStep((s) => s + 1), 2600)
    return () => {
      cancelAnimationFrame(reset)
      clearTimeout(result)
      clearTimeout(next)
    }
  }, [step, reduced])

  const displayedStatuses: Status[] = reduced ? ["up", "up", "changed", "up"] : statuses
  const active = reduced ? 2 : step % APIS.length
  const api = APIS[active]
  const showResult = reduced || done

  return (
    <div className="flex w-full max-w-lg flex-col items-center gap-6 px-8 text-center">
      <style>{`
        @keyframes sentinel-ping { 0%, 100% { stroke-dashoffset: 0 } 50% { stroke-dashoffset: -100 } }
        .sentinel-ping { animation: sentinel-ping 1.2s ease-in-out both }
      `}</style>

      <svg viewBox="0 0 400 340" className="h-auto w-full" aria-hidden="true">
        {APIS.map((a, i) => (
          <path key={a.name} d={route(a.x, a.y)} fill="none" strokeWidth="1.5"
            stroke={i === active ? "#0a0a0a" : "#cfcfcf"} />
        ))}

        {/* request goes out to the API and the response comes back */}
        {!reduced && (
          <path key={step} className="sentinel-ping" d={route(api.x, api.y)} pathLength={100}
            fill="none" stroke="#0a0a0a" strokeWidth="7" strokeLinecap="round" strokeDasharray="0.1 200" />
        )}

        <rect x="170" y="140" width="60" height="60" rx="14" fill="#0a0a0a" />
        <DriftWatchMark x={182} y={152} width={36} height={36} className="text-[#fafaf9]" />

        {APIS.map(({ name, icon: Icon, x, y }, i) => (
          <g key={name}>
            <rect x={x - 24} y={y - 24} width="48" height="48" rx="10" fill="#fafaf9" strokeWidth="1.5"
              stroke={displayedStatuses[i] === "up" ? "#cfcfcf" : COLOR[displayedStatuses[i]]} />
            <Icon x={x - 11} y={y - 11} width={22} height={22} color="#0a0a0a" />
            <circle cx={x + 20} cy={y - 20} r="6" fill={COLOR[displayedStatuses[i]]} stroke="#fafaf9" strokeWidth="2" />
            <text x={x} y={y + 44} textAnchor="middle" fontSize="13" fill="#525252">{name}</text>
          </g>
        ))}
      </svg>

      <div className="w-full rounded-lg border border-neutral-300 bg-[#fafaf9] px-4 py-3 text-sm">
        <span className="text-neutral-500">GET {api.path}</span>
        <p className="mt-1 font-medium" style={{ color: showResult ? COLOR[displayedStatuses[active]] : "#525252" }}>
          {showResult ? MESSAGE[displayedStatuses[active]] : "Checking…"}
        </p>
      </div>

      <div>
        <p className="text-xl font-semibold text-neutral-950">Know before your users do.</p>
        <p className="mt-1 text-sm text-neutral-600">Uptime, response time and schema checks for your APIs.</p>
        <p className="mt-3 text-xs text-neutral-500">Animation uses sample data</p>
      </div>
    </div>
  )
}
