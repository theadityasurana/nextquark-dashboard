import { cachedRoute } from "@/lib/server-cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextResponse } from "next/server"
import { planOf, periodOf, regionOf, subscriptionState, monthlyRevenue, webTrialUserIds, webLifetimeUserIds } from "@/lib/plans"

// Paid and lapsed subscribers, with the app's rules applied (lib/plans.ts).
// profiles has no `region` / `platform` columns: the old select always failed
// and fell back to rows with neither, so store fees were never counted.
// Region comes from pricing_region; store from which purchase id is stored.

async function load(): Promise<Response> {
  const supabase = createAdminClient()
  const rows: any[] = []
  const PAGE = 1000

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, email, full_name, subscription_type, subscription_plan, subscription_status, subscription_start_date, subscription_end_date, billing_period, pricing_region, google_play_purchase_token, razorpay_subscription_id")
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
  const [trialIds, lifetimeIds, webSubs] = await Promise.all([
    webTrialUserIds(supabase),
    webLifetimeUserIds(supabase),
    // user → website processor ("dodo" | "razorpay").
    supabase.from("web_subscriptions").select("user_id, provider, period, recurring_amount").then(({ data }) => new Map(((data ?? []) as WebSubRow[]).map((w) => [w.user_id, w]))),
  ])
  for (const r of rows) if (trialIds.has(r.id)) { r.subscription_plan = "trial"; r.billing_period = "monthly" }

  return NextResponse.json(rows.map(r => ({
    id: r.id,
    email: r.email,
    full_name: r.full_name,
    subscription_type: r.subscription_type,
    plan: lifetimeIds.has(r.id) ? "lifetime" : planOf(r),
    state: subscriptionState(r),
    subscription_status: r.subscription_status,
    subscription_start_date: r.subscription_start_date,
    subscription_end_date: r.subscription_end_date,
    billing_period: periodOf(r),
    region: regionOf(r),
    // web = website via Dodo, razorpay = website via Razorpay (India). The app doesn't use Razorpay.
    platform: lifetimeIds.has(r.id) ? "web" : webSubs.has(r.id) ? ((webSubs.get(r.id)?.provider ?? "dodo") === "razorpay" ? "razorpay" : "web") : r.google_play_purchase_token ? "android" : null,
    // Razorpay subs carry the real charge (discounts, the ₹10 test plan): use it, per month. Others: list price.
    monthly_revenue: lifetimeIds.has(r.id) ? 0 : razorpayMonthly(webSubs.get(r.id)) ?? monthlyRevenue(r),
    lifetime: lifetimeIds.has(r.id),
  })))
}

type WebSubRow = { user_id: string; provider?: string | null; period?: string | null; recurring_amount?: number | null }

/** ₹ per month for a Razorpay website subscription, from what it actually charges; null otherwise. */
function razorpayMonthly(w: WebSubRow | undefined): number | null {
  if (!w || w.provider !== "razorpay" || !w.recurring_amount) return null
  const months = w.period === "quarterly" ? 3 : w.period === "biweekly" ? 14 / 30.44 : 1
  return Math.round((w.recurring_amount / 100 / months) * 100) / 100
}

// Shared across requests: this reads whole tables, and several tabs/devices ask at once.
export function GET(request: Request) {
  return cachedRoute(request, 120_000, load)
}
