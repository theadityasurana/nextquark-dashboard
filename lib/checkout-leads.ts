import type { SupabaseClient } from "@supabase/supabase-js"
import { formatPhone, whatsappLink, type FormattedPhone } from "@/lib/outreach"
import { loadDodoAttempts, type DodoAttempt } from "@/lib/dodo"
import { loadRazorpayAttempts } from "@/lib/razorpay-web"
import { regionOf } from "@/lib/international"
import { planLabel, type CheckoutLead, type Touch } from "@/lib/checkout-shared"

/**
 * Sales & Outreach → Checkout: everyone who reached the payment step on irisjobs.live (the
 * Dodo payment page, or the Razorpay pop-up for buyers in India). Sources, merged per person:
 *  - web_funnel_events 'checkout_start': written by the website each time it sends someone
 *    to Dodo (since 7 Dec 2026), including people who closed the page without trying to pay;
 *  - Dodo's own payment list: every attempt (paid, failed, left unfinished) since launch;
 *  - web_razorpay_payments: every Razorpay attempt (paid or failed) since 10 Dec 2026.
 * "Paid" means a successful payment at or after their latest visit to the payment page.
 */
export type { CheckoutLead, CheckoutStatus } from "@/lib/checkout-shared"


export async function loadCheckoutLeads(supabase: SupabaseClient): Promise<{ leads: CheckoutLead[]; trackingSince: string }> {
  const [eventsRes, dodoAttempts, rzpAttempts] = await Promise.all([
    supabase.from("web_funnel_events").select("user_id, created_at, source").eq("event", "checkout_start").not("user_id", "is", null).order("created_at", { ascending: false }).limit(20000),
    loadDodoAttempts().catch((e) => { console.error("Dodo attempts failed:", e); return [] as DodoAttempt[] }),
    loadRazorpayAttempts(supabase),
  ])
  const attempts: DodoAttempt[] = [...dodoAttempts, ...rzpAttempts]
  if (eventsRes.error) throw new Error(eventsRes.error.message)

  const touches = new Map<string, Touch[]>()
  const add = (uid: string, t: Touch) => { const l = touches.get(uid) ?? []; l.push(t); touches.set(uid, l) }
  for (const e of eventsRes.data ?? []) add(e.user_id as string, { at: e.created_at as string, plan: (e.source as string) ?? null, status: null })
  const dodoEmail = new Map<string, { email: string | null; name: string | null }>()
  for (const a of attempts) {
    if (!a.userId) continue
    add(a.userId, { at: a.at, plan: a.plan, status: a.status })
    if (!dodoEmail.has(a.userId)) dodoEmail.set(a.userId, { email: a.email, name: a.name })
  }

  const ids = [...touches.keys()]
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
    const t = (x: Touch) => Date.parse(x.at)
    const list = (touches.get(uid) ?? []).sort((a, b) => t(a) - t(b))
    const last = list[list.length - 1]
    // Their latest trip to the payment page without paying: a tracked visit, or a failed / unfinished attempt.
    const lastTry = [...list].reverse().find((x) => x.status !== "succeeded")
    const paidAfter = !lastTry || list.some((x) => x.status === "succeeded" && t(x) >= t(lastTry))
    const paidAny = list.some((x) => x.status === "succeeded")
    const failedAfter = lastTry && lastTry.status ? lastTry : null
    const p = profiles.get(uid) ?? {}
    const d = dodoEmail.get(uid)
    const name = (p.full_name || p.first_name || d?.name || p.email || d?.email || "Unknown").trim()
    const phone = formatPhone(p.phone, p.country_code)
    const first = name.split(/\s+/)[0] || "there"
    const firstName = first.charAt(0).toUpperCase() + first.slice(1)
    const plans = [...new Set(list.map((t) => t.plan).filter((x): x is string => !!x))]
    const msg = `Hi ${firstName}, this is Aditya from Iris. I saw you were about to start ${plans.length ? planLabel(plans[plans.length - 1]) : "a plan"} but didn't finish the payment. Did something go wrong? Happy to help, or sort out a better price for you.`
    const o = contacts.get(uid)
    // A return visit after we contacted them puts them back in the to-contact pile.
    const markedContacted = !!o?.contacted
    const returned = markedContacted && !!o?.contacted_at && t(last) > Date.parse(o.contacted_at)
    return {
      userId: uid,
      name,
      firstName,
      email: p.email || d?.email || null,
      phone,
      whatsappUrl: whatsappLink(phone, msg),
      location: p.location ?? null,
      international: regionOf(phone?.countryCode ?? p.country_code, phone?.assumedCountryCode ?? false, p.location).international,
      lastAt: last.at,
      firstAt: list[0].at,
      visits: list.length,
      plans,
      status: paidAfter ? "paid" : failedAfter?.status === "failed" ? "failed" : "unpaid",
      lastAttemptStatus: failedAfter?.status ?? null,
      paidBefore: !paidAfter && paidAny,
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
