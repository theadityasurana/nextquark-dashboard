"use client"

import { useMemo, useState } from "react"
import useSWR from "swr"
import type { DateRange } from "react-day-picker"
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { CalendarDays, Wallet } from "lucide-react"
import { dateInIst, istDateString } from "@/lib/ist"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Avatar, EmptyState, Meter, Panel, PanelHeader, Section, Segmented,
  axisTick, chartTooltip, gridStroke, SERIES,
} from "@/components/ui/dashboard"
import { Spotlight } from "@/components/spotlight"
import { nextSort, sortRows, type SortState } from "@/lib/table-sort"
import { SortHeader } from "@/components/sort-header"
import type { PayoutBoard } from "@/lib/payouts"

// ── Types ────────────────────────────────────────────────────────────────────
type Source = "web" | "razorpay" | "play" | "apple"
interface Charge {
  id: string; at: string; userId: string | null; source: Source; plan: string | null
  kind: "new" | "renewal"; amount: number; currency: string; usd: number; estimated: boolean
  grossUSD: number; taxUSD: number; feeUSD: number; discountUSD: number; discountCode: string | null; exact: boolean
  email: string | null; name: string | null
}
interface DodoTotals {
  grossUSD: number; taxUSD: number; feeUSD: number; netUSD: number; discountUSD: number
  paidOutUSD: number; payoutFeesUSD: number; balanceUSD: number; payouts: { at: string; amountUSD: number; status: string }[]
}
interface RazorpayTotals { grossUSD: number; feeUSD: number; netUSD: number; discountUSD: number; refundedUSD: number; payments: number }
interface Ledger { inrPerUsd: number; charges: Charge[]; dodoConnected?: boolean; dodoKeySet?: boolean; dodoError?: string | null; dodo?: DodoTotals | null; razorpay?: RazorpayTotals | null; payouts?: PayoutBoard | null }
export interface RevenueStats {
  paid: number; total: number
  mrrCombinedUSD?: number; mrrWebUSD?: number; mrrAppUSD?: number; webPaying?: number; mrrRazorpayUSD?: number
}

const SOURCES: { id: Source; label: string; color: string }[] = [
  { id: "web", label: "Website · Dodo", color: SERIES[0] },
  { id: "razorpay", label: "Website · Razorpay (India)", color: SERIES[3] },
  { id: "play", label: "Google Play", color: SERIES[1] },
  { id: "apple", label: "App Store", color: SERIES[2] },
]
const SOURCE_BY_ID = Object.fromEntries(SOURCES.map((s) => [s.id, s])) as Record<Source, (typeof SOURCES)[number]>

type Preset = "7d" | "30d" | "90d" | "12m" | "all" | "custom"
type Grain = "day" | "week" | "month"

const usd = (v: number, digits = 2) =>
  `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
const usdShort = (v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `$${Math.round(v)}`)
const fmtMoney = (amount: number, currency: string) =>
  currency === "INR" ? `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
    : new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount)

// ── IST day arithmetic on YYYY-MM-DD strings ────────────────────────────────
const dayMs = 86_400_000
const toUtc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10)
const addDays = (d: string, n: number) => fromUtc(toUtc(d) + n * dayMs)
const daysBetween = (a: string, b: string) => Math.round((toUtc(b) - toUtc(a)) / dayMs)
const weekStart = (d: string) => addDays(d, -((new Date(toUtc(d)).getUTCDay() + 6) % 7)) // Monday
const bucketOf = (d: string, g: Grain) => (g === "day" ? d : g === "week" ? weekStart(d) : d.slice(0, 7))
const localDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

function bucketLabel(b: string, g: Grain) {
  const opts: Intl.DateTimeFormatOptions = g === "month" ? { month: "short", year: "2-digit" } : { month: "short", day: "numeric" }
  return new Date(toUtc(g === "month" ? `${b}-01` : b)).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" })
}

export function RevenueOverview({ stats, netMargin }: { stats?: RevenueStats; netMargin: number }) {
  const { data, isLoading } = useSWR<Ledger>("/api/pricing/ledger", (u: string) => fetch(u).then((r) => r.json()), { revalidateOnFocus: false })
  const charges = useMemo(() => (Array.isArray(data?.charges) ? data!.charges : []), [data])

  const [preset, setPreset] = useState<Preset>("30d")
  const [custom, setCustom] = useState<DateRange | undefined>()
  const [grainChoice, setGrainChoice] = useState<Grain | "auto">("auto")
  const [mode, setMode] = useState<"period" | "cumulative">("period")
  const [showAll, setShowAll] = useState(false)
  const [txnSort, setTxnSort] = useState<SortState>(null)

  const today = dateInIst(new Date())
  const firstDay = charges.length ? dateInIst(charges[0].at) : today

  const [from, to] = useMemo<[string, string]>(() => {
    if (preset === "custom" && custom?.from) return [localDay(custom.from), localDay(custom.to ?? custom.from)]
    const span = { "7d": 7, "30d": 30, "90d": 90, "12m": 365 }[preset as "7d"] as number | undefined
    if (span) return [addDays(today, -(span - 1)), today]
    return [firstDay, today]
  }, [preset, custom, today, firstDay])

  const spanDays = daysBetween(from, to) + 1
  const grain: Grain = grainChoice !== "auto" ? grainChoice : spanDays <= 45 ? "day" : spanDays <= 180 ? "week" : "month"
  const prevFrom = addDays(from, -spanDays), prevTo = addDays(from, -1)

  const withDay = useMemo(() => charges.map((c) => ({ ...c, day: dateInIst(c.at) })), [charges])
  const inRange = withDay.filter((c) => c.day >= from && c.day <= to)
  const inPrev = withDay.filter((c) => c.day >= prevFrom && c.day <= prevTo)

  const sum = (xs: { usd: number }[]) => xs.reduce((a, c) => a + c.usd, 0)
  const sumBy = (xs: Charge[], k: "grossUSD" | "taxUSD" | "feeUSD" | "discountUSD") => xs.reduce((a, c) => a + (c[k] ?? 0), 0)
  const totalAll = sum(charges)
  const grossAll = sumBy(charges, "grossUSD")
    const dodo = data?.dodo ?? null
  const rzp = data?.razorpay ?? null
  const rangeTotal = sum(inRange)
  const prevTotal = sum(inPrev)
  const before = sum(withDay.filter((c) => c.day < from))
  // Change in money received (before deductions) vs the same-length period before.
  const rangeGross = sumBy(inRange, "grossUSD")
  const prevGross = sumBy(inPrev, "grossUSD")
  const change = prevGross > 0 ? ((rangeGross - prevGross) / prevGross) * 100 : null
  const newSubs = inRange.filter((c) => c.kind === "new").length
  const renewals = inRange.length - newSubs
  const hasEstimates = charges.some((c) => c.estimated)

  const series = useMemo(() => {
    const buckets: string[] = []
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const b = bucketOf(d, grain)
      if (buckets[buckets.length - 1] !== b) buckets.push(b)
    }
    const rows = new Map(buckets.map((b) => [b, { bucket: b, label: bucketLabel(b, grain), web: 0, razorpay: 0, play: 0, apple: 0, total: 0, count: 0, cumulative: 0 }]))
    for (const c of inRange) {
      const r = rows.get(bucketOf(c.day, grain))
      if (!r) continue
      r[c.source] += c.usd; r.total += c.usd; r.count++
    }
    let run = before
    return [...rows.values()].map((r) => ({ ...r, cumulative: (run += r.total) }))
  }, [inRange, from, to, grain, before])

  const bySource = SOURCES.map((s) => ({ ...s, value: sum(inRange.filter((c) => c.source === s.id)), n: inRange.filter((c) => c.source === s.id).length }))
  const plans = [...new Set(inRange.map((c) => c.plan ?? "unknown"))]
  const byPlan = plans.map((p) => ({ plan: p, value: sum(inRange.filter((c) => (c.plan ?? "unknown") === p)) })).sort((a, b) => b.value - a.value)

  const mrr = stats?.mrrCombinedUSD ?? 0
  const paid = stats?.paid ?? 0
  const arpu = paid > 0 ? mrr / paid : 0
  // Where the money went in the range: customers paid → tax, each processor's fees, what you keep.
  const rangeCodes = Object.entries(inRangeCodes(inRange)).sort((a, b) => b[1].n - a[1].n)
  const flow = useMemo(() => {
    const NOTES: Record<Source, string> = {
      web: "real tax & fees", razorpay: "real fees, incl. GST", play: "15% store fee", apple: "30% store fee",
    }
    const rows = SOURCES.map((s) => {
      const xs = inRange.filter((c) => c.source === s.id)
      const gross = sumBy(xs, "grossUSD"), tax = sumBy(xs, "taxUSD"), fee = sumBy(xs, "feeUSD")
      return { id: s.id, n: xs.length, gross, tax, fee, net: sum(xs), note: NOTES[s.id] }
    }).filter((r) => r.n > 0)
    const gross = rows.reduce((a, r) => a + r.gross, 0)
    const tax = rows.reduce((a, r) => a + r.tax, 0)
    const fee = rows.reduce((a, r) => a + r.fee, 0)
    const net = rows.reduce((a, r) => a + r.net, 0)
    const storeFee = rows.filter((r) => r.id === "play" || r.id === "apple").reduce((a, r) => a + r.fee, 0)
    const parts = [
      { id: "net", label: "You keep", value: net, color: "var(--chart-1)" },
      { id: "tax", label: "Tax", value: tax, color: "var(--muted-foreground)" },
      { id: "dodo", label: "Dodo fees", value: rows.find((r) => r.id === "web")?.fee ?? 0, color: "var(--chart-3)" },
      { id: "razorpay", label: "Razorpay fees", value: rows.find((r) => r.id === "razorpay")?.fee ?? 0, color: "var(--chart-5)" },
      { id: "store", label: "App store fees", value: storeFee, color: "var(--chart-2)" },
    ].filter((p) => p.value > 0 || p.id === "net")
    return { rows, parts, gross, tax, fee, net, discount: sumBy(inRange, "discountUSD") }
  }, [inRange]) // eslint-disable-line react-hooks/exhaustive-deps

  const rangeLabel = preset === "all" ? "All time" : preset === "custom" ? `${bucketLabel(from, "day")} – ${bucketLabel(to, "day")}` : `Last ${preset.replace("m", " months").replace("d", " days")}`

  const txns = sortRows([...inRange].reverse(), txnSort, (c, key) => {
    if (key === "customer") return (c.name || c.email || "").toLowerCase()
    if (key === "date") return c.at
    if (key === "source") return c.source
    if (key === "plan") return c.plan ?? ""
    if (key === "type") return c.kind
    if (key === "paid") return c.grossUSD
    if (key === "discount") return c.discountUSD
    if (key === "fees") return c.taxUSD + c.feeUSD
    if (key === "net") return c.usd
    return ""
  })
  const shownTxns = showAll ? txns : txns.slice(0, 12)
  const payouts = data?.payouts

  return (
    <>
      {/* Filters: one row, above everything they control */}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={preset === "custom" ? ("custom" as Preset) : preset} onChange={(v) => { setPreset(v); setShowAll(false) }}
          options={[{ value: "7d", label: "7D" }, { value: "30d", label: "30D" }, { value: "90d", label: "90D" }, { value: "12m", label: "12M" }, { value: "all", label: "All" }]} />
        <Popover>
          <PopoverTrigger asChild>
            <button className={`inline-flex h-8 items-center gap-2 rounded-[9px] border border-border px-3 text-[13px] font-medium transition-colors hover:bg-muted ${preset === "custom" ? "bg-muted" : ""}`}>
              <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />
              {preset === "custom" ? rangeLabel : "Custom range"}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar mode="range" numberOfMonths={2} selected={custom} defaultMonth={custom?.from ?? new Date(toUtc(addDays(today, -30)))}
              disabled={{ after: new Date() }}
              onSelect={(r) => { setCustom(r); if (r?.from) { setPreset("custom"); setShowAll(false) } }} />
          </PopoverContent>
        </Popover>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Group by</span>
          <Segmented value={grainChoice} onChange={setGrainChoice}
            options={[{ value: "auto", label: "Auto" }, { value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }]} />
        </div>
      </div>

      {payouts && (
        <Panel className="px-5 py-5">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[13px] text-muted-foreground">Payouts across processors</p>
              <p className="mt-1 text-[12.5px] text-muted-foreground">Received is money already paid out to you. Still to withdraw is sitting with the processor or store.</p>
            </div>
            <div className="flex flex-wrap gap-4 text-right">
              <div>
                <p className="text-[11px] text-muted-foreground">Received</p>
                <p className="num text-[22px] font-semibold">{usd(payouts.receivedUSD, 0)}</p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">Still to withdraw</p>
                <p className="num text-[22px] font-semibold">{usd(payouts.pendingUSD, 0)}</p>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {payouts.sources.map((s) => (
              <Spotlight key={s.id} className="rounded-xl bg-muted/40 px-4 py-3">
                <p className="text-[12px] font-medium">{s.label}</p>
                <p className="num mt-1 text-[18px] font-semibold">{usd(s.pendingUSD, 0)} <span className="text-[12px] font-normal text-muted-foreground">still to withdraw</span></p>
                <p className="mt-1 text-[12px] text-muted-foreground">Received {usd(s.receivedUSD, 0)} · collected {usd(s.collectedUSD, 0)}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">{s.note}</p>
              </Spotlight>
            ))}
          </div>
          {data?.dodo?.payouts?.length ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="py-2 font-medium">Dodo payout</th>
                    <th className="py-2 font-medium">Status</th>
                    <th className="py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {data.dodo.payouts.slice(0, 8).map((p) => (
                    <tr key={`${p.at}-${p.amountUSD}`} className="border-b border-border/60">
                      <td className="py-2 tabular-nums">{istDateString(p.at, { month: "short", day: "numeric", year: "numeric" }, "en-US")}</td>
                      <td className="py-2 capitalize">{p.status}</td>
                      <td className="num py-2 text-right">{usd(p.amountUSD)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Panel>
      )}

      <Panel className="px-5 py-6 sm:px-7 sm:py-7">
        {/* Headline: money received first, then recurring revenue. Everything else is a supporting line. */}
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-3 sm:gap-6">
          <Spotlight className="flex min-w-0 flex-col gap-2 rounded-xl p-1">
            <span className="text-[13px] text-muted-foreground">Total received · {rangeLabel}</span>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="num text-[44px] font-semibold leading-none tracking-[-0.03em] sm:text-[52px]">{isLoading ? "—" : usd(flow.gross)}</span>
              {change !== null && (
                <span className={`num rounded-full px-2 py-0.5 text-[12px] font-medium ${change >= 0 ? "bg-success/12 text-success" : "bg-destructive/12 text-destructive"}`}>
                  {change >= 0 ? "+" : ""}{change.toFixed(0)}%
                </span>
              )}
            </div>
            <span className="text-[12.5px] text-muted-foreground">
              Before tax and fees · {inRange.length} payments · you keep <span className="num font-medium text-foreground">{usd(rangeTotal)}</span>
            </span>
          </Spotlight>
          <Hero label="Monthly recurring revenue" value={isLoading && !stats ? "—" : usd(mrr, 0)}
            line={<>Website {usd(stats?.mrrWebUSD ?? 0, 0)}{(stats?.mrrRazorpayUSD ?? 0) > 0 && <> (Razorpay {usd(stats?.mrrRazorpayUSD ?? 0, 0)})</>} · App {usd(stats?.mrrAppUSD ?? 0, 0)}</>} />
          <Hero label="Annual run rate" value={isLoading && !stats ? "—" : usd(mrr * 12, 0)}
            line={<>MRR × 12 · ARPU {usd(arpu)} / mo · {paid.toLocaleString()} paying ({stats?.webPaying ?? 0} on website)</>} />
        </div>
        <p className="mt-4 text-[12.5px] text-muted-foreground">
          All time: <span className="num font-medium text-foreground">{usd(grossAll)}</span> received, {usd(totalAll)} kept after tax and fees · {charges.length} payments since {bucketLabel(firstDay, "day")}
          {change !== null && <> · {rangeLabel} vs {usd(prevGross)} received in the {spanDays} days before</>}
        </p>

        {/* Where the money went, for the selected range: every deduction, by processor. */}
        <div className="mt-8 border-t border-border/60 pt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[15px] font-semibold">Where the money went <span className="font-normal text-muted-foreground">· {rangeLabel}</span></h3>
            <span className="text-[13px] text-muted-foreground">Total received <span className="num font-medium text-foreground">{usd(flow.gross)}</span></span>
          </div>
          {flow.gross > 0 ? (
            <>
              <div className="mt-3 flex h-3 w-full gap-[2px] overflow-hidden rounded-full" role="img"
                aria-label={flow.parts.map((s) => `${s.label} ${usd(s.value)}`).join(", ")}>
                {flow.parts.filter((s) => s.value > 0).map((s) => (
                  <div key={s.id} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(s.value / flow.gross) * 100}%`, background: s.color, minWidth: 3 }}
                    title={`${s.label}: ${usd(s.value)} (${((s.value / flow.gross) * 100).toFixed(1)}%)`} />
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[12.5px]">
                {flow.parts.map((s) => (
                  <span key={s.id} className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-[3px]" style={{ background: s.color }} />
                    <span className="text-muted-foreground">{s.label}</span>
                    <span className="num font-medium">{usd(s.value)}</span>
                    <span className="num text-muted-foreground">{((s.value / flow.gross) * 100).toFixed(1)}%</span>
                  </span>
                ))}
              </div>

              <div className="mt-5 overflow-x-auto">
                <table className="w-full min-w-[560px] text-[13px]">
                  <thead>
                    <tr className="text-left text-[11.5px] uppercase tracking-wide text-muted-foreground">
                      <th className="pb-2 font-medium">Processor</th>
                      <th className="pb-2 text-right font-medium">Payments</th>
                      <th className="pb-2 text-right font-medium">Received</th>
                      <th className="pb-2 text-right font-medium">Tax</th>
                      <th className="pb-2 text-right font-medium">Fees</th>
                      <th className="pb-2 text-right font-medium">You keep</th>
                    </tr>
                  </thead>
                  <tbody className="num">
                    {flow.rows.map((r) => (
                      <tr key={r.id} className="border-t border-border/50">
                        <td className="py-2 font-sans">
                          <span className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: SOURCE_BY_ID[r.id].color }} />{SOURCE_BY_ID[r.id].label}</span>
                          <span className="ml-4 text-[11.5px] text-muted-foreground">{r.note}</span>
                        </td>
                        <td className="py-2 text-right">{r.n}</td>
                        <td className="py-2 text-right">{usd(r.gross)}</td>
                        <td className="py-2 text-right text-muted-foreground">{r.tax > 0 ? `−${usd(r.tax)}` : "—"}</td>
                        <td className="py-2 text-right text-muted-foreground">{r.fee > 0 ? `−${usd(r.fee)}` : "—"}<span className="ml-1 text-[11px]">{r.gross > 0 && r.fee > 0 ? `${((r.fee / r.gross) * 100).toFixed(1)}%` : ""}</span></td>
                        <td className="py-2 text-right font-medium">{usd(r.net)}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-border font-medium">
                      <td className="py-2 font-sans">Total</td>
                      <td className="py-2 text-right">{flow.rows.reduce((a, r) => a + r.n, 0)}</td>
                      <td className="py-2 text-right">{usd(flow.gross)}</td>
                      <td className="py-2 text-right">{flow.tax > 0 ? `−${usd(flow.tax)}` : "—"}</td>
                      <td className="py-2 text-right">{flow.fee > 0 ? `−${usd(flow.fee)}` : "—"}</td>
                      <td className="py-2 text-right">{usd(flow.net)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </>
          ) : <p className="mt-3 text-[13px] text-muted-foreground">No payments in this range.</p>}

          <ul className="mt-4 space-y-1 text-[12.5px] text-muted-foreground">
            <li>
              Discounts given <span className="num font-medium text-foreground">{usd(flow.discount)}</span> — already off the price, so not in &ldquo;total received&rdquo;
              {rangeCodes.length > 0 && <> · {rangeCodes.slice(0, 4).map(([c, v]) => `${c} ×${v.n}`).join(" · ")}</>}
            </li>
            {dodo && (
              <li>
                Dodo payouts (all time): <span className="num font-medium text-foreground">{usd(dodo.paidOutUSD, 0)}</span> paid out to you · <span className="num font-medium text-foreground">{usd(dodo.balanceUSD, 0)}</span> still in your Dodo balance · {dodo.payouts.length} payout{dodo.payouts.length === 1 ? "" : "s"}, {usd(dodo.payoutFeesUSD, 0)} payout fees
              </li>
            )}
            {rzp && rzp.payments > 0 && (
              <li>Razorpay (all time): {rzp.payments} payment{rzp.payments === 1 ? "" : "s"}, {usd(rzp.grossUSD)} paid, −{usd(rzp.feeUSD)} fees (incl. GST on the fee){rzp.refundedUSD > 0 ? `, −${usd(rzp.refundedUSD)} refunded` : ""} · settled to your bank by Razorpay</li>
            )}
            <li>Store fees: Google Play 15% and App Store 30% are applied as standard rates; Dodo and Razorpay fees are the real amounts per payment.</li>
          </ul>
          {!isLoading && data && !data.dodoConnected && (
            <p className="mt-3 rounded-lg bg-warning/8 px-3 py-2 text-[12.5px]">
              <span className="font-medium">Dodo amounts are approximate.</span>{" "}
              <span className="text-muted-foreground">
                {data.dodoKeySet
                  ? <>Dodo didn&apos;t answer{data.dodoError ? ` (${data.dodoError})` : ""}, so they come from webhooks, before discounts, tax and fees. Refresh in a minute.</>
                  : <>They come from webhooks, before discounts, tax and fees. Add <code className="rounded bg-muted px-1">DODO_PAYMENTS_API_KEY</code> to this dashboard&apos;s Vercel env for exact amounts.</>}
              </span>
            </p>
          )}
        </div>

        {/* Supporting numbers, one quiet row. */}
        <div className="mt-6 grid grid-cols-2 gap-y-4 border-t border-border/60 pt-5 sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-border/60">
          <Fact label="Paying subscribers" value={paid.toLocaleString()} hint={`${stats?.webPaying ?? 0} on website`} />
          <Fact label="New subscriptions" value={newSubs.toLocaleString()} hint={rangeLabel} />
          <Fact label="Renewals" value={renewals.toLocaleString()} hint={rangeLabel} />
          <Fact label="Avg net payment" value={usd(inRange.length ? rangeTotal / inRange.length : 0)} hint={`${inRange.length} payments`} />
          <Fact label="Net margin (est.)" value={usd(netMargin)} tone={netMargin >= 0 ? "good" : "bad"} hint="MRR − store & payment fees − infra − runs" />
        </div>
      </Panel>
      <Panel>
        <PanelHeader
          title={mode === "period" ? "Revenue received (net)" : "Cumulative revenue"}
          description={mode === "period" ? `What you keep per ${grain}, by source · USD · IST days` : "Running total of what you've received · USD"}
          actions={<Segmented value={mode} onChange={setMode} options={[{ value: "period", label: "Per period" }, { value: "cumulative", label: "Cumulative" }]} />}
        />
        {mode === "period" && (
          <div className="flex flex-wrap gap-4 px-5 pt-4 text-xs text-muted-foreground">
            {SOURCES.map((s) => (
              <span key={s.id} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />{s.label}</span>
            ))}
          </div>
        )}
        <div className="h-72 px-3 pb-3 pt-4">
          {isLoading ? <div className="h-full w-full rounded-lg bg-muted/50 shimmer" /> : (
            <ResponsiveContainer width="100%" height="100%">
              {mode === "period" ? (
                <BarChart data={series} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={gridStroke} vertical={false} />
                  <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} tickMargin={8} minTickGap={16} />
                  <YAxis tick={axisTick} axisLine={false} tickLine={false} width={52} tickFormatter={usdShort} />
                  <Tooltip contentStyle={chartTooltip} cursor={{ fill: "color-mix(in oklch, var(--foreground) 4%, transparent)" }}
                    content={({ active, payload, label }) => {
                      if (!active || !payload?.length) return null
                      const r = payload[0].payload as (typeof series)[number]
                      return (
                        <div style={chartTooltip} className="min-w-[180px] px-3 py-2 text-xs">
                          <p className="mb-1.5 font-semibold">{label}</p>
                          {SOURCES.map((s) => r[s.id] > 0 && (
                            <p key={s.id} className="flex items-center justify-between gap-4">
                              <span className="flex items-center gap-1.5 text-muted-foreground"><span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />{s.label}</span>
                              <span className="num">{usd(r[s.id])}</span>
                            </p>
                          ))}
                          <p className="mt-1.5 flex justify-between border-t border-border pt-1.5 font-semibold"><span>Total · {r.count} payments</span><span className="num">{usd(r.total)}</span></p>
                        </div>
                      )
                    }} />
                  {SOURCES.map((s, i) => (
                    <Bar key={s.id} dataKey={s.id} stackId="rev" fill={s.color} maxBarSize={44} stroke="var(--card)" strokeWidth={1}
                      radius={i === SOURCES.length - 1 ? [4, 4, 0, 0] : 0} />
                  ))}
                </BarChart>
              ) : (
                <AreaChart data={series} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="revCum" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={SERIES[0]} stopOpacity={0.25} />
                      <stop offset="100%" stopColor={SERIES[0]} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={gridStroke} vertical={false} />
                  <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} tickMargin={8} minTickGap={16} />
                  <YAxis tick={axisTick} axisLine={false} tickLine={false} width={52} tickFormatter={usdShort} />
                  <Tooltip contentStyle={chartTooltip} formatter={(v: number) => [usd(v), "Collected to date"]} />
                  <Area type="monotone" dataKey="cumulative" stroke={SERIES[0]} strokeWidth={2} fill="url(#revCum)" />
                </AreaChart>
              )}
            </ResponsiveContainer>
          )}
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="By source" description={`${rangeLabel} · USD`} />
          <div className="flex flex-col gap-4 px-5 py-5">
            {bySource.map((s) => (
              <div key={s.id} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-muted-foreground"><span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />{s.label}</span>
                  <span className="num font-medium">{usd(s.value)} <span className="font-normal text-muted-foreground">· {s.n} · {rangeTotal > 0 ? ((s.value / rangeTotal) * 100).toFixed(0) : 0}%</span></span>
                </div>
                <Meter value={s.value} max={Math.max(1, rangeTotal)} />
              </div>
            ))}
          </div>
        </Panel>
        <Panel>
          <PanelHeader title="By plan" description={`${rangeLabel} · USD`} />
          <div className="flex flex-col gap-4 px-5 py-5">
            {byPlan.length === 0 && <p className="text-xs text-muted-foreground">No payments in this range</p>}
            {byPlan.map((p) => (
              <div key={p.plan} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="capitalize text-muted-foreground">{p.plan}</span>
                  <span className="num font-medium">{usd(p.value)} <span className="font-normal text-muted-foreground">· {rangeTotal > 0 ? ((p.value / rangeTotal) * 100).toFixed(0) : 0}%</span></span>
                </div>
                <Meter value={p.value} max={Math.max(1, rangeTotal)} />
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Section title="Transactions" description={`Every payment in ${rangeLabel.toLowerCase()}, newest first · times in IST`}>
        <Panel>
          <div className="max-h-[560px] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-card">
                <tr className="border-b border-border">
                  <th className="px-5 py-2.5 text-left"><SortHeader label="Customer" column="customer" sort={txnSort} onSort={(k) => setTxnSort(nextSort(txnSort, k))} /></th>
                  <th className="px-4 py-2.5 text-left"><SortHeader label="Date" column="date" sort={txnSort} onSort={(k) => setTxnSort(nextSort(txnSort, k))} /></th>
                  <th className="hidden px-4 py-2.5 text-left sm:table-cell"><SortHeader label="Source" column="source" sort={txnSort} onSort={(k) => setTxnSort(nextSort(txnSort, k))} /></th>
                  <th className="hidden px-4 py-2.5 text-left md:table-cell"><SortHeader label="Plan" column="plan" sort={txnSort} onSort={(k) => setTxnSort(nextSort(txnSort, k))} /></th>
                  <th className="hidden px-4 py-2.5 text-left md:table-cell"><SortHeader label="Type" column="type" sort={txnSort} onSort={(k) => setTxnSort(nextSort(txnSort, k))} /></th>
                  <th className="hidden px-4 py-2.5 text-right lg:table-cell"><SortHeader label="Paid" column="paid" sort={txnSort} onSort={(k) => setTxnSort(nextSort(txnSort, k))} align="right" /></th>
                  <th className="hidden px-4 py-2.5 text-left lg:table-cell"><SortHeader label="Discount" column="discount" sort={txnSort} onSort={(k) => setTxnSort(nextSort(txnSort, k))} /></th>
                  <th className="hidden px-4 py-2.5 text-right sm:table-cell"><SortHeader label="Tax + fees" column="fees" sort={txnSort} onSort={(k) => setTxnSort(nextSort(txnSort, k))} align="right" /></th>
                  <th className="px-5 py-2.5 text-right"><SortHeader label="You get" column="net" sort={txnSort} onSort={(k) => setTxnSort(nextSort(txnSort, k))} align="right" /></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shownTxns.map((c) => (
                  <tr key={c.id} className="transition-colors hover:bg-muted/40">
                    <td className="px-5 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={c.name || c.email} />
                        <div className="min-w-0">
                          <p className="max-w-[200px] truncate text-[13px] font-medium">{c.name || "—"}</p>
                          <p className="max-w-[200px] truncate text-[11px] text-muted-foreground">{c.email ?? "—"}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-xs tabular-nums text-muted-foreground">{istDateString(c.at, { month: "short", day: "numeric", year: "numeric" }, "en-US")}</td>
                    <td className="hidden px-4 py-2.5 text-xs sm:table-cell">
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: SOURCE_BY_ID[c.source].color }} />{SOURCE_BY_ID[c.source].label}</span>
                    </td>
                    <td className="hidden px-4 py-2.5 text-xs capitalize text-muted-foreground md:table-cell">{c.plan ?? "—"}</td>
                    <td className="hidden px-4 py-2.5 md:table-cell">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${c.kind === "new" ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"}`}>{c.kind === "new" ? "New" : "Renewal"}</span>
                      {c.estimated && <span className="ml-1 rounded-full bg-warning/10 px-2 py-0.5 text-[10px] font-medium text-warning">Est.</span>}
                    </td>
                    <td className="num hidden px-4 py-2.5 text-right text-xs text-muted-foreground lg:table-cell">{fmtMoney(c.amount, c.currency)}</td>
                    <td className="hidden px-4 py-2.5 text-xs lg:table-cell">
                      {c.discountCode ? <span className="rounded-full bg-warning/10 px-2 py-0.5 text-[10px] font-medium text-warning">{c.discountCode}{c.discountUSD > 0 ? ` −${usd(c.discountUSD)}` : ""}</span> : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="num hidden px-4 py-2.5 text-right text-xs text-muted-foreground sm:table-cell">{c.taxUSD + c.feeUSD > 0 ? `−${usd(c.taxUSD + c.feeUSD)}` : "—"}{!c.exact && c.feeUSD > 0 ? "*" : ""}</td>
                    <td className="num px-5 py-2.5 text-right text-[13px] font-medium">{usd(c.usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!isLoading && txns.length === 0 && <EmptyState icon={Wallet} title="No payments in this range" />}
          </div>
          {txns.length > 12 && (
            <button onClick={() => setShowAll((v) => !v)} className="w-full border-t border-border py-2.5 text-xs font-medium text-muted-foreground hover:bg-muted/40">
              {showAll ? "Show fewer" : `Show all ${txns.length} payments`}
            </button>
          )}
        </Panel>
        <p className="text-[11px] text-muted-foreground">
          {data?.dodoConnected ? "Website amounts are exact, from Dodo's ledger (paid, discount, tax, fee, net). " : "Website amounts are webhook prices before discounts, tax and fees. "}
          App amounts come from completed purchases; Google Play keeps 15% (* estimated). Non-USD app prices convert at ₹{data?.inrPerUsd ?? 88} = $1.
          {hasEstimates && " Google Play renewals have no payment record and are estimated at list price."}
        </p>
      </Section>
    </>
  )
}

function inRangeCodes(charges: Charge[]) {
  const out: Record<string, { n: number; usd: number }> = {}
  for (const c of charges) if (c.discountCode) { out[c.discountCode] ??= { n: 0, usd: 0 }; out[c.discountCode].n++; out[c.discountCode].usd += c.discountUSD }
  return out
}

/** A headline number: small label, very large value, one quiet supporting line. */
function Hero({ label, value, line }: { label: string; value: React.ReactNode; line: React.ReactNode }) {
  return (
    <Spotlight className="flex min-w-0 flex-col gap-2 rounded-xl p-1">
      <span className="text-[13px] text-muted-foreground">{label}</span>
      <span className="num text-[44px] font-semibold leading-none tracking-[-0.03em] sm:text-[52px]">{value}</span>
      <span className="text-[12.5px] text-muted-foreground">{line}</span>
    </Spotlight>
  )
}

/** A supporting number in the quiet row under the headline. */
function Fact({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: "good" | "bad" }) {
  return (
    <Spotlight className="flex flex-col gap-1 lg:px-5 lg:first:pl-0">
      <span className="text-[12px] text-muted-foreground">{label}</span>
      <span className={`num text-[20px] font-semibold leading-tight ${tone === "good" ? "text-success" : tone === "bad" ? "text-destructive" : ""}`}>{value}</span>
      {hint && <span className="text-[11.5px] text-muted-foreground">{hint}</span>}
    </Spotlight>
  )
}
