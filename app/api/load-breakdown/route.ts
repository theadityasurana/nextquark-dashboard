import { createAdminClient } from "@/lib/supabase/admin"
import { cachedValue } from "@/lib/server-cache"
import { loadBreakdown } from "@/lib/load-breakdown"

export const dynamic = "force-dynamic"
export const maxDuration = 30

/**
 * Where the database load is: right now (who holds connections, what is running), the share of
 * database time by kind of request and by who asked (from the request logs), the heaviest queries,
 * and how full the database has been over time.   GET ?hours=1|6|24
 * Every part is fetched on its own, so one failing part leaves the others on screen.
 */
export async function GET(request: Request) {
  const hours = Math.min(24, Math.max(1, Number(new URL(request.url).searchParams.get("hours")) || 24))
  const db = createAdminClient()
  const part = async <T,>(key: string, ttl: number, fn: () => PromiseLike<{ data: T | null; error: { message: string } | null }>) => {
    try {
      return { ok: true as const, value: await cachedValue(key, ttl, async () => { const { data, error } = await fn(); if (error) throw new Error(error.message); return data as T }, { staleWhileRevalidate: true }) }
    } catch (e) { return { ok: false as const, error: e instanceof Error ? e.message : "failed" } }
  }
  const [now, top, history, breakdown] = await Promise.all([
    part("load-now", 8_000, () => db.rpc("load_now")),
    part("load-top", 60_000, () => db.rpc("load_top_queries", { p_limit: 12 })),
    part(`load-history:${hours}`, 30_000, () => db.rpc("load_history", { p_hours: hours })),
    loadBreakdown(hours),
  ])
  return Response.json({ hours, now, top, history, breakdown })
}
