// Money actually collected, in one USD ledger, from the three places charges land:
//
//  • Website (Dodo)   — web_billing_events: every `subscription.renewed` webhook is one
//                       charge (Dodo also sends one for the first payment). Amount is
//                       recurring_pre_tax_amount in minor units, in the buyer's currency
//                       (Dodo localizes prices, so it is often below list price).
//  • App              — payment_history rows with status = completed. The app writes one
//                       per purchase (Google Play or Razorpay; the store is read from the
//                       profile). The currency column says USD but IN rows hold rupees.
//  • Play renewals    — Play renewals write no row, so a billing period with no recorded
//                       payment is ESTIMATED from start date, period and list price.
//
// Non-USD amounts convert at the fixed reference rates below: good enough for a
// dashboard total, not for accounting. Update them now and then.

import { PLAN_BY_ID, planOf, periodOf, regionOf, type PlanId } from "@/lib/plans"

export const USD_PER: Record<string, number> = {
  USD: 1, INR: 1 / 88, GBP: 1.33, EUR: 1.16, CAD: 0.72, AUD: 0.66, SGD: 0.77, AED: 0.272,
}
export const INR_PER_USD = 88

export function toUSD(amount: number, currency: string): number {
  return amount * (USD_PER[currency.toUpperCase()] ?? 1)
}

export type ChargeSource = "web" | "razorpay" | "play"

export interface Charge {
  id: string
  at: string                 // ISO timestamp
  userId: string | null
  source: ChargeSource
  plan: PlanId | null
  kind: "new" | "renewal"
  amount: number             // original currency, major units
  currency: string
  usd: number
  estimated: boolean
}

type Db = { from: (t: string) => any }

async function pageAll<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < 100_000; from += 1000) {
    const { data, error } = await q(from, from + 999)
    if (error) throw error
    if (!data?.length) break
    out.push(...data)
    if (data.length < 1000) break
  }
  return out
}

/** Monthly value of a Dodo recurring amount, given its billing interval. */
export function monthlyFromInterval(amount: number, count: number, interval: string): number {
  const n = Math.max(1, count || 1)
  switch ((interval || "").toLowerCase()) {
    case "day": return (amount * 30.44) / n
    case "week": return (amount * 4.345) / n
    case "year": return amount / (12 * n)
    default: return amount / n // Month
  }
}

export interface DodoSub {
  subscriptionId: string
  userId: string | null
  monthlyUSD: number
  lastAmountUSD: number
}

export async function loadDodo(db: Db): Promise<{ charges: Charge[]; subs: Map<string, DodoSub> }> {
  const [events, webSubs] = await Promise.all([
    pageAll<{ webhook_id: string; event_type: string; user_id: string | null; received_at: string; payload: any }>((a, b) =>
      db.from("web_billing_events").select("webhook_id, event_type, user_id, received_at, payload").order("received_at").range(a, b)),
    pageAll<{ user_id: string; plan: string | null; dodo_subscription_id: string | null }>((a, b) =>
      db.from("web_subscriptions").select("user_id, plan, dodo_subscription_id").range(a, b)),
  ])
  const planByUser = new Map(webSubs.map((w) => [w.user_id, w.plan]))
  const charges: Charge[] = []
  const subs = new Map<string, DodoSub>()
  const seen = new Set<string>()
  for (const e of events) {
    const d = e.payload?.data ?? {}
    const subId: string = d.subscription_id ?? ""
    const cents = Number(d.recurring_pre_tax_amount)
    if (!subId || !Number.isFinite(cents)) continue
    const currency = String(d.currency || "USD").toUpperCase()
    const amount = cents / 100
    const usd = toUSD(amount, currency)
    subs.set(subId, {
      subscriptionId: subId,
      userId: e.user_id,
      lastAmountUSD: usd,
      monthlyUSD: monthlyFromInterval(usd, Number(d.payment_frequency_count), String(d.payment_frequency_interval)),
    })
    if (e.event_type !== "subscription.renewed") continue
    const isTrial = String(d.payment_frequency_interval).toLowerCase() === "day"
    const rawPlan = isTrial ? "trial" : planOf({ subscription_plan: planByUser.get(e.user_id ?? "") ?? null, subscription_type: "premium" })
    charges.push({
      id: e.webhook_id,
      at: e.received_at,
      userId: e.user_id,
      source: "web",
      plan: (rawPlan as PlanId) ?? null,
      kind: seen.has(subId) ? "renewal" : "new",
      amount, currency, usd,
      estimated: false,
    })
    seen.add(subId)
  }
  return { charges, subs }
}

export async function loadAppPayments(db: Db, playUsers: Set<string>): Promise<Charge[]> {
  const rows = await pageAll<any>((a, b) =>
    db.from("payment_history")
      .select("id, user_id, amount, pricing_region, subscription_plan, created_at")
      .eq("status", "completed").order("created_at").range(a, b))
  const seen = new Set<string>()
  return rows.map((r) => {
    const currency = r.pricing_region === "IN" ? "INR" : "USD"
    const amount = Number(r.amount) || 0
    const c: Charge = {
      id: `app_${r.id}`,
      at: r.created_at,
      userId: r.user_id,
      source: playUsers.has(r.user_id) ? "play" : "razorpay",
      plan: planOf({ subscription_plan: r.subscription_plan, subscription_type: "premium" }),
      kind: seen.has(r.user_id) ? "renewal" : "new",
      amount, currency, usd: toUSD(amount, currency),
      estimated: false,
    }
    seen.add(r.user_id)
    return c
  })
}

export async function loadPlayProfiles(db: Db): Promise<any[]> {
  return pageAll<any>((a, b) =>
    db.from("profiles")
      .select("id, subscription_type, subscription_plan, subscription_status, subscription_start_date, subscription_end_date, billing_period, pricing_region")
      .not("google_play_purchase_token", "is", null).range(a, b))
}

const MATCH_WINDOW_MS = 5 * 24 * 60 * 60 * 1000

/**
 * Play renewals write no payment row: estimate one charge per billing period from
 * the start date until access ended, skipping any period a recorded payment covers.
 */
export function playEstimates(rows: any[], recorded: Charge[], now = new Date()): Charge[] {
  const byUser = new Map<string, number[]>()
  for (const c of recorded) if (c.userId) byUser.set(c.userId, [...(byUser.get(c.userId) ?? []), new Date(c.at).getTime()])
  const out: Charge[] = []
  for (const r of rows) {
    const plan = planOf(r)
    if (!plan || !r.subscription_start_date) continue
    const region = regionOf(r)
    const period = periodOf(r)
    const price = PLAN_BY_ID[plan][region][period]
    const currency = region === "IN" ? "INR" : "USD"
    const stepMonths = period === "quarterly" ? 3 : 1
    const end = r.subscription_end_date ? Math.min(new Date(r.subscription_end_date).getTime(), now.getTime()) : now.getTime()
    const start = new Date(r.subscription_start_date)
    for (let i = 0; i < 120; i++) {
      const at = new Date(start)
      at.setUTCMonth(at.getUTCMonth() + i * stepMonths)
      if (at.getTime() > end) break
      if ((byUser.get(r.id) ?? []).some((t) => Math.abs(t - at.getTime()) < MATCH_WINDOW_MS)) continue
      out.push({
        id: `play_${r.id}_${i}`,
        at: at.toISOString(),
        userId: r.id,
        source: "play",
        plan,
        kind: i === 0 && !byUser.has(r.id) ? "new" : "renewal",
        amount: price, currency, usd: toUSD(price, currency),
        estimated: true,
      })
    }
  }
  return out
}

/** Every charge we know of, oldest first. */
export async function loadLedger(db: Db): Promise<{ charges: Charge[]; dodoSubs: Map<string, DodoSub> }> {
  const playRows = await loadPlayProfiles(db)
  const playUsers = new Set<string>(playRows.map((r) => r.id))
  const [dodo, app] = await Promise.all([loadDodo(db), loadAppPayments(db, playUsers)])
  const charges = [...dodo.charges, ...app, ...playEstimates(playRows, app)]
  charges.sort((a, b) => a.at.localeCompare(b.at))
  return { charges, dodoSubs: dodo.subs }
}
