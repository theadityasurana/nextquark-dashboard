import { cachedRoute } from '@/lib/server-cache'
import { getKernelApiKey } from '@/lib/kernel'
import { maskKey } from '@/lib/kernel-keys'

/**
 * GET /api/kernel-credits
 *
 * Remaining Kernel credit (USD) for the org behind the configured API key, plus
 * month-to-date spend. Read-only: it calls Kernel's `GET /org/usage`, which
 * Kernel itself caches for up to 5 minutes, so we cache for the same time.
 *
 * Kernel documents this endpoint but the installed SDK has no wrapper for it,
 * hence the plain fetch. It reads the key currently in use, which is the first
 * usable one in the Settings key pool. A project-scoped key gets 403 here (org-wide usage is
 * off limits to it); that comes back as `available: false` rather than an error
 * so the tile can say so instead of looking broken.
 */
export async function GET(request: Request) {
  return cachedRoute(request, 5 * 60_000, async () => {
    const apiKey = await getKernelApiKey()
    if (!apiKey) return Response.json({ available: false, reason: 'No Kernel API key configured' })

    const res = await fetch('https://api.onkernel.com/org/usage', {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
    if (res.status === 401 || res.status === 403) {
      return Response.json({ available: false, reason: 'This Kernel key cannot read organization usage' })
    }
    if (!res.ok) return Response.json({ error: `Kernel answered ${res.status}` }, { status: 502 })

    const u = await res.json()
    const usd = (v: unknown) => (v == null ? null : Number(v))
    return Response.json({
      available: true,
      keyHint: maskKey(apiKey),
      remainingUsd: usd(u.credits?.remaining_usd),
      allowanceUsd: usd(u.credits?.allowance_usd),
      usedUsd: usd(u.credits?.used_usd),
      grossSpendUsd: usd(u.gross_spend_usd),
      netSpendUsd: usd(u.net_spend_usd),
      periodEnd: u.period?.end ?? null,
      asOf: u.as_of ?? null,
    })
  })
}
