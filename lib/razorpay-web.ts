// Website payments taken through Razorpay (buyers in India, from 10 Dec 2026; anyone who paid
// through Dodo before stays on Dodo). The website writes every attempt to
// web_razorpay_payments (webhook + /api/razorpay/verify): amount, Razorpay's fee (incl. GST on
// the fee), refunds and the partner code used. Amounts are in paise.

type Db = { from: (t: string) => any }

export interface RazorpayPaymentRow {
  payment_id: string
  user_id: string | null
  status: string            // captured | authorized | failed | refunded | partially_refunded
  kind: string              // subscription | lifetime | topup
  plan: string | null
  period: string | null
  charge_type: string | null
  subscription_id: string | null
  amount: number
  currency: string
  fee: number | null
  amount_refunded: number
  promo_code: string | null
  discount_percent: number | null
  email: string | null
  created_at: string
}

export const RZP_PAID = new Set(["captured", "partially_refunded", "refunded"])

export async function loadRazorpayPayments(db: Db): Promise<RazorpayPaymentRow[]> {
  const out: RazorpayPaymentRow[] = []
  for (let from = 0; from < 100_000; from += 1000) {
    const { data, error } = await db.from("web_razorpay_payments")
      .select("payment_id, user_id, status, kind, plan, period, charge_type, subscription_id, amount, currency, fee, amount_refunded, promo_code, discount_percent, email, created_at")
      .order("created_at").range(from, from + 999)
    // Before the table exists (or on a read error) the dashboard simply shows no Razorpay rows.
    if (error) { console.error("web_razorpay_payments:", error.message); break }
    if (!data?.length) break
    out.push(...data)
    if (data.length < 1000) break
  }
  return out
}

/** Same shape as a Dodo attempt, for Sales & Outreach → Checkout and the website funnel. */
export interface RazorpayAttempt {
  paymentId: string
  userId: string | null
  at: string
  status: string            // succeeded | failed (mapped from Razorpay)
  plan: string | null
  email: string | null
  name: string | null
  amount: number
  currency: string
}

export function razorpayAttempts(rows: RazorpayPaymentRow[]): RazorpayAttempt[] {
  return rows.map((r) => ({
    paymentId: r.payment_id,
    userId: r.user_id,
    at: r.created_at,
    status: RZP_PAID.has(r.status) ? "succeeded" : r.status === "failed" ? "failed" : r.status,
    plan: r.plan ? (r.period && r.period !== "once" ? `${r.plan}/${r.period}` : r.plan) : null,
    email: r.email,
    name: null,
    amount: (r.amount ?? 0) / 100,
    currency: r.currency || "INR",
  })).sort((a, b) => b.at.localeCompare(a.at))
}

export async function loadRazorpayAttempts(db: Db): Promise<RazorpayAttempt[]> {
  return razorpayAttempts(await loadRazorpayPayments(db))
}
