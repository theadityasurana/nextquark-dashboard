import Kernel from "@onkernel/sdk"
import { listKeyRows, primaryKeyUsage, refreshKeyRow } from "./kernel-keys"

/**
 * Stops dispatch while no Kernel key has credit, instead of letting every queued
 * application start, hit "missing credits" and burn through its tries.
 *
 * Checked before each claim. When no key can run (the Vercel key and every
 * enabled key in Settings are spent or invalid), it deletes every live browser
 * session on those keys so nothing keeps half-running, and reports why. Pending
 * applications are left untouched: the first tick after a key with credit
 * appears (a new key added in Settings, or a top-up) passes the gate and
 * dispatch resumes by itself.
 *
 * Spent keys are re-read on a timer so a top-up is noticed; the normal picker
 * skips them for good. Returns ok when it cannot tell, so a Kernel or database
 * hiccup never stops the queue.
 */
const RECHECK_MS = 2 * 60_000
const dead = (s: string) => s === "exhausted" || s === "invalid"

export type CreditGate = { ok: true } | { ok: false; reason: string; killed: number }

async function killSessions(apiKey: string): Promise<number> {
  try {
    const kernel = new Kernel({ apiKey, timeout: 10_000 })
    const ids: string[] = []
    for await (const b of kernel.browsers.list({ status: "active" })) ids.push((b as { session_id: string }).session_id)
    const results = await Promise.allSettled(ids.map((id) => kernel.browsers.deleteByID(id)))
    return results.filter((r) => r.status === "fulfilled").length
  } catch {
    return 0 // a spent key may be refused the listing too; nothing more to do
  }
}

export async function kernelCreditGate(): Promise<CreditGate> {
  try {
    const keys: string[] = []
    const vercel = process.env.KERNEL_API_KEY
    if (vercel) {
      if (!dead((await primaryKeyUsage(vercel)).status)) return { ok: true }
      keys.push(vercel)
    }
    let rows = await listKeyRows().catch(() => [])
    rows = rows.filter((r) => r.enabled)
    for (let row of rows) {
      const old = !row.checked_at || Date.now() - new Date(row.checked_at).getTime() > RECHECK_MS
      if (dead(row.status) && old) row = await refreshKeyRow(row)
      if (!dead(row.status)) return { ok: true }
      keys.push(row.api_key)
    }
    if (keys.length === 0) return { ok: true } // nothing configured here: the Settings key is used
    const killed = (await Promise.all([...new Set(keys)].map(killSessions))).reduce((a, b) => a + b, 0)
    return { ok: false, reason: "Every Kernel key is out of credit. Waiting for a new key or a top-up.", killed }
  } catch {
    return { ok: true }
  }
}
