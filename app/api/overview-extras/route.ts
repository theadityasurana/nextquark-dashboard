import { NextResponse } from "next/server"
import { cachedRoute } from "@/lib/server-cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { startOfTodayIst } from "@/lib/ist"
import { loadLedger } from "@/lib/revenue"
import { withWebsiteStatus } from "@/lib/plans"
import { syncDodoCancellations } from "@/lib/sync-dodo-cancels"

export const dynamic = "force-dynamic"

/** Extra Overview sections: revenue and plans, downtime and errors, needs attention, notifications. */

// List prices per month (iris-web shared/lib/billing.ts). Quarterly plans count as a third each.
const MONTHLY = {
  IN: { starter: 499, pro: 999, ultra: 2199 },
  INTL: { starter: 19.99, pro: 39.99, ultra: 59.99 },
} as const
const QUARTERLY = {
  IN: { starter: 1199, pro: 2399, ultra: 5999 },
  INTL: { starter: 47.99, pro: 95.99, ultra: 143.99 },
} as const

type Db = ReturnType<typeof createAdminClient>
const region = (r: string | null) => (r === "IN" ? "IN" : "INTL")
const planOf = (p: string | null) => (["starter", "pro", "ultra"].includes(p ?? "") ? (p as "starter" | "pro" | "ultra") : "other")

async function revenue(db: Db) {
  await syncDodoCancellations(db).catch((e) => console.error("Dodo cancel sync failed:", e))
  type P = { id: string; subscription_plan: string | null; pricing_region: string | null; billing_period: string | null; subscription_start_date: string | null; subscription_status: string | null; subscription_type?: string | null }
  const rows: P[] = []
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await db.from("profiles")
      .select("id, subscription_plan, pricing_region, billing_period, subscription_start_date, subscription_status, subscription_type")
      .eq("subscription_type", "premium").order("id").range(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as P[]))
    if (!data || data.length < 1000) break
  }
  const { data: webRows } = await db.from("web_subscriptions").select("user_id, status")
  const webByUser = new Map(((webRows ?? []) as { user_id: string; status: string }[]).map((w) => [w.user_id, w]))
  // Lifetime members look like active Ultra here; they pay once, so no plan and no MRR.
  const { data: life } = await db.from("web_lifetime_members").select("user_id")
  const lifetime = new Set(((life ?? []) as { user_id: string }[]).map((l) => l.user_id))
  const today = startOfTodayIst().getTime()
  const week = Date.now() - 7 * 86_400_000
  const blank = () => ({ starter: 0, pro: 0, ultra: 0, other: 0, IN: 0, INTL: 0, total: 0 })
  const newToday = blank(), newWeek = blank(), active = blank()
  let mrrInr = 0, mrrUsd = 0, cancelled = 0
  const todayRev = { inr: 0, usd: 0 }, weekRev = { inr: 0, usd: 0 }
  for (const raw of rows) {
    const r = withWebsiteStatus(raw, webByUser.get(raw.id))
    if (r.subscription_status === "cancelled") { cancelled++; continue }
    const plan = lifetime.has(r.id) ? "other" : planOf(r.subscription_plan), reg = region(r.pricing_region)
    const bump = (b: ReturnType<typeof blank>) => { b[plan]++; b[reg]++; b.total++ }
    bump(active)
    const t = r.subscription_start_date ? Date.parse(r.subscription_start_date) : 0
    if (t >= today) bump(newToday)
    if (t >= week) bump(newWeek)
    if (plan !== "other") {
      const monthly = r.billing_period === "quarterly" ? QUARTERLY[reg][plan] / 3 : MONTHLY[reg][plan]
      if (reg === "IN") mrrInr += monthly; else mrrUsd += monthly
    }
  }
  // Money actually collected (Dodo, Razorpay, app stores), from the payment ledger, not list prices.
  // Lifetime and one-off payments never show up in profiles, so the ledger is the only true source.
  try {
    const { charges } = await loadLedger(db)
    for (const c of charges) {
      if (c.estimated) continue
      const t = Date.parse(c.at)
      const add = (b: { inr: number; usd: number }) => { if (c.currency === "INR") b.inr += c.amount; else b.usd += c.grossUSD }
      if (t >= today) add(todayRev)
      if (t >= week) add(weekRev)
    }
  } catch {}
  const round = (b: { inr: number; usd: number }) => ({ inr: Math.round(b.inr), usd: Math.round(b.usd * 100) / 100 })
  return { newToday, newWeek, active, cancelled, mrrInr: Math.round(mrrInr), mrrUsd: Math.round(mrrUsd), todayRev: round(todayRev), weekRev: round(weekRev) }
}

/** New people who joined: today (IST), yesterday, this week, and how many of today's are in India. */
async function signups(db: Db) {
  const today = startOfTodayIst()
  const yesterday = new Date(today.getTime() - 86_400_000)
  const weekAgo = new Date(Date.now() - 7 * 86_400_000)
  const count = async (from: Date, to?: Date, region?: string) => {
    let q = db.from("profiles").select("id", { count: "exact", head: true }).gte("created_at", from.toISOString())
    if (to) q = q.lt("created_at", to.toISOString())
    if (region) q = q.eq("pricing_region", region)
    const { count } = await q
    return count ?? 0
  }
  const [todayN, todayIn, yesterdayN, weekN] = await Promise.all([count(today), count(today, undefined, "IN"), count(yesterday, today), count(weekAgo)])
  return { today: todayN, todayIndia: todayIn, yesterday: yesterdayN, week: weekN }
}

async function downtime(db: Db) {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString()
  const byKind: Record<string, number> = {}
  const people = new Set<string>()
  let total = 0, latest: string | null = null
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await db.from("client_health_events").select("kind, user_id, received_at")
      .gte("received_at", since).order("received_at", { ascending: false }).range(from, from + 999)
    if (error) return { available: false as const }
    for (const e of (data ?? []) as { kind: string; user_id: string | null; received_at: string }[]) {
      if (e.kind === "loading_ended") continue // a slow load that finished, not a problem
      byKind[e.kind] = (byKind[e.kind] ?? 0) + 1
      if (e.user_id) people.add(e.user_id)
      total++
      if (!latest) latest = e.received_at
    }
    if (!data || data.length < 1000) break
  }
  const { count: failedApps } = await db.from("live_application_queue").select("id", { count: "exact", head: true })
    .in("status", ["failed", "error"]).gte("completed_at", since)
  return { available: true as const, total, people: people.size, byKind, latest, failedApps: failedApps ?? 0 }
}

async function attention(db: Db) {
  const count = async (build: (q: any) => any) => {
    const { count } = await build(db.from("live_application_queue").select("id", { count: "exact", head: true }))
    return count ?? 0
  }
  const [captcha, otp, blocked, stuck, oldest, keys] = await Promise.all([
    count((q) => q.eq("status", "awaiting_captcha")),
    count((q) => q.eq("status", "awaiting_otp")),
    count((q) => q.eq("status", "blocked")),
    count((q) => q.eq("status", "processing").lt("lease_expires_at", new Date().toISOString())),
    db.from("live_application_queue").select("created_at").eq("status", "pending").order("created_at", { ascending: true }).limit(1),
    db.from("kernel_api_keys").select("status, enabled").eq("enabled", true),
  ])
  const keyRows = (keys.data ?? []) as { status: string }[]
  return {
    captcha, otp, blocked, stuck,
    oldestPending: (oldest.data?.[0] as { created_at: string } | undefined)?.created_at ?? null,
    badKeys: keyRows.filter((k) => k.status === "exhausted" || k.status === "invalid").length,
    keysTotal: keyRows.length,
  }
}

async function notifications(db: Db) {
  const [{ data: mobile }, { data: web }] = await Promise.all([
    db.from("notifications").select("id, title, created_at, audience").neq("audience", "user").order("created_at", { ascending: false }).limit(1),
    db.from("web_push_campaigns").select("id, title, created_at, targeted, delivered, failed, shown, clicked").order("created_at", { ascending: false }).limit(1),
  ])
  let mobileOut: Record<string, unknown> | null = null
  const m = mobile?.[0] as { id: string; title: string; created_at: string; audience: string } | undefined
  if (m) {
    const { data } = await db.rpc("notification_stats", { p_ids: [m.id] })
    const s = data?.[0] as { targeted: number; accepted: number; failed: number; delivered: number; opened: number } | undefined
    mobileOut = { title: m.title, at: m.created_at, audience: m.audience, ...(s ?? {}) }
  }
  const w = web?.[0] as Record<string, unknown> | undefined
  return { mobile: mobileOut, web: w ? { ...w, at: w.created_at } : null }
}

export async function GET(request: Request) {
  return cachedRoute(request, 60_000, async () => {
    const db = createAdminClient()
    const [rev, down, att, notif, sign] = await Promise.allSettled([revenue(db), downtime(db), attention(db), notifications(db), signups(db)])
    const ok = <T,>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : null)
    return NextResponse.json({ revenue: ok(rev), downtime: ok(down), attention: ok(att), notifications: ok(notif), signups: ok(sign), asOf: new Date().toISOString() })
  })
}
