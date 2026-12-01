import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * How many times an application may run before it is marked failed. Set from
 * the Live Queue page (settings.ui_preferences.retriesEnabled / maxAttempts).
 * Off = one attempt, no retries. Default: on, 3 attempts (the old fixed value).
 */
export const DEFAULT_MAX_ATTEMPTS = 3
export const MAX_ATTEMPTS_LIMIT = 6

export interface RetryPolicy { enabled: boolean; maxAttempts: number }

export function parseRetryPolicy(prefs: unknown): RetryPolicy {
  const p = (prefs && typeof prefs === "object" ? prefs : {}) as Record<string, unknown>
  const enabled = p.retriesEnabled !== false
  const n = Math.round(Number(p.maxAttempts))
  const maxAttempts = Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_ATTEMPTS_LIMIT) : DEFAULT_MAX_ATTEMPTS
  return { enabled, maxAttempts }
}

/** Attempts allowed for one run under the policy. */
export function attemptsAllowed(policy: RetryPolicy): number {
  return policy.enabled ? Math.max(1, policy.maxAttempts) : 1
}

let cached: { at: number; policy: RetryPolicy } | null = null

/** Reads the policy (cached 30s: runs check it often, admins change it rarely). */
export async function loadRetryPolicy(supabase: SupabaseClient): Promise<RetryPolicy> {
  if (cached && Date.now() - cached.at < 30_000) return cached.policy
  try {
    const { data } = await supabase.from("settings").select("ui_preferences").eq("id", 1).maybeSingle()
    const policy = parseRetryPolicy(data?.ui_preferences)
    cached = { at: Date.now(), policy }
    return policy
  } catch {
    return cached?.policy ?? { enabled: true, maxAttempts: DEFAULT_MAX_ATTEMPTS }
  }
}
