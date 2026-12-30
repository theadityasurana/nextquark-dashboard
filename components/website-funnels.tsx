"use client"

import { useEffect, useRef } from "react"
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts"
import { useApi } from "@/lib/api-cache"
import { Panel, PanelHeader, chartTooltip, axisTick, gridStroke, SERIES } from "@/components/ui/dashboard"
import { Spotlight } from "@/components/spotlight"
import type { FunnelPayload } from "@/app/api/funnel-events/route"
import { PwaInstalls } from "@/components/pwa-installs"

/**
 * Website funnels (Marketing → Funnels): the exit popup that sends leavers to the free job
 * lists page, and the upgrade page's "Get started for ₹4" button. Counts are people
 * (one browser = one person) unless a column says otherwise. Tracking began 7 Dec 2026.
 */
type Step = { name: string; people: number; total: number; note?: string }

function Funnel({ steps }: { steps: Step[] }) {
  const top = steps[0]?.people || 0
  return (
    <div className={`grid grid-cols-1 divide-y divide-border md:divide-x md:divide-y-0 ${steps.length > 4 ? "md:grid-cols-5" : "md:grid-cols-4"}`}>
      {steps.map((s, i) => {
        const pct = top ? Math.round((s.people / top) * 100) : 0
        const prev = i > 0 ? steps[i - 1].people : null
        const conv = prev ? Math.round((s.people / prev) * 100) : null
        return (
          <Spotlight key={s.name} className="flex flex-col gap-2 px-5 py-5">
            <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-foreground">{i + 1}</span>
              {s.name}
            </span>
            <div className="flex items-baseline gap-2">
              <span className="num text-2xl font-semibold">{s.people.toLocaleString()}</span>
              <span className="text-xs text-muted-foreground">people</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted/60">
              <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${Math.max(2, pct)}%`, opacity: 1 - i * 0.15 }} />
            </div>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {conv === null ? `${s.total.toLocaleString()} times in all` : `${conv}% of the step before · ${s.total.toLocaleString()} times`}
            </span>
            {s.note && <span className="text-[11px] text-muted-foreground">{s.note}</span>}
          </Spotlight>
        )
      })}
    </div>
  )
}

function Breakdown({ title, rows, label }: { title: string; rows: { source: string; total: number; people: number }[]; label: (s: string) => string }) {
  return (
    <div className="flex flex-col gap-2 px-5 py-4">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      {rows.length === 0 ? <span className="text-sm text-muted-foreground">Nothing yet</span> : (
        <table className="w-full text-sm">
          <tbody>
            {rows.map((r) => (
              <tr key={r.source} className="border-b border-border/60 last:border-0">
                <td className="py-1.5">{label(r.source)}</td>
                <td className="py-1.5 text-right tabular-nums">{r.people.toLocaleString()} <span className="text-xs text-muted-foreground">people</span></td>
                <td className="w-20 py-1.5 text-right tabular-nums text-muted-foreground">{r.total.toLocaleString()}×</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

const PLACE: Record<string, string> = { landing: "Landing page", upgrade: "Upgrade page", plans: "Plans page" }
const placeLabel = (s: string) => PLACE[s] ?? s
const viewLabel = (s: string) => (s.startsWith("popup-") ? `From the popup on the ${placeLabel(s.slice(6)).toLowerCase()}` : s === "direct" ? "Direct / shared link" : s)

export function WebsiteFunnels({ refreshKey, range }: { refreshKey: number; range: "30d" | "all" }) {
  const { data, error, isLoading, refresh } = useApi<FunnelPayload>(`/api/funnel-events?range=${range}`)
  const last = useRef(refreshKey)
  useEffect(() => { if (refreshKey !== last.current) { last.current = refreshKey; void refresh() } }, [refreshKey, refresh])

  if (isLoading) return <Panel><div className="px-5 py-8 text-sm text-muted-foreground">Loading…</div></Panel>
  const ev = data?.events ?? {}
  const get = (k: string) => ev[k] ?? { total: 0, people: 0, today: 0 }
  const src = data?.bySource ?? {}
  const fromPopup = (src.job_lists_view ?? []).filter((r) => r.source.startsWith("popup-"))
  const fromPopupStat = { people: fromPopup.reduce((a, r) => a + r.people, 0), total: fromPopup.reduce((a, r) => a + r.total, 0) }
  const plansFromUpgrade = (src.plans_view ?? []).find((r) => r.source === "upgrade") ?? { people: 0, total: 0 }

  return (
    <div className="flex flex-col gap-4">
      {(error || data?.error) && (
        <div className="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">Couldn&apos;t load funnel data: {data?.error || error?.message}</div>
      )}

      <PwaInstalls refreshKey={refreshKey} />

      <Panel>
        <PanelHeader title="Exit popup → free job lists" description="People about to leave the landing, upgrade or plans page, shown the free Google Sheets instead" />
        <Funnel steps={[
          { name: "Saw the popup", ...get("exit_popup_shown") },
          { name: "Clicked the popup", ...get("exit_popup_click") },
          { name: "Opened the job lists page from it", ...fromPopupStat },
          { name: "Opened a Google Sheet", ...get("job_sheet_open"), note: "Anyone on the job lists page, not only from the popup" },
        ]} />
        <div className="grid grid-cols-1 divide-y divide-border border-t border-border md:grid-cols-3 md:divide-x md:divide-y-0">
          <Breakdown title="Popup shown, by page" rows={src.exit_popup_shown ?? []} label={placeLabel} />
          <Breakdown title="Job lists page visits, by where they came from" rows={src.job_lists_view ?? []} label={viewLabel} />
          <Breakdown title="Sheets opened" rows={src.job_sheet_open ?? []} label={(s) => s} />
        </div>
      </Panel>

      <Panel>
        <PanelHeader title={`Upgrade page → "Get started for ₹4"`} description="People who ran out of free swipes and reached the upgrade page" />
        <Funnel steps={[
          { name: "Saw the upgrade page", ...get("upgrade_view") },
          { name: `Clicked "Get started for ₹4"`, ...get("upgrade_cta_click"), note: "Shows $0.02 outside India" },
          { name: "Reached the plans page from it", people: plansFromUpgrade.people, total: plansFromUpgrade.total },
          { name: "Went to the payment step", ...get("checkout_start"), note: "From the plans page, any way in · see Sales & Outreach → Checkout" },
          { name: "Paid", people: data?.checkoutPaid ?? 0, total: data?.checkoutPaid ?? 0, note: "Successful Dodo or Razorpay payment after reaching it" },
        ]} />
      </Panel>

      <Panel>
        <PanelHeader title="Plans page promo banner" description="The banner above the plans (Settings → Switches → Plans page banner). Tracked by the coupon code shown on it" />
        <Funnel steps={[
          { name: "Saw the banner", ...get("promo_banner_view"), note: "Counted once per visit" },
          { name: "Tapped to copy the code", ...get("promo_code_copy"), note: "Also saves the code so checkout applies it" },
          { name: "Clicked the banner button", ...get("promo_banner_cta_click"), note: "Only if the banner has a button" },
          { name: "Went to the payment step", ...get("checkout_start"), note: "Anyone from the plans page, not only banner viewers · see Sales & Outreach → Checkout" },
        ]} />
        <div className="grid grid-cols-1 divide-y divide-border border-t border-border md:grid-cols-3 md:divide-x md:divide-y-0">
          <Breakdown title="Banner seen, by code" rows={src.promo_banner_view ?? []} label={(s) => s} />
          <Breakdown title="Code copied, by code" rows={src.promo_code_copy ?? []} label={(s) => s} />
          <Breakdown title="Button clicked, by code" rows={src.promo_banner_cta_click ?? []} label={(s) => s} />
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="By day" description={data?.since ? `Since ${new Date(data.since).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} (tracking started 7 Dec 2026)` : "Tracking started 7 Dec 2026"} />
        <div className="h-64 px-2 pb-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data?.daily ?? []}>
              <CartesianGrid vertical={false} stroke={gridStroke} />
              <XAxis dataKey="day" tick={axisTick} tickFormatter={(d: string) => d.slice(5)} />
              <YAxis tick={axisTick} allowDecimals={false} width={32} />
              <Tooltip contentStyle={chartTooltip} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="exit_popup_click" name="Popup clicks" fill={SERIES[0]} radius={[3, 3, 0, 0]} />
              <Bar dataKey="job_lists_view" name="Job lists page views" fill={SERIES[1]} radius={[3, 3, 0, 0]} />
              <Bar dataKey="upgrade_cta_click" name={`"Get started" clicks`} fill={SERIES[2]} radius={[3, 3, 0, 0]} />
              <Bar dataKey="promo_code_copy" name="Promo code copied" fill={SERIES[4] ?? SERIES[1]} radius={[3, 3, 0, 0]} />
              <Bar dataKey="checkout_start" name="Sent to payment" fill={SERIES[3]} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>
    </div>
  )
}
