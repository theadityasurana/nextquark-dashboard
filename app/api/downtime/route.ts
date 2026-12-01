import { cachedRoute } from "@/lib/server-cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { bucketMinutesFor, loadSupabaseLogs, logsConfigured } from "@/lib/supabase-logs"

export const dynamic = "force-dynamic"

/**
 * Downtime impact: who was hurt when Supabase (Auth / PostgREST / Postgres)
 * misbehaved, over the last 1h and 24h.
 *
 *   · logs       — Supabase's own gateway / auth / Postgres logs: failed and
 *                  very slow requests, and the people (account, or IP when
 *                  signed out) behind them. Has history and covers every app
 *                  version, so it leads the tab.
 *   · experience — client_health_events, reported by the app and the website:
 *                  what people actually saw. Only exists from the release
 *                  that started reporting.
 */

type Metric = "login_failed" | "stuck_loading" | "no_jobs" | "profile_failed"
const IST_OFFSET_MS = 330 * 60_000

/** The ranges the page offers. The logs API caps a window at 24h. */
export const RANGES = [1, 6, 12, 18, 24] as const

/** Start of the IST bucket (`minutes` wide) containing `t`, as an ISO string with +05:30. */
function istBucket(t: number, minutes: number): string {
  const shifted = new Date(t + IST_OFFSET_MS)
  const m = shifted.getUTCMinutes()
  shifted.setUTCMinutes(m - (m % minutes), 0, 0)
  return `${shifted.toISOString().slice(0, 19)}+05:30`
}

/**
 * client_health_impact() buckets hours in UTC, which in IST start at :30.
 * Rebuild the app-report timeline on IST hours from the raw rows (paged:
 * PostgREST stops at 1000 rows).
 */
async function experienceTimelineIst(admin: ReturnType<typeof createAdminClient>, hours: number) {
  const minutes = bucketMinutesFor(hours)
  const since = new Date(Date.now() - hours * 3600_000).toISOString()
  const rows: Array<{ occurred_at: string; kind: string; surface: string; cause: string; device_online: boolean | null; user_id: string | null; device_id: string }> = []
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await admin
      .from("client_health_events")
      .select("occurred_at, kind, surface, cause, device_online, user_id, device_id")
      .gte("occurred_at", since)
      .order("occurred_at", { ascending: true })
      .range(from, from + 999)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }

  const buckets = new Map<string, Record<Metric, Set<string>>>()
  const now = Date.now()
  const steps = Math.ceil((hours * 60) / minutes)
  for (let i = steps - 1; i >= 0; i--) {
    buckets.set(istBucket(now - i * minutes * 60_000, minutes), { login_failed: new Set(), stuck_loading: new Set(), no_jobs: new Set(), profile_failed: new Set() })
  }
  for (const r of rows) {
    if (r.cause === "user_error" || r.cause === "network" || r.device_online === false) continue
    const metric: Metric | null =
      r.kind === "login_failed" ? "login_failed"
      : r.kind === "feed_failed" ? "no_jobs"
      : r.kind === "profile_failed" ? "profile_failed"
      : r.kind === "loading_stuck" ? "stuck_loading"
      : null
    if (!metric) continue
    const b = buckets.get(istBucket(Date.parse(r.occurred_at), minutes))
    if (!b) continue
    const person = r.user_id ?? `device:${r.device_id}`
    b[metric].add(person)
    // A stuck jobs-feed loader also means no jobs, as in client_health_impact().
    if (r.kind === "loading_stuck" && r.surface === "home_feed") b.no_jobs.add(person)
  }
  return [...buckets.entries()].map(([hour, m]) => ({
    hour,
    login_failed: m.login_failed.size,
    stuck_loading: m.stuck_loading.size,
    no_jobs: m.no_jobs.size,
    profile_failed: m.profile_failed.size,
  }))
}

async function load(hours: number) {
  const admin = createAdminClient()
  const [experience, timeline, logs] = await Promise.all([
    admin.rpc("client_health_impact", { p_hours: hours }).then(
      ({ data, error }) => (error ? { error: error.message } : { data }),
      (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }),
    ),
    experienceTimelineIst(admin, hours).catch(() => null),
    logsConfigured() ? loadSupabaseLogs(hours) : Promise.resolve(null),
  ])

  const exp = "data" in experience && experience.data ? { ...experience.data, ...(timeline ? { timeline } : {}) } : null

  return Response.json({
    generatedAt: new Date().toISOString(),
    hours,
    bucketMinutes: bucketMinutesFor(hours),
    experience: exp,
    experienceError: "error" in experience ? experience.error : null,
    logsConfigured: logsConfigured(),
    logs,
  })
}

export function GET(request: Request) {
  const asked = Number(new URL(request.url).searchParams.get("hours") ?? 24)
  const hours = (RANGES as readonly number[]).includes(asked) ? asked : 24
  return cachedRoute(request, 60_000, () => load(hours))
}
