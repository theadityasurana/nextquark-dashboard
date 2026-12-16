/**
 * Pool of Kernel API keys, managed from Settings.
 *
 * Replaces rotating KERNEL_API_KEY in Vercel by hand. The active key is the
 * first enabled one, in the order added, that still has credit. When it runs
 * out (or Kernel rejects it) it is marked and the next key takes over on the
 * next run — no redeploy.
 *
 * Credit comes from Kernel's `GET /org/usage`, which Kernel caches for 5
 * minutes, so a key that runs dry is noticed within a few minutes.
 */

import { createAdminClient } from "./supabase/admin"

export type KeyStatus = "unknown" | "active" | "exhausted" | "invalid"

export interface KernelKeyRow {
  id: string
  label: string | null
  api_key: string
  enabled: boolean
  status: KeyStatus
  remaining_usd: number | null
  allowance_usd: number | null
  gross_spend_usd: number | null
  checked_at: string | null
  last_error: string | null
  created_at: string
}

/** A key's status is re-read after this long; Kernel itself caches for 5 minutes. */
const RECHECK_MS = 2 * 60_000
/** How long a chosen key is reused before the pool is looked at again. */
const PICK_TTL_MS = 30_000

export interface UsageResult {
  status: KeyStatus
  remaining_usd: number | null
  allowance_usd: number | null
  gross_spend_usd: number | null
  last_error: string | null
}

/** Ask Kernel what a key has left. Never throws. */
export async function checkKernelKey(apiKey: string): Promise<UsageResult> {
  try {
    const res = await fetch("https://api.onkernel.com/org/usage", {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    })
    if (res.status === 401) return { status: "invalid", remaining_usd: null, allowance_usd: null, gross_spend_usd: null, last_error: "Kernel rejected this key (401)" }
    if (res.status === 403) {
      // 403 is either billing-blocked or a project-scoped key that may not read org usage.
      return { status: "invalid", remaining_usd: null, allowance_usd: null, gross_spend_usd: null, last_error: "Kernel refused this key (403): billing blocked, or not an org-level key" }
    }
    if (!res.ok) return { status: "unknown", remaining_usd: null, allowance_usd: null, gross_spend_usd: null, last_error: `Kernel answered ${res.status}` }
    const u = await res.json()
    const remaining = u.credits?.remaining_usd == null ? null : Number(u.credits.remaining_usd)
    return {
      status: remaining != null && remaining <= 0 ? "exhausted" : "active",
      remaining_usd: remaining,
      allowance_usd: u.credits?.allowance_usd == null ? null : Number(u.credits.allowance_usd),
      gross_spend_usd: u.gross_spend_usd == null ? null : Number(u.gross_spend_usd),
      last_error: null,
    }
  } catch (err) {
    return { status: "unknown", remaining_usd: null, allowance_usd: null, gross_spend_usd: null, last_error: err instanceof Error ? err.message : "Could not reach Kernel" }
  }
}

/**
 * Kernel stops a key's writes ("Organization plan needs payment method") the moment its
 * credit is spent, but /org/usage keeps showing the old balance for minutes. A key we saw
 * refused that way is held as exhausted for this long, whatever the usage endpoint says.
 */
const BLOCK_HOLD_MS = 30 * 60_000
const BLOCK_MARK = "Blocked by Kernel"
export const BILLING_BLOCK_RE = /plan needs payment method|write operations are blocked/i

const heldBlocked = (r: KernelKeyRow) =>
  r.status === "exhausted" && !!r.last_error?.startsWith(BLOCK_MARK) && !!r.checked_at && Date.now() - new Date(r.checked_at).getTime() < BLOCK_HOLD_MS

const blockedEnv = new Map<string, number>() // the Vercel key is not in the table: remembered here

/** A run was refused for billing: mark that key spent now and make the next run pick another. */
export async function markKeyBlocked(apiKey: string, message: string): Promise<void> {
  blockedEnv.set(apiKey, Date.now() + BLOCK_HOLD_MS)
  try {
    await createAdminClient().from("kernel_api_keys").update({
      status: "exhausted", remaining_usd: 0, checked_at: new Date().toISOString(),
      last_error: `${BLOCK_MARK}: ${message.slice(0, 140)}`,
    }).eq("api_key", apiKey)
  } catch (err) {
    console.warn("[kernel-keys] could not record a blocked key:", err instanceof Error ? err.message : err)
  }
  clearPickedKey()
}

/** Re-read one key from Kernel and store the result. */
export async function refreshKeyRow(row: KernelKeyRow): Promise<KernelKeyRow> {
  if (heldBlocked(row)) return row
  const usage = await checkKernelKey(row.api_key)
  // A network blip must not wipe what we last knew.
  const keep = usage.status === "unknown" && row.status !== "unknown"
  const patch = keep
    ? { checked_at: new Date().toISOString(), last_error: usage.last_error }
    : { ...usage, checked_at: new Date().toISOString() }
  await createAdminClient().from("kernel_api_keys").update(patch).eq("id", row.id)
  return { ...row, ...patch } as KernelKeyRow
}

export async function listKeyRows(): Promise<KernelKeyRow[]> {
  const { data, error } = await createAdminClient().from("kernel_api_keys").select("*").order("created_at", { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as KernelKeyRow[]
}

const stale = (r: KernelKeyRow) => !r.checked_at || Date.now() - new Date(r.checked_at).getTime() > RECHECK_MS
const usable = (r: KernelKeyRow) => r.enabled && r.status !== "exhausted" && r.status !== "invalid"

let picked: { id: string; key: string; at: number } | null = null

/**
 * The key to run with, or null when the pool is empty or has nothing usable.
 *
 * Walks the pool in order. The key it lands on is re-checked when its last
 * reading is old, and if that shows it spent, the walk carries on to the next.
 * Falls back to nothing (caller uses the env/settings key) if the table is
 * missing or unreachable, so a pool problem can never stop the queue.
 */
export async function pickPoolKey(): Promise<string | null> {
  if (picked && Date.now() - picked.at < PICK_TTL_MS) return picked.key
  try {
    const rows = await listKeyRows()
    for (let row of rows) {
      if (!usable(row)) continue
      if (stale(row)) row = await refreshKeyRow(row)
      if (!usable(row)) continue
      picked = { id: row.id, key: row.api_key, at: Date.now() }
      return row.api_key
    }
    picked = null
    return null
  } catch (err) {
    console.warn("[kernel-keys] pool unavailable, using the configured key:", err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * The Vercel key (KERNEL_API_KEY) is not in the table, so its credit is read
 * here and remembered for a couple of minutes.
 */
let primary: { key: string; at: number; usage: UsageResult } | null = null

export async function primaryKeyUsage(key: string): Promise<UsageResult> {
  if ((blockedEnv.get(key) ?? 0) > Date.now()) {
    return { status: "exhausted", remaining_usd: 0, allowance_usd: null, gross_spend_usd: null, last_error: `${BLOCK_MARK}: needs a payment method` }
  }
  if (primary && primary.key === key && Date.now() - primary.at < RECHECK_MS) return primary.usage
  const usage = await checkKernelKey(key)
  // A network blip must not demote a working key.
  if (usage.status === "unknown" && primary && primary.key === key) return primary.usage
  primary = { key, at: Date.now(), usage }
  return usage
}

/**
 * The key to run with: the Vercel key while it still has credit, then the first
 * usable key from the Settings list. If neither has credit, the Vercel key is
 * returned anyway so the failure names a real key instead of "not configured".
 */
export async function pickActiveKey(vercelKey: string | undefined): Promise<string | null> {
  if (vercelKey) {
    const u = await primaryKeyUsage(vercelKey)
    if (u.status !== "exhausted" && u.status !== "invalid") return vercelKey
  }
  return (await pickPoolKey()) || vercelKey || null
}

/** Forget the chosen keys so the next run picks again (after any change to the list). */
export function clearPickedKey(): void {
  picked = null
  primary = null
}

export const maskKey = (k: string) => `${k.slice(0, 3)}••••${k.slice(-4)}`
