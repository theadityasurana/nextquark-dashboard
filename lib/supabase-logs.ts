/**
 * Supabase's own logs (API gateway, Auth, Postgres), read through the
 * Management API. This is the server-side half of the Downtime tab: which
 * requests failed and how many distinct people / IPs sent them. The client
 * side (what people saw) comes from client_health_events.
 *
 * Needs SUPABASE_ACCESS_TOKEN (a personal access token from
 * supabase.com/dashboard/account/tokens). The logs endpoint accepts at most a
 * 24h window, which is exactly what the tab shows.
 *
 * Each query runs on its own so one unexpected log field only blanks its own
 * panel, never the tab.
 */

export const PROJECT_REF = "widujxpahzlpegzjjpqp"

type Row = Record<string, unknown>
export type LogResult<T> = { ok: true; rows: T[] } | { ok: false; error: string }

// The request/response/JWT columns are nested repeated records; unnest once here.
const EDGE = `
  from edge_logs as t
  cross join unnest(t.metadata) as m
  cross join unnest(m.request) as r
  cross join unnest(m.response) as res
`
const LAST_HOUR = "t.timestamp > timestamp_sub(current_timestamp(), interval 1 hour)"
const FAILED = "(res.status_code >= 500 or res.status_code = 429)"
const SERVICE = `case
    when starts_with(r.path, '/auth/v1') then 'auth'
    when starts_with(r.path, '/rest/v1') then 'postgrest'
    when starts_with(r.path, '/storage/v1') then 'storage'
    when starts_with(r.path, '/functions/v1') then 'functions'
    when starts_with(r.path, '/realtime/v1') then 'realtime'
    else 'other' end`

export const LOG_QUERIES = {
  /** Requests and failures per Supabase service. */
  services: `
    select ${SERVICE} as service,
      count(*) as requests,
      sum(case when res.status_code >= 500 then 1 else 0 end) as errors_5xx,
      sum(case when res.status_code >= 500 and ${LAST_HOUR} then 1 else 0 end) as errors_5xx_1h,
      sum(case when res.status_code = 429 then 1 else 0 end) as rate_limited
    ${EDGE}
    group by service
    order by requests desc`,

  /** Distinct client IPs whose requests failed, per service. Covers signed-out people too. */
  ips: `
    select ${SERVICE} as service,
      count(distinct h.cf_connecting_ip) as ips_24h,
      count(distinct case when ${LAST_HOUR} then h.cf_connecting_ip end) as ips_1h
    ${EDGE}
    cross join unnest(r.headers) as h
    where ${FAILED}
    group by service`,

  /** Distinct signed-in users whose requests failed (JWT subject). */
  users: `
    select ${SERVICE} as service,
      count(distinct p.subject) as users_24h,
      count(distinct case when ${LAST_HOUR} then p.subject end) as users_1h
    ${EDGE}
    cross join unnest(r.sb) as sb
    cross join unnest(sb.jwt) as j
    cross join unnest(j.authorization) as a
    cross join unnest(a.payload) as p
    where ${FAILED} and p.role = 'authenticated'
    group by service`,

  /** Login / sign-up attempts by outcome. 400s are wrong passwords, 5xx/429 are ours. */
  logins: `
    select
      case
        when res.status_code < 300 then 'ok'
        when res.status_code = 429 then 'rate_limited'
        when res.status_code >= 500 then 'server_error'
        else 'rejected' end as outcome,
      count(*) as attempts,
      sum(case when ${LAST_HOUR} then 1 else 0 end) as attempts_1h,
      count(distinct h.cf_connecting_ip) as ips
    ${EDGE}
    cross join unnest(r.headers) as h
    where (starts_with(r.path, '/auth/v1/token') and r.search like '%grant_type=password%')
       or starts_with(r.path, '/auth/v1/signup')
       or (starts_with(r.path, '/auth/v1/token') and r.search like '%grant_type=id_token%')
       or (starts_with(r.path, '/auth/v1/token') and r.search like '%grant_type=pkce%')
    group by outcome`,

  /** Failing endpoints. */
  paths: `
    select ${SERVICE} as service, r.method as method,
      regexp_replace(r.path, '[0-9a-f]{8}-[0-9a-f-]{27}', ':id') as path,
      res.status_code as status, count(*) as n, max(t.timestamp) as last_at
    ${EDGE}
    where ${FAILED}
    group by service, method, path, status
    order by n desc
    limit 15`,

  /** Hourly failed requests per service. */
  timeline: `
    select timestamp_trunc(t.timestamp, hour) as hour, ${SERVICE} as service, count(*) as n
    ${EDGE}
    where ${FAILED}
    group by hour, service
    order by hour`,

  /** Postgres errors, fatals and panics (connection exhaustion, timeouts…). */
  postgres: `
    select p.error_severity as severity,
      substr(t.event_message, 1, 160) as message,
      count(*) as n,
      sum(case when ${LAST_HOUR} then 1 else 0 end) as n_1h,
      max(t.timestamp) as last_at
    from postgres_logs as t
    cross join unnest(t.metadata) as m
    cross join unnest(m.parsed) as p
    where p.error_severity in ('ERROR', 'FATAL', 'PANIC')
    group by severity, message
    order by n desc
    limit 15`,

  /** Auth server errors (GoTrue's own log, beyond the gateway status). */
  auth: `
    select coalesce(m.error, m.msg, substr(t.event_message, 1, 160)) as message,
      m.status as status, count(*) as n,
      sum(case when ${LAST_HOUR} then 1 else 0 end) as n_1h,
      max(t.timestamp) as last_at
    from auth_logs as t
    cross join unnest(t.metadata) as m
    where m.level in ('error', 'fatal') or safe_cast(m.status as int64) >= 500
    group by message, status
    order by n desc
    limit 15`,
} as const

export type LogQueryName = keyof typeof LOG_QUERIES

export function logsConfigured(): boolean {
  return !!process.env.SUPABASE_ACCESS_TOKEN
}

async function runLogQuery(sql: string, start: Date, end: Date): Promise<LogResult<Row>> {
  const token = process.env.SUPABASE_ACCESS_TOKEN
  if (!token) return { ok: false, error: "SUPABASE_ACCESS_TOKEN is not set" }
  const url = new URL(`https://api.supabase.com/v1/projects/${PROJECT_REF}/analytics/endpoints/logs.all`)
  url.searchParams.set("sql", sql)
  url.searchParams.set("iso_timestamp_start", start.toISOString())
  url.searchParams.set("iso_timestamp_end", end.toISOString())
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    })
    const body = (await res.json().catch(() => null)) as { result?: Row[]; error?: unknown } | null
    if (!res.ok || !body || body.error) {
      const err = body?.error
      const msg = typeof err === "string" ? err : err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : `HTTP ${res.status}`
      return { ok: false, error: msg.slice(0, 300) }
    }
    return { ok: true, rows: body.result ?? [] }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Runs every log query over the last 24h. */
export async function loadSupabaseLogs(): Promise<Record<LogQueryName, LogResult<Row>>> {
  const end = new Date()
  const start = new Date(end.getTime() - 24 * 3600_000 + 60_000) // keep inside the 24h limit
  const names = Object.keys(LOG_QUERIES) as LogQueryName[]
  const results = await Promise.all(names.map((n) => runLogQuery(LOG_QUERIES[n], start, end)))
  return Object.fromEntries(names.map((n, i) => [n, results[i]])) as Record<LogQueryName, LogResult<Row>>
}
