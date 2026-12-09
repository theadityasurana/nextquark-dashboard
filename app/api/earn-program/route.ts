import { cachedRoute } from "@/lib/server-cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { dateInIst } from "@/lib/ist"
import { NextResponse } from "next/server"

/**
 * Share & Earn (irisjobs.live/app/earn): who opened it, who shared, whose links got clicked,
 * who joined with their code and who paid (website Dodo and Razorpay payments), and the 20% owed to each sharer.
 * Events come from web_funnel_events (earn_nav_click, earn_view, earn_onboarded, earn_share,
 * earn_payout_saved, ref_link_click, sheet_link_click); answers and payout details from
 * web_earn_profiles. ?range=all for everything, otherwise the last 30 days for the funnel
 * (per-sharer numbers are always all-time). Tracking began 2026-12-09.
 */
export const maxDuration = 60

const SHARE_PERCENT = 20
const EVENTS = ["earn_nav_click", "earn_view", "earn_onboarded", "earn_share", "earn_payout_saved", "ref_link_click", "sheet_link_click"]
const PAGE = 1000

type Ev = { created_at: string; event: string; source: string | null; visitor_id: string | null; user_id: string | null; ref_code: string | null }
type Money = Record<string, number>
export type EarnSharer = {
  userId: string
  name: string
  email: string | null
  phone: string | null
  code: string | null
  segment: string | null
  college: string | null
  gradYear: number | null
  payout: null | { method: string; payeeName: string | null; upiId: string | null; ifsc: string | null; accountNumber: string | null; routingNumber: string | null; accountType: string | null; bankName: string | null; updatedAt: string | null }
  firstSeen: string | null
  shares: number
  sharesBy: Record<string, number>
  clicks: number
  clickPeople: number
  joined: number
  paid: number
  revenue: Money
  owed: Money
}
export type PayoutRequest = {
  id: string
  userId: string
  name: string
  email: string | null
  phone: string | null
  amounts: Money
  payout: { method: string; payee_name: string | null; upi_id: string | null; ifsc: string | null; account_number: string | null; routing_number: string | null; account_type: string | null; bank_name: string | null }
  status: "requested" | "paid" | "rejected"
  createdAt: string
  paidAt: string | null
}
export type EarnPayload = {
  payoutRequests: PayoutRequest[]
  steps: Record<string, { total: number; people: number }>
  bySource: Record<string, { source: string; total: number; people: number }[]>
  colleges: { college: string; people: number }[]
  daily: Record<string, string | number>[]
  sharers: EarnSharer[]
  totals: { joined: number; paid: number; revenue: Money; owed: Money }
  error: string | null
}

async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < 200_000; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) break
  }
  return out
}

const chunks = <T,>(a: T[], n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))
const add = (m: Money, c: string, v: number) => { m[c] = (m[c] ?? 0) + v }
const shareOf = (minor: number) => Math.round((minor * SHARE_PERCENT) / 100)

async function load(request: Request) {
  const supabase = createAdminClient()
  const rangeAll = new URL(request.url).searchParams.get("range") === "all"
  const since = rangeAll ? null : new Date(Date.now() - 30 * 864e5).toISOString()

  const events = await all<Ev>((f, t) => supabase.from("web_funnel_events").select("created_at, event, source, visitor_id, user_id, ref_code")
    .in("event", EVENTS).order("created_at", { ascending: true }).range(f, t))
  const earnProfiles = await all<Record<string, any>>((f, t) => supabase.from("web_earn_profiles").select("*").range(f, t))
  const requests = await all<Record<string, any>>((f, t) => supabase.from("web_earn_payout_requests").select("*").order("created_at", { ascending: false }).range(f, t))

  // ---- Funnel (ranged) ----
  const ranged = since ? events.filter((e) => e.created_at > since) : events
  const who = (e: Ev) => e.user_id || e.visitor_id || `row:${e.created_at}`
  const steps: EarnPayload["steps"] = {}
  const ppl = new Map<string, Set<string>>()
  const src = new Map<string, Map<string, { total: number; people: Set<string> }>>()
  const daily = new Map<string, Record<string, number>>()
  for (const e of ranged) {
    const s = (steps[e.event] ??= { total: 0, people: 0 }); s.total++
    if (!ppl.has(e.event)) ppl.set(e.event, new Set())
    ppl.get(e.event)!.add(who(e))
    const key = e.source || "—"
    if (!src.has(e.event)) src.set(e.event, new Map())
    const b = src.get(e.event)!.get(key) ?? { total: 0, people: new Set<string>() }
    b.total++; b.people.add(who(e)); src.get(e.event)!.set(key, b)
    const day = dateInIst(e.created_at)
    const d = daily.get(day) ?? {}; d[e.event] = (d[e.event] ?? 0) + 1; daily.set(day, d)
  }
  for (const [ev, set] of ppl) steps[ev].people = set.size
  const bySource: EarnPayload["bySource"] = {}
  for (const [ev, m] of src) bySource[ev] = [...m.entries()].map(([source, v]) => ({ source, total: v.total, people: v.people.size })).sort((a, b) => b.total - a.total)
  const collegeCount = new Map<string, number>()
  for (const p of earnProfiles) if (p.segment === "student" && p.college) collegeCount.set(p.college, (collegeCount.get(p.college) ?? 0) + 1)

  // ---- Sharers (all-time): anyone who finished the Earn questions or shared ----
  const ids = new Set<string>(earnProfiles.map((p) => p.user_id))
  for (const e of events) if (e.event === "earn_share" && e.user_id) ids.add(e.user_id)
  for (const r of requests) ids.add(r.user_id)
  const idList = [...ids]
  const profiles: Record<string, any> = {}
  for (const c of chunks(idList)) {
    const { data, error } = await supabase.from("profiles").select("id, full_name, first_name, email, phone, referral_code").in("id", c)
    if (error) throw new Error(error.message)
    for (const p of data ?? []) profiles[p.id] = p
  }
  const refs: { referrer_id: string; referee_id: string }[] = []
  for (const c of chunks(idList)) {
    const { data, error } = await supabase.from("referrals").select("referrer_id, referee_id").in("referrer_id", c)
    if (error) throw new Error(error.message)
    refs.push(...((data ?? []) as typeof refs))
  }
  const pays: { user_id: string; amount: string; currency: string }[] = []
  for (const c of chunks(refs.map((r) => r.referee_id))) {
    const { data, error } = await supabase.from("web_billing_events")
      .select("user_id, amount:payload->data->>total_amount, currency:payload->data->>currency")
      .eq("event_type", "payment.succeeded").in("user_id", c)
    if (error) throw new Error(error.message)
    pays.push(...((data ?? []) as unknown as typeof pays))
    // Razorpay website payments (India, from 10 Dec 2026), less any partial refund.
    const rzp = await supabase.from("web_razorpay_payments")
      .select("user_id, amount, amount_refunded, currency").in("status", ["captured", "partially_refunded"]).in("user_id", c)
    if (rzp.error) console.error("web_razorpay_payments:", rzp.error.message)
    for (const r of (rzp.data ?? []) as { user_id: string; amount: number; amount_refunded: number | null; currency: string }[]) {
      pays.push({ user_id: r.user_id, amount: String(Math.max(0, r.amount - (r.amount_refunded ?? 0))), currency: r.currency || "INR" })
    }
  }
  const paysBy = new Map<string, typeof pays>()
  for (const p of pays) paysBy.set(p.user_id, [...(paysBy.get(p.user_id) ?? []), p])

  const totals: EarnPayload["totals"] = { joined: 0, paid: 0, revenue: {}, owed: {} }
  const earnBy = Object.fromEntries(earnProfiles.map((p) => [p.user_id, p]))
  const sharers: EarnSharer[] = idList.map((id) => {
    const p = profiles[id] ?? {}
    const e = earnBy[id]
    const code = p.referral_code ? String(p.referral_code).toUpperCase() : null
    const mine = events.filter((x) => x.event === "earn_share" && x.user_id === id)
    const sharesBy: Record<string, number> = {}
    for (const s of mine) { const k = (s.source || "other").startsWith("whatsapp-sheet") ? "whatsapp-sheet" : (s.source || "other").startsWith("copy-sheet") ? "copy-sheet" : s.source || "other"; sharesBy[k] = (sharesBy[k] ?? 0) + 1 }
    const clicks = code ? events.filter((x) => x.ref_code === code && (x.event === "ref_link_click" || x.event === "sheet_link_click")) : []
    const friends = refs.filter((r) => r.referrer_id === id)
    const revenue: Money = {}, owed: Money = {}
    let paid = 0
    for (const f of friends) {
      const fp = paysBy.get(f.referee_id) ?? []
      if (fp.length) paid++
      for (const x of fp) { const cur = String(x.currency || "USD").toUpperCase(); const amt = Number(x.amount) || 0; add(revenue, cur, amt); add(owed, cur, shareOf(amt)) }
    }
    totals.joined += friends.length; totals.paid += paid
    for (const [c, v] of Object.entries(revenue)) add(totals.revenue, c, v)
    for (const [c, v] of Object.entries(owed)) add(totals.owed, c, v)
    const firstEv = events.find((x) => x.user_id === id)
    return {
      userId: id,
      name: p.full_name || p.first_name || "—",
      email: p.email ?? null,
      phone: p.phone ?? null,
      code,
      segment: e?.segment ?? null,
      college: e?.college ?? null,
      gradYear: e?.grad_year ?? null,
      payout: e?.payout_method ? {
        method: e.payout_method, payeeName: e.payee_name, upiId: e.upi_id, ifsc: e.ifsc, accountNumber: e.account_number,
        routingNumber: e.routing_number, accountType: e.account_type, bankName: e.bank_name, updatedAt: e.payout_updated_at,
      } : null,
      firstSeen: e?.created_at ?? firstEv?.created_at ?? null,
      shares: mine.length,
      sharesBy,
      clicks: clicks.length,
      clickPeople: new Set(clicks.map((c) => c.visitor_id).filter(Boolean)).size,
      joined: friends.length,
      paid,
      revenue,
      owed,
    }
  }).sort((a, b) => b.paid - a.paid || b.joined - a.joined || b.clicks - a.clicks || b.shares - a.shares)

  const payoutRequests: PayoutRequest[] = requests.map((r) => {
    const p = profiles[r.user_id] ?? {}
    return {
      id: r.id, userId: r.user_id, name: p.full_name || p.first_name || "—", email: p.email ?? null, phone: p.phone ?? null,
      amounts: r.amounts ?? {}, payout: r.payout ?? {}, status: r.status, createdAt: r.created_at, paidAt: r.paid_at,
    }
  })
  const body: EarnPayload = {
    payoutRequests,
    steps, bySource,
    colleges: [...collegeCount.entries()].map(([college, people]) => ({ college, people })).sort((a, b) => b.people - a.people).slice(0, 30),
    daily: [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, ...v })),
    sharers, totals, error: null,
  }
  return NextResponse.json(body)
}

export function GET(request: Request) {
  return cachedRoute(request, 30_000, async () => {
    try { return await load(request) } catch (err) {
      console.error("earn-program fetch error:", err)
      const body: EarnPayload = { payoutRequests: [], steps: {}, bySource: {}, colleges: [], daily: [], sharers: [], totals: { joined: 0, paid: 0, revenue: {}, owed: {} }, error: err instanceof Error ? err.message : "Failed to load" }
      return NextResponse.json(body, { status: 500 })
    }
  })
}

/** Mark a payout request paid or rejected: { id, status: "paid" | "rejected", note? }. */
export async function PATCH(request: Request) {
  let b: { id?: string; status?: string; note?: string } = {}
  try { b = await request.json() } catch { return NextResponse.json({ error: "Bad request" }, { status: 400 }) }
  if (!b.id || !/^[0-9a-f-]{36}$/i.test(b.id) || (b.status !== "paid" && b.status !== "rejected" && b.status !== "requested")) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 })
  }
  const supabase = createAdminClient()
  const { error } = await supabase.from("web_earn_payout_requests")
    .update({ status: b.status, paid_at: b.status === "paid" ? new Date().toISOString() : null, note: typeof b.note === "string" ? b.note.slice(0, 500) : null })
    .eq("id", b.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
