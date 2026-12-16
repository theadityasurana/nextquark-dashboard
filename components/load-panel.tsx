"use client"

import { useState } from "react"
import useSWR from "swr"
import Link from "next/link"
import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Activity, Database, Gauge, Timer } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Segmented, chartTooltip, axisTick, gridStroke } from "@/components/ui/dashboard"
import { istTimeString, istDateString } from "@/lib/ist"
import { CATEGORY_LABEL, SOURCE_LABEL, type Breakdown, type Slice, type Source } from "@/lib/load-breakdown"
import { LEVEL_TEXT, type Level, type LoadShedStatus } from "@/lib/load-shed"

/* ───────────────────────── data shape returned by /api/load-breakdown ───────────────────────── */
type Part<T> = { ok: true; value: T } | { ok: false; error: string }
interface NowData { byApp: { app: string; conns: number; active: number; idleInTx: number; longestS: number }[]; running: { app: string; seconds: number; waiting: boolean; query: string }[]; total: number; active: number; max: number }
interface TopData { since: string | null; totalSeconds: number; rows: { query: string; calls: number; totalSeconds: number; meanMs: number; sharePct: number; blocksRead: number }[] }
interface HistoryPoint { at: string; avgPct: number; maxPct: number; maxActive: number; peakLevel: Level }
interface Resp {
  hours: number
  now: Part<NowData>
  top: Part<TopData>
  history: Part<HistoryPoint[]>
  breakdown: { ok: true; value: Breakdown; fetchedAt: string } | { ok: false; error: string }
}

const fetcher = (u: string) => fetch(u).then((r) => r.json())

/** One colour per kind of request, the same in every chart. */
const COLORS: Record<string, string> = {
  feed: "#ff3b30", rpc: "#ff9500", jobs: "#ffcc00", profiles: "#34c759", queue: "#00c7be", runlogs: "#30b0c7",
  tables: "#32ade6", auth: "#007aff", storage: "#5856d6", functions: "#af52de", realtime: "#ff2d55", other: "#8e8e93",
}
const EXTRA = ["#a2845e", "#ff6482", "#64d2ff", "#bf5af2", "#ffd60a", "#30d158", "#ac8e68", "#5e5ce6"]
/** Fixed colour for known kinds; a stable one for any table that gets its own line. */
const colorFor = (id: string) => COLORS[id] ?? (id.startsWith("t:") ? EXTRA[[...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % EXTRA.length] : COLORS.other)
const SOURCE_COLORS: Record<Source, string> = { people: "#007aff", dashboard: "#ff9500", other: "#8e8e93" }
const LEVEL_COLOR: Record<Level, string> = { normal: "#34c759", busy: "#ff9500", critical: "#ff3b30" }

function friendlyApp(app: string): string {
  const a = app.toLowerCase()
  if (a.startsWith("postgrest")) return "App and website API (PostgREST)"
  if (a.includes("auth_admin")) return "Sign-in service (Auth)"
  if (a.includes("storage")) return "File storage"
  if (a.includes("supavisor")) return "Connection pooler"
  if (a.includes("exporter")) return "Supabase monitoring"
  if (a.includes("pg_net")) return "Scheduled web calls (pg_net)"
  if (a.includes("pg_cron")) return "Scheduled jobs (pg_cron)"
  if (a.includes("mgmt")) return "Supabase management"
  if (a.includes("realtime")) return "Live updates (Realtime)"
  return app
}

const fmtDuration = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : s >= 60 ? `${Math.round(s / 60)}m` : `${s}s`)
const nf = (n: number) => n.toLocaleString("en-IN")

function Bar({ pct, color, height = 8 }: { pct: number; color: string; height?: number }) {
  return (
    <div className="w-full overflow-hidden rounded-full bg-muted" style={{ height }}>
      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.max(pct > 0 ? 1.5 : 0, Math.min(100, pct))}%`, background: color }} />
    </div>
  )
}

function LevelPill({ level }: { level: Level }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold text-white" style={{ background: LEVEL_COLOR[level] }}>
      <span className="h-1.5 w-1.5 rounded-full bg-white/90" /> {LEVEL_TEXT[level].label}
    </span>
  )
}

function SliceRow({ s, color, dash }: { s: Slice; color: string; dash?: number }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2 text-sm"><span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color }} /><span className="truncate">{s.label}</span></span>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{s.sharePct}%</span>
      </div>
      <Bar pct={s.sharePct} color={color} />
      <p className="text-[11px] text-muted-foreground">
        {nf(s.requests)} requests · {fmtDuration(s.dbSeconds)} of database time{s.failed > 0 ? ` · ${nf(s.failed)} failed` : ""}
        {dash !== undefined && dash > 0 ? ` · ${dash}% of it from this dashboard and workers` : ""}
      </p>
    </div>
  )
}

function Stat({ icon: Icon, label, value, sub, tone }: { icon: React.ElementType; label: string; value: React.ReactNode; sub?: string; tone?: string }) {
  return (
    <div className="panel flex flex-col gap-1 p-4">
      <div className="flex items-center gap-2 text-xs text-muted-foreground"><Icon className="h-3.5 w-3.5" /> {label}</div>
      <div className="text-2xl font-semibold tabular-nums" style={tone ? { color: tone } : undefined}>{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  )
}

/**
 * Where the database load is: right now, who is asking, and how it looked over time.
 * "compact" is the Overview version; "full" is the Settings version.
 */
export function LoadPanel({ variant = "full", shed }: { variant?: "compact" | "full"; shed?: LoadShedStatus | null }) {
  const [hours, setHours] = useState<1 | 6 | 24>(variant === "compact" ? 24 : 24)
  const { data, isLoading } = useSWR<Resp>(`/api/load-breakdown?hours=${hours}`, fetcher, { refreshInterval: 20_000, keepPreviousData: true, revalidateOnFocus: false })
  const bd = data?.breakdown && data.breakdown.ok ? data.breakdown.value : null
  const now = data?.now && data.now.ok ? data.now.value : null
  const top = data?.top && data.top.ok ? data.top.value : null
  const history = data?.history && data.history.ok ? data.history.value : []
  const compact = variant === "compact"

  const used = now ? Math.round((100 * now.total) / Math.max(now.max, 1)) : null
  const level: Level = shed?.effective ?? (used === null ? "normal" : used >= 90 ? "critical" : used >= 75 ? "busy" : "normal")
  const timeFmt = (iso: string) => (hours > 6 ? `${istDateString(iso, { day: "2-digit", month: "short" })} ${istTimeString(iso, { hour: "2-digit", minute: "2-digit", hour12: false })}` : istTimeString(iso, { hour: "2-digit", minute: "2-digit", hour12: false }))
  const catIds = bd ? bd.byCategory.map((c) => c.id) : []
  const sourceOf = (id: string) => bd?.bySource.find((s) => s.id === id)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-tight">Where the database load is</h2>
          <p className="text-xs text-muted-foreground">
            “Database time” is how long requests spent waiting for and using the database. A bigger share means a bigger part of the load.
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {compact && <Link href="/settings" className="text-xs text-primary hover:underline">Full breakdown in Settings</Link>}
          <Segmented value={String(hours)} onChange={(v) => setHours(Number(v) as 1 | 6 | 24)} options={[{ value: "1", label: "1h" }, { value: "6", label: "6h" }, { value: "24", label: "24h" }]} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Gauge} label="Database fullness right now" value={used === null ? "…" : `${used}%`} tone={LEVEL_COLOR[level]}
          sub={now ? `${now.total} of ${now.max} connections · ${LEVEL_TEXT[level].label}` : undefined} />
        <Stat icon={Activity} label="Queries running right now" value={now ? now.active : "…"} sub="more than ~10 at once means the database is struggling" />
        <Stat icon={Database} label={`Requests in the last ${hours}h`} value={bd ? nf(bd.totalRequests) : "…"}
          sub={bd ? `${nf(bd.totalFailed)} failed (${bd.totalRequests ? Math.round((1000 * bd.totalFailed) / bd.totalRequests) / 10 : 0}%)` : undefined}
          tone={bd && bd.totalRequests && bd.totalFailed / bd.totalRequests > 0.05 ? LEVEL_COLOR.critical : undefined} />
        <Stat icon={Timer} label={`Database time in the last ${hours}h`} value={bd ? fmtDuration(bd.totalDbSeconds) : "…"} sub="added up across every request" />
      </div>

      {data?.breakdown && !data.breakdown.ok && (
        <div className="rounded-lg bg-muted px-4 py-3 text-xs text-muted-foreground">The request-log part is unavailable right now ({data.breakdown.error}). The live parts below still work.</div>
      )}

      {/* share by kind of request + by who asked */}
      <div className={`grid gap-4 ${compact ? "lg:grid-cols-2" : "lg:grid-cols-5"}`}>
        <Card className={`bg-card border-border ${compact ? "" : "lg:col-span-3"}`}>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Which part of the system uses the database</CardTitle>
            <p className="text-xs text-muted-foreground">Share of all database time, by kind of request.</p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {isLoading && !bd ? <div className="h-40 shimmer rounded-lg" /> : bd && bd.byCategory.length > 0
              ? bd.byCategory.slice(0, compact ? 6 : 11).map((s) => <SliceRow key={s.id} s={s} color={colorFor(s.id)} dash={compact ? undefined : bd.dashboardShareByCategory[s.id]} />)
              : <p className="text-sm text-muted-foreground">No data for this range yet.</p>}
          </CardContent>
        </Card>
        <Card className={`bg-card border-border ${compact ? "" : "lg:col-span-2"}`}>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Who is asking</CardTitle>
            <p className="text-xs text-muted-foreground">People using Iris, versus this dashboard and the workers.</p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {bd && bd.bySource.length > 0
              ? (["people", "dashboard", "other"] as Source[]).map((id) => sourceOf(id)).filter((s): s is Slice => !!s).map((s) => <SliceRow key={s.id} s={s} color={SOURCE_COLORS[s.id as Source]} />)
              : <p className="text-sm text-muted-foreground">No data for this range yet.</p>}
            {bd && sourceOf("dashboard") && sourceOf("dashboard")!.sharePct >= 25 && (
              <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                A quarter or more of the load comes from this dashboard and the workers. That part is in your control: pause background jobs in the protection settings below.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* timeline */}
      <Card className="bg-card border-border">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">Database time over time, by kind of request</CardTitle>
          <p className="text-xs text-muted-foreground">Each colour is one kind of request (same colours as above). Taller means more load in that period. Times are IST.</p>
        </CardHeader>
        <CardContent className="h-[260px]">
          {bd && bd.timeline.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={bd.timeline} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={gridStroke} vertical={false} />
                <XAxis dataKey="bucket" tick={axisTick} tickFormatter={timeFmt} minTickGap={36} />
                <YAxis tick={axisTick} width={44} tickFormatter={(v) => fmtDuration(Number(v))} />
                <Tooltip {...chartTooltip} labelFormatter={(l) => timeFmt(String(l))}
                  formatter={(v, n) => [fmtDuration(Math.round(Number(v))), CATEGORY_LABEL[String(n)] ?? String(n)]} />
                {catIds.slice().reverse().map((id) => <Area key={id} type="monotone" dataKey={id} stackId="1" stroke={colorFor(id)} fill={colorFor(id)} fillOpacity={0.75} strokeWidth={0} />)}
              </AreaChart>
            </ResponsiveContainer>
          ) : <div className="h-full shimmer rounded-lg" />}
        </CardContent>
      </Card>

      {!compact && (
        <>
          {/* pressure history */}
          <Card className="bg-card border-border">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">How full the database has been</CardTitle>
              <p className="text-xs text-muted-foreground">
                Percent of connections in use (line = average, dashed = the highest moment in that period). History starts when protection was switched on and grows from there.
              </p>
            </CardHeader>
            <CardContent className="h-[220px]">
              {history.length > 1 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={history} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={gridStroke} vertical={false} />
                    <XAxis dataKey="at" tick={axisTick} tickFormatter={timeFmt} minTickGap={36} />
                    <YAxis tick={axisTick} width={40} domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                    {shed && <ReferenceLine y={shed.config.busyAt} stroke={LEVEL_COLOR.busy} strokeDasharray="4 4" label={{ value: "busy", fill: LEVEL_COLOR.busy, fontSize: 10, position: "insideTopRight" }} />}
                    {shed && <ReferenceLine y={shed.config.criticalAt} stroke={LEVEL_COLOR.critical} strokeDasharray="4 4" label={{ value: "critical", fill: LEVEL_COLOR.critical, fontSize: 10, position: "insideTopRight" }} />}
                    <Tooltip {...chartTooltip} labelFormatter={(l) => timeFmt(String(l))} formatter={(v, n) => [`${v}%`, n === "avgPct" ? "Average" : "Highest"]} />
                    <Line type="monotone" dataKey="maxPct" stroke="#ff9500" strokeDasharray="3 3" dot={false} strokeWidth={1.5} />
                    <Line type="monotone" dataKey="avgPct" stroke="#007aff" dot={false} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              ) : <p className="text-sm text-muted-foreground">Collecting history… a point is saved about once a minute, so this fills in shortly.</p>}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Right now: who is holding connections</CardTitle>
                <p className="text-xs text-muted-foreground">Many of these are Supabase&apos;s own services keeping a few connections open, which is normal.</p>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {now ? now.byApp.map((a) => (
                  <div key={a.app} className="flex flex-col gap-1">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="truncate">{friendlyApp(a.app)}</span>
                      <span className="shrink-0 tabular-nums"><b>{a.conns}</b> <span className="text-xs text-muted-foreground">({Math.round((100 * a.conns) / Math.max(now.max, 1))}% of all)</span></span>
                    </div>
                    <Bar pct={(100 * a.conns) / Math.max(now.max, 1)} color={a.active > 0 ? "#ff9500" : "#007aff"} height={6} />
                    <p className="text-[11px] text-muted-foreground">{a.active} running a query now{a.idleInTx ? ` · ${a.idleInTx} stuck waiting inside a transaction` : ""}{a.longestS > 5 ? ` · longest ${a.longestS}s` : ""}</p>
                  </div>
                )) : <div className="h-24 shimmer rounded-lg" />}
              </CardContent>
            </Card>
            <Card className="bg-card border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Queries running this second</CardTitle>
                <p className="text-xs text-muted-foreground">The longest-running first. Nothing here is normal when the list stays long.</p>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {now && now.running.length === 0 && <p className="text-sm text-muted-foreground">Nothing is running at the moment. The database is idle.</p>}
                {now?.running.map((r, i) => (
                  <div key={i} className="rounded-lg bg-muted px-3 py-2">
                    <div className="flex items-baseline justify-between text-xs"><span className="font-medium">{friendlyApp(r.app)}</span><span className="tabular-nums text-muted-foreground">{r.seconds}s{r.waiting ? " · waiting on a lock" : ""}</span></div>
                    <p className="mt-0.5 break-all font-mono text-[11px] text-muted-foreground">{r.query}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          <Card className="bg-card border-border">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">The heaviest queries</CardTitle>
              <p className="text-xs text-muted-foreground">
                What the database spent the most time on since {top?.since ? `${istDateString(top.since, { day: "2-digit", month: "short" })} ${istTimeString(top.since, { hour: "2-digit", minute: "2-digit", hour12: false })} IST` : "its counters were last reset"}.
                Counts add up over that whole period, not just the range above.
              </p>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {top ? top.rows.map((r, i) => (
                <div key={i} className="flex flex-col gap-1">
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <span className="text-muted-foreground tabular-nums">{nf(r.calls)} calls · avg {r.meanMs} ms · {fmtDuration(r.totalSeconds)} total</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">{r.sharePct}%</span>
                  </div>
                  <Bar pct={r.sharePct} color="#af52de" height={5} />
                  <p className="break-all font-mono text-[11px] text-muted-foreground">{r.query}</p>
                </div>
              )) : <div className="h-24 shimmer rounded-lg" />}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
