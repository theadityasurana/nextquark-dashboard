import { cachedRoute } from "@/lib/server-cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { NextResponse } from "next/server"
import { PLAN_IDS, hasPaidAccess, planOf, periodOf, regionOf, monthlyRevenue, subscriptionState, webTrialUserIds, webLifetimeUserIds, withWebsiteStatus, dodoIsCancelled, type SubscriptionRow } from "@/lib/plans"
import { listAllAuthUsers } from "@/lib/auth-users"
import { loadDodo, toUSD } from "@/lib/revenue"
import { dodoConfigured, loadDodoCancellations } from "@/lib/dodo"
import { syncDodoCancellations } from "@/lib/sync-dodo-cancels"

// Plan counts and MRR, computed with the app's own rules (lib/plans.ts):
// the plan is subscription_plan, a lapsed plan is not paying, quarterly
// revenue counts as a third per month, region is pricing_region.

async function getAllAuthUsers(supabase: ReturnType<typeof createAdminClient>): Promise<number> {
  return (await listAllAuthUsers(supabase)).length
}

async function getAllProfiles(supabase: ReturnType<typeof createAdminClient>) {
  const rows: (SubscriptionRow & { id: string })[] = []
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, subscription_type, subscription_plan, subscription_status, subscription_end_date, billing_period, pricing_region")
      .range(from, from + PAGE - 1)
    if (error || !data?.length) break
    rows.push(...data)
    if (data.length < PAGE) break
  }
  return rows
}

async function load(): Promise<Response> {
  const supabase = createAdminClient()
  await syncDodoCancellations(supabase).catch((e) => console.error("Dodo cancel sync failed:", e))
  const [totalUsers, rawRows, trialIds, lifetimeIds, dodo, webSubsRes, dodoCancels] = await Promise.all([
    getAllAuthUsers(supabase), getAllProfiles(supabase), webTrialUserIds(supabase), webLifetimeUserIds(supabase),
    loadDodo(supabase),
    supabase.from("web_subscriptions").select("user_id, dodo_subscription_id, status, provider, period, recurring_amount"),
    dodoConfigured() ? loadDodoCancellations().catch(() => new Map()) : Promise.resolve(new Map()),
  ])
  // What each website subscriber really pays per month: Dodo's localized amount, or the
  // Razorpay plan amount (paise, after any partner code) for buyers in India.
  type WebSub = { user_id: string; dodo_subscription_id: string | null; status: string; provider?: string | null; period?: string | null; recurring_amount?: number | null }
  const webByUser = new Map(((webSubsRes.data ?? []) as WebSub[]).map((w) => [w.user_id, w]))
  const RZP_MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, biweekly: 14 / 30.44 }
  const webMonthlyUSD = new Map<string, number>()
  const rzpUsers = new Set<string>()
  for (const w of (webSubsRes.data ?? []) as WebSub[]) {
    const liveCancel = w.dodo_subscription_id ? dodoCancels.get(w.dodo_subscription_id) : undefined
    if (dodoIsCancelled(liveCancel ? { status: liveCancel.status, cancel_at_next_billing_date: liveCancel.cancelAtNext } : null)) continue
    if (!["active", "on_hold"].includes(w.status)) continue
    if (w.provider === "razorpay") {
      if (w.recurring_amount && w.period && RZP_MONTHS[w.period]) { webMonthlyUSD.set(w.user_id, toUSD(w.recurring_amount / 100, "INR") / RZP_MONTHS[w.period]); rzpUsers.add(w.user_id) }
      continue
    }
    const sub = w.dodo_subscription_id ? dodo.subs.get(w.dodo_subscription_id) : undefined
    if (sub) webMonthlyUSD.set(w.user_id, sub.monthlyUSD)
  }
  // Website Trial subscribers are mirrored into profiles as starter; count them as Trial.
  // A cancelled website row (or a live Dodo cancel) overrides a stale active profile.
  const profileRows = rawRows.map((r) => {
    const trial = trialIds.has(r.id) ? { ...r, subscription_plan: "trial", billing_period: "monthly" } : r
    const web = webByUser.get(r.id)
    const liveCancel = web?.dodo_subscription_id ? dodoCancels.get(web.dodo_subscription_id) : undefined
    const webStatus = dodoIsCancelled(liveCancel ? { status: liveCancel.status, cancel_at_next_billing_date: liveCancel.cancelAtNext } : null)
      ? { status: "cancelled" }
      : web
    return withWebsiteStatus(trial, webStatus)
  })

  const zero = () => Object.fromEntries(PLAN_IDS.map(p => [p, 0])) as Record<string, number>
  const planCounts: Record<string, number> = { free: 0, ...zero() }
  const inCounts = zero()
  const intlCounts = zero()
  let monthlyCount = 0, quarterlyCount = 0, lapsed = 0, cancelledInTerm = 0
  let mrrUSD = 0, mrrINR = 0
  // Combined MRR in USD: actual Dodo/Razorpay amount for website subscribers, list price otherwise.
  let mrrWebUSD = 0, mrrAppUSD = 0, webPaying = 0, mrrRazorpayUSD = 0

  for (const row of profileRows) {
    const state = subscriptionState(row)
    if (state === "lapsed") lapsed++
    if (!hasPaidAccess(row)) { planCounts.free++; continue }
    // Lifetime: paid once, so it is a member count, not Ultra and not monthly revenue.
    if (lifetimeIds.has(row.id)) { planCounts.lifetime = (planCounts.lifetime ?? 0) + 1; continue }
    if (state === "cancelled") { cancelledInTerm++; continue }
    const plan = planOf(row) ?? "pro"
    planCounts[plan] = (planCounts[plan] ?? 0) + 1
    const region = regionOf(row)
    if (region === "IN") { inCounts[plan]++; mrrINR += monthlyRevenue(row) }
    else { intlCounts[plan]++; mrrUSD += monthlyRevenue(row) }
    const web = webMonthlyUSD.get(row.id)
    if (web !== undefined) { mrrWebUSD += web; webPaying++; if (rzpUsers.has(row.id)) mrrRazorpayUSD += web }
    else mrrAppUSD += toUSD(monthlyRevenue(row), region === "IN" ? "INR" : "USD")
    if (periodOf(row) === "quarterly") quarterlyCount++
    else monthlyCount++
  }

  const free = planCounts.free
  const paid = profileRows.length - free - cancelledInTerm

  return NextResponse.json({
    total: totalUsers || profileRows.length,
    paid,
    free,
    planCounts,
    inCounts,
    intlCounts,
    monthlyCount,
    quarterlyCount,
    lapsed,
    cancelledInTerm,
    mrrUSD: Math.round(mrrUSD * 100) / 100,
    mrrINR: Math.round(mrrINR),
    mrrCombinedUSD: Math.round((mrrWebUSD + mrrAppUSD) * 100) / 100,
    mrrWebUSD: Math.round(mrrWebUSD * 100) / 100,
    mrrAppUSD: Math.round(mrrAppUSD * 100) / 100,
    mrrRazorpayUSD: Math.round(mrrRazorpayUSD * 100) / 100,
    webPaying,
  })
}

// Shared across requests: this reads whole tables, and several tabs/devices ask at once.
export function GET(request: Request) {
  return cachedRoute(request, 120_000, load)
}
