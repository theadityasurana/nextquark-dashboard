/**
 * Where the database load comes from. Every request to the database API is in Supabase's
 * request log with how long it took upstream (origin_time = time waiting for and using the
 * database). Summing that per kind of request, and per who asked, gives "share of database
 * time" — the closest honest answer to "what is using the load".
 */
import { runLogQuery, logsConfigured } from "@/lib/supabase-logs"

export const SOURCES = ["people", "dashboard", "other"] as const
export type Source = (typeof SOURCES)[number]
export const SOURCE_LABEL: Record<Source, string> = {
  people: "People using the app and website",
  dashboard: "This dashboard, workers and background functions",
  other: "Other",
}

const A = (k: string) => `log_attributes['${k}']`
const PATH = A("request.path")
const STATUS = `toInt32OrZero(${A("response.status_code")})`
const ROLE = A("request.sb.jwt.authorization.payload.role")
const ORIGIN_MS = `toFloat64OrZero(${A("response.origin_time")})`

/** Plain-language names for kinds of request. Order matters: first match wins. */
export const CATEGORY_RULES: { id: string; label: string; test: string }[] = [
  { id: "feed", label: "Job feed searches", test: `startsWith(${PATH}, '/rest/v1/rpc/search_jobs')` },
  { id: "rpc", label: "Other database functions", test: `startsWith(${PATH}, '/rest/v1/rpc/')` },
  { id: "jobs", label: "Jobs and companies lists", test: `(startsWith(${PATH}, '/rest/v1/jobs') or startsWith(${PATH}, '/rest/v1/companies') or startsWith(${PATH}, '/rest/v1/user_job_cache'))` },
  { id: "profiles", label: "People's profiles", test: `startsWith(${PATH}, '/rest/v1/profiles')` },
  { id: "queue", label: "Application queue", test: `startsWith(${PATH}, '/rest/v1/live_application_queue')` },
  { id: "runlogs", label: "Application run logs", test: `startsWith(${PATH}, '/rest/v1/application_logs')` },
  { id: "auth", label: "Sign-in and accounts", test: `startsWith(${PATH}, '/auth/v1')` },
  { id: "storage", label: "File storage", test: `startsWith(${PATH}, '/storage/v1')` },
  { id: "functions", label: "Edge functions", test: `startsWith(${PATH}, '/functions/v1')` },
  { id: "realtime", label: "Live updates (Realtime)", test: `startsWith(${PATH}, '/realtime/v1')` },
]
const FIXED_LABEL: Record<string, string> = { ...Object.fromEntries(CATEGORY_RULES.map((c) => [c.id, c.label])), other: "Other" }
/** "t:site_switches" -> "Table: site switches". */
export const categoryLabel = (id: string) => FIXED_LABEL[id] ?? (id.startsWith("t:") ? `Table: ${id.slice(2).replace(/_/g, " ")}` : id)
export const CATEGORY_LABEL = new Proxy(FIXED_LABEL, { get: (t, k: string) => categoryLabel(k) }) as Record<string, string>

// Any other table gets its own line ("t:site_switches"), so nothing hides in a vague "everything else".
const TABLE_ID_SQL = `concat('t:', extract(${PATH}, '^/rest/v1/([a-zA-Z0-9_]+)'))`
const CATEGORY_SQL = `multiIf(${CATEGORY_RULES.map((c) => `${c.test}, '${c.id}'`).join(", ")}, startsWith(${PATH}, '/rest/v1/'), ${TABLE_ID_SQL}, 'other')`
const SOURCE_SQL = `multiIf(${ROLE} = 'service_role', 'dashboard', ${ROLE} = '' or ${ROLE} = 'authenticated' or ${ROLE} = 'anon', 'people', 'other')`

export const bucketMinutesForHours = (hours: number) => (hours <= 1 ? 5 : hours <= 6 ? 15 : 60)

export const breakdownSql = (bucketMinutes: number) => `
  select formatDateTime(toStartOfInterval(timestamp, INTERVAL ${bucketMinutes} MINUTE), '%Y-%m-%dT%H:%i:00Z') as bucket,
         ${CATEGORY_SQL} as category, ${SOURCE_SQL} as who,
         count() as requests, round(sum(${ORIGIN_MS})) as db_ms,
         countIf(${STATUS} >= 500 or ${STATUS} = 429) as failed
    from logs
   where source = 'edge_logs' and match(${PATH}, '^/(rest|auth|storage|functions|realtime)/v1/')
   group by bucket, category, who
   order by bucket
   limit 4000`

export interface RawRow { bucket: string; category: string; who: string; requests: number | string; db_ms: number | string; failed: number | string }
export interface Slice { id: string; label: string; requests: number; dbSeconds: number; failed: number; sharePct: number }
export interface Breakdown {
  totalRequests: number
  totalDbSeconds: number
  totalFailed: number
  byCategory: Slice[]
  bySource: Slice[]
  /** Per time bucket: seconds of database time for each category (for a stacked chart). */
  timeline: { bucket: string; total: number; [category: string]: number | string }[]
  /** For each category, which source drives it (share of its database time from the dashboard side). */
  dashboardShareByCategory: Record<string, number>
}

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

/** Pure: turns grouped log rows into shares, a ranking and a timeline. */
export function summarizeBreakdown(rows: RawRow[]): Breakdown {
  const cat = new Map<string, { requests: number; ms: number; failed: number }>()
  const src = new Map<string, { requests: number; ms: number; failed: number }>()
  const catDash = new Map<string, number>()
  const buckets = new Map<string, Record<string, number>>()
  let totalMs = 0, totalReq = 0, totalFailed = 0
  const add = (m: Map<string, { requests: number; ms: number; failed: number }>, k: string, r: number, ms: number, f: number) => {
    const cur = m.get(k) ?? { requests: 0, ms: 0, failed: 0 }
    cur.requests += r; cur.ms += ms; cur.failed += f; m.set(k, cur)
  }
  for (const r of rows) {
    const reqs = num(r.requests), ms = num(r.db_ms), failed = num(r.failed)
    totalMs += ms; totalReq += reqs; totalFailed += failed
    add(cat, r.category, reqs, ms, failed)
    add(src, r.who, reqs, ms, failed)
    if (r.who === "dashboard") catDash.set(r.category, (catDash.get(r.category) ?? 0) + ms)
    const b = buckets.get(r.bucket) ?? {}
    b[r.category] = (b[r.category] ?? 0) + ms / 1000
    buckets.set(r.bucket, b)
  }
  const slices = (m: Map<string, { requests: number; ms: number; failed: number }>, labels: Record<string, string>): Slice[] =>
    [...m.entries()]
      .map(([id, v]) => ({ id, label: labels[id] ?? id, requests: v.requests, dbSeconds: Math.round(v.ms / 1000), failed: v.failed, sharePct: totalMs > 0 ? Math.round((1000 * v.ms) / totalMs) / 10 : 0 }))
      .sort((a, b) => b.dbSeconds - a.dbSeconds)
  return {
    totalRequests: totalReq,
    totalDbSeconds: Math.round(totalMs / 1000),
    totalFailed,
    byCategory: slices(cat, CATEGORY_LABEL),
    bySource: slices(src, SOURCE_LABEL as Record<string, string>),
    timeline: [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([bucket, v]) => ({ bucket, total: Object.values(v).reduce((s, x) => s + x, 0), ...v })),
    dashboardShareByCategory: Object.fromEntries([...cat.entries()].map(([id, v]) => [id, v.ms > 0 ? Math.round((100 * (catDash.get(id) ?? 0)) / v.ms) : 0])),
  }
}

const CACHE_MS = 2 * 60_000
const cache = new Map<number, { at: number; value: Breakdown }>()

/** Loads and summarizes the last `hours` (1–24). Cached 2 min; a failed refresh keeps the last good answer. */
export async function loadBreakdown(hours: number): Promise<{ ok: true; value: Breakdown; fetchedAt: string } | { ok: false; error: string }> {
  const h = Math.min(24, Math.max(1, Math.round(hours)))
  const hit = cache.get(h)
  if (hit && Date.now() - hit.at < CACHE_MS) return { ok: true, value: hit.value, fetchedAt: new Date(hit.at).toISOString() }
  if (!logsConfigured()) return { ok: false, error: "SUPABASE_ACCESS_TOKEN is not set" }
  const end = new Date()
  const start = new Date(end.getTime() - h * 3600_000 + (h === 24 ? 60_000 : 0))
  const res = await runLogQuery(breakdownSql(bucketMinutesForHours(h)), start, end)
  if (!res.ok) return hit ? { ok: true, value: hit.value, fetchedAt: new Date(hit.at).toISOString() } : { ok: false, error: res.error }
  const value = summarizeBreakdown(res.rows as unknown as RawRow[])
  cache.set(h, { at: Date.now(), value })
  return { ok: true, value, fetchedAt: end.toISOString() }
}
