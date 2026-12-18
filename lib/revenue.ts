// Money actually collected, in one USD ledger, from the places charges land:
//
//  • Website (Razorpay) — web_razorpay_payments: buyers in India from 10 Dec 2026 (anyone who
//                       paid through Dodo before stays on Dodo). Exact amount, Razorpay fee
//                       and refunds per payment, in paise.
//  • Website (Dodo)   — web_billing_events: every `subscription.renewed` webhook is one
//                       charge (Dodo also sends one for the first payment). Amount is
//                       recurring_pre_tax_amount in minor units, in the buyer's currency
//                       (Dodo localizes prices, so it is often below list price).
//  • App              — payment_history rows with status = completed. The app writes one
//                       per purchase (Google Play or the App Store; the store is read from the
//                       profile). The currency column says USD but IN rows hold rupees.
//                       (The app does not use Razorpay.)
//  • Play renewals    — Play renewals write no row, so a billing period with no recorded
//                       payment is ESTIMATED from start date, period and list price.
//
// Non-USD amounts convert at the fixed reference rates below: good enough for a
// dashboard total, not for accounting. Update them now and then.

import { PLAN_BY_ID, planOf, periodOf, regionOf, type PlanId } from "@/lib/plans"
import { dodoConfigured, loadDodoSummary, type DodoSummary } from "@/lib/dodo"
import { loadRazorpayPayments, type RazorpayPaymentRow } from "@/lib/razorpay-web"

export const USD_PER: Record<string, number> = {
  USD: 1, INR: 1 / 88, GBP: 1.33, EUR: 1.16, CAD: 0.72, AUD: 0.66, SGD: 0.77, AED: 0.272,
}
export const INR_PER_USD = 88

export function toUSD(amount: number, currency: string): number {
  return amount * (USD_PER[currency.toUpperCase()] ?? 1)
}

/** web = website via Dodo, razorpay = website via Razorpay, play / apple = the mobile app stores. */
export type ChargeSource = "web" | "razorpay" | "play" | "apple"

export interface Charge {
  id: string
  at: string                 // ISO timestamp
  userId: string | null
  source: ChargeSource
  plan: PlanId | "lifetime" | null
  kind: "new" | "renewal"
  amount: number             // what the customer paid, original currency, major units
  currency: string
  usd: number                // what WE keep, in USD (after discount, tax and fees)
  grossUSD: number           // what the customer paid, in USD
  taxUSD: number
  feeUSD: number             // payment processor / store fee
  discountUSD: number
  discountCode: string | null
  exact: boolean             // amounts straight from the processor (else derived)
  estimated: boolean         // the charge itself is inferred (Play renewals)
  customerEmail?: string | null
  customerName?: string | null
}

// Store fees we can't read per payment: Google Play keeps 15% of a subscription, Apple 30%
// (same rates as the Revenue page's margin waterfall).
const PLAY_FEE = 0.15
const APPLE_FEE = 0.30

function withSplit(c: Omit<Charge, "usd" | "grossUSD" | "taxUSD" | "feeUSD" | "discountUSD" | "discountCode" | "exact">, gross: number, fee: number): Charge {
  return { ...c, grossUSD: gross, taxUSD: 0, feeUSD: fee, discountUSD: 0, discountCode: null, usd: gross - fee, exact: false }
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

/**
 * When a Dodo payment was actually charged. Dodo stamps `created_at` when a renewal is INITIATED;
 * UPI autopay renewals (India) are debited up to ~1.5 days later, and `payment.succeeded` carries that
 * moment. Use it when it is later than the initiation time, otherwise keep Dodo's own timestamp.
 */
export function chargedAt(createdAt: string, succeededAt: string | undefined): string {
  if (!succeededAt) return createdAt
  const c = Date.parse(createdAt), s = Date.parse(succeededAt)
  return Number.isFinite(c) && Number.isFinite(s) && s > c ? new Date(s).toISOString() : createdAt
}

export interface DodoSub {
  subscriptionId: string
  userId: string | null
  monthlyUSD: number
  lastAmountUSD: number
}

export async function loadDodo(db: Db): Promise<{ charges: Charge[]; subs: Map<string, DodoSub>; paidAt: Map<string, string> }> {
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
  const paidAt = new Map<string, string>() // payment id -> when it was actually charged
  for (const e of events) {
    const d = e.payload?.data ?? {}
    if (e.event_type === "payment.succeeded" && d.payment_id) paidAt.set(d.payment_id, e.payload?.timestamp ?? e.received_at)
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
    charges.push(withSplit({
      id: e.webhook_id,
      at: e.received_at,
      userId: e.user_id,
      source: "web",
      plan: (rawPlan as PlanId) ?? null,
      kind: seen.has(subId) ? "renewal" : "new",
      amount, currency,
      estimated: false,
    }, usd, 0))
    seen.add(subId)
  }
  return { charges, subs, paidAt }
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
    const play = playUsers.has(r.user_id)
    const gross = toUSD(amount, currency)
    const c: Charge = withSplit({
      id: `app_${r.id}`,
      at: r.created_at,
      userId: r.user_id,
      source: play ? "play" : "apple",
      plan: planOf({ subscription_plan: r.subscription_plan, subscription_type: "premium" }),
      kind: seen.has(r.user_id) ? "renewal" : "new",
      amount, currency,
      estimated: false,
    }, gross, gross * (play ? PLAY_FEE : APPLE_FEE))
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
      const gross = toUSD(price, currency)
      out.push(withSplit({
        id: `play_${r.id}_${i}`,
        at: at.toISOString(),
        userId: r.id,
        source: "play",
        plan,
        kind: i === 0 && !byUser.has(r.id) ? "new" : "renewal",
        amount: price, currency,
        estimated: true,
      }, gross, gross * PLAY_FEE))
    }
  }
  return out
}

/** Website charges straight from Dodo: real discount, tax, fee and net per payment. */
async function dodoCharges(db: Db, dodo: DodoSummary, paidAt: Map<string, string>): Promise<Charge[]> {
  const { data } = await db.from("web_subscriptions").select("user_id, plan, dodo_subscription_id")
  // A Lifetime purchase is a one-time payment: it has no subscription, so it used to read as Pro.
  const { data: life } = await db.from("web_lifetime_members").select("user_id, dodo_payment_id")
  const lifetimeByPayment = new Map(((life ?? []) as { user_id: string; dodo_payment_id: string | null }[])
    .filter((l) => l.dodo_payment_id).map((l) => [l.dodo_payment_id!, l.user_id]))
  const bySub = new Map(((data ?? []) as { user_id: string; plan: string | null; dodo_subscription_id: string | null }[])
    .filter((w) => w.dodo_subscription_id).map((w) => [w.dodo_subscription_id!, w]))
  const seen = new Set<string>()
  return dodo.payments.map((p) => {
    const w = p.subscriptionId ? bySub.get(p.subscriptionId) : undefined
    const lifetimeUser = lifetimeByPayment.get(p.id)
    const key = p.subscriptionId ?? p.id
    const kind: Charge["kind"] = p.chargeType === "renewal" || seen.has(key) ? "renewal" : "new"
    seen.add(key)
    return {
      id: p.id, at: chargedAt(p.at, paidAt.get(p.id)), userId: lifetimeUser ?? w?.user_id ?? null, source: "web" as const,
      plan: lifetimeUser ? ("lifetime" as const) : planOf({ subscription_plan: w?.plan ?? null, subscription_type: "premium" }),
      kind, amount: p.total, currency: p.currency,
      usd: p.netUSD, grossUSD: p.grossUSD, taxUSD: p.taxUSD, feeUSD: p.feeUSD,
      discountUSD: p.discountUSD, discountCode: p.discountCode,
      exact: true, estimated: false,
      customerEmail: p.email, customerName: p.name,
    }
  })
}

/** Pure: website charges taken through Razorpay. Failed attempts and full refunds are not money in. */
export function razorpayCharges(rows: RazorpayPaymentRow[]): Charge[] {
  return rows.filter((r) => r.status === "captured" || r.status === "partially_refunded").map((r) => {
    const currency = (r.currency || "INR").toUpperCase()
    const amount = Math.max(0, (r.amount ?? 0) - (r.amount_refunded ?? 0)) / 100
    const gross = toUSD(amount, currency)
    const fee = r.fee == null ? 0 : toUSD(r.fee / 100, currency)
    const pct = Number(r.discount_percent) || 0
    const discount = pct > 0 && pct < 100 ? toUSD((r.amount ?? 0) / 100 / (1 - pct / 100) - (r.amount ?? 0) / 100, currency) : 0
    const plan = r.kind !== "subscription" ? null
      : r.plan === "trial" ? ("trial" as PlanId)
      : planOf({ subscription_plan: r.plan, subscription_type: "premium" })
    return {
      id: r.payment_id, at: r.created_at, userId: r.user_id, source: "razorpay" as const, plan,
      kind: r.charge_type === "renewal" ? "renewal" as const : "new" as const,
      amount, currency, usd: gross - fee, grossUSD: gross, taxUSD: 0, feeUSD: fee,
      discountUSD: discount, discountCode: r.promo_code, exact: r.fee != null, estimated: false,
      customerEmail: r.email, customerName: null,
    }
  })
}

export interface RazorpayTotals { grossUSD: number; feeUSD: number; netUSD: number; discountUSD: number; refundedUSD: number; payments: number }

export function razorpayTotals(rows: RazorpayPaymentRow[], charges: Charge[]): RazorpayTotals {
  const sum = (k: "grossUSD" | "feeUSD" | "usd" | "discountUSD") => charges.reduce((a, c) => a + c[k], 0)
  const refundedUSD = rows.reduce((a, r) => a + (r.amount_refunded ? toUSD(r.amount_refunded / 100, r.currency || "INR") : 0), 0)
  return { grossUSD: sum("grossUSD"), feeUSD: sum("feeUSD"), netUSD: sum("usd"), discountUSD: sum("discountUSD"), refundedUSD, payments: charges.length }
}

/** Every charge we know of, oldest first. Dodo website amounts come from Dodo when a key is set. */
export async function loadLedger(db: Db): Promise<{ charges: Charge[]; dodoSubs: Map<string, DodoSub>; dodo: DodoSummary | null; dodoError: string | null; razorpay: RazorpayTotals }> {
  const playRows = await loadPlayProfiles(db)
  const playUsers = new Set<string>(playRows.map((r) => r.id))
  let dodo: DodoSummary | null = null, dodoError: string | null = null
  const [hooks, app, rzpRows] = await Promise.all([
    loadDodo(db),
    loadAppPayments(db, playUsers),
    loadRazorpayPayments(db),
    dodoConfigured() ? loadDodoSummary().then((d) => { dodo = d }, (e) => { dodoError = e instanceof Error ? e.message : String(e) }) : null,
  ])
  const web = dodo ? await dodoCharges(db, dodo, hooks.paidAt) : hooks.charges
  const rzp = razorpayCharges(rzpRows)
  const charges = [...web, ...rzp, ...app, ...playEstimates(playRows, app)]
  charges.sort((a, b) => a.at.localeCompare(b.at))
  return { charges, dodoSubs: hooks.subs, dodo, dodoError, razorpay: razorpayTotals(rzpRows, rzp) }
}
