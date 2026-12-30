import type { SupabaseClient } from "@supabase/supabase-js"
import { formatPhone, whatsappLink } from "@/lib/outreach"
import { loadDodoAttempts, type DodoAttempt } from "@/lib/dodo"
import { loadRazorpayAttempts } from "@/lib/razorpay-web"
import { regionOf } from "@/lib/international"
import { abandonReasonLabel, parseAbandonReason, planLabel, type AbandonReason, type CheckoutLead, type Touch } from "@/lib/checkout-shared"

/**
 * Sales & Outreach → Checkout: everyone who tapped "Get started for ₹4" after free swipes,
 * or reached the payment step on irisjobs.live (the Dodo payment page, or the Razorpay
 * pop-up for buyers in India). Sources, merged per person:
 *  - web_funnel_events 'upgrade_cta_click': the out-of-swipes "Get started" button;
 *  - web_funnel_events 'checkout_start': written by the website each time it sends someone
 *    to Dodo (since 7 Dec 2026), including people who closed the page without trying to pay;
 *  - Dodo's own payment list: every attempt (paid, failed, left unfinished) since launch;
 *  - web_razorpay_payments: every Razorpay attempt (paid or failed) since 10 Dec 2026;
 *  - web_funnel_events 'checkout_abandon_reason': the unpaid-checkout survey.
 * "Paid" means a successful payment at or after their latest unpaid signal.
 */
export type { CheckoutLead, CheckoutStatus } from "@/lib/checkout-shared"

type FunnelRow = { user_id: string; created_at: string; source: string | null }

export async function loadCheckoutLeads(supabase: SupabaseClient): Promise<{ leads: CheckoutLead[]; trackingSince: string }> {
  const funnel = (event: string) =>
    supabase.from("web_funnel_events").select("user_id, created_at, source").eq("event", event).not("user_id", "is", null).order("created_at", { ascending: false }).limit(20000)

  const [eventsRes, upgradeRes, reasonRes, dodoAttempts, rzpAttempts] = await Promise.all([
    funnel("checkout_start"),
    funnel("upgrade_cta_click"),
    funnel("checkout_abandon_reason"),
    loadDodoAttempts().catch((e) => { console.error("Dodo attempts failed:", e); return [] as DodoAttempt[] }),
    loadRazorpayAttempts(supabase),
  ])
  const attempts: DodoAttempt[] = [...dodoAttempts, ...rzpAttempts]
  if (eventsRes.error) throw new Error(eventsRes.error.message)
  if (upgradeRes.error) throw new Error(upgradeRes.error.message)
  if (reasonRes.error) throw new Error(reasonRes.error.message)

  const touches = new Map<string, Touch[]>()
  const add = (uid: string, t: Touch) => { const l = touches.get(uid) ?? []; l.push(t); touches.set(uid, l) }
  for (const e of eventsRes.data ?? []) add(e.user_id as string, { at: e.created_at as string, plan: (e.source as string) ?? null, status: null })
  const dodoEmail = new Map<string, { email: string | null; name: string | null }>()
  for (const a of attempts) {
    if (!a.userId) continue
    add(a.userId, { at: a.at, plan: a.plan, status: a.status })
    if (!dodoEmail.has(a.userId)) dodoEmail.set(a.userId, { email: a.email, name: a.name })
  }

  const upgrades = new Map<string, FunnelRow[]>()
  for (const e of (upgradeRes.data ?? []) as FunnelRow[]) {
    const list = upgrades.get(e.user_id) ?? []
    list.push(e)
    upgrades.set(e.user_id, list)
  }

  const reasons = new Map<string, { at: string; reason: AbandonReason }>()
  for (const e of (reasonRes.data ?? []) as FunnelRow[]) {
    const reason = parseAbandonReason(e.source)
    if (!reason) continue
    const prev = reasons.get(e.user_id)
    if (!prev || e.created_at > prev.at) reasons.set(e.user_id, { at: e.created_at, reason })
  }

  const ids = [...new Set([...touches.keys(), ...upgrades.keys()])]
  const profiles = new Map<string, any>()
  const contacts = new Map<string, any>()
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const [p, o] = await Promise.all([
      supabase.from("profiles").select("id, full_name, first_name, email, phone, country_code, location").in("id", chunk),
      supabase.from("outreach_contacts").select("user_id, contacted, contacted_at").in("user_id", chunk),
    ])
    for (const r of p.data ?? []) profiles.set(r.id, r)
    for (const r of o.data ?? []) contacts.set(r.user_id, r)
  }

  const leads = ids.map((uid): CheckoutLead => {
    const t = (x: { at: string }) => Date.parse(x.at)
    const pay = (touches.get(uid) ?? []).sort((a, b) => t(a) - t(b))
    const clicks = (upgrades.get(uid) ?? []).sort((a, b) => a.created_at.localeCompare(b.created_at))
    const reachedPayment = pay.length > 0
    const clickedGetStarted = clicks.length > 0
    const signalTimes = [
      ...pay.map((x) => x.at),
      ...clicks.map((x) => x.created_at),
    ].sort()
    const lastAt = signalTimes[signalTimes.length - 1]
    const firstAt = signalTimes[0]
    // Their latest unpaid signal: a payment-page visit, a failed attempt, or a Get started click.
    const lastPayTry = [...pay].reverse().find((x) => x.status !== "succeeded")
    const lastClick = clicks[clicks.length - 1]
    const lastTryAt = [lastPayTry?.at, lastClick?.created_at].filter((x): x is string => !!x).sort().pop()
    const paidAfter = !lastTryAt || pay.some((x) => x.status === "succeeded" && t(x) >= Date.parse(lastTryAt))
    const paidAny = pay.some((x) => x.status === "succeeded")
    const failedAfter = lastPayTry && lastPayTry.status ? lastPayTry : null
    const p = profiles.get(uid) ?? {}
    const d = dodoEmail.get(uid)
    const name = (p.full_name || p.first_name || d?.name || p.email || d?.email || "Unknown").trim()
    const phone = formatPhone(p.phone, p.country_code)
    const first = name.split(/\s+/)[0] || "there"
    const firstName = first.charAt(0).toUpperCase() + first.slice(1)
    const plans = [...new Set(pay.map((x) => x.plan).filter((x): x is string => !!x))]
    const reason = reasons.get(uid)?.reason ?? null
    const reasonText = abandonReasonLabel(reason)
    const planBit = plans.length ? planLabel(plans[plans.length - 1]) : "a plan"
    const msg = reachedPayment
      ? `Hi ${firstName}, this is Aditya from Iris. I saw you were about to start ${planBit} but didn't finish the payment.${reasonText ? ` You mentioned: ${reasonText}.` : ""} Did something go wrong? Happy to help, or sort out a better price for you.`
      : `Hi ${firstName}, this is Aditya from Iris. I saw you tapped Get started after your free swipes ran out. Did something stop you from picking a plan? Happy to help, or sort out a better price for you.`
    const o = contacts.get(uid)
    // A return visit after we contacted them puts them back in the to-contact pile.
    const markedContacted = !!o?.contacted
    const returned = markedContacted && !!o?.contacted_at && Date.parse(lastAt) > Date.parse(o.contacted_at)
    return {
      userId: uid,
      name,
      firstName,
      email: p.email || d?.email || null,
      phone,
      whatsappUrl: whatsappLink(phone, msg),
      location: p.location ?? null,
      international: regionOf(phone?.countryCode ?? p.country_code, phone?.assumedCountryCode ?? false, p.location).international,
      lastAt,
      firstAt,
      visits: reachedPayment ? pay.length : clicks.length,
      plans,
      status: paidAfter ? "paid" : failedAfter?.status === "failed" ? "failed" : "unpaid",
      lastAttemptStatus: failedAfter?.status ?? null,
      paidBefore: !paidAfter && paidAny,
      clickedGetStarted,
      reachedPayment,
      abandonReason: paidAfter ? null : reason,
      contacted: markedContacted && !returned,
      contactedAt: o?.contacted_at ?? null,
      returnedAfterContact: returned,
    }
  }).sort((a, b) => b.lastAt.localeCompare(a.lastAt))

  return { leads, trackingSince: "2026-12-07" }
}

/**
 * The lead list is cached per server instance, and marking someone contacted only clears the
 * instance that handled the click, so another instance could serve the old tick for up to a minute.
 * Contact marks changed recently are read fresh (one small query) and laid over the cached list.
 */
export async function withFreshContacts(supabase: SupabaseClient, leads: CheckoutLead[]): Promise<CheckoutLead[]> {
  const since = new Date(Date.now() - 20 * 60_000).toISOString()
  const { data, error } = await supabase.from("outreach_contacts").select("user_id, contacted, contacted_at").gte("updated_at", since).limit(1000)
  if (error || !data?.length) return leads
  const fresh = new Map(data.map((r) => [r.user_id as string, r]))
  return leads.map((l) => {
    const o = fresh.get(l.userId)
    if (!o) return l
    const marked = !!o.contacted
    const returned = marked && !!o.contacted_at && Date.parse(l.lastAt) > Date.parse(o.contacted_at)
    return { ...l, contacted: marked && !returned, contactedAt: o.contacted_at ?? null, returnedAfterContact: returned }
  })
}
