import type { SupabaseClient } from '@supabase/supabase-js'

export interface SignupEvent { id: string; name: string; email: string | null; location: string | null; at: string }
export interface UpgradeEvent {
  id: string; name: string; email: string | null
  plan: string; period: string | null; region: string | null; at: string
}

const MAX_LOOKBACK_MS = 24 * 60 * 60 * 1000

function displayName(r: any): string {
  return r.full_name || [r.first_name, r.last_name].filter(Boolean).join(' ') || r.email || 'Someone'
}

/** Signups and new paid subscriptions after `since` (never more than a day back). */
export async function fetchAdminEvents(supabase: SupabaseClient, sinceIso: string) {
  const since = new Date(Math.max(Date.parse(sinceIso), Date.now() - MAX_LOOKBACK_MS)).toISOString()
  const [signupsRes, upgradesRes] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name, first_name, last_name, email, location, created_at')
      .gt('created_at', since)
      .order('created_at', { ascending: true })
      .limit(25),
    supabase
      .from('profiles')
      .select('id, full_name, first_name, last_name, email, subscription_plan, billing_period, pricing_region, subscription_start_date')
      .eq('subscription_type', 'premium')
      .gt('subscription_start_date', since)
      .order('subscription_start_date', { ascending: true })
      .limit(25),
  ])

  const error = signupsRes.error?.message || upgradesRes.error?.message
  const signups: SignupEvent[] = (signupsRes.data ?? []).map((r: any) => ({
    id: r.id, name: displayName(r), email: r.email ?? null, location: r.location ?? null, at: r.created_at,
  }))
  const upgrades: UpgradeEvent[] = (upgradesRes.data ?? []).map((r: any) => ({
    id: r.id, name: displayName(r), email: r.email ?? null,
    plan: r.subscription_plan ?? 'premium', period: r.billing_period ?? null, region: r.pricing_region ?? null,
    at: r.subscription_start_date,
  }))
  return { signups, upgrades, error }
}

/** Same wording and tags in the open-tab notifier and server push, so a
 *  notification arriving both ways replaces itself instead of doubling up. */
export function signupNotification(s: SignupEvent) {
  return {
    title: 'New signup',
    body: `${s.name}${s.location ? ` · ${s.location}` : ''} just joined Iris`,
    tag: `signup-${s.id}`,
    url: '/users',
  }
}

export function upgradeNotification(u: UpgradeEvent) {
  const plan = [u.plan, u.period].filter(Boolean).join(' · ')
  return { title: 'New paid user', body: `${u.name} upgraded to ${plan}`, tag: `paid-${u.id}`, url: '/pricing' }
}

export type Health = 'healthy' | 'degraded' | 'down'

export function healthNotification(status: Health, detail: string) {
  if (status === 'healthy') {
    return { title: 'Supabase recovered', body: 'All services are healthy again', tag: 'supabase-health', url: '/settings', urgent: false }
  }
  return {
    title: status === 'down' ? 'Supabase is DOWN' : 'Supabase degraded',
    body: detail || `Overall status: ${status}`,
    tag: 'supabase-health',
    url: '/settings',
    urgent: status === 'down',
  }
}

// ── Payments: one "money received" push per website payment (Dodo + Razorpay) ──

export interface PaymentEvent {
  id: string                 // processor payment id
  userId: string | null
  name: string
  amount: number             // in `currency` units, what the customer paid (incl. tax)
  currency: string
  label: string              // "Pro · monthly", "Lifetime", "25 credits"
  processor: 'Dodo' | 'Razorpay'
  renewal: boolean
  country: string | null
  at: string
}

const PERIOD_LABEL: Record<string, string> = { monthly: 'monthly', quarterly: 'quarterly', biweekly: 'every 14 days', once: '' }
const PLAN_LABEL: Record<string, string> = { trial: 'Trial', starter: 'Starter', pro: 'Pro', ultra: 'Ultra', lifetime: 'Lifetime', topup: 'Top-up' }

/** Pure: "Pro · monthly", "Lifetime", "25 credits". */
export function purchaseLabel(plan: string | null | undefined, period: string | null | undefined, credits?: string | number | null): string {
  if (plan === 'topup') return credits ? `${credits} credits` : 'Top-up'
  const p = PLAN_LABEL[plan ?? ''] ?? (plan ? plan[0].toUpperCase() + plan.slice(1) : 'Payment')
  const per = PERIOD_LABEL[period ?? ''] ?? period ?? ''
  return [p, per].filter(Boolean).join(' · ')
}

/** Pure: Dodo payment.succeeded webhook rows → payment events. */
export function dodoPaymentEvents(rows: { payload: any; received_at: string }[]): PaymentEvent[] {
  return rows.map((r) => {
    const d = r.payload?.data ?? {}
    const m = d.metadata ?? {}
    return {
      id: String(d.payment_id ?? ''), userId: m.user_id ?? null,
      name: d.customer?.name || d.customer?.email || 'Someone',
      amount: Number(d.total_amount ?? 0) / 100, currency: String(d.currency ?? 'USD').toUpperCase(),
      label: purchaseLabel(m.plan, m.period, m.credits), processor: 'Dodo' as const,
      // A subscription payment after its first: Dodo doesn't say, so the caller fills it in.
      renewal: false, country: d.billing?.country ?? null, at: r.received_at,
    }
  }).filter((p) => p.id && p.amount > 0)
}

/** Pure: captured Razorpay rows → payment events (names filled in by the caller). */
export function razorpayPaymentEvents(rows: any[]): PaymentEvent[] {
  return rows.map((r) => ({
    id: String(r.payment_id), userId: r.user_id ?? null, name: r.email || 'Someone',
    amount: Number(r.amount ?? 0) / 100, currency: String(r.currency ?? 'INR').toUpperCase(),
    label: purchaseLabel(r.kind === 'subscription' ? r.plan : r.kind, r.kind === 'subscription' ? r.period : null, r.credits),
    processor: 'Razorpay' as const, renewal: r.charge_type === 'renewal', country: 'IN', at: r.created_at,
  })).filter((p) => p.amount > 0)
}

/**
 * Website payments since `sinceIso` (up to a day back) that haven't been announced yet.
 * Each is claimed in admin_notified_payments first, so overlapping runs or a payment row
 * written twice (Razorpay sends several events per payment) never notify twice.
 */
export async function fetchNewPayments(supabase: SupabaseClient, sinceIso: string): Promise<{ payments: PaymentEvent[]; error?: string }> {
  // A few minutes of overlap: Razorpay rows can land a little after the payment time.
  const since = new Date(Math.max(Date.parse(sinceIso) - 10 * 60_000, Date.now() - MAX_LOOKBACK_MS)).toISOString()
  const [dodoRes, rzpRes] = await Promise.all([
    supabase.from('web_billing_events').select('payload, received_at')
      .eq('event_type', 'payment.succeeded').gt('received_at', since).order('received_at', { ascending: true }).limit(50),
    supabase.from('web_razorpay_payments')
      .select('payment_id, user_id, status, kind, plan, period, charge_type, amount, currency, email, created_at')
      .in('status', ['captured']).gt('updated_at', since).order('created_at', { ascending: true }).limit(50),
  ])
  const error = dodoRes.error?.message || rzpRes.error?.message
  let payments = [...dodoPaymentEvents(dodoRes.data ?? []), ...razorpayPaymentEvents(rzpRes.data ?? [])]
  if (!payments.length) return { payments, error }

  // Claim them: only the ones this run inserted get announced.
  const { data: claimed, error: claimErr } = await supabase.from('admin_notified_payments')
    .upsert(payments.map((p) => ({ payment_id: p.id })), { onConflict: 'payment_id', ignoreDuplicates: true })
    .select('payment_id')
  if (claimErr) return { payments: [], error: claimErr.message }
  const fresh = new Set((claimed ?? []).map((r: any) => r.payment_id as string))
  payments = payments.filter((p) => fresh.has(p.id))

  // Names from profiles (Razorpay rows only carry an email); Dodo renewals = not their first payment.
  const ids = [...new Set(payments.map((p) => p.userId).filter((x): x is string => !!x))]
  if (ids.length) {
    const [{ data: profs }, { data: prior }] = await Promise.all([
      supabase.from('profiles').select('id, full_name, first_name, last_name, email, location').in('id', ids),
      supabase.from('web_billing_events').select('payload->data->metadata->>user_id, received_at')
        .eq('event_type', 'payment.succeeded').in('payload->data->metadata->>user_id', ids).lt('received_at', since).limit(500),
    ])
    const byId = new Map((profs ?? []).map((r: any) => [r.id, r]))
    const paidBefore = new Set((prior ?? []).map((r: any) => r.user_id as string))
    for (const p of payments) {
      const prof = p.userId ? byId.get(p.userId) : null
      if (prof) { p.name = displayName(prof); if (!p.country && prof.location) p.country = prof.location }
      if (p.processor === 'Dodo' && p.userId && paidBefore.has(p.userId) && /monthly|quarterly|14 days/.test(p.label)) p.renewal = true
    }
  }
  return { payments, error }
}

const SYMBOL: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£' }

/** Pure: "₹499", "$9.99". */
export function money(amount: number, currency: string): string {
  const sym = SYMBOL[currency] ?? `${currency} `
  const n = Number.isInteger(amount) ? amount.toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US') : amount.toFixed(2)
  return `${sym}${n}`
}

export function paymentNotification(p: PaymentEvent) {
  return {
    title: `💸 ${money(p.amount, p.currency)} received`,
    body: `${p.name} · ${p.label}${p.renewal ? ' (renewal)' : ''} · ${p.processor}`,
    tag: `pay-${p.id}`,
    url: '/pricing',
    urgent: true,
  }
}
