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
