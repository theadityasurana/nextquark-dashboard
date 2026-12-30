import { cachedRoute } from "@/lib/server-cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextResponse } from "next/server"
import { planOf, periodOf, regionOf, subscriptionState, monthlyRevenue, webTrialUserIds, webLifetimeUserIds, withWebsiteStatus, dodoIsCancelled, creditsLeft } from "@/lib/plans"
import { dodoConfigured, loadDodoCancellations } from "@/lib/dodo"
import { syncDodoCancellations } from "@/lib/sync-dodo-cancels"

// Paid and lapsed subscribers, with the app's rules applied (lib/plans.ts).
// profiles has no `region` / `platform` columns: the old select always failed
// and fell back to rows with neither, so store fees were never counted.
// Region comes from pricing_region; store from which purchase id is stored.

async function load(): Promise<Response> {
  const supabase = createAdminClient()
  await syncDodoCancellations(supabase).catch((e) => console.error("Dodo cancel sync failed:", e))
  const rows: any[] = []
  const PAGE = 1000

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, email, full_name, subscription_type, subscription_plan, subscription_status, subscription_start_date, subscription_end_date, billing_period, pricing_region, google_play_purchase_token, razorpay_subscription_id, applications_remaining")
      // Paying now, or a paid plan that lapsed (the expiry job keeps the plan name).
      .or("subscription_type.eq.premium,subscription_status.eq.expired,subscription_status.eq.payment_failed")
      .order("subscription_start_date", { ascending: false, nullsFirst: false })
      .range(from, from + PAGE - 1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (!data?.length) break
    rows.push(...data)
    if (data.length < PAGE) break
  }

  // Website Trial subscribers are mirrored as starter in profiles: show them as Trial, billed on the website.
  const [trialIds, lifetimeIds, webSubs, dodoCancels] = await Promise.all([
    webTrialUserIds(supabase),
    webLifetimeUserIds(supabase),
    // user → website processor ("dodo" | "razorpay").
    supabase.from("web_subscriptions").select("user_id, provider, period, recurring_amount, status, dodo_subscription_id, credits_remaining").then(({ data }) => new Map(((data ?? []) as WebSubRow[]).map((w) => [w.user_id, w]))),
    dodoConfigured() ? loadDodoCancellations().catch(() => new Map()) : Promise.resolve(new Map()),
  ])
  for (const r of rows) if (trialIds.has(r.id)) { r.subscription_plan = "trial"; r.billing_period = "monthly" }

  return NextResponse.json(rows.map(r => {
    const web = webSubs.get(r.id)
    const liveCancel = web?.dodo_subscription_id ? dodoCancels.get(web.dodo_subscription_id) : undefined
    const webStatus = dodoIsCancelled(liveCancel ? { status: liveCancel.status, cancel_at_next_billing_date: liveCancel.cancelAtNext } : null)
      ? { status: "cancelled" }
      : web
    const row = withWebsiteStatus(r, webStatus)
    const state = subscriptionState(row)
    return {
    id: r.id,
    email: r.email,
    full_name: r.full_name,
    subscription_type: row.subscription_type,
    plan: lifetimeIds.has(r.id) ? "lifetime" : planOf(row),
    state,
    subscription_status: row.subscription_status,
    subscription_start_date: r.subscription_start_date,
    subscription_end_date: r.subscription_end_date,
    billing_period: periodOf(row),
    region: regionOf(row),
    // web = website via Dodo, razorpay = website via Razorpay (India). The app doesn't use Razorpay.
    platform: lifetimeIds.has(r.id) ? "web" : webSubs.has(r.id) ? ((web?.provider ?? "dodo") === "razorpay" ? "razorpay" : "web") : r.google_play_purchase_token ? "android" : null,
    // Razorpay subs carry the real charge (discounts, the ₹10 test plan): use it, per month. Others: list price.
    monthly_revenue: lifetimeIds.has(r.id) || state === "cancelled" ? 0 : razorpayMonthly(web) ?? monthlyRevenue(row),
    lifetime: lifetimeIds.has(r.id),
    credits_left: creditsLeft(r.applications_remaining, web?.credits_remaining),
    }
  }))
}

type WebSubRow = { user_id: string; provider?: string | null; period?: string | null; recurring_amount?: number | null; status?: string | null; dodo_subscription_id?: string | null; credits_remaining?: number | null }

/** ₹ per month for a Razorpay website subscription, from what it actually charges; null otherwise. */
function razorpayMonthly(w: WebSubRow | undefined): number | null {
  if (!w || w.provider !== "razorpay" || !w.recurring_amount || w.status === "cancelled" || w.status === "expired") return null
  const months = w.period === "quarterly" ? 3 : w.period === "biweekly" ? 14 / 30.44 : 1
  return Math.round((w.recurring_amount / 100 / months) * 100) / 100
}

// Shared across requests: this reads whole tables, and several tabs/devices ask at once.
export function GET(request: Request) {
  return cachedRoute(request, 120_000, load)
}
