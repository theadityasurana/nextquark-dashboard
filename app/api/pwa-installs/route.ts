import { cachedRoute } from "@/lib/server-cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { dateInIst } from "@/lib/ist"
import { NextResponse } from "next/server"

/**
 * People who have irisjobs.live on their home screen (the installed web app).
 * From web_funnel_events: pwa_installed (Chrome/Android/desktop report it) and pwa_open
 * (opened from the home screen; the only signal on iPhone). Tracking began 14 Dec 2026.
 * iPhone web push only works for installed web apps, so iPhone push subscribers are
 * added too: that is the only trace of installs from before tracking.
 */
export const maxDuration = 60

const PAGE = 1000
type Row = { created_at: string; event: string; source: string | null; visitor_id: string | null; user_id: string | null }
export type PwaPayload = {
  total: number
  byPlatform: { ios: number; android: number; desktop: number }
  newToday: number
  new7: number
  active30: number
  promptPeople: number
  fromPushOnly: number
  daily: { day: string; installs: number }[]
  error: string | null
}

async function load() {
  try {
    const supabase = createAdminClient()
    const rows: Row[] = []
    for (let from = 0; from < 200000; from += PAGE) {
      const { data, error } = await supabase.from("web_funnel_events")
        .select("created_at, event, source, visitor_id, user_id")
        .in("event", ["pwa_prompt_shown", "pwa_installed", "pwa_open"])
        .order("created_at", { ascending: true }).range(from, from + PAGE - 1)
      if (error) throw new Error(error.message)
      rows.push(...((data ?? []) as Row[]))
      if (!data || data.length < PAGE) break
    }

    // One person across signed-out and signed-in events from the same install.
    const userOf = new Map<string, string>()
    for (const r of rows) if (r.visitor_id && r.user_id) userOf.set(r.visitor_id, r.user_id)
    const who = (r: Row) => r.user_id || (r.visitor_id && userOf.get(r.visitor_id)) || r.visitor_id || `row:${r.created_at}`

    const people = new Map<string, { first: string; last: string; platform: string }>()
    const prompted = new Set<string>()
    for (const r of rows) {
      if (r.event === "pwa_prompt_shown") { prompted.add(who(r)); continue }
      const key = who(r)
      const seen = people.get(key)
      if (seen) seen.last = r.created_at
      else people.set(key, { first: r.created_at, last: r.created_at, platform: r.source || "desktop" })
    }

    const { data: push, error: pushError } = await supabase.from("web_push_subscriptions").select("user_id, user_agent, created_at")
    if (pushError) throw new Error(pushError.message)
    let fromPushOnly = 0
    for (const s of push ?? []) {
      if (!s.user_id || !/iphone|ipad/i.test(s.user_agent ?? "") || people.has(s.user_id)) continue
      people.set(s.user_id, { first: s.created_at, last: s.created_at, platform: "ios" })
      fromPushOnly++
    }

    const now = Date.now()
    const today = dateInIst(new Date(now).toISOString())
    const byPlatform = { ios: 0, android: 0, desktop: 0 }
    const daily = new Map<string, number>()
    let newToday = 0, new7 = 0, active30 = 0
    for (const p of people.values()) {
      byPlatform[p.platform === "ios" || p.platform === "android" ? p.platform : "desktop"]++
      const day = dateInIst(p.first)
      daily.set(day, (daily.get(day) ?? 0) + 1)
      if (day === today) newToday++
      if (now - Date.parse(p.first) < 7 * 864e5) new7++
      if (now - Date.parse(p.last) < 30 * 864e5) active30++
    }
    const body: PwaPayload = {
      total: people.size, byPlatform, newToday, new7, active30, promptPeople: prompted.size, fromPushOnly,
      daily: [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, installs]) => ({ day, installs })),
      error: null,
    }
    return NextResponse.json(body)
  } catch (err) {
    console.error("PWA installs fetch error:", err)
    const body: PwaPayload = { total: 0, byPlatform: { ios: 0, android: 0, desktop: 0 }, newToday: 0, new7: 0, active30: 0, promptPeople: 0, fromPushOnly: 0, daily: [], error: err instanceof Error ? err.message : "Failed to load" }
    return NextResponse.json(body, { status: 500 })
  }
}

export function GET(request: Request) {
  return cachedRoute(request, 60_000, () => load())
}
