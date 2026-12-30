"use client"

import { useApi } from "@/lib/api-cache"
import {
  Panel, PanelHeader, EmptyState, ChartSkeleton, Segmented,
  chartTooltip, axisTick, gridStroke,
} from "@/components/ui/dashboard"
import { Spotlight } from "@/components/spotlight"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { RefreshCw, Users, LogIn, Loader, BriefcaseBusiness, UserX, ServerCrash, KeyRound } from "lucide-react"
import { cn } from "@/lib/utils"
import { useState } from "react"
import { istString } from "@/lib/ist"

// ─── Shapes ──────────────────────────────────────────────────────────────────

interface Metric {
  people_1h: number
  people_24h: number
  events_24h: number
  user_error_24h: number
  offline_24h: number
  signed_in_24h: number
}
type MetricKey = "login_failed" | "stuck_loading" | "no_jobs" | "profile_failed"

interface Experience {
  generated_at: string
  totals: { people_24h: number; people_1h: number; events_24h: number }
  metrics: Partial<Record<MetricKey, Metric>>
  by_cause: Array<{ kind: string; cause: string; people: number; events: number }>
  by_surface: Array<{ kind: string; surface: string; people: number; events: number }>
  by_platform: Array<{ platform: string; app_version: string; people: number }>
  top_errors: Array<{ kind: string; service: string; status_code: number | null; detail: string; people: number; events: number; last_at: string }>
  stuck_durations: { ended: number; p50_ms: number | null; p90_ms: number | null; max_ms: number | null } | null
  timeline: Array<{ hour: string } & Record<MetricKey, number>>
  recent: Array<{
    occurred_at: string; received_at: string; kind: string; surface: string; cause: string; service: string
    status_code: number | null; detail: string | null; duration_ms: number | null; platform: string
    app_version: string | null; user_id: string | null; email: string | null
  }>
}

type Row = Record<string, string | number | null>
type LogResult = { ok: true; rows: Row[] } | { ok: false; error: string }
type LogName = "services" | "impact" | "impact_timeline" | "paths" | "timeline" | "postgres" | "auth"

interface DowntimeData {
  generatedAt: string
  hours?: number
  bucketMinutes?: number
  experience: Experience | null
  experienceError: string | null
  logsConfigured: boolean
  logs: (Record<LogName, LogResult> & { fetchedAt: string }) | null
}

// ─── Labels ──────────────────────────────────────────────────────────────────

const KIND: Record<string, string> = {
  login_failed: "Login failed",
  loading_stuck: "Stuck on loading",
  feed_failed: "Jobs feed failed",
  profile_failed: "Profile didn't load",
}
const CAUSE: Record<string, string> = {
  outage: "Supabase error / unreachable",
  timeout: "Timed out",
  rate_limited: "Rate limited",
  unknown: "Unknown",
  network: "User offline",
  user_error: "User mistake",
}
const SURFACE: Record<string, string> = {
  app_launch: "App launch",
  home_feed: "Jobs feed",
  profile_load: "Profile",
  sign_in_email: "Sign in · email",
  sign_up_email: "Sign up · email",
  sign_in_apple: "Sign in · Apple",
  sign_in_google: "Sign in · Google",
  sign_in_linkedin: "Sign in · LinkedIn",
  sign_in_linkedin_oidc: "Sign in · LinkedIn",
}
const SERVICE: Record<string, string> = {
  auth: "Auth", postgrest: "Database API (PostgREST)", storage: "Storage", functions: "Edge Functions", realtime: "Realtime", other: "Other",
}

const METRIC_SERIES: Array<{ key: MetricKey; label: string; color: string }> = [
  { key: "login_failed", label: "Couldn't log in", color: "var(--destructive)" },
  { key: "stuck_loading", label: "Stuck loading", color: "var(--warning)" },
  { key: "no_jobs", label: "No jobs", color: "var(--chart-1)" },
  { key: "profile_failed", label: "Profile failed", color: "var(--chart-3)" },
]
const SERVICE_COLORS: Record<string, string> = {
  auth: "var(--destructive)", postgrest: "var(--chart-1)", storage: "var(--chart-3)", functions: "var(--chart-5)", realtime: "var(--chart-4)", other: "var(--muted-foreground)",
}

const n = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0)
const hourLabel = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", timeZone: "Asia/Kolkata" })
/** Chart tick: "3 pm" for hourly buckets, "3:15 pm" for minute buckets (IST). */
const bucketLabel = (iso: string, minutes = 60) =>
  minutes >= 60 ? hourLabel(iso) : new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })

const RANGES = [
  { value: "1", label: "1h" },
  { value: "6", label: "6h" },
  { value: "12", label: "12h" },
  { value: "18", label: "18h" },
  { value: "24", label: "24h" },
] as const
type RangeValue = (typeof RANGES)[number]["value"]

/** How the page talks about the selected window. */
interface Range {
  hours: number
  /** "1h", "6h" … for column headers. */
  short: string
  /** "the last hour", "the last 6 hours" … for sentences. */
  long: string
  /** Chart bucket width in minutes. */
  minutes: number
}
const rangeOf = (hours: number, minutes: number): Range => ({
  hours,
  short: `${hours}h`,
  long: hours === 1 ? "the last hour" : `the last ${hours} hours`,
  minutes,
})
const ago = (iso: string | null | undefined) => {
  if (!iso) return "—"
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return `${Math.round(s)}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  return `${Math.round(s / 3600)}h ago`
}
const secs = (ms: number | null | undefined) => (ms == null ? "—" : ms >= 60_000 ? `${(ms / 60_000).toFixed(1)} min` : `${Math.round(ms / 1000)}s`)
// The logs API returns UTC timestamps without a zone ("2026-11-30T19:04:58.463000").
const logTime = (v: unknown) => {
  if (typeof v === "number") return new Date(v > 1e14 ? v / 1000 : v).toISOString()
  if (typeof v !== "string" || !v) return null
  return /[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : `${v.replace(" ", "T")}Z`
}

// ─── Compact layout pieces (one divided strip instead of separate big cards) ──

function KpiGrid({ children, cols = 4 }: { children: React.ReactNode; cols?: 4 | 5 }) {
  return (
    <Panel>
      <div className={cn("grid grid-cols-2 divide-border sm:grid-cols-3 lg:divide-x", cols === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4")}>{children}</div>
    </Panel>
  )
}

function StatCard({ label, value, delta, deltaTone, footnote }: {
  label: string; icon?: React.ElementType; value: React.ReactNode; delta?: string; deltaTone?: "negative" | "neutral" | "positive"; footnote?: React.ReactNode
}) {
  return (
    <Spotlight className="flex min-w-0 flex-col gap-0.5 border-b border-border px-4 py-3 last:border-b-0 sm:border-b-0">
      <span className="truncate text-[11.5px] font-medium text-muted-foreground">{label}</span>
      <div className="flex items-baseline gap-2">
        <span className="num text-[22px] font-semibold leading-tight">{typeof value === "number" ? value.toLocaleString() : value}</span>
        {delta && <span className={cn("truncate text-[11px] font-medium", deltaTone === "negative" ? "text-destructive" : deltaTone === "positive" ? "text-success" : "text-muted-foreground")}>{delta}</span>}
      </div>
      {footnote && <span className="line-clamp-2 text-[11px] text-muted-foreground">{footnote}</span>}
    </Spotlight>
  )
}

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5 pt-1 sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-2">
        <h2 className="text-[14px] font-semibold tracking-tight">{title}</h2>
        {description && <p className="text-[12px] text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}

// ─── Small pieces ────────────────────────────────────────────────────────────

function Table({ head, children, empty }: { head: string[]; children: React.ReactNode; empty?: string | false }) {
  return (
    <div className="max-h-[320px] overflow-auto overscroll-contain">
      <table className="w-full text-[13px]">
        <thead className="sticky top-0 z-10 bg-card/95 backdrop-blur">
          <tr className="border-b border-border">
            {head.map((h, i) => (
              <th key={h} className={cn("eyebrow whitespace-nowrap px-3 py-1.5 font-semibold", i === 0 ? "text-left" : "text-right")}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
      {empty && <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{empty}</p>}
    </div>
  )
}
const Td = ({ children, first, className }: { children: React.ReactNode; first?: boolean; className?: string }) => (
  <td className={cn("px-3 py-1.5 align-top", first ? "text-left" : "num whitespace-nowrap text-right", className)}>{children}</td>
)

function LogError({ result }: { result: LogResult | undefined }) {
  if (!result || result.ok) return null
  return <p className="px-4 pb-3 text-[12px] text-destructive">Couldn&apos;t read this log: {result.error}</p>
}

function rowsOf(r: LogResult | undefined): Row[] {
  return r && r.ok ? r.rows : []
}

// ─── Screen ──────────────────────────────────────────────────────────────────

export function DowntimeScreen() {
  const [rangeValue, setRangeValue] = useState<RangeValue>("24")
  const { data, error, isLoading, isUpdating, isSwitching, refresh } = useApi<DowntimeData>(`/api/downtime?hours=${rangeValue}`)
  const hours = Number(rangeValue)
  const range = rangeOf(hours, data?.hours === hours && data.bucketMinutes ? data.bucketMinutes : hours <= 1 ? 5 : hours <= 6 ? 15 : 60)
  // "x in last hour" says nothing new when the whole window is the last hour.
  const lastHour = (n: number) => (hours === 1 ? undefined : `${n} in last hour`)
  const exp = data?.experience ?? null
  const m = (k: MetricKey): Metric => exp?.metrics?.[k] ?? { people_1h: 0, people_24h: 0, events_24h: 0, user_error_24h: 0, offline_24h: 0, signed_in_24h: 0 }

  const excluded = (k: MetricKey) => {
    const parts: string[] = []
    if (m(k).user_error_24h) parts.push(`${m(k).user_error_24h} user mistakes`)
    if (m(k).offline_24h) parts.push(`${m(k).offline_24h} offline`)
    return parts.length ? `Not counted: ${parts.join(" · ")}` : `${m(k).signed_in_24h} were signed in`
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold leading-tight tracking-tight">Downtime impact</h1>
          <p className="text-[12px] text-muted-foreground">How many people Supabase, Auth and Postgres problems affected in {range.long}.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented value={rangeValue} onChange={(v) => setRangeValue(v as RangeValue)} options={RANGES.map((r) => ({ value: r.value, label: r.label }))} />
          <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={refresh} disabled={isUpdating}>
            <RefreshCw className={cn("h-3.5 w-3.5", isUpdating && "animate-spin")} />
            Refresh
          </Button>
        </div>
      </div>

      {error && <p className="text-sm text-destructive">Couldn&apos;t load: {error.message}</p>}
      {isSwitching && <p className="text-[13px] text-muted-foreground">Loading {range.long}…</p>}
      {data?.experienceError && (
        <Panel className="p-4 text-[13px]">
          <p className="font-semibold text-destructive">User reports are unavailable</p>
          <p className="mt-1 text-muted-foreground">
            {data.experienceError}. If this says the function doesn&apos;t exist, the <code>client_health_events</code> migration hasn&apos;t been applied yet.
          </p>
        </Panel>
      )}

      {/* ── People affected (Supabase logs: has history) ─────────────────── */}
      <Section
        title="People affected"
        description={`From Supabase's own logs, so it covers every app version and all of ${range.long}.`} 
      >
        {data && !data.logsConfigured ? (
          <Panel>
            <EmptyState
              icon={KeyRound}
              title="Supabase logs aren't connected"
              description="Add SUPABASE_ACCESS_TOKEN to the dashboard's environment to see Supabase's logs."
            />
          </Panel>
        ) : (
          <LogImpact logs={data?.logs ?? null} loading={isLoading} app={exp} range={range} lastHour={lastHour} />
        )}
      </Section>

      {/* ── What people saw (app + website reports) ──────────────────────── */}
      <Section
        title="What the app and website reported"
        description="What people actually saw, reported by the app and the website from the release that added reporting. Wrong passwords and people with no internet are left out."
      >
        <KpiGrid cols={5}>
          <StatCard label="People affected" icon={Users} value={isLoading ? "—" : exp?.totals.people_24h ?? 0}
            delta={lastHour(exp?.totals.people_1h ?? 0)} deltaTone={(exp?.totals.people_1h ?? 0) > 0 ? "negative" : "neutral"}
            footnote={`${range.short}, any of the below`} />
          <StatCard label="Couldn't log in" icon={LogIn} value={isLoading ? "—" : m("login_failed").people_24h}
            delta={lastHour(m("login_failed").people_1h)} deltaTone={m("login_failed").people_1h > 0 ? "negative" : "neutral"}
            footnote={excluded("login_failed")} />
          <StatCard label="Only saw a loading screen" icon={Loader} value={isLoading ? "—" : m("stuck_loading").people_24h}
            delta={lastHour(m("stuck_loading").people_1h)} deltaTone={m("stuck_loading").people_1h > 0 ? "negative" : "neutral"}
            footnote={exp?.stuck_durations?.ended ? `Cleared after ${secs(exp.stuck_durations.p50_ms)} typically (p90 ${secs(exp.stuck_durations.p90_ms)})` : "Spinner up past 10s (8s at web launch)"} />
          <StatCard label="Didn't see jobs" icon={BriefcaseBusiness} value={isLoading ? "—" : m("no_jobs").people_24h}
            delta={lastHour(m("no_jobs").people_1h)} deltaTone={m("no_jobs").people_1h > 0 ? "negative" : "neutral"}
            footnote="Feed error screen, or feed loader stuck" />
          <StatCard label="Profile didn't load" icon={UserX} value={isLoading ? "—" : m("profile_failed").people_24h}
            delta={lastHour(m("profile_failed").people_1h)} deltaTone={m("profile_failed").people_1h > 0 ? "negative" : "neutral"}
            footnote={excluded("profile_failed")} />
        </KpiGrid>

        <Panel>
          <PanelHeader dense title={range.minutes >= 60 ? "Reports per hour" : `Reports per ${range.minutes} minutes`} description={`People per IST ${range.minutes >= 60 ? "hour" : `${range.minutes}-minute slot`}, ${range.long}`} />
          <div className="h-[200px] px-2 pb-3 pt-2">
            {isLoading ? <ChartSkeleton className="h-full" /> : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={exp?.timeline ?? []} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={gridStroke} />
                  <XAxis dataKey="hour" tickFormatter={(h) => bucketLabel(String(h), range.minutes)} tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={28} tickMargin={8} />
                  <YAxis tick={axisTick} axisLine={false} tickLine={false} width={32} allowDecimals={false} />
                  <Tooltip contentStyle={chartTooltip} labelFormatter={(h) => `${bucketLabel(String(h), range.minutes)} IST`} cursor={{ fill: "color-mix(in oklch, var(--foreground) 4%, transparent)" }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} />
                  {METRIC_SERIES.map((s) => (
                    <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} maxBarSize={22} radius={[3, 3, 0, 0]} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Panel>

        <div className="grid gap-3 lg:grid-cols-2">
          <Panel>
            <PanelHeader dense title="Where it happened" description="Screen or sign-in method, outage-related only" />
            <Table head={["Where", "What", "People", "Events"]} empty={!exp?.by_surface.length && `Nothing reported in ${range.long}.`}>
              {exp?.by_surface.map((r) => (
                <tr key={`${r.kind}-${r.surface}`}>
                  <Td first>{SURFACE[r.surface] ?? r.surface}</Td>
                  <Td>{KIND[r.kind] ?? r.kind}</Td>
                  <Td className="font-semibold">{r.people}</Td>
                  <Td>{r.events}</Td>
                </tr>
              ))}
            </Table>
          </Panel>
          <Panel>
            <PanelHeader dense title="Why" description="Every report, including the ones not counted above" />
            <Table head={["Cause", "What", "People", "Events"]} empty={!exp?.by_cause.length && `Nothing reported in ${range.long}.`}>
              {exp?.by_cause.map((r) => (
                <tr key={`${r.kind}-${r.cause}`} className={cn((r.cause === "user_error" || r.cause === "network") && "text-muted-foreground")}>
                  <Td first>{CAUSE[r.cause] ?? r.cause}</Td>
                  <Td>{KIND[r.kind] ?? r.kind}</Td>
                  <Td className="font-semibold">{r.people}</Td>
                  <Td>{r.events}</Td>
                </tr>
              ))}
            </Table>
          </Panel>
        </div>

        <Panel>
          <PanelHeader dense title="Top errors people hit" description="Grouped by message, most people first" />
          <Table head={["Error", "Service", "Status", "People", "Events", "Last"]} empty={!exp?.top_errors.length && `No outage-related errors in ${range.long}.`}>
            {exp?.top_errors.map((r, i) => (
              <tr key={i}>
                <Td first>
                  <span className="font-medium">{KIND[r.kind] ?? r.kind}</span>
                  {r.detail && <span className="block max-w-[520px] break-words text-muted-foreground">{r.detail}</span>}
                </Td>
                <Td>{SERVICE[r.service] ?? r.service}</Td>
                <Td>{r.status_code ?? "—"}</Td>
                <Td className="font-semibold">{r.people}</Td>
                <Td>{r.events}</Td>
                <Td className="text-muted-foreground">{ago(r.last_at)}</Td>
              </tr>
            ))}
          </Table>
        </Panel>

        {!!exp?.by_platform.length && (
          <Panel>
            <PanelHeader dense title="By platform and version" />
            <div className="flex flex-wrap gap-2 px-4 pb-4">
              {exp.by_platform.map((p) => (
                <Badge key={`${p.platform}-${p.app_version}`} variant="secondary" className="text-[12px]">
                  {p.platform} {p.app_version !== "?" ? p.app_version : ""} · {p.people}
                </Badge>
              ))}
            </div>
          </Panel>
        )}
      </Section>

      {/* ── Supabase's own logs ─────────────────────────────────────────── */}
      <Section
        title="What Supabase saw"
        description={`Failed requests from Supabase's gateway, Auth and Postgres logs over ${range.long}.`}
      >
        {data && !data.logsConfigured ? (
          <Panel>
            <EmptyState
              icon={KeyRound}
              title="Supabase logs aren't connected"
              description="Create a personal access token at supabase.com/dashboard/account/tokens and add it to the dashboard's environment as SUPABASE_ACCESS_TOKEN."
            />
          </Panel>
        ) : (
          <SupabaseLogs logs={data?.logs ?? null} loading={isLoading} range={range} lastHour={lastHour} />
        )}
      </Section>

      {/* ── Raw feed ────────────────────────────────────────────────────── */}
      <Section title="Latest reports" description="Newest first. Times are when it happened on the device; it may have reached us later.">
        <Panel>
          <Table head={["When", "Who", "What", "Where", "Cause", "Detail", "Device"]} empty={!exp?.recent.length && "No reports yet."}>
            {exp?.recent.map((r, i) => (
              <tr key={i} className={cn((r.cause === "user_error" || r.cause === "network") && "text-muted-foreground")}>
                <Td first className="whitespace-nowrap">
                  <span title={`${istString(r.occurred_at)} IST`}>{ago(r.occurred_at)}</span>
                  {new Date(r.received_at).getTime() - new Date(r.occurred_at).getTime() > 120_000 && (
                    <span className="block text-[11px] text-muted-foreground">arrived {ago(r.received_at)}</span>
                  )}
                </Td>
                <Td className="max-w-[200px] truncate text-left">{r.email ?? (r.user_id ? r.user_id.slice(0, 8) : "signed out")}</Td>
                <Td className="text-left">{KIND[r.kind] ?? r.kind}</Td>
                <Td className="text-left">{SURFACE[r.surface] ?? r.surface}</Td>
                <Td className="text-left">{CAUSE[r.cause] ?? r.cause}{r.status_code ? ` · ${r.status_code}` : ""}</Td>
                <Td className="max-w-[320px] whitespace-normal break-words text-left text-muted-foreground">
                  {r.detail ?? "—"}{r.duration_ms ? ` · ${secs(r.duration_ms)}` : ""}
                </Td>
                <Td className="text-muted-foreground">{r.platform}{r.app_version ? ` ${r.app_version}` : ""}</Td>
              </tr>
            ))}
          </Table>
        </Panel>
      </Section>
    </div>
  )
}

type ImpactKey = "affected" | "login_failed" | "stuck_loading" | "no_jobs" | "profile_failed"

function LogImpact({ logs, loading, app, range, lastHour }: { logs: (Record<LogName, LogResult> & { fetchedAt: string }) | null; loading: boolean; app: Experience | null; range: Range; lastHour: (n: number) => string | undefined }) {
  const row = rowsOf(logs?.impact)[0] ?? {}
  const v = (k: ImpactKey, w: "24h" | "1h" | "signed_in") => n(row[`${k}_${w}`])
  const appPeople = (k: MetricKey) => app?.metrics?.[k]?.people_24h ?? 0
  const tile = (k: ImpactKey, label: string, icon: React.ElementType, how: string, appKey?: MetricKey) => (
    <StatCard label={label} icon={icon} value={loading ? "—" : v(k, "24h")}
      delta={lastHour(v(k, "1h"))} deltaTone={v(k, "1h") > 0 ? "negative" : "neutral"}
      footnote={`${how} · ${v(k, "signed_in")} signed in${appKey ? ` · app reported ${appPeople(appKey)}` : ""}`} />
  )
  const timeline = rowsOf(logs?.impact_timeline).map((r) => ({
    hour: String(r.hour),
    affected: n(r.affected),
    login_failed: n(r.login_failed),
    stuck_loading: n(r.stuck_loading),
    no_jobs: n(r.no_jobs),
    profile_failed: n(r.profile_failed),
  }))
  return (
    <>
      <KpiGrid cols={5}>
        {tile("affected", "People affected", Users, "any failed or 10s+ request")}
        {tile("login_failed", "Couldn't log in", LogIn, "sign-in/up failed on our side", "login_failed")}
        {tile("stuck_loading", "Only saw a loading screen", Loader, "waited 10s+ or timed out", "stuck_loading")}
        {tile("no_jobs", "Didn't see jobs", BriefcaseBusiness, "jobs feed failed or 10s+", "no_jobs")}
        {tile("profile_failed", "Profile didn't load", UserX, "profile read failed or 10s+", "profile_failed")}
      </KpiGrid>
      <LogError result={logs?.impact} />

      <Panel>
        <PanelHeader dense title={range.minutes >= 60 ? "People affected per hour" : `People affected per ${range.minutes} minutes`} description={`${range.long[0].toUpperCase()}${range.long.slice(1)}, IST${logs?.fetchedAt ? ` · read ${ago(logs.fetchedAt)}` : ""}`} />
        <div className="h-[200px] px-2 pb-3 pt-2">
          {loading ? <ChartSkeleton className="h-full" /> : timeline.length === 0 ? (
            <p className="flex h-full items-center justify-center text-[13px] text-muted-foreground">Nobody affected in {range.long}.</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timeline} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={gridStroke} />
                <XAxis dataKey="hour" tickFormatter={(h) => bucketLabel(String(h), range.minutes)} tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={28} tickMargin={8} />
                <YAxis tick={axisTick} axisLine={false} tickLine={false} width={36} allowDecimals={false} />
                <Tooltip contentStyle={chartTooltip} labelFormatter={(h) => `${bucketLabel(String(h), range.minutes)} IST`} cursor={{ fill: "color-mix(in oklch, var(--foreground) 4%, transparent)" }} />
                <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} />
                {METRIC_SERIES.map((s) => (
                  <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} maxBarSize={22} radius={[3, 3, 0, 0]} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
        <LogError result={logs?.impact_timeline} />
      </Panel>
    </>
  )
}

function SupabaseLogs({ logs, loading, range, lastHour }: { logs: (Record<LogName, LogResult> & { fetchedAt: string }) | null; loading: boolean; range: Range; lastHour: (n: number) => string | undefined }) {
  const services = rowsOf(logs?.services)
  const sum = (k: string) => services.reduce((s, r) => s + n(r[k]), 0)
  const auth = services.find((r) => r.service === "auth")
  const loginBad = n(auth?.login_failed)
  const loginBad1h = n(auth?.login_failed_1h)

  // Pivot hourly failures into one row per hour.
  const hours = new Map<string, Record<string, number | string>>()
  const seenServices = new Set<string>()
  for (const r of rowsOf(logs?.timeline)) {
    const h = logTime(r.hour)
    if (!h) continue
    const row = hours.get(h) ?? { hour: h }
    row[String(r.service)] = n(r.n)
    seenServices.add(String(r.service))
    hours.set(h, row)
  }
  const timeline = [...hours.values()].sort((a, b) => String(a.hour).localeCompare(String(b.hour)))

  return (
    <>
      <KpiGrid cols={4}>
        <StatCard label="Logins that failed on our side" icon={LogIn} value={loading ? "—" : loginBad}
          delta={lastHour(loginBad1h)} deltaTone={loginBad1h > 0 ? "negative" : "neutral"}
          footnote={auth ? `${n(auth.login_failed_ips)} IPs (${n(auth.login_failed_ips_1h)} in 1h) · of ${n(auth.login_attempts).toLocaleString()} attempts · ${n(auth.login_rejected)} wrong credentials` : "No auth traffic logged"} />
        <StatCard label="Signed-in users with failed requests" icon={Users} value={loading ? "—" : Math.max(0, ...services.map((r) => n(r.users_24h)))}
          delta={lastHour(Math.max(0, ...services.map((r) => n(r.users_1h))))} deltaTone={services.some((r) => n(r.users_1h) > 0) ? "negative" : "neutral"}
          footnote="5xx or 429 · worst service (per-service below)" />
        <StatCard label="Server errors (5xx)" icon={ServerCrash} value={loading ? "—" : sum("errors_5xx")}
          delta={lastHour(sum("errors_5xx_1h"))}
          deltaTone={sum("errors_5xx_1h") > 0 ? "negative" : "neutral"}
          footnote={`of ${sum("requests").toLocaleString()} requests`} />
        <StatCard label="Postgres errors" icon={ServerCrash} value={loading ? "—" : rowsOf(logs?.postgres).reduce((s, r) => s + n(r.n), 0)}
          delta={lastHour(rowsOf(logs?.postgres).reduce((s, r) => s + n(r.n_1h), 0))}
          footnote={`${rowsOf(logs?.postgres).filter((r) => r.severity !== "ERROR").reduce((s, r) => s + n(r.n), 0)} fatal / panic`} />
      </KpiGrid>

      <Panel>
        <PanelHeader dense title="By service" description={`Users = distinct signed-in accounts; IPs include signed-out people${logs?.fetchedAt ? ` · read ${ago(logs.fetchedAt)}` : ""}`} />
        <Table head={range.hours === 1 ? ["Service", "Requests", "5xx", "429", "Users", "IPs"] : ["Service", "Requests", `5xx · ${range.short}`, "5xx · 1h", "429", `Users · ${range.short}`, "Users · 1h", `IPs · ${range.short}`, "IPs · 1h"]}
          empty={!loading && !services.length && "No requests logged."}>
          {services.map((r) => {
            const s = String(r.service)
            return (
              <tr key={s}>
                <Td first>{SERVICE[s] ?? s}</Td>
                <Td>{n(r.requests).toLocaleString()}</Td>
                <Td className={cn(n(r.errors_5xx) > 0 && "font-semibold text-destructive")}>{n(r.errors_5xx)}</Td>
                {range.hours > 1 && <Td className={cn(n(r.errors_5xx_1h) > 0 && "font-semibold text-destructive")}>{n(r.errors_5xx_1h)}</Td>}
                <Td>{n(r.rate_limited)}</Td>
                <Td className={cn(n(r.users_24h) > 0 && "font-semibold")}>{n(r.users_24h)}</Td>
                {range.hours > 1 && <Td>{n(r.users_1h)}</Td>}
                <Td>{n(r.ips_24h)}</Td>
                {range.hours > 1 && <Td>{n(r.ips_1h)}</Td>}
              </tr>
            )
          })}
        </Table>
        <LogError result={logs?.services} />
      </Panel>

      <Panel>
        <PanelHeader dense title={range.minutes >= 60 ? "Failed requests per hour" : `Failed requests per ${range.minutes} minutes`} description={`5xx and 429, by service, ${range.long}, IST`} />
        <div className="h-[200px] px-2 pb-3 pt-2">
          {loading ? <ChartSkeleton className="h-full" /> : timeline.length === 0 ? (
            <p className="flex h-full items-center justify-center text-[13px] text-muted-foreground">No failed requests in {range.long}.</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timeline} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={gridStroke} />
                <XAxis dataKey="hour" tickFormatter={(h) => bucketLabel(String(h), range.minutes)} tick={axisTick} axisLine={false} tickLine={false} minTickGap={24} tickMargin={8} />
                <YAxis tick={axisTick} axisLine={false} tickLine={false} width={36} allowDecimals={false} />
                <Tooltip contentStyle={chartTooltip} labelFormatter={(h) => `${bucketLabel(String(h), range.minutes)} IST`} cursor={{ fill: "color-mix(in oklch, var(--foreground) 4%, transparent)" }} />
                <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} />
                {[...seenServices].map((s) => (
                  <Bar key={s} dataKey={s} name={SERVICE[s] ?? s} stackId="a" fill={SERVICE_COLORS[s] ?? "var(--chart-2)"} maxBarSize={22} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
        <LogError result={logs?.timeline} />
      </Panel>

      <Panel>
        <PanelHeader dense title="Failing endpoints" />
        <Table head={["Endpoint", "Status", "Count", "Users", "Last"]} empty={!loading && logs?.paths.ok && !rowsOf(logs.paths).length && "None."}>
          {rowsOf(logs?.paths).map((r, i) => (
            <tr key={i}>
              <Td first className="font-mono text-[12px]">{r.method} {r.path}</Td>
              <Td className="text-destructive">{r.status}</Td>
              <Td>{n(r.n)}</Td>
              <Td>{n(r.users)}</Td>
              <Td className="text-muted-foreground">{ago(logTime(r.last_at))}</Td>
            </tr>
          ))}
        </Table>
        <LogError result={logs?.paths} />
      </Panel>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel>
          <PanelHeader dense title="Auth errors" description="From the Auth server's own log" />
          <Table head={range.hours === 1 ? ["Message", "Status", "Count"] : ["Message", "Status", range.short, "1h"]} empty={!loading && logs?.auth.ok && !rowsOf(logs.auth).length && "None."}>
            {rowsOf(logs?.auth).map((r, i) => (
              <tr key={i}>
                <Td first className="break-words">
                  {r.message}
                  {r.error_code ? <span className="block text-[11px] text-muted-foreground">{r.error_code}</span> : null}
                </Td>
                <Td>{n(r.status) || "—"}</Td>
                <Td>{n(r.n)}</Td>
                {range.hours > 1 && <Td>{n(r.n_1h)}</Td>}
              </tr>
            ))}
          </Table>
          <LogError result={logs?.auth} />
        </Panel>
        <Panel>
          <PanelHeader dense title="Postgres errors" description="ERROR, FATAL and PANIC lines" />
          <Table head={range.hours === 1 ? ["Message", "Level", "Count"] : ["Message", "Level", range.short, "1h"]} empty={!loading && logs?.postgres.ok && !rowsOf(logs.postgres).length && "None."}>
            {rowsOf(logs?.postgres).map((r, i) => (
              <tr key={i}>
                <Td first className="break-words">{r.message}</Td>
                <Td className={cn(r.severity !== "ERROR" && "font-semibold text-destructive")}>{r.severity}</Td>
                <Td>{n(r.n)}</Td>
                {range.hours > 1 && <Td>{n(r.n_1h)}</Td>}
              </tr>
            ))}
          </Table>
          <LogError result={logs?.postgres} />
        </Panel>
      </div>
    </>
  )
}
