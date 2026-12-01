import type { SupabaseClient } from "@supabase/supabase-js"
import { runLogQuery } from "@/lib/supabase-logs"

export type Platform = "web" | "app" | "both"

/**
 * Where each person uses Iris, from Supabase's request logs: a browser is the
 * website; the iOS app sends CFNetwork/Darwin, the Android app okhttp.
 * Stored in user_platforms (last seen on each), refreshed every 30 minutes.
 */
const APP_UA = "(ua ILIKE '%CFNetwork%' OR ua ILIKE '%Darwin/%' OR ua ILIKE '%okhttp%' OR ua ILIKE '%Expo%')"
const SQL = `
  select subject,
    max(if(${APP_UA}, timestamp, toDateTime64(0, 6))) as app_last,
    max(if(NOT ${APP_UA} AND ua ILIKE '%Mozilla%', timestamp, toDateTime64(0, 6))) as web_last,
    anyIf(if(ua ILIKE '%okhttp%', 'android', 'ios'), ${APP_UA}) as os
  from (
    select timestamp,
      log_attributes['request.sb.jwt.authorization.payload.subject'] as subject,
      log_attributes['request.headers.user_agent'] as ua
    from logs
    where source = 'edge_logs'
      and log_attributes['request.sb.jwt.authorization.payload.role'] = 'authenticated'
      and log_attributes['request.sb.jwt.authorization.payload.subject'] != ''
  )
  group by subject
  limit 20000`

const asIso = (v: unknown): string | null => {
  if (!v) return null
  const s = String(v)
  if (s.startsWith("1970")) return null
  return /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(" ", "T")}Z`
}
const later = (a: string | null | undefined, b: string | null | undefined) =>
  !a ? b ?? null : !b ? a : Date.parse(a) >= Date.parse(b) ? a : b

/** Reads the last `hours` of logs and merges them into user_platforms. */
export async function refreshUserPlatforms(supabase: SupabaseClient, hours = 1): Promise<{ users: number }> {
  const end = new Date()
  const start = new Date(end.getTime() - Math.min(24, hours) * 3600_000 + (hours >= 24 ? 60_000 : 0))
  const res = await runLogQuery(SQL, start, end)
  if (!res.ok) throw new Error(res.error)
  const seen = res.rows
    .map((r) => ({ user_id: String(r.subject), web: asIso(r.web_last), app: asIso(r.app_last), os: (r.os as string) || null }))
    .filter((r) => /^[0-9a-f-]{36}$/i.test(r.user_id) && (r.web || r.app))
  for (let i = 0; i < seen.length; i += 500) {
    const chunk = seen.slice(i, i + 500)
    const { data: existing } = await supabase.from("user_platforms").select("user_id, web_last_seen, app_last_seen, app_os").in("user_id", chunk.map((c) => c.user_id))
    type Prev = { user_id: string; web_last_seen: string | null; app_last_seen: string | null; app_os: string | null }
    const prev = new Map(((existing ?? []) as Prev[]).map((e) => [e.user_id, e]))
    const rows = chunk.map((c) => {
      const p = prev.get(c.user_id)
      return {
        user_id: c.user_id,
        web_last_seen: later(p?.web_last_seen, c.web),
        app_last_seen: later(p?.app_last_seen, c.app),
        app_os: c.app ? c.os : p?.app_os ?? null,
        updated_at: new Date().toISOString(),
      }
    })
    const { error } = await supabase.from("user_platforms").upsert(rows, { onConflict: "user_id" })
    if (error) throw new Error(error.message)
  }
  return { users: seen.length }
}

/** 'web' / 'app' / 'both' for the people who have been seen. */
export async function platformsFor(supabase: SupabaseClient, ids: string[]): Promise<Record<string, { platform: Platform; os: string | null }>> {
  const out: Record<string, { platform: Platform; os: string | null }> = {}
  for (let i = 0; i < ids.length; i += 500) {
    const { data } = await supabase.from("user_platforms").select("user_id, web_last_seen, app_last_seen, app_os").in("user_id", ids.slice(i, i + 500))
    for (const r of (data ?? []) as { user_id: string; web_last_seen: string | null; app_last_seen: string | null; app_os: string | null }[]) {
      const platform: Platform | null = r.web_last_seen && r.app_last_seen ? "both" : r.web_last_seen ? "web" : r.app_last_seen ? "app" : null
      if (platform) out[r.user_id] = { platform, os: r.app_os }
    }
  }
  return out
}
