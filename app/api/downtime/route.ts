import { cachedRoute } from "@/lib/server-cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { loadSupabaseLogs, logsConfigured } from "@/lib/supabase-logs"

export const dynamic = "force-dynamic"

/**
 * Downtime impact: who was hurt when Supabase (Auth / PostgREST / Postgres)
 * misbehaved, over the last 1h and 24h.
 *
 *   · experience — client_health_events, reported by the app and the website:
 *                  failed logins, stuck loading screens, feeds that never came.
 *                  Counted per person (user, or device when signed out).
 *   · logs       — Supabase's own gateway / auth / Postgres logs: failed
 *                  requests and the distinct users and IPs behind them.
 */
async function load() {
  const admin = createAdminClient()
  const [experience, logs] = await Promise.all([
    admin.rpc("client_health_impact").then(
      ({ data, error }) => (error ? { error: error.message } : { data }),
      (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }),
    ),
    logsConfigured() ? loadSupabaseLogs() : Promise.resolve(null),
  ])

  return Response.json({
    generatedAt: new Date().toISOString(),
    experience: "data" in experience ? experience.data : null,
    experienceError: "error" in experience ? experience.error : null,
    logsConfigured: logsConfigured(),
    logs,
  })
}

export function GET(request: Request) {
  return cachedRoute(request, 60_000, load)
}
