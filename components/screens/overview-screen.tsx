"use client"

import { hourInIst, istDateString } from "@/lib/ist"
import { Button } from "@/components/ui/button"
import { StatusBadge } from "@/components/status-badge"
import { RefreshCw, ArrowUpRight, Building2, DatabaseZap, Inbox } from "lucide-react"
import Link from "next/link"
import { SystemHealthPanel } from "@/components/system-health-panel"
import { LoadPanel } from "@/components/load-panel"
import { AttentionBar, DowntimeCard, NotificationsCard, RevenueCard, useOverviewExtras } from "@/components/overview-extras"
import { ActiveUsersIndicator } from "@/components/active-users-indicator"
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { useState } from "react"
import { useApi } from "@/lib/api-cache"
import { useUIPreferences } from "@/hooks/use-ui-preferences"
import { AnalyticsView, type AnalyticsRange } from "@/components/overview-analytics-views"
import {
  Panel, ScrollCard, Meter, EmptyState, Segmented, Avatar, ChartSkeleton, TableSkeleton,
} from "@/components/ui/dashboard"
import { Spotlight } from "@/components/spotlight"

const TT = {
  backgroundColor: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: "8px",
  fontSize: 12,
  color: "var(--popover-foreground)",
  padding: "8px 12px",
  boxShadow: "var(--shadow-pop)",
}

const RANGE_LABEL: Record<string, string> = { "1h": "last hour", "24h": "last 24 hours", "7d": "last 7 days", "30d": "last 30 days" }

function greeting() {
  const h = hourInIst(new Date())
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="h-14 w-72 rounded-lg bg-muted/60 shimmer" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => <div key={i} className="panel h-36 shimmer" />)}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="panel h-80 lg:col-span-2 shimmer" />
        <div className="panel h-80 shimmer" />
      </div>
    </div>
  )
}

function Kpi({ label, value, sub, tone, live }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "good" | "bad" | "warn"; live?: boolean }) {
  return (
    <Spotlight className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
      <span className="flex items-center gap-1.5 truncate text-[11.5px] font-medium text-muted-foreground">
        {live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" />}{label}
      </span>
      <span className={`num text-[22px] font-semibold leading-tight tracking-tight ${tone === "bad" ? "text-destructive" : tone === "warn" ? "text-warning" : ""}`}>{value}</span>
      {sub && <span className="truncate text-[11px] tabular-nums text-muted-foreground">{sub}</span>}
    </Spotlight>
  )
}

export function OverviewScreen() {
  const [refreshing, setRefreshing] = useState(false)
  const [view, setView] = useState<"trend" | "outcome" | "hours">("trend")
  const [aRange, setARange] = useState<AnalyticsRange>("30d")
  const { prefs, setPrefs } = useUIPreferences()
  const { chartRange, companyRange, jobRange } = prefs
  const { agentRange } = prefs

  const { data, isLoading: loading, isSwitching: switching, refresh: fetchData } = useApi<any>(
    `/api/overview?chartRange=${chartRange}&companyRange=${companyRange}&agentRange=${agentRange}&jobRange=${jobRange}`,
  )
  const { data: extras } = useOverviewExtras()

  const handleRefresh = async () => { setRefreshing(true); await fetchData(); setRefreshing(false) }

  if (loading || !data) return <OverviewSkeleton />

  const { stats, recentApps, topCompanies, agents, syncActivity, applicationsChart } = data
  const activeAgents = agents.filter((a: any) => a.status === "active")
  const rangeTotal = (applicationsChart || []).reduce((n: number, p: any) => n + (p.count || 0), 0)
  const resolved = stats.completedAll + stats.failedAll
  const successRate = resolved > 0 ? (stats.completedAll / resolved) * 100 : 0
  const outcome = [
    { name: "Completed", value: stats.completedAll, color: "var(--success)" },
    { name: "Failed", value: stats.failedAll, color: "var(--destructive)" },
    { name: "Other", value: Math.max(0, stats.totalAll - resolved), color: "var(--chart-1)" },
  ].filter((o) => o.value > 0)
  const maxCompanyApps = Math.max(1, ...topCompanies.map((c: any) => c.appsToday || 0))
  const today = istDateString(new Date(), { weekday: "long", month: "long", day: "numeric" }, "en-US")
  const rev = extras?.revenue
  const sg = extras?.signups
  const money = (m: { inr: number; usd: number }) => `₹${m.inr.toLocaleString("en-IN")}${m.usd ? ` + $${m.usd.toLocaleString("en-US")}` : ""}`
  const rateTone = successRate >= 90 ? "good" : successRate >= 75 ? "warn" : "bad"

  return (
    <div className="flex flex-col gap-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12px] font-medium text-muted-foreground">{today}</p>
          <h1 className="text-[22px] font-semibold leading-tight tracking-tight">{greeting()}, Aditya</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ActiveUsersIndicator />
          <Button size="sm" variant="outline" className="h-8 gap-1.5 px-2.5" onClick={handleRefresh} disabled={refreshing}>
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} /> Refresh
          </Button>
          <Button size="sm" asChild className="h-8 gap-1.5">
            <Link href="/queue">Live queue <ArrowUpRight className="h-3.5 w-3.5" /></Link>
          </Button>
        </div>
      </div>

      <AttentionBar data={extras?.attention} />

      {/* KPI strip: applications on top, people and money below */}
      <Panel>
        <div className="grid grid-cols-2 divide-border sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
          <Kpi label="Total applications" value={stats.totalAll.toLocaleString()} sub={`+${stats.totalToday.toLocaleString()} today`} />
          <Kpi label="Submitted today" value={stats.totalToday.toLocaleString()} sub={`${(stats.completedToday ?? 0).toLocaleString()} done · ${(stats.failedToday ?? 0).toLocaleString()} failed`} />
          <Kpi label="Success rate" value={`${successRate.toFixed(1)}%`} tone={rateTone} sub={`${stats.completedAll.toLocaleString()} of ${resolved.toLocaleString()} runs`} />
          <Kpi label="Processing now" value={stats.activeNow} live={stats.activeNow > 0} sub={`${activeAgents.length} agents active`} />
          <Kpi label="Jobs indexed" value={Number(stats.totalJobs || 0).toLocaleString()} sub={`+${(syncActivity?.totals?.added ?? 0).toLocaleString()} added in sync`} />
        </div>
        <div className="grid grid-cols-2 divide-border border-t border-border/60 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
          <Kpi label="New people today" value={sg ? sg.today.toLocaleString() : "–"}
            sub={sg ? `${sg.todayIndia} India · ${sg.today - sg.todayIndia} abroad · yesterday ${sg.yesterday}` : undefined} />
          <Kpi label="New this week" value={sg ? sg.week.toLocaleString() : "–"} sub="people who signed up" />
          <Kpi label="Revenue today" value={rev ? money(rev.todayRev) : "–"}
            sub={rev ? `${rev.newToday.total} new subscriber${rev.newToday.total === 1 ? "" : "s"} · est. at list price` : undefined} />
          <Kpi label="Revenue this week" value={rev ? money(rev.weekRev) : "–"} sub={rev ? `${rev.newWeek.total} new subscribers` : undefined} />
          <Kpi label="Subscribers" value={rev ? rev.active.total.toLocaleString() : "–"}
            sub={rev ? `est. ${money({ inr: rev.mrrInr, usd: rev.mrrUsd })} / month` : undefined} />
        </div>
      </Panel>

      {/* Chart + outcome */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <Panel className="lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <Segmented value={view} onChange={setView}
                options={[{ value: "trend", label: "Applications" }, { value: "outcome", label: "By outcome" }, { value: "hours", label: "By hour" }]} />
              {view === "trend" && (
                <span className="flex items-baseline gap-1.5"><span className="num text-[13px] font-medium">{switching ? "…" : rangeTotal.toLocaleString()}</span><span className="text-[11.5px] text-muted-foreground">{RANGE_LABEL[chartRange] ?? chartRange}</span></span>
              )}
            </div>
            {view === "trend" ? (
              <Segmented value={chartRange} onChange={(v) => setPrefs({ chartRange: v })}
                options={[{ value: "1h", label: "1H" }, { value: "24h", label: "24H" }, { value: "7d", label: "7D" }, { value: "30d", label: "30D" }]} />
            ) : (
              <Segmented value={aRange} onChange={setARange}
                options={[{ value: "7d", label: "7D" }, { value: "30d", label: "30D" }, { value: "90d", label: "90D" }]} />
            )}
          </div>
          <div className="h-[220px] px-2 pb-2 pt-3">
            {view !== "trend" ? <AnalyticsView view={view} range={aRange} /> : switching ? <ChartSkeleton /> : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={applicationsChart} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="ag" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.25} />
                      <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.6} />
                  <XAxis dataKey="time" tick={{ fontSize: 10.5, fill: "var(--muted-foreground)" }} axisLine={false} tickLine={false} tickMargin={6} />
                  <YAxis tick={{ fontSize: 10.5, fill: "var(--muted-foreground)" }} axisLine={false} tickLine={false} width={32} allowDecimals={false} />
                  <Tooltip contentStyle={TT} cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1, strokeDasharray: "3 3" }} />
                  <Area type="monotone" dataKey="count" name="Applications" stroke="var(--chart-1)" strokeWidth={1.75} fill="url(#ag)" dot={false} activeDot={{ r: 3.5, strokeWidth: 2, stroke: "var(--card)" }} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Panel>

        <ScrollCard title="Outcome mix" description="all time" className="lg:col-span-4" bodyClassName="flex items-center gap-4 px-4 py-3">
          <div className="relative h-[120px] w-[120px] shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={outcome} dataKey="value" innerRadius={40} outerRadius={56} paddingAngle={2} stroke="none" startAngle={90} endAngle={-270}>
                  {outcome.map((o) => <Cell key={o.name} fill={o.color} />)}
                </Pie>
                <Tooltip contentStyle={TT} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="num text-lg font-semibold">{successRate.toFixed(0)}%</span>
              <span className="text-[10px] text-muted-foreground">success</span>
            </div>
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            {outcome.map((o) => (
              <div key={o.name} className="flex items-center justify-between gap-2 text-[12.5px]">
                <span className="flex items-center gap-2 text-muted-foreground"><span className="h-2 w-2 rounded-sm" style={{ background: o.color }} />{o.name}</span>
                <span className="num font-medium">{o.value.toLocaleString()}</span>
              </div>
            ))}
          </div>
        </ScrollCard>
      </div>

      {/* Lists: each scrolls inside its own card */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <ScrollCard title="Recent applications" description="latest 10" className="h-[340px] lg:col-span-4"
          actions={<Link href="/queue" className="text-[11px] text-primary hover:underline">View all</Link>}>
          {recentApps.length > 0 ? (
            <div className="divide-y divide-border/50">
              {recentApps.map((app: any) => (
                <div key={app.id} className="flex items-center gap-3 px-4 py-2 transition-colors hover:bg-muted/40">
                  <Avatar name={app.userName} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12.5px] font-medium">{app.userName}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{app.companyName} · {app.jobTitle}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    <StatusBadge status={app.status} />
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{app.startedAt !== "-" ? app.startedAt : app.createdAt}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : <EmptyState icon={Inbox} title="No recent applications" description="New submissions appear here." />}
        </ScrollCard>

        <ScrollCard title="Top companies" icon={Building2} className="h-[340px] lg:col-span-4"
          actions={<Segmented value={companyRange} onChange={(v) => setPrefs({ companyRange: v })}
            options={[{ value: "24h", label: "24H" }, { value: "7d", label: "7D" }, { value: "30d", label: "30D" }]} />}>
          {switching ? <TableSkeleton rows={5} /> : topCompanies.length > 0 ? (
            <div className="divide-y divide-border/50">
              {topCompanies.map((c: any, i: number) => (
                <div key={i} className="flex flex-col gap-1.5 px-4 py-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted text-[10px] font-semibold">{c.logoInitial}</div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-medium">{c.name}</p>
                      <p className="text-[10.5px] tabular-nums text-muted-foreground">{c.appsToday} applications</p>
                    </div>
                    <span className="num shrink-0 text-[12px] font-medium text-success">{c.successRate}%</span>
                  </div>
                  <Meter value={c.appsToday} max={maxCompanyApps} className="h-1" />
                </div>
              ))}
            </div>
          ) : <EmptyState icon={Building2} title="No data for this range" />}
        </ScrollCard>

        <ScrollCard title="Job sync" description="ATS companies" icon={DatabaseZap} className="h-[340px] lg:col-span-4">
          <div className="grid grid-cols-4 divide-x divide-border/60 border-b border-border/60">
            {[
              { label: "Synced", value: syncActivity?.totals?.companiesSynced ?? 0 },
              { label: "Added", value: syncActivity?.totals?.added ?? 0, cls: "text-success" },
              { label: "Updated", value: syncActivity?.totals?.updated ?? 0 },
              { label: "Removed", value: syncActivity?.totals?.deleted ?? 0, cls: "text-destructive" },
            ].map((x) => (
              <Spotlight key={x.label} className="px-3 py-2">
                <p className="text-[10.5px] text-muted-foreground">{x.label}</p>
                <p className={`num text-[15px] font-semibold ${x.cls ?? ""}`}>{x.value.toLocaleString()}</p>
              </Spotlight>
            ))}
          </div>
          {syncActivity?.byCompany?.length > 0 ? (
            <div className="divide-y divide-border/50">
              {syncActivity.byCompany.map((c: any) => (
                <div key={c.name} className="flex items-center gap-3 px-4 py-1.5 transition-colors hover:bg-muted/40">
                  <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-muted text-[9px] font-semibold">{c.initial}</div>
                  <span className="min-w-0 flex-1 truncate text-[12.5px]">{c.name}</span>
                  <span className="w-9 text-right text-[11.5px] tabular-nums text-success">{c.added > 0 ? `+${c.added}` : "–"}</span>
                  <span className="w-9 text-right text-[11.5px] tabular-nums text-muted-foreground">{c.updated > 0 ? c.updated : "–"}</span>
                  <span className="w-9 text-right text-[11.5px] tabular-nums text-destructive">{c.deleted > 0 ? `−${c.deleted}` : "–"}</span>
                </div>
              ))}
            </div>
          ) : <EmptyState icon={DatabaseZap} title="No sync data yet" />}
        </ScrollCard>
      </div>

      {/* Business and health */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <RevenueCard data={extras?.revenue} className="h-[300px]" />
        <DowntimeCard data={extras?.downtime} className="h-[300px]" />
        <NotificationsCard data={extras?.notifications} className="h-[300px]" />
        <SystemHealthPanel variant="card" className="h-[300px]" />
      </div>

      {/* Where the database load is, right now and over the last day */}
      <LoadPanel variant="compact" />
    </div>
  )
}
