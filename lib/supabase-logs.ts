/**
 * Supabase's own logs (API gateway, Auth, Postgres), read through the
 * Management API. This is the server-side half of the Downtime tab: which
 * requests failed and how many distinct people / IPs sent them. The client
 * side (what people saw) comes from client_health_events.
 *
 * Needs SUPABASE_ACCESS_TOKEN (a personal access token from
 * supabase.com/dashboard/account/tokens).
 *
 * Endpoint: GET /v1/projects/{ref}/analytics/endpoints/logs — ClickHouse SQL
 * over one `logs` table (`source`, `timestamp`, `event_message`, and a
 * string map `log_attributes`). Windows are capped at 24h. The API allows
 * ~10 requests a minute, so the queries are few, results are cached here
 * for a few minutes, and a rate-limited refresh keeps the last good result.
 *
 * Field names below were checked against this project's live logs on
 * 2026-12-01. Each query fails on its own, so one changed field only blanks
 * its own panel.
 */

export const PROJECT_REF = "widujxpahzlpegzjjpqp"

type Row = Record<string, unknown>
export type LogResult<T> = { ok: true; rows: T[] } | { ok: false; error: string }

const A = (key: string) => `log_attributes['${key}']`
const STATUS = `toInt32OrZero(${A("response.status_code")})`
const PATH = A("request.path")
const SEARCH = A("request.search")
const IP = A("request.headers.cf_connecting_ip")
const SUBJECT = A("request.sb.jwt.authorization.payload.subject")
const ROLE = A("request.sb.jwt.authorization.payload.role")
const LAST_HOUR = "timestamp > now() - INTERVAL 1 HOUR"
const FAILED = `(${STATUS} >= 500 or ${STATUS} = 429)`
const SERVICE = `multiIf(
    startsWith(${PATH}, '/auth/v1'), 'auth',
    startsWith(${PATH}, '/rest/v1'), 'postgrest',
    startsWith(${PATH}, '/storage/v1'), 'storage',
    startsWith(${PATH}, '/functions/v1'), 'functions',
    startsWith(${PATH}, '/realtime/v1'), 'realtime',
    'other')`
// Password, Apple/Google (id_token) and OAuth (pkce) sign-ins, plus sign-ups.
const LOGIN = `((startsWith(${PATH}, '/auth/v1/token') and match(${SEARCH}, 'grant_type=(password|id_token|pkce)')) or startsWith(${PATH}, '/auth/v1/signup'))`
const LOGIN_BAD = `(${LOGIN} and ${FAILED})`
const USER_FAILED = `${FAILED} and ${ROLE} = 'authenticated' and ${SUBJECT} != ''`
// Real people only: the dashboard and workers call with the service role.
const PERSON_TRAFFIC = `${ROLE} != 'service_role'`
// A person: their account when signed in, else their IP.
const PERSON = `if(${SUBJECT} != '', ${SUBJECT}, concat('ip:', ${IP}))`
const ORIGIN_MS = `toFloat64OrZero(${A("response.origin_time")})`
// Waited on a spinner: over 10s, or the gateway gave up (504, Cloudflare 520–524).
const SLOW = `(${ORIGIN_MS} > 10000 or ${STATUS} = 504 or (${STATUS} >= 520 and ${STATUS} <= 524))`
const JOBS_FEED = `(startsWith(${PATH}, '/rest/v1/rpc/search_jobs') or startsWith(${PATH}, '/rest/v1/jobs') or startsWith(${PATH}, '/rest/v1/user_job_cache'))`
const PROFILE = `startsWith(${PATH}, '/rest/v1/profiles')`
const APP_PATH = `match(${PATH}, '^/(rest|auth|storage|functions)/v1/')`
const IMPACT = {
  affected: `${APP_PATH} and (${FAILED} or ${SLOW})`,
  login_failed: LOGIN_BAD,
  stuck_loading: `${APP_PATH} and ${SLOW}`,
  no_jobs: `${JOBS_FEED} and (${FAILED} or ${SLOW})`,
  profile_failed: `${PROFILE} and (${FAILED} or ${SLOW})`,
}
/** Chart bucket in IST: 5 min for 1h, 15 min up to 6h, else hourly. */
export const bucketMinutesFor = (hours: number) => (hours <= 1 ? 5 : hours <= 6 ? 15 : 60)
const istBucket = (minutes: number) =>
  `formatDateTime(toStartOfInterval(timestamp, INTERVAL ${minutes} MINUTE, 'Asia/Kolkata'), '%Y-%m-%dT%H:%i:00+05:30', 'Asia/Kolkata')`

/** Fields named *_24h mean "in the selected range" (up to 24h); *_1h is always the last hour. */
export const logQueries = (bucketMinutes: number) => ({
  /**
   * Per service: requests, failures, and the distinct signed-in users and IPs
   * behind the failures. The auth row also carries login-attempt outcomes.
   */
  services: `
    select ${SERVICE} as service,
      count() as requests,
      countIf(${STATUS} >= 500) as errors_5xx,
      countIf(${STATUS} >= 500 and ${LAST_HOUR}) as errors_5xx_1h,
      countIf(${STATUS} = 429) as rate_limited,
      uniqExactIf(${SUBJECT}, ${USER_FAILED}) as users_24h,
      uniqExactIf(${SUBJECT}, ${USER_FAILED} and ${LAST_HOUR}) as users_1h,
      uniqExactIf(${IP}, ${FAILED} and ${IP} != '' and ${PERSON_TRAFFIC}) as ips_24h,
      uniqExactIf(${IP}, ${FAILED} and ${IP} != '' and ${PERSON_TRAFFIC} and ${LAST_HOUR}) as ips_1h,
      countIf(${LOGIN}) as login_attempts,
      countIf(${LOGIN} and ${STATUS} >= 400 and ${STATUS} < 500 and ${STATUS} != 429) as login_rejected,
      countIf(${LOGIN_BAD}) as login_failed,
      countIf(${LOGIN_BAD} and ${LAST_HOUR}) as login_failed_1h,
      uniqExactIf(${IP}, ${LOGIN_BAD} and ${IP} != '') as login_failed_ips,
      uniqExactIf(${IP}, ${LOGIN_BAD} and ${IP} != '' and ${LAST_HOUR}) as login_failed_ips_1h
    from logs
    where source = 'edge_logs'
    group by service
    order by requests desc
    limit 20`,

  /**
   * People hurt, last 24h and last hour: any failure or long wait, failed
   * logins, long waits (loading screens), the jobs feed, the profile.
   * A person is their account, or their IP when signed out.
   */
  impact: `
    select
      ${Object.entries(IMPACT).map(([k, c]) => `uniqExactIf(${PERSON}, ${c}) as ${k}_24h,
      uniqExactIf(${PERSON}, ${c} and ${LAST_HOUR}) as ${k}_1h,
      uniqExactIf(${PERSON}, ${c} and ${SUBJECT} != '') as ${k}_signed_in`).join(",\n      ")}
    from logs
    where source = 'edge_logs' and ${PERSON_TRAFFIC}
    limit 1`,

  /** The same, per IST hour. */
  impact_timeline: `
    select ${istBucket(bucketMinutes)} as hour,
      ${Object.entries(IMPACT).map(([k, c]) => `uniqExactIf(${PERSON}, ${c}) as ${k}`).join(",\n      ")}
    from logs
    where source = 'edge_logs' and ${PERSON_TRAFFIC}
    group by hour
    order by hour
    limit 100`,

  /** Hourly failed requests per service (IST hours). */
  timeline: `
    select ${istBucket(bucketMinutes)} as hour, ${SERVICE} as service, count() as n
    from logs
    where source = 'edge_logs' and ${FAILED}
    group by hour, service
    order by hour
    limit 500`,

  /** Failing endpoints. */
  paths: `
    select ${SERVICE} as service, ${A("request.method")} as method,
      replaceRegexpAll(${PATH}, '[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}', ':id') as path,
      ${STATUS} as status,
      count() as n,
      uniqExactIf(${SUBJECT}, ${ROLE} = 'authenticated' and ${SUBJECT} != '') as users,
      max(timestamp) as last_at
    from logs
    where source = 'edge_logs' and ${FAILED}
    group by service, method, path, status
    order by n desc
    limit 15`,

  /** Postgres errors, fatals and panics (connection exhaustion, timeouts…). */
  postgres: `
    select ${A("parsed.error_severity")} as severity,
      substring(event_message, 1, 160) as message,
      count() as n,
      countIf(${LAST_HOUR}) as n_1h,
      max(timestamp) as last_at
    from logs
    where source = 'postgres_logs' and ${A("parsed.error_severity")} in ('ERROR', 'FATAL', 'PANIC')
    group by severity, message
    order by n desc
    limit 15`,

  /** Auth server errors (its own log, beyond the gateway status). */
  auth: `
    select
      substring(if(${A("error")} != '', ${A("error")}, if(${A("msg")} != '', ${A("msg")}, event_message)), 1, 160) as message,
      ${A("error_code")} as error_code,
      toInt32OrZero(${A("status")}) as status,
      ${A("path")} as path,
      count() as n,
      countIf(${LAST_HOUR}) as n_1h,
      uniqExactIf(${A("user_id")}, ${A("user_id")} != '') as users,
      max(timestamp) as last_at
    from logs
    where source = 'auth_logs'
      and (${A("level")} in ('error', 'fatal') or toInt32OrZero(${A("status")}) >= 500)
    group by message, error_code, status, path
    order by n desc
    limit 15`,
})

export type LogQueryName = keyof ReturnType<typeof logQueries>
export type SupabaseLogs = Record<LogQueryName, LogResult<Row>> & { fetchedAt: string; hours: number; bucketMinutes: number }

export function logsConfigured(): boolean {
  return !!process.env.SUPABASE_ACCESS_TOKEN
}

export async function runLogQuery(sql: string, start: Date, end: Date): Promise<LogResult<Row>> {
  const token = process.env.SUPABASE_ACCESS_TOKEN
  if (!token) return { ok: false, error: "SUPABASE_ACCESS_TOKEN is not set" }
  const url = new URL(`https://api.supabase.com/v1/projects/${PROJECT_REF}/analytics/endpoints/logs`)
  url.searchParams.set("sql", sql)
  url.searchParams.set("iso_timestamp_start", start.toISOString())
  url.searchParams.set("iso_timestamp_end", end.toISOString())
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(25_000),
      cache: "no-store",
    })
    const body = (await res.json().catch(() => null)) as { result?: Row[]; error?: unknown; message?: string } | null
    if (!res.ok || !body || body.error) {
      const err = body?.error ?? body?.message
      const msg = typeof err === "string" ? err : err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : `HTTP ${res.status}`
      return { ok: false, error: res.status === 429 ? "Supabase logs API rate limit hit; try again in a minute" : msg.slice(0, 300) }
    }
    return { ok: true, rows: body.result ?? [] }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

const CACHE_MS = 3 * 60_000
const cache = new Map<number, SupabaseLogs>()
const inFlight = new Map<number, Promise<SupabaseLogs>>()

/**
 * Runs every log query over the last `hours` (1–24; the logs API caps a window
 * at 24h). Cached per range for a few minutes; a query that fails on refresh
 * keeps its last good result.
 */
export function loadSupabaseLogs(hours = 24): Promise<SupabaseLogs> {
  const h = Math.min(24, Math.max(1, Math.round(hours)))
  const hit = cache.get(h)
  if (hit && Date.now() - Date.parse(hit.fetchedAt) < CACHE_MS) return Promise.resolve(hit)
  const running = inFlight.get(h)
  if (running) return running
  const load = (async () => {
    const end = new Date()
    const start = new Date(end.getTime() - h * 3600_000 + (h === 24 ? 60_000 : 0)) // inside the 24h cap after minute rounding
    const bucketMinutes = bucketMinutesFor(h)
    const queries = logQueries(bucketMinutes)
    const names = Object.keys(queries) as LogQueryName[]
    const results = await Promise.all(names.map((n) => runLogQuery(queries[n], start, end)))
    const prev = cache.get(h)
    const next = { fetchedAt: end.toISOString(), hours: h, bucketMinutes } as SupabaseLogs
    names.forEach((n, i) => {
      next[n] = !results[i].ok && prev?.[n]?.ok ? prev[n] : results[i]
    })
    cache.set(h, next)
    return next
  })().finally(() => inFlight.delete(h))
  inFlight.set(h, load)
  return load
}
