import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { cachedValue } from "@/lib/server-cache"
import { loadCheckoutLeads, withFreshContacts } from "@/lib/checkout-leads"
import { loadOutreachRows } from "@/lib/outreach-data"

export const dynamic = "force-dynamic"
export const maxDuration = 120

/** Only the last 7 days count, for checkout visits and for international signups alike. */
const DAYS = 7

/**
 * GET /api/outreach/badge → the number on "Sales & Outreach" in the sidebar:
 *   people who clicked Get started or reached checkout in the last 7 days, did not pay and are not marked contacted  +  international signups of the last 7 days not marked contacted.
 * One person in both lists counts once. Shares the Outreach screens' caches, so it adds no load.
 */
export async function GET() {
  try {
    const db = createAdminClient()
    const since = Date.now() - DAYS * 86_400_000
    const [{ leads: cachedLeads }, rows] = await Promise.all([
      cachedValue("checkout-leads", 60_000, () => loadCheckoutLeads(db)),
      cachedValue(`outreach:${DAYS}`, 60_000, () => loadOutreachRows(db, DAYS), { staleWhileRevalidate: true }),
    ])
    const leads = await withFreshContacts(db, cachedLeads)
    const unpaid = new Set(leads.filter((l) => l.status !== "paid" && !l.contacted && Date.parse(l.lastAt) >= since).map((l) => l.userId))
    const intl = new Set(rows.filter((r) => r.international && !r.contacted).map((r) => r.userId))
    const both = new Set([...unpaid, ...intl])
    return NextResponse.json({ total: both.size, checkoutNotPaid: unpaid.size, internationalNotContacted: intl.size })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 500 })
  }
}
