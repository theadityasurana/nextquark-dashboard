"use client"

import { useApi } from "@/lib/api-cache"
import {
  PageHeader, Panel, PanelHeader, Section, StatCard, KpiGrid, EmptyState, ChartSkeleton,
  chartTooltip, axisTick, gridStroke,
} from "@/components/ui/dashboard"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { RefreshCw, Users, LogIn, Loader, BriefcaseBusiness, UserX, ServerCrash, KeyRound } from "lucide-react"
import { cn } from "@/lib/utils"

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
type LogName = "services" | "ips" | "users" | "logins" | "paths" | "timeline" | "postgres" | "auth"

interface DowntimeData {
  generatedAt: string
  experience: Experience | null
  experienceError: string | null
  logsConfigured: boolean
  logs: Record<LogName, LogResult> | null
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
const ago = (iso: string | null | undefined) => {
  if (!iso) return "—"
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return `${Math.round(s)}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  return `${Math.round(s / 3600)}h ago`
}
const secs = (ms: number | null | undefined) => (ms == null ? "—" : ms >= 60_000 ? `${(ms / 60_000).toFixed(1)} min` : `${Math.round(ms / 1000)}s`)
// The logs API returns timestamps as microseconds since epoch, or ISO strings.
const logTime = (v: unknown) => {
  if (typeof v === "number") return new Date(v > 1e14 ? v / 1000 : v).toISOString()
  return typeof v === "string" ? v : null
}

// ─── Small pieces ────────────────────────────────────────────────────────────

function Table({ head, children, empty }: { head: string[]; children: React.ReactNode; empty?: string | false }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-border">
            {head.map((h, i) => (
              <th key={h} className={cn("eyebrow whitespace-nowrap px-4 py-2 font-semibold", i === 0 ? "text-left" : "text-right")}>{h}</th>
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
  <td className={cn("px-4 py-2.5 align-top", first ? "text-left" : "num whitespace-nowrap text-right", className)}>{children}</td>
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
  const { data, error, isLoading, isUpdating, refresh } = useApi<DowntimeData>("/api/downtime")
  const exp = data?.experience ?? null
  const m = (k: MetricKey): Metric => exp?.metrics?.[k] ?? { people_1h: 0, people_24h: 0, events_24h: 0, user_error_24h: 0, offline_24h: 0, signed_in_24h: 0 }

  const excluded = (k: MetricKey) => {
    const parts: string[] = []
    if (m(k).user_error_24h) parts.push(`${m(k).user_error_24h} user mistakes`)
    if (m(k).offline_24h) parts.push(`${m(k).offline_24h} offline`)
    return parts.length ? `Not counted: ${parts.join(" · ")}` : `${m(k).signed_in_24h} were signed in`
  }

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="System"
        title="Downtime impact"
        description="How many people Supabase, Auth and Postgres problems affected in the last hour and the last 24 hours."
        actions={
          <Button variant="outline" size="sm" onClick={refresh} disabled={isUpdating}>
            <RefreshCw className={cn("h-4 w-4", isUpdating && "animate-spin")} />
            Refresh
          </Button>
        }
      />

      {error && <p className="text-sm text-destructive">Couldn&apos;t load: {error.message}</p>}
      {data?.experienceError && (
        <Panel className="p-4 text-[13px]">
          <p className="font-semibold text-destructive">User reports are unavailable</p>
          <p className="mt-1 text-muted-foreground">
            {data.experienceError}. If this says the function doesn&apos;t exist, the <code>client_health_events</code> migration hasn&apos;t been applied yet.
          </p>
        </Panel>
      )}

      {/* ── What people saw ─────────────────────────────────────────────── */}
      <Section
        title="What people ran into"
        description="Reported by the app and the website. Each person (or device, if signed out) counts once. Wrong passwords and people with no internet are left out."
      >
        <KpiGrid cols={5}>
          <StatCard label="People affected" icon={Users} value={isLoading ? "—" : exp?.totals.people_24h ?? 0}
            delta={`${exp?.totals.people_1h ?? 0} in last hour`} deltaTone={(exp?.totals.people_1h ?? 0) > 0 ? "negative" : "neutral"}
            footnote="24h, any of the below" />
          <StatCard label="Couldn't log in" icon={LogIn} value={isLoading ? "—" : m("login_failed").people_24h}
            delta={`${m("login_failed").people_1h} in last hour`} deltaTone={m("login_failed").people_1h > 0 ? "negative" : "neutral"}
            footnote={excluded("login_failed")} />
          <StatCard label="Only saw a loading screen" icon={Loader} value={isLoading ? "—" : m("stuck_loading").people_24h}
            delta={`${m("stuck_loading").people_1h} in last hour`} deltaTone={m("stuck_loading").people_1h > 0 ? "negative" : "neutral"}
            footnote={exp?.stuck_durations?.ended ? `Cleared after ${secs(exp.stuck_durations.p50_ms)} typically (p90 ${secs(exp.stuck_durations.p90_ms)})` : "Spinner up past 10s (8s at web launch)"} />
          <StatCard label="Didn't see jobs" icon={BriefcaseBusiness} value={isLoading ? "—" : m("no_jobs").people_24h}
            delta={`${m("no_jobs").people_1h} in last hour`} deltaTone={m("no_jobs").people_1h > 0 ? "negative" : "neutral"}
            footnote="Feed error screen, or feed loader stuck" />
          <StatCard label="Profile didn't load" icon={UserX} value={isLoading ? "—" : m("profile_failed").people_24h}
            delta={`${m("profile_failed").people_1h} in last hour`} deltaTone={m("profile_failed").people_1h > 0 ? "negative" : "neutral"}
            footnote={excluded("profile_failed")} />
        </KpiGrid>

        <Panel>
          <PanelHeader title="People affected per hour" description="Last 24 hours, IST" />
          <div className="h-[240px] px-2 pb-4">
            {isLoading ? <ChartSkeleton className="h-full" /> : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={exp?.timeline ?? []} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={gridStroke} />
                  <XAxis dataKey="hour" tickFormatter={hourLabel} tick={axisTick} axisLine={false} tickLine={false} interval={3} tickMargin={8} />
                  <YAxis tick={axisTick} axisLine={false} tickLine={false} width={32} allowDecimals={false} />
                  <Tooltip contentStyle={chartTooltip} labelFormatter={(h) => `${hourLabel(String(h))} IST`} cursor={{ fill: "color-mix(in oklch, var(--foreground) 4%, transparent)" }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" iconSize={8} />
                  {METRIC_SERIES.map((s) => (
                    <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} maxBarSize={22} radius={[3, 3, 0, 0]} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Panel>

        <div className="grid gap-4 lg:grid-cols-2">
          <Panel>
            <PanelHeader title="Where it happened" description="Screen or sign-in method, outage-related only" />
            <Table head={["Where", "What", "People", "Events"]} empty={!exp?.by_surface.length && "Nothing reported in the last 24h."}>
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
            <PanelHeader title="Why" description="Every report, including the ones not counted above" />
            <Table head={["Cause", "What", "People", "Events"]} empty={!exp?.by_cause.length && "Nothing reported in the last 24h."}>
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
          <PanelHeader title="Top errors people hit" description="Grouped by message, most people first" />
          <Table head={["Error", "Service", "Status", "People", "Events", "Last"]} empty={!exp?.top_errors.length && "No outage-related errors in the last 24h."}>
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
            <PanelHeader title="By platform and version" />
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
        description="Failed requests from Supabase's gateway, Auth and Postgres logs over the last 24h. This includes people on app versions that don't report yet."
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
          <SupabaseLogs logs={data?.logs ?? null} loading={isLoading} />
        )}
      </Section>

      {/* ── Raw feed ────────────────────────────────────────────────────── */}
      <Section title="Latest reports" description="Newest first. Times are when it happened on the device; it may have reached us later.">
        <Panel>
          <Table head={["When", "Who", "What", "Where", "Cause", "Detail", "Device"]} empty={!exp?.recent.length && "No reports yet."}>
            {exp?.recent.map((r, i) => (
              <tr key={i} className={cn((r.cause === "user_error" || r.cause === "network") && "text-muted-foreground")}>
                <Td first className="whitespace-nowrap">
                  {ago(r.occurred_at)}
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

function SupabaseLogs({ logs, loading }: { logs: Record<LogName, LogResult> | null; loading: boolean }) {
  const services = rowsOf(logs?.services)
  const ipsBy = new Map(rowsOf(logs?.ips).map((r) => [String(r.service), r]))
  const usersBy = new Map(rowsOf(logs?.users).map((r) => [String(r.service), r]))
  const logins = new Map(rowsOf(logs?.logins).map((r) => [String(r.outcome), r]))
  const loginTotal = [...logins.values()].reduce((s, r) => s + n(r.attempts), 0)
  const loginBad = n(logins.get("server_error")?.attempts) + n(logins.get("rate_limited")?.attempts)
  const loginBad1h = n(logins.get("server_error")?.attempts_1h) + n(logins.get("rate_limited")?.attempts_1h)
  const loginBadIps = n(logins.get("server_error")?.ips) + n(logins.get("rate_limited")?.ips)

  const usersTotal = (k: "users_24h" | "users_1h") => rowsOf(logs?.users).reduce((s, r) => s + n(r[k]), 0)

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
        <StatCard label="Login attempts that failed on our side" icon={LogIn} value={loading ? "—" : loginBad}
          delta={`${loginBad1h} in last hour`} deltaTone={loginBad1h > 0 ? "negative" : "neutral"}
          footnote={logs?.logins.ok ? `${loginBadIps} IPs · of ${loginTotal.toLocaleString()} attempts (${n(logins.get("rejected")?.attempts)} wrong credentials)` : "Logins log unavailable"} />
        <StatCard label="Signed-in users with failed requests" icon={Users} value={loading ? "—" : usersTotal("users_24h")}
          delta={`${usersTotal("users_1h")} in last hour`} deltaTone={usersTotal("users_1h") > 0 ? "negative" : "neutral"}
          footnote="5xx or 429, summed across services" />
        <StatCard label="Server errors (5xx)" icon={ServerCrash} value={loading ? "—" : services.reduce((s, r) => s + n(r.errors_5xx), 0)}
          delta={`${services.reduce((s, r) => s + n(r.errors_5xx_1h), 0)} in last hour`}
          deltaTone={services.reduce((s, r) => s + n(r.errors_5xx_1h), 0) > 0 ? "negative" : "neutral"}
          footnote={`of ${services.reduce((s, r) => s + n(r.requests), 0).toLocaleString()} requests`} />
        <StatCard label="Postgres errors" icon={ServerCrash} value={loading ? "—" : rowsOf(logs?.postgres).reduce((s, r) => s + n(r.n), 0)}
          delta={`${rowsOf(logs?.postgres).reduce((s, r) => s + n(r.n_1h), 0)} in last hour`}
          footnote={`${rowsOf(logs?.postgres).filter((r) => r.severity !== "ERROR").reduce((s, r) => s + n(r.n), 0)} fatal / panic`} />
      </KpiGrid>

      <Panel>
        <PanelHeader title="By service" description="Users = distinct signed-in accounts; IPs include signed-out people" />
        <Table head={["Service", "Requests", "5xx · 24h", "5xx · 1h", "429", "Users · 24h", "Users · 1h", "IPs · 24h", "IPs · 1h"]}
          empty={!loading && !services.length && "No requests logged."}>
          {services.map((r) => {
            const s = String(r.service)
            return (
              <tr key={s}>
                <Td first>{SERVICE[s] ?? s}</Td>
                <Td>{n(r.requests).toLocaleString()}</Td>
                <Td className={cn(n(r.errors_5xx) > 0 && "font-semibold text-destructive")}>{n(r.errors_5xx)}</Td>
                <Td className={cn(n(r.errors_5xx_1h) > 0 && "font-semibold text-destructive")}>{n(r.errors_5xx_1h)}</Td>
                <Td>{n(r.rate_limited)}</Td>
                <Td>{n(usersBy.get(s)?.users_24h)}</Td>
                <Td>{n(usersBy.get(s)?.users_1h)}</Td>
                <Td>{n(ipsBy.get(s)?.ips_24h)}</Td>
                <Td>{n(ipsBy.get(s)?.ips_1h)}</Td>
              </tr>
            )
          })}
        </Table>
        <LogError result={logs?.services} />
        <LogError result={logs?.users} />
        <LogError result={logs?.ips} />
      </Panel>

      <Panel>
        <PanelHeader title="Failed requests per hour" description="5xx and 429, by service, IST" />
        <div className="h-[220px] px-2 pb-4">
          {loading ? <ChartSkeleton className="h-full" /> : timeline.length === 0 ? (
            <p className="flex h-full items-center justify-center text-[13px] text-muted-foreground">No failed requests in the last 24h.</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timeline} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={gridStroke} />
                <XAxis dataKey="hour" tickFormatter={hourLabel} tick={axisTick} axisLine={false} tickLine={false} minTickGap={24} tickMargin={8} />
                <YAxis tick={axisTick} axisLine={false} tickLine={false} width={36} allowDecimals={false} />
                <Tooltip contentStyle={chartTooltip} labelFormatter={(h) => `${hourLabel(String(h))} IST`} cursor={{ fill: "color-mix(in oklch, var(--foreground) 4%, transparent)" }} />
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
        <PanelHeader title="Failing endpoints" />
        <Table head={["Endpoint", "Status", "Count", "Last"]} empty={!loading && logs?.paths.ok && !rowsOf(logs.paths).length && "None."}>
          {rowsOf(logs?.paths).map((r, i) => (
            <tr key={i}>
              <Td first className="font-mono text-[12px]">{r.method} {r.path}</Td>
              <Td className="text-destructive">{r.status}</Td>
              <Td>{n(r.n)}</Td>
              <Td className="text-muted-foreground">{ago(logTime(r.last_at))}</Td>
            </tr>
          ))}
        </Table>
        <LogError result={logs?.paths} />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Auth errors" description="From the Auth server's own log" />
          <Table head={["Message", "Status", "24h", "1h"]} empty={!loading && logs?.auth.ok && !rowsOf(logs.auth).length && "None."}>
            {rowsOf(logs?.auth).map((r, i) => (
              <tr key={i}>
                <Td first className="break-words">{r.message}</Td>
                <Td>{r.status ?? "—"}</Td>
                <Td>{n(r.n)}</Td>
                <Td>{n(r.n_1h)}</Td>
              </tr>
            ))}
          </Table>
          <LogError result={logs?.auth} />
        </Panel>
        <Panel>
          <PanelHeader title="Postgres errors" description="ERROR, FATAL and PANIC lines" />
          <Table head={["Message", "Level", "24h", "1h"]} empty={!loading && logs?.postgres.ok && !rowsOf(logs.postgres).length && "None."}>
            {rowsOf(logs?.postgres).map((r, i) => (
              <tr key={i}>
                <Td first className="break-words">{r.message}</Td>
                <Td className={cn(r.severity !== "ERROR" && "font-semibold text-destructive")}>{r.severity}</Td>
                <Td>{n(r.n)}</Td>
                <Td>{n(r.n_1h)}</Td>
              </tr>
            ))}
          </Table>
          <LogError result={logs?.postgres} />
        </Panel>
      </div>
    </>
  )
}
