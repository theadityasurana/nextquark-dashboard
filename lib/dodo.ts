// Exact website money from Dodo itself: what each customer paid, the discount
// code used, the tax Dodo collected, Dodo's fee and what is left for us (net).
//
// Source of truth is Dodo's balance ledger: every payment credits `payment` and
// debits `tax` and `payment_fees`, each with a usd_equivalent_amount, keyed by
// the payment id. Needs DODO_PAYMENTS_API_KEY (read-only is enough) in the env;
// DODO_ENV=test points at test mode. Without a key, callers fall back to the
// webhook amounts (pre-discount, pre-tax, pre-fee).

const BASE = process.env.DODO_ENV === "test" ? "https://test.dodopayments.com" : "https://live.dodopayments.com"

export interface DodoPayment {
  id: string
  at: string
  email: string | null
  name: string | null
  subscriptionId: string | null
  chargeType: string | null
  currency: string
  total: number          // what the customer paid, in their currency (incl. tax)
  grossUSD: number       // paid, in USD (incl. tax)
  taxUSD: number
  feeUSD: number
  netUSD: number         // what we keep
  discountCode: string | null
  discountPct: number | null
  discountUSD: number    // what the code took off (pre-tax), estimated from its %
}

export interface DodoSummary {
  payments: DodoPayment[]
  grossUSD: number; taxUSD: number; feeUSD: number; netUSD: number; discountUSD: number
  paidOutUSD: number; payoutFeesUSD: number; fxUSD: number; balanceUSD: number
  payouts: { at: string; amountUSD: number; status: string }[]
}

export const dodoConfigured = () => !!process.env.DODO_PAYMENTS_API_KEY

export interface DodoCancelState {
  subscriptionId: string
  status: string
  cancelAtNext: boolean
}

let cancelCache: { at: number; value: Map<string, DodoCancelState> } | null = null
let cancelInFlight: Promise<Map<string, DodoCancelState>> | null = null

/** Live Dodo subscription cancel flags. Used when a cancel webhook never reached our database. */
export async function loadDodoCancellations(): Promise<Map<string, DodoCancelState>> {
  if (cancelCache && Date.now() - cancelCache.at < 60_000) return cancelCache.value
  if (cancelInFlight) return cancelInFlight
  cancelInFlight = (async () => {
    const out = new Map<string, DodoCancelState>()
    if (!dodoConfigured()) return out
    const items = await all<any>("/subscriptions")
    for (const s of items) {
      if (!s.subscription_id) continue
      if (s.status === "cancelled" || s.cancel_at_next_billing_date) {
        out.set(s.subscription_id, { subscriptionId: s.subscription_id, status: String(s.status || ""), cancelAtNext: !!s.cancel_at_next_billing_date })
      }
    }
    cancelCache = { at: Date.now(), value: out }
    return out
  })().finally(() => { cancelInFlight = null })
  return cancelInFlight
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Dodo rate-limits (429): wait (Retry-After, else backoff) and try again.
async function get<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${process.env.DODO_PAYMENTS_API_KEY}` }, cache: "no-store" })
    if (res.ok) return res.json()
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      const after = Number(res.headers.get("retry-after"))
      await sleep(after > 0 ? Math.min(after * 1000, 10_000) : 500 * 2 ** attempt + Math.random() * 250)
      continue
    }
    throw new Error(`Dodo ${path.split("?")[0]} → ${res.status}`)
  }
}

// A succeeded payment's customer, currency, total and discount never change:
// fetch each one once per server instance instead of on every revenue load.
const paymentDetails = new Map<string, any>()
async function paymentDetail(id: string): Promise<any> {
  const hit = paymentDetails.get(id)
  if (hit) return hit
  const d = await get<any>(`/payments/${id}`)
  paymentDetails.set(id, d)
  return d
}

async function all<T>(path: string): Promise<T[]> {
  const out: T[] = []
  const sep = path.includes("?") ? "&" : "?"
  for (let page = 0; page < 200; page++) {
    const r = await get<{ items: T[] }>(`${path}${sep}page_size=100&page_number=${page}`)
    out.push(...(r.items ?? []))
    if ((r.items ?? []).length < 100) break
  }
  return out
}

async function mapLimit<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length)
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => {
    while (i < xs.length) { const k = i++; out[k] = await fn(xs[k]) }
  }))
  return out
}

interface LedgerEntry { event_type: string; is_credit: boolean; usd_equivalent_amount: number; reference_object_id?: string; created_at: string; after_balance?: number; currency: string }

// One load at a time, reused for a minute; if Dodo fails, the last good summary
// (up to 6 hours old) is served instead of falling back to webhook amounts.
let lastGood: { at: number; summary: DodoSummary } | null = null
let summaryInFlight: Promise<DodoSummary> | null = null

export function loadDodoSummary(): Promise<DodoSummary> {
  if (lastGood && Date.now() - lastGood.at < 60_000) return Promise.resolve(lastGood.summary)
  if (summaryInFlight) return summaryInFlight
  summaryInFlight = fetchDodoSummary()
    .then((summary) => { lastGood = { at: Date.now(), summary }; return summary })
    .catch((e) => {
      if (lastGood && Date.now() - lastGood.at < 6 * 3600_000) { console.error("Dodo summary failed, serving last good:", e); return lastGood.summary }
      throw e
    })
    .finally(() => { summaryInFlight = null })
  return summaryInFlight
}

async function fetchDodoSummary(): Promise<DodoSummary> {
  const [ledger, list, discounts, payouts] = await Promise.all([
    all<LedgerEntry>("/balances/ledger"),
    all<any>("/payments?status=succeeded"),
    all<any>("/discounts"),
    all<any>("/payouts").catch(() => [] as any[]),
  ])

  const byRef = new Map<string, { gross: number; tax: number; fee: number }>()
  let paidOut = 0, payoutFees = 0, fx = 0
  for (const e of ledger) {
    const usd = (e.usd_equivalent_amount ?? 0) / 100
    const signed = e.is_credit ? usd : -usd
    if (e.event_type === "payout") { paidOut += usd; continue }
    if (e.event_type === "payout_fees") { payoutFees += usd; continue }
    if (e.event_type === "currency_conversion") { fx += signed; continue }
    if (!e.reference_object_id) continue
    const r = byRef.get(e.reference_object_id) ?? { gross: 0, tax: 0, fee: 0 }
    if (e.event_type === "payment") r.gross += signed
    else if (e.event_type === "tax") r.tax += usd
    else if (e.event_type === "payment_fees") r.fee += usd
    else if (e.event_type.startsWith("refund") || e.event_type.startsWith("dispute")) r.gross += signed
    byRef.set(e.reference_object_id, r)
  }

  const discountById = new Map<string, { code: string; pct: number | null }>(
    discounts.map((d: any) => [d.discount_id, { code: d.code, pct: d.type === "percentage" ? d.amount / 100 : null }]))

  // The list response has no discount: read each payment once (cached above).
  const details = await mapLimit(list, 3, (p: any) => paymentDetail(p.payment_id))

  const payments: DodoPayment[] = details.map((d) => {
    const l = byRef.get(d.payment_id) ?? { gross: (d.settlement_amount ?? 0) / 100, tax: (d.settlement_tax ?? 0) / 100, fee: 0 }
    const discId = d.discount_id ?? d.discounts?.[0]?.discount_id ?? d.discounts?.[0] ?? null
    const disc = typeof discId === "string" ? discountById.get(discId) : undefined
    const preTax = l.gross - l.tax
    const pct = disc?.pct ?? null
    return {
      id: d.payment_id,
      at: d.created_at,
      email: d.customer?.email ?? null,
      name: d.customer?.name ?? null,
      subscriptionId: d.subscription_id ?? null,
      chargeType: d.charge_type ?? null,
      currency: d.currency,
      total: (d.total_amount ?? 0) / 100,
      grossUSD: l.gross,
      taxUSD: l.tax,
      feeUSD: l.fee,
      netUSD: l.gross - l.tax - l.fee,
      discountCode: disc?.code ?? (discId ? "deleted code" : null),
      discountPct: pct,
      discountUSD: pct && pct < 100 ? preTax / (1 - pct / 100) - preTax : 0,
    }
  }).sort((a, b) => a.at.localeCompare(b.at))

  const sum = (k: keyof DodoPayment) => payments.reduce((a, p) => a + (p[k] as number), 0)
  const latest = [...ledger].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  return {
    payments,
    grossUSD: sum("grossUSD"), taxUSD: sum("taxUSD"), feeUSD: sum("feeUSD"), netUSD: sum("netUSD"), discountUSD: sum("discountUSD"),
    paidOutUSD: paidOut, payoutFeesUSD: payoutFees, fxUSD: fx,
    balanceUSD: latest?.after_balance != null && latest.currency === "USD" ? latest.after_balance / 100 : sum("netUSD") - paidOut - payoutFees + fx,
    payouts: payouts.map((p: any) => ({ at: p.created_at, amountUSD: (p.amount ?? 0) / 100, status: p.status })),
  }
}

/** One payment attempt on the Dodo page (any status), from the website (metadata.source = iris-web). */
export interface DodoAttempt {
  paymentId: string
  userId: string | null
  at: string
  status: string            // succeeded | failed | requires_payment_method | cancelled | processing …
  plan: string | null       // e.g. "pro/monthly", "lifetime", "topup"
  email: string | null
  name: string | null
  amount: number            // in `currency`, major units
  currency: string
}

/** Every website payment attempt Dodo has (paid, failed and left unfinished). Newest first. */
export async function loadDodoAttempts(): Promise<DodoAttempt[]> {
  const list = await all<any>("/payments")
  return list
    .filter((p) => p.metadata?.source === "iris-web")
    .map((p): DodoAttempt => {
      const m = p.metadata ?? {}
      const plan = m.plan ? (m.period && m.period !== "once" ? `${m.plan}/${m.period}` : String(m.plan)) : null
      return {
        paymentId: p.payment_id,
        userId: typeof m.user_id === "string" ? m.user_id : null,
        at: p.created_at,
        status: String(p.status ?? "unknown"),
        plan,
        email: p.customer?.email ?? null,
        name: p.customer?.name ?? null,
        amount: (p.total_amount ?? 0) / 100,
        currency: p.currency ?? "",
      }
    })
    .sort((a, b) => b.at.localeCompare(a.at))
}
