"use client"

import Link from "next/link"
import { AlertTriangle, BellRing, CheckCircle2, CircleDollarSign, WifiOff } from "lucide-react"
import { useApi } from "@/lib/api-cache"
import { ScrollCard } from "@/components/ui/dashboard"
import { istString } from "@/lib/ist"

type Split = { starter: number; pro: number; ultra: number; other: number; IN: number; INTL: number; total: number }
export interface Extras {
  revenue: { newToday: Split; newWeek: Split; active: Split; cancelled: number; mrrInr: number; mrrUsd: number; todayRev: { inr: number; usd: number }; weekRev: { inr: number; usd: number } } | null
  signups: { today: number; todayIndia: number; yesterday: number; week: number } | null
  downtime: { available: boolean; total?: number; people?: number; byKind?: Record<string, number>; latest?: string | null; failedApps?: number } | null
  attention: { captcha: number; otp: number; blocked: number; stuck: number; oldestPending: string | null; badKeys: number; keysTotal: number } | null
  notifications: {
    mobile: { title: string; at: string; audience: string; targeted?: number; accepted?: number; failed?: number; delivered?: number; opened?: number } | null
    web: { title: string; at: string; targeted: number; delivered: number; failed: number; shown: number; clicked: number } | null
  } | null
}

export const useOverviewExtras = () => useApi<Extras>("/api/overview-extras")

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "–")
const n = (v: number | undefined | null) => (v ?? 0).toLocaleString("en-IN")
const ago = (iso: string | null) => {
  if (!iso) return "none"
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000))
  return m < 60 ? `${m}m` : m < 2880 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`
}

function Row({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "bad" | "ok" }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-1.5 text-[12.5px]">
      <span className="text-muted-foreground">{label}</span>
      <span className={`font-medium tabular-nums ${tone === "bad" ? "text-destructive" : tone === "ok" ? "text-success" : ""}`}>{value}</span>
    </div>
  )
}
const Empty = ({ children }: { children: React.ReactNode }) => <p className="px-4 py-6 text-center text-xs text-muted-foreground">{children}</p>

/** One slim line under the header: what needs you, or "all clear". */
export function AttentionBar({ data }: { data: Extras["attention"] | undefined }) {
  if (!data) return null
  const issues = [
    data.captcha && `${data.captcha} waiting on a CAPTCHA`,
    data.otp && `${data.otp} waiting on a one-time code`,
    data.blocked && `${data.blocked} blocked by the site`,
    data.stuck && `${data.stuck} stuck running`,
    data.badKeys && `${data.badKeys}/${data.keysTotal} Kernel keys out of credit`,
  ].filter(Boolean) as string[]
  if (!issues.length) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-success/20 bg-success/5 px-3 py-1.5 text-xs text-success">
        <CheckCircle2 className="h-3.5 w-3.5" /> Nothing needs you right now
        {data.oldestPending && <span className="ml-auto text-muted-foreground">Oldest waiting application: {ago(data.oldestPending)}</span>}
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-1.5 text-xs">
      <span className="flex items-center gap-1.5 font-medium text-warning"><AlertTriangle className="h-3.5 w-3.5" /> Needs attention</span>
      {issues.map((t) => (
        <Link key={t} href={t.includes("Kernel") ? "/settings" : "/queue"} className="rounded-full bg-background px-2.5 py-0.5 text-foreground ring-1 ring-border hover:ring-primary/40">{t}</Link>
      ))}
      {data.oldestPending && <span className="ml-auto text-muted-foreground">Oldest waiting: {ago(data.oldestPending)}</span>}
    </div>
  )
}

function SplitRow({ title, s }: { title: string; s: Split }) {
  return (
    <div className="px-4 py-2">
      <div className="flex items-baseline justify-between"><span className="text-[12px] text-muted-foreground">{title}</span><span className="text-base font-semibold tabular-nums">{n(s.total)}</span></div>
      <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">S {s.starter} · P {s.pro} · U {s.ultra}{s.other ? ` · other ${s.other}` : ""} &nbsp;|&nbsp; India {s.IN} · Abroad {s.INTL}</p>
    </div>
  )
}

export function RevenueCard({ data, className }: { data: Extras["revenue"] | undefined; className?: string }) {
  return (
    <ScrollCard title="Revenue and plans" icon={CircleDollarSign} className={className}>
      {!data ? <Empty>Loading…</Empty> : (
        <div className="divide-y divide-border/50 py-1">
          <SplitRow title="New today" s={data.newToday} />
          <SplitRow title="New this week" s={data.newWeek} />
          <SplitRow title="Active subscribers" s={data.active} />
          <div className="py-1">
            <Row label="Est. monthly revenue" value={`₹${n(data.mrrInr)} + $${n(data.mrrUsd)}`} />
            <Row label="Cancelled" value={n(data.cancelled)} />
            <p className="px-4 pb-1 text-[10.5px] text-muted-foreground">At list price, before promos. S/P/U = Starter/Pro/Ultra.</p>
          </div>
        </div>
      )}
    </ScrollCard>
  )
}

export function DowntimeCard({ data, className }: { data: Extras["downtime"] | undefined; className?: string }) {
  return (
    <ScrollCard title="Downtime and errors" description="last 24h" icon={WifiOff} className={className}
      actions={<Link href="/downtime" className="text-[11px] text-primary hover:underline">Open</Link>}>
      {!data ? <Empty>Loading…</Empty> : !data.available ? <Empty>Not collected yet.</Empty> : (
        <div className="py-1">
          <Row label="App problems reported" value={n(data.total)} tone={data.total ? "bad" : "ok"} />
          <Row label="People affected" value={n(data.people)} />
          <Row label="Failed applications" value={n(data.failedApps)} tone={data.failedApps ? "bad" : "ok"} />
          <Row label="Latest problem" value={data.latest ? `${ago(data.latest)} ago` : "none"} />
          <div className="mx-4 my-1 border-t border-border/50" />
          {Object.entries(data.byKind ?? {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => <Row key={k} label={k.replace(/_/g, " ")} value={n(v)} />)}
        </div>
      )}
    </ScrollCard>
  )
}

export function NotificationsCard({ data, className }: { data: Extras["notifications"] | undefined; className?: string }) {
  return (
    <ScrollCard title="Notifications" description="latest sends" icon={BellRing} className={className}
      actions={<Link href="/notifications" className="text-[11px] text-primary hover:underline">Open</Link>}>
      {!data ? <Empty>Loading…</Empty> : (
        <div className="divide-y divide-border/50 py-1">
          <div className="py-1.5">
            <p className="px-4 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">Mobile app</p>
            {data.mobile ? <>
              <p className="truncate px-4 text-[13px] font-medium">{data.mobile.title}</p>
              <p className="px-4 pb-0.5 text-[11px] text-muted-foreground">{istString(data.mobile.at)}</p>
              <Row label="Sent to" value={`${n(data.mobile.targeted)} devices`} />
              <Row label="Delivered" value={`${n(data.mobile.delivered)} · ${pct(data.mobile.delivered ?? 0, data.mobile.targeted ?? 0)}`} />
              <Row label="Failed" value={n(data.mobile.failed)} tone={data.mobile.failed ? "bad" : undefined} />
              <Row label="Opened" value={`${n(data.mobile.opened)} · ${pct(data.mobile.opened ?? 0, data.mobile.delivered ?? data.mobile.accepted ?? 0)}`} />
            </> : <Empty>Nothing sent yet.</Empty>}
          </div>
          <div className="py-1.5">
            <p className="px-4 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">Website</p>
            {data.web ? <>
              <p className="truncate px-4 text-[13px] font-medium">{data.web.title}</p>
              <p className="px-4 pb-0.5 text-[11px] text-muted-foreground">{istString(data.web.at)}</p>
              <Row label="Delivered" value={`${n(data.web.delivered)} of ${n(data.web.targeted)}`} />
              <Row label="Clicked" value={`${n(data.web.clicked)} · ${pct(data.web.clicked, data.web.delivered)}`} />
            </> : <Empty>Nothing sent yet.</Empty>}
          </div>
        </div>
      )}
    </ScrollCard>
  )
}
