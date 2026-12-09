"use client"

import { useMemo, useState } from "react"
import useSWR from "swr"
import type { DateRange } from "react-day-picker"
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { CalendarDays, DollarSign, Repeat, TrendingUp, Wallet } from "lucide-react"
import { dateInIst, istDateString } from "@/lib/ist"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Avatar, EmptyState, KpiGrid, Meter, MiniStat, Panel, PanelHeader, Section, Segmented, StatCard,
  axisTick, chartTooltip, gridStroke, SERIES,
} from "@/components/ui/dashboard"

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
interface Ledger { inrPerUsd: number; charges: Charge[]; dodoConnected?: boolean; dodoKeySet?: boolean; dodoError?: string | null; dodo?: DodoTotals | null; razorpay?: RazorpayTotals | null }
export interface RevenueStats {
  paid: number; total: number
  mrrCombinedUSD?: number; mrrWebUSD?: number; mrrAppUSD?: number; webPaying?: number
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
  const deductionsAll = sumBy(charges, "taxUSD") + sumBy(charges, "feeUSD")
    const dodo = data?.dodo ?? null
  const rzp = data?.razorpay ?? null
  const codes = Object.entries(inRangeCodes(charges)).sort((a, b) => b[1].n - a[1].n)
  const rangeTotal = sum(inRange)
  const prevTotal = sum(inPrev)
  const before = sum(withDay.filter((c) => c.day < from))
  const change = prevTotal > 0 ? ((rangeTotal - prevTotal) / prevTotal) * 100 : null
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
  const rangeLabel = preset === "all" ? "All time" : preset === "custom" ? `${bucketLabel(from, "day")} – ${bucketLabel(to, "day")}` : `Last ${preset.replace("m", " months").replace("d", " days")}`

  const txns = [...inRange].reverse()
  const shownTxns = showAll ? txns : txns.slice(0, 12)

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

      <KpiGrid>
        <StatCard label="Total received (net)" value={isLoading ? "—" : usd(totalAll)} icon={Wallet}
          footnote={`Customers paid ${usd(grossAll)} · −${usd(deductionsAll)} tax & fees · ${charges.length} payments since ${bucketLabel(firstDay, "day")}`} />
        <StatCard label={`Received · ${rangeLabel}`} value={isLoading ? "—" : usd(rangeTotal)} icon={DollarSign}
          delta={change === null ? undefined : `${change >= 0 ? "+" : ""}${change.toFixed(0)}%`} deltaTone={change === null ? "neutral" : change >= 0 ? "positive" : "negative"}
          footnote={`vs ${usd(prevTotal)} the ${spanDays} days before`} />
        <StatCard label="Combined MRR" value={usd(mrr)} icon={Repeat}
          footnote={`Website ${usd(stats?.mrrWebUSD ?? 0, 0)} · App ${usd(stats?.mrrAppUSD ?? 0, 0)} · USD`} />
        <StatCard label="Combined ARR" value={usd(mrr * 12, 0)} icon={TrendingUp}
          footnote={`MRR × 12 · ARPU ${usd(arpu)} / mo`} />
      </KpiGrid>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <MiniStat label="Paying subscribers" value={paid.toLocaleString()} hint={`${stats?.webPaying ?? 0} on website`} />
        <MiniStat label="New subscriptions" value={newSubs.toLocaleString()} hint={rangeLabel} />
        <MiniStat label="Renewals" value={renewals.toLocaleString()} hint={rangeLabel} />
        <MiniStat label="Avg net payment" value={usd(inRange.length ? rangeTotal / inRange.length : 0)} hint={`${inRange.length} payments`} />
        <MiniStat label="Net margin (est.)" value={usd(netMargin)} dot={netMargin >= 0 ? "bg-success" : "bg-destructive"} hint="MRR after fees, infra, runs" />
      </div>

      {!isLoading && data && !data.dodoConnected && (
        <div className="rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 text-[13px]">
          <span className="font-medium">Website amounts are approximate.</span>{" "}
          <span className="text-muted-foreground">
            {data.dodoKeySet
              ? <>Dodo didn&apos;t answer{data.dodoError ? ` (${data.dodoError})` : ""}, so these come from webhooks, before discounts, tax and Dodo fees. Refresh in a minute.</>
              : <>They come from webhooks, before discounts, tax and Dodo fees. Add <code className="rounded bg-muted px-1">DODO_PAYMENTS_API_KEY</code> to this dashboard&apos;s Vercel env to show exactly what you receive.</>}
          </span>
        </div>
      )}

      {dodo && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
          <MiniStat label="Dodo · customers paid" value={usd(dodo.grossUSD)} hint="incl. tax, after discounts" />
          <MiniStat label="Discounts given" value={usd(dodo.discountUSD)} dot="bg-warning" hint={codes.length ? codes.slice(0, 3).map(([c, v]) => `${c}×${v.n}`).join(" · ") : "no codes used"} />
          <MiniStat label="Tax (Dodo collects)" value={usd(dodo.taxUSD)} dot="bg-destructive" hint="remitted by Dodo" />
          <MiniStat label="Dodo fees" value={usd(dodo.feeUSD)} dot="bg-destructive" hint={`${dodo.grossUSD > 0 ? ((dodo.feeUSD / dodo.grossUSD) * 100).toFixed(1) : 0}% of paid`} />
          <MiniStat label="You receive (net)" value={usd(dodo.netUSD)} dot="bg-success" hint="paid − tax − fees" />
          <MiniStat label="Paid out · in balance" value={`${usd(dodo.paidOutUSD, 0)} · ${usd(dodo.balanceUSD, 0)}`} hint={`${dodo.payouts.length} payout${dodo.payouts.length === 1 ? "" : "s"} · $${dodo.payoutFeesUSD.toFixed(0)} payout fees`} />
        </div>
      )}

      {rzp && rzp.payments > 0 && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <MiniStat label="Razorpay · customers paid" value={usd(rzp.grossUSD)} hint={`${rzp.payments} payment${rzp.payments === 1 ? "" : "s"} · India · after refunds`} />
          <MiniStat label="Discounts given" value={usd(rzp.discountUSD)} dot="bg-warning" hint="partner codes" />
          <MiniStat label="Razorpay fees" value={usd(rzp.feeUSD)} dot="bg-destructive" hint={`${rzp.grossUSD > 0 ? ((rzp.feeUSD / rzp.grossUSD) * 100).toFixed(1) : 0}% of paid · incl. GST on fee`} />
          <MiniStat label="Refunded" value={usd(rzp.refundedUSD)} dot="bg-destructive" />
          <MiniStat label="You receive (net)" value={usd(rzp.netUSD)} dot="bg-success" hint="paid − fees" />
        </div>
      )}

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
                  <th className="eyebrow px-5 py-2.5 text-left">Customer</th>
                  <th className="eyebrow px-4 py-2.5 text-left">Date</th>
                  <th className="eyebrow hidden px-4 py-2.5 text-left sm:table-cell">Source</th>
                  <th className="eyebrow hidden px-4 py-2.5 text-left md:table-cell">Plan</th>
                  <th className="eyebrow hidden px-4 py-2.5 text-left md:table-cell">Type</th>
                  <th className="eyebrow hidden px-4 py-2.5 text-right lg:table-cell">Paid</th>
                  <th className="eyebrow hidden px-4 py-2.5 text-left lg:table-cell">Discount</th>
                  <th className="eyebrow hidden px-4 py-2.5 text-right sm:table-cell">Tax + fees</th>
                  <th className="eyebrow px-5 py-2.5 text-right">You get</th>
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
