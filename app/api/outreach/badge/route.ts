import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { cachedValue } from "@/lib/server-cache"
import { loadCheckoutLeads } from "@/lib/checkout-leads"
import { loadOutreachRows } from "@/lib/outreach-data"

export const dynamic = "force-dynamic"
export const maxDuration = 120

/** International signups in this many days count as "to contact". */
const INTL_DAYS = 30

/**
 * GET /api/outreach/badge → the number on "Sales & Outreach" in the sidebar:
 *   people who reached checkout, did not pay and are not marked contacted  +  international signups not marked contacted.
 * One person in both lists counts once. Shares the Outreach screens' caches, so it adds no load.
 */
export async function GET() {
  try {
    const db = createAdminClient()
    const [{ leads }, rows] = await Promise.all([
      cachedValue("checkout-leads", 60_000, () => loadCheckoutLeads(db)),
      cachedValue(`outreach:${INTL_DAYS}`, 60_000, () => loadOutreachRows(db, INTL_DAYS), { staleWhileRevalidate: true }),
    ])
    const unpaid = new Set(leads.filter((l) => l.status !== "paid" && !l.contacted).map((l) => l.userId))
    const intl = new Set(rows.filter((r) => r.international && !r.contacted).map((r) => r.userId))
    const both = new Set([...unpaid, ...intl])
    return NextResponse.json({ total: both.size, checkoutNotPaid: unpaid.size, internationalNotContacted: intl.size })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 500 })
  }
}
