import { createAdminClient } from "@/lib/supabase/admin"
import { cachedValue, invalidateCached } from "@/lib/server-cache"
import { cleanConfig, type LoadShedConfig, type LoadShedStatus } from "@/lib/load-shed"

export const dynamic = "force-dynamic"

const status = () =>
  cachedValue("load-shed-status", 10_000, async () => {
    const { data, error } = await createAdminClient().rpc("load_shed_status")
    if (error) throw new Error(error.message)
    return data as LoadShedStatus
  }, { staleWhileRevalidate: true })

/** ?brief=1 → just the level, for the banner. Otherwise the full picture for the Settings card. */
export async function GET(request: Request) {
  try {
    const s = await status()
    if (new URL(request.url).searchParams.get("brief") === "1") {
      return Response.json({ effective: s.effective, enabled: s.config.enabled, since: s.state.since, reason: s.state.reason, mode: s.config.mode })
    }
    return Response.json(s)
  } catch (e) {
    // The database cannot answer at all: that is itself the clearest sign of pressure.
    return Response.json({ unreachable: true, error: e instanceof Error ? e.message : "unreachable" }, { status: 200 })
  }
}

/**
 * Saves the protection settings (stored in site_switches row "load_shed", not in the general
 * settings, so saving other pages can never overwrite it).
 * Body: { config: Partial<LoadShedConfig> }  or  { gateJobs: boolean } to wrap/unwrap the scheduled jobs.
 */
export async function PUT(request: Request) {
  let body: { config?: Partial<LoadShedConfig>; gateJobs?: boolean }
  try { body = await request.json() } catch { return Response.json({ error: "Invalid request." }, { status: 400 }) }
  const db = createAdminClient()
  if (typeof body.gateJobs === "boolean") {
    const { data, error } = await db.rpc("load_shed_gate_cron", { p_enable: body.gateJobs })
    if (error) return Response.json({ error: error.message }, { status: 500 })
    invalidateCached("load-shed")
    return Response.json({ ok: true, changed: data })
  }
  if (!body.config) return Response.json({ error: "Nothing to save." }, { status: 400 })
  const cfg = cleanConfig(body.config)
  const { enabled, ...value } = cfg
  const { error } = await db.from("site_switches").upsert({ key: "load_shed", enabled, value, updated_at: new Date().toISOString() }, { onConflict: "key" })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  invalidateCached("load-shed")
  return Response.json({ ok: true, config: cfg })
}
