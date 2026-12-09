import { cachedRoute } from "@/lib/server-cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { dateInIst, startOfTodayIst } from "@/lib/ist"
import { NextResponse } from "next/server"
import { loadDodoAttempts } from "@/lib/dodo"
import { loadRazorpayAttempts } from "@/lib/razorpay-web"

/**
 * Website funnel events (irisjobs.live → web_funnel_events, written by /api/event):
 * the exit popup, the free job lists page and the upgrade page's "Get started" button.
 * ?range=all for everything, otherwise the last 30 days. Tracking began 2026-12-07.
 */
export const maxDuration = 60

const PAGE = 1000
const MAX_ROWS = 100000

type Row = { created_at: string; event: string; source: string | null; visitor_id: string | null; user_id: string | null }
export type FunnelStat = { total: number; people: number; today: number }
export type FunnelPayload = {
  events: Record<string, FunnelStat>
  bySource: Record<string, { source: string; total: number; people: number }[]>
  daily: Record<string, string | number>[]
  /** People sent to the payment step in the range who then paid (a successful Dodo or Razorpay payment after it). */
  checkoutPaid: number
  since: string | null
  error: string | null
}

async function load(request: Request) {
  try {
    const supabase = createAdminClient()
    const now = new Date()
    const all = new URL(request.url).searchParams.get("range") === "all"
    const since = all ? null : new Date(now.getTime() - 30 * 864e5).toISOString()
    const todayStart = startOfTodayIst(now).toISOString()

    const rows: Row[] = []
    for (let from = 0; from < MAX_ROWS; from += PAGE) {
      let q = supabase.from("web_funnel_events").select("created_at, event, source, visitor_id, user_id")
        .lte("created_at", now.toISOString()).order("created_at", { ascending: true }).range(from, from + PAGE - 1)
      if (since) q = q.gt("created_at", since)
      const { data, error } = await q
      if (error) throw new Error(error.message)
      rows.push(...((data ?? []) as Row[]))
      if (!data || data.length < PAGE) break
    }

    const who = (r: Row) => r.visitor_id || r.user_id || `row:${r.created_at}`
    const events: FunnelPayload["events"] = {}
    const people = new Map<string, Set<string>>()
    const src = new Map<string, Map<string, { total: number; people: Set<string> }>>()
    const daily = new Map<string, Record<string, number>>()
    for (const r of rows) {
      const e = (events[r.event] ??= { total: 0, people: 0, today: 0 })
      e.total++
      if (r.created_at >= todayStart) e.today++
      if (!people.has(r.event)) people.set(r.event, new Set())
      people.get(r.event)!.add(who(r))
      if (!src.has(r.event)) src.set(r.event, new Map())
      const s = src.get(r.event)!
      const key = r.source || "—"
      if (!s.has(key)) s.set(key, { total: 0, people: new Set() })
      const b = s.get(key)!
      b.total++; b.people.add(who(r))
      const day = dateInIst(r.created_at)
      const d = daily.get(day) ?? {}
      d[r.event] = (d[r.event] ?? 0) + 1
      daily.set(day, d)
    }
    for (const [ev, set] of people) events[ev].people = set.size
    // Paid after reaching the payment step: a successful Dodo or Razorpay payment at or after their first visit in the range.
    const firstStart = new Map<string, number>()
    for (const r of rows) if (r.event === "checkout_start" && r.user_id && !firstStart.has(r.user_id)) firstStart.set(r.user_id, Date.parse(r.created_at))
    let checkoutPaid = 0
    if (firstStart.size) {
      const paid = new Set<string>()
      const [dodoA, rzpA] = await Promise.all([loadDodoAttempts().catch(() => []), loadRazorpayAttempts(supabase)])
      for (const a of [...dodoA, ...rzpA]) {
        const t = a.userId ? firstStart.get(a.userId) : undefined
        if (a.status === "succeeded" && t !== undefined && Date.parse(a.at) >= t) paid.add(a.userId!)
      }
      checkoutPaid = paid.size
    }
    const bySource: FunnelPayload["bySource"] = {}
    for (const [ev, m] of src) {
      bySource[ev] = [...m.entries()].map(([source, v]) => ({ source, total: v.total, people: v.people.size }))
        .sort((a, b) => b.total - a.total)
    }
    const body: FunnelPayload = {
      events,
      bySource,
      daily: [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, ...v })),
      since: rows[0]?.created_at ?? null,
      checkoutPaid,
      error: null,
    }
    return NextResponse.json(body)
  } catch (err) {
    console.error("Funnel events fetch error:", err)
    const body: FunnelPayload = { events: {}, bySource: {}, daily: [], since: null, checkoutPaid: 0, error: err instanceof Error ? err.message : "Failed to load" }
    return NextResponse.json(body, { status: 500 })
  }
}

export function GET(request: Request) {
  return cachedRoute(request, 60_000, () => load(request))
}
