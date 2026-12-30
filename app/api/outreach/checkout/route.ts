import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { cachedValue } from "@/lib/server-cache"
import { loadCheckoutLeads, withFreshContacts } from "@/lib/checkout-leads"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/** GET /api/outreach/checkout → Get started clickers and everyone who reached payment, newest first. */
export async function GET() {
  try {
    const db = createAdminClient()
    const data = await cachedValue("checkout-leads", 60_000, () => loadCheckoutLeads(db))
    return NextResponse.json({ ...data, leads: await withFreshContacts(db, data.leads) })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed to load checkout leads" }, { status: 500 })
  }
}
