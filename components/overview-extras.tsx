"use client"

import Link from "next/link"
import { AlertTriangle, BellRing, CircleDollarSign, ShieldAlert, WifiOff } from "lucide-react"
import { useApi } from "@/lib/api-cache"
import { Panel, PanelHeader } from "@/components/ui/dashboard"
import { istString } from "@/lib/ist"

type Split = { starter: number; pro: number; ultra: number; other: number; IN: number; INTL: number; total: number }
interface Extras {
  revenue: { newToday: Split; newWeek: Split; active: Split; cancelled: number; mrrInr: number; mrrUsd: number } | null
  downtime: { available: boolean; total?: number; people?: number; byKind?: Record<string, number>; latest?: string | null; failedApps?: number } | null
  attention: { captcha: number; otp: number; blocked: number; stuck: number; oldestPending: string | null; badKeys: number; keysTotal: number } | null
  notifications: {
    mobile: { title: string; at: string; audience: string; targeted?: number; accepted?: number; failed?: number; delivered?: number; opened?: number } | null
    web: { title: string; at: string; targeted: number; delivered: number; failed: number; shown: number; clicked: number } | null
  } | null
}

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "–")
const n = (v: number | undefined | null) => (v ?? 0).toLocaleString("en-IN")
const ago = (iso: string | null) => {
  if (!iso) return "none"
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`
}

function Row({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "bad" | "ok" }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
      <span className="text-muted-foreground">{label}</span>
      <span className={`font-medium tabular-nums ${tone === "bad" ? "text-destructive" : tone === "ok" ? "text-success" : ""}`}>{value}</span>
    </div>
  )
}

function SplitLine({ title, s }: { title: string; s: Split }) {
  return (
    <div className="rounded-lg bg-muted/40 px-3 py-2.5">
      <div className="flex items-baseline justify-between"><span className="text-xs text-muted-foreground">{title}</span><span className="text-lg font-semibold tabular-nums">{n(s.total)}</span></div>
      <p className="mt-0.5 text-[11.5px] text-muted-foreground tabular-nums">
        Starter {s.starter} · Pro {s.pro} · Ultra {s.ultra}{s.other ? ` · Other ${s.other}` : ""} · India {s.IN} · Outside India {s.INTL}
      </p>
    </div>
  )
}

export function OverviewExtras() {
  const { data } = useApi<Extras>("/api/overview-extras")
  const rev = data?.revenue, dt = data?.downtime, at = data?.attention, nt = data?.notifications
  const issues = at ? [
    at.captcha && { t: `${at.captcha} waiting on a CAPTCHA`, href: "/queue" },
    at.otp && { t: `${at.otp} waiting on a one-time code`, href: "/queue" },
    at.blocked && { t: `${at.blocked} blocked by the site`, href: "/queue" },
    at.stuck && { t: `${at.stuck} stuck running (the run stopped)`, href: "/queue" },
    at.badKeys && { t: `${at.badKeys} of ${at.keysTotal} Kernel keys out of credit or rejected`, href: "/settings" },
  ].filter(Boolean) as { t: string; href: string }[] : []

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel>
        <PanelHeader title="Revenue and plans" description="Paying subscribers. Estimated at list price, before any promo." icon={CircleDollarSign} />
        {!rev ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : (
          <div className="flex flex-col gap-2 p-4 pt-0">
            <SplitLine title="New subscribers today" s={rev.newToday} />
            <SplitLine title="New subscribers this week" s={rev.newWeek} />
            <SplitLine title="Active subscribers" s={rev.active} />
            <Row label="Estimated monthly revenue" value={`₹${n(rev.mrrInr)} + $${n(rev.mrrUsd)}`} />
            <Row label="Cancelled" value={n(rev.cancelled)} />
          </div>
        )}
      </Panel>

      <Panel>
        <PanelHeader title="Needs attention" description="Things stuck or broken right now" icon={ShieldAlert} />
        {!at ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : (
          <div className="flex flex-col gap-1 p-4 pt-0">
            {issues.length === 0
              ? <p className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">Nothing needs you right now.</p>
              : issues.map((i) => (
                <Link key={i.t} href={i.href} className="flex items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm hover:bg-warning/15">
                  <AlertTriangle className="h-3.5 w-3.5 text-warning" />{i.t}
                </Link>
              ))}
            <Row label="Oldest waiting application" value={at.oldestPending ? ago(at.oldestPending) : "none waiting"} />
          </div>
        )}
      </Panel>

      <Panel>
        <PanelHeader title="Downtime and errors" description="Last 24 hours, from the apps" icon={WifiOff} />
        {!dt ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : !dt.available ? (
          <p className="p-4 text-sm text-muted-foreground">Not collected yet. Open the Downtime page for details.</p>
        ) : (
          <div className="flex flex-col p-4 pt-0">
            <Row label="App problems reported" value={n(dt.total)} tone={dt.total ? "bad" : "ok"} />
            <Row label="People affected" value={n(dt.people)} />
            <Row label="Failed applications" value={n(dt.failedApps)} tone={dt.failedApps ? "bad" : "ok"} />
            <Row label="Latest problem" value={dt.latest ? `${ago(dt.latest)} ago` : "none"} />
            {Object.entries(dt.byKind ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => (
              <Row key={k} label={k.replace(/_/g, " ")} value={n(v)} />
            ))}
            <Link href="/downtime" className="mt-1 text-xs text-primary hover:underline">Open Downtime →</Link>
          </div>
        )}
      </Panel>

      <Panel>
        <PanelHeader title="Notifications" description="Most recent mobile and website sends" icon={BellRing} />
        {!nt ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : (
          <div className="flex flex-col gap-3 p-4 pt-0">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Mobile app</p>
              {nt.mobile ? <>
                <p className="truncate text-sm font-medium">{nt.mobile.title}</p>
                <p className="text-[11.5px] text-muted-foreground">{istString(nt.mobile.at)}</p>
                <Row label="Sent to" value={`${n(nt.mobile.targeted)} devices`} />
                <Row label="Delivered" value={`${n(nt.mobile.delivered)} (${pct(nt.mobile.delivered ?? 0, nt.mobile.targeted ?? 0)})`} />
                <Row label="Failed" value={n(nt.mobile.failed)} tone={nt.mobile.failed ? "bad" : undefined} />
                <Row label="Opened" value={`${n(nt.mobile.opened)} (${pct(nt.mobile.opened ?? 0, nt.mobile.delivered ?? nt.mobile.accepted ?? 0)})`} />
              </> : <p className="text-sm text-muted-foreground">Nothing sent yet.</p>}
            </div>
            <div className="border-t border-border pt-3">
              <p className="text-xs font-medium text-muted-foreground">Website</p>
              {nt.web ? <>
                <p className="truncate text-sm font-medium">{nt.web.title}</p>
                <p className="text-[11.5px] text-muted-foreground">{istString(nt.web.at)}</p>
                <Row label="Delivered" value={`${n(nt.web.delivered)} of ${n(nt.web.targeted)}`} />
                <Row label="Clicked" value={`${n(nt.web.clicked)} (${pct(nt.web.clicked, nt.web.delivered)})`} />
              </> : <p className="text-sm text-muted-foreground">Nothing sent yet.</p>}
            </div>
            <Link href="/notifications" className="text-xs text-primary hover:underline">Open Notifications →</Link>
          </div>
        )}
      </Panel>
    </div>
  )
}
