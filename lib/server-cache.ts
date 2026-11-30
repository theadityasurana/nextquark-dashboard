import { after } from "next/server"

/**
 * In-process cache for expensive GET routes.
 *
 * Within the TTL a response comes straight from memory. After it, the old response
 * is returned immediately and refreshed in the background. If Supabase fails, the
 * last good response keeps being served, so a 520 or 521 from its gateway doesn't
 * blank a dashboard tab.
 */

interface Entry {
  body: unknown
  storedAt: number
}

/** Past this age a response is too old to show, so the request waits for a new one. */
const MAX_STALE_MS = 15 * 60_000

const entries = new Map<string, Entry>()
const inFlight = new Map<string, Promise<unknown>>()

type Handler = () => Promise<Response>

const hasErrorBody = (body: unknown) => !!(body && typeof body === "object" && "error" in body && (body as { error: unknown }).error)

function runLoad(key: string, handler: Handler): Promise<unknown> {
  const running = inFlight.get(key)
  if (running) return running
  const load = (async () => {
    const res = await handler()
    const body = await res.clone().json().catch(() => undefined)
    if (!res.ok || body === undefined || hasErrorBody(body)) throw new RouteFailure(res, body)
    entries.set(key, { body, storedAt: Date.now() })
    return body
  })().finally(() => inFlight.delete(key))
  inFlight.set(key, load)
  return load
}

class RouteFailure extends Error {
  constructor(
    readonly response: Response,
    readonly body: unknown,
  ) {
    super(`route answered ${response.status}`)
  }
}

const respond = (body: unknown, state: string) => Response.json(body, { headers: { "x-nq-cache": state } })

/** Serves a GET route through the cache. The x-nq-fresh header skips it, for Refresh buttons. */
export async function cachedRoute(request: Request, ttlMs: number, handler: Handler): Promise<Response> {
  const url = new URL(request.url)
  const key = url.pathname + url.search
  const entry = entries.get(key)
  const age = entry ? Date.now() - entry.storedAt : Infinity
  const force = request.headers.get("x-nq-fresh") === "1"

  if (entry && !force) {
    if (age < ttlMs) return respond(entry.body, "hit")
    if (age < MAX_STALE_MS) {
      const refresh = runLoad(key, handler).catch(() => {})
      try {
        // Keeps a serverless function alive until the refresh is stored.
        after(() => refresh)
      } catch {}
      return respond(entry.body, "stale")
    }
  }

  try {
    return respond(await runLoad(key, handler), "miss")
  } catch (err) {
    if (entry) return respond(entry.body, "stale-after-error")
    if (err instanceof RouteFailure) return err.response
    throw err
  }
}

/** The same idea for one value inside a route: fresh within the TTL, last good value on failure. */
export async function cachedValue<T>(
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  opts: { staleWhileRevalidate?: boolean } = {},
): Promise<T> {
  const entry = entries.get(key)
  const age = entry ? Date.now() - entry.storedAt : Infinity
  if (entry && age < ttlMs) return entry.body as T
  const start = () => {
    const existing = inFlight.get(key) as Promise<T> | undefined
    if (existing) return existing
    const running = load()
      .then((body) => {
        entries.set(key, { body, storedAt: Date.now() })
        return body
      })
      .finally(() => inFlight.delete(key))
    inFlight.set(key, running)
    return running
  }
  // Slow loads (thousands of users, many queries): answer from the last good
  // value at once and refresh behind it, so a page never waits on the reload.
  if (opts.staleWhileRevalidate && entry && age < MAX_STALE_MS) {
    const refresh = start().catch(() => {})
    try {
      after(() => refresh)
    } catch {}
    return entry.body as T
  }
  try {
    return await start()
  } catch (err) {
    if (entry) return entry.body as T
    throw err
  }
}

export function clearServerCache(): void {
  entries.clear()
  inFlight.clear()
}

/** Drop cached values whose key starts with the prefix (after a write). */
export function invalidateCached(prefix: string): void {
  for (const k of [...entries.keys()]) if (k.startsWith(prefix)) entries.delete(k)
}

/** Run `fn` over cached values whose key starts with the prefix (to patch them in place). */
export function forEachCached<T>(prefix: string, fn: (value: T) => void): void {
  for (const [k, e] of entries) if (k.startsWith(prefix)) fn(e.body as T)
}
