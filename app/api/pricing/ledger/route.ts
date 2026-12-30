import { cachedRoute } from "@/lib/server-cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextResponse } from "next/server"
import { loadLedger, INR_PER_USD, toUSD } from "@/lib/revenue"
import { dodoConfigured } from "@/lib/dodo"
import { payoutBoard } from "@/lib/payouts"
import { loadRazorpaySettledINR } from "@/lib/razorpay-settlements"

// Every charge collected (website via Dodo and Razorpay, app stores, estimated Play renewals) in USD, with
// who paid. The page filters and buckets it by date on the client.

async function load(): Promise<Response> {
  const supabase = createAdminClient()
  const { charges, dodo, dodoError, razorpay } = await loadLedger(supabase)

  const ids = [...new Set(charges.map((c) => c.userId).filter(Boolean))] as string[]
  const people = new Map<string, { email: string | null; full_name: string | null }>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabase.from("profiles").select("id, email, full_name").in("id", ids.slice(i, i + 200))
    for (const p of data ?? []) people.set(p.id, { email: p.email, full_name: p.full_name })
  }

  return NextResponse.json({
    inrPerUsd: INR_PER_USD,
    dodoConnected: !!dodo,
    dodoKeySet: dodoConfigured(),
    dodoError,
    dodo: dodo && {
      grossUSD: dodo.grossUSD, taxUSD: dodo.taxUSD, feeUSD: dodo.feeUSD, netUSD: dodo.netUSD, discountUSD: dodo.discountUSD,
      paidOutUSD: dodo.paidOutUSD, payoutFeesUSD: dodo.payoutFeesUSD, balanceUSD: dodo.balanceUSD, payouts: dodo.payouts,
    },
    razorpay,
    payouts: payoutBoard({
      now: new Date(),
      charges: charges.map((c) => ({ at: c.at, usd: c.usd, source: c.source })),
      dodo: dodo && { paidOutUSD: dodo.paidOutUSD, balanceUSD: dodo.balanceUSD, payouts: dodo.payouts },
      razorpay: razorpay && {
        netUSD: razorpay.netUSD,
        settledUSD: await loadRazorpaySettledINR().then((inr) => inr == null ? null : toUSD(inr, "INR")).catch(() => null),
      },
    }),
    charges: charges.map((c) => ({
      ...c,
      usd: Math.round(c.usd * 100) / 100,
      grossUSD: Math.round(c.grossUSD * 100) / 100,
      email: (c.userId ? people.get(c.userId)?.email : null) ?? c.customerEmail ?? null,
      name: (c.userId ? people.get(c.userId)?.full_name : null) ?? c.customerName ?? null,
    })),
  })
}

export function GET(request: Request) {
  // Dodo reads ~30 payments one by one: keep it for 5 minutes.
  return cachedRoute(request, 300_000, load)
}
