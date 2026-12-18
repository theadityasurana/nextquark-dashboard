import Kernel from "@onkernel/sdk"
import { getKernelApiKey } from "./kernel"
import { fetchConcurrencyLimit } from "./kernel-limits"

/**
 * How many browsers Kernel really has free right now.
 *
 * Counting our own leases is not enough: a browser that has not been deleted yet,
 * a warm pool one, a crashed run's leftover, or anything else on the account still
 * counts against Kernel's limit, and a new session past it is refused
 * ("Kernel rate limit exceeded"). `starting` is how many runs were just claimed
 * and have not created their browser yet. Returns null if Kernel cannot be asked,
 * so a Kernel hiccup never stops dispatch.
 */
export async function kernelFreeSlots(starting = 0): Promise<number | null> {
  try {
    const apiKey = await getKernelApiKey()
    if (!apiKey) return null
    const kernel = new Kernel({ apiKey, timeout: 10_000 })
    const decision = await fetchConcurrencyLimit(kernel, null)
    const limit = decision.orgLimit ?? decision.limit
    let live = 0
    for await (const _ of kernel.browsers.list({ status: "active" })) { live++; if (live >= limit) break }
    return Math.max(0, limit - Math.max(live, starting))
  } catch (err) {
    console.error(`[kernel-capacity] could not read Kernel's live browsers: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/**
 * Closes Kernel browsers that no running application owns. A run cut off by the
 * function time limit leaves its browser open, and those leftovers fill every
 * slot until Kernel's own timeout, so dispatch waits with a full queue and
 * nothing running. Only acts when no row holds a live lease, so a browser that
 * a run is using is never closed. Returns how many it closed.
 */
export async function closeOrphanBrowsers(supabase: { from: (t: string) => any }): Promise<number> {
  try {
    const { count } = await supabase
      .from("live_application_queue").select("id", { count: "exact", head: true })
      .not("lease_owner", "is", null).gt("lease_expires_at", new Date().toISOString())
    const anyRunning = !!count
    const apiKey = await getKernelApiKey()
    if (!apiKey) return 0
    const kernel = new Kernel({ apiKey, timeout: 10_000 })
    // With runs in flight only browsers older than any run can live are closed
    // (a function lasts 300s); with none in flight, every open browser is a leftover.
    const oldEnough = Date.now() - 7 * 60_000
    const ids: string[] = []
    for await (const b of kernel.browsers.list({ status: "active" })) {
      const made = new Date((b as { created_at?: string }).created_at ?? 0).getTime()
      if (!anyRunning || made < oldEnough) ids.push((b as { session_id: string }).session_id)
    }
    const results = await Promise.allSettled(ids.map((id) => kernel.browsers.deleteByID(id)))
    return results.filter((r) => r.status === "fulfilled").length
  } catch (err) {
    console.error(`[kernel-capacity] orphan cleanup failed: ${err instanceof Error ? err.message : String(err)}`)
    return 0
  }
}
