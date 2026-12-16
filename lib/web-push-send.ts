import webpush from "web-push"
import type { SupabaseClient } from "@supabase/supabase-js"
import { fillPrices, regionOf, usesPrices, type PriceRegion } from "@/lib/regional-prices"

let ready = false
function initVapid(): boolean {
  if (ready) return true
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const priv = process.env.VAPID_PRIVATE_KEY
  if (!pub || !priv) return false
  const contact = process.env.VAPID_EMAIL || "mailto:admin@nextquark.in"
  webpush.setVapidDetails(contact.startsWith("mailto:") || contact.startsWith("http") ? contact : `mailto:${contact}`, pub, priv)
  ready = true
  return true
}

export interface CampaignInput { title: string; body: string; url?: string; template?: string | null; testEmail?: string | null }
export interface CampaignResult { id: string; targeted: number; delivered: number; failed: number; expired: number }

interface Sub { id: number; endpoint: string; p256dh: string; auth: string; user_id: string | null }

/** All active website subscriptions (paged), or only one person's for a test. */
async function audience(db: SupabaseClient, testEmail?: string | null): Promise<Sub[]> {
  let userIds: string[] | null = null
  if (testEmail) {
    const { data } = await db.from("profiles").select("id").ilike("email", testEmail.trim()).limit(5)
    userIds = (data ?? []).map((r: { id: string }) => r.id)
    if (!userIds.length) return []
  }
  const out: Sub[] = []
  for (let from = 0; from < 200_000; from += 1000) {
    let q = db.from("web_push_subscriptions").select("id, endpoint, p256dh, auth, user_id").is("revoked_at", null).order("id").range(from, from + 999)
    if (userIds) q = q.in("user_id", userIds)
    const { data, error } = await q
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as Sub[]))
    if (!data || data.length < 1000) break
  }
  return out
}

/**
 * Sends one notification to every active website subscription (or one
 * person's, for a test) and records the outcome on a web_push_campaigns row.
 * 410/404 = the browser dropped the subscription: it is revoked.
 */
export async function sendWebPushCampaign(db: SupabaseClient, input: CampaignInput): Promise<CampaignResult> {
  if (!initVapid()) throw new Error("VAPID keys are not configured (NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY)")
  const rawTitle = input.title.trim()
  const rawBody = input.body.trim()
  const title = (fillPrices(rawTitle, "IN") ?? rawTitle).slice(0, 80)   // what the history shows
  const body = (fillPrices(rawBody, "IN") ?? rawBody).slice(0, 240)
  if (!title || !body) throw new Error("Title and message are required")
  const url = (input.url || "/app/jobs").trim()
  let subs = await audience(db, input.testEmail)

  // Prices like {{pro}} become rupees in India and dollars elsewhere. Anyone the text
  // does not exist for (a top-up outside India) is left out.
  const priced = usesPrices(rawTitle) || usesPrices(rawBody)
  const regionOfSub = new Map<number, PriceRegion>()
  if (priced) {
    const regions = new Map<string, string | null>()
    const ids = [...new Set(subs.map((x) => x.user_id).filter((x): x is string => !!x))]
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await db.from("profiles").select("id, pricing_region").in("id", ids.slice(i, i + 200))
      for (const r of (data ?? []) as { id: string; pricing_region: string | null }[]) regions.set(r.id, r.pricing_region)
    }
    subs = subs.filter((x) => {
      const region = regionOf(x.user_id ? regions.get(x.user_id) : null)
      if (fillPrices(rawTitle, region) === null || fillPrices(rawBody, region) === null) return false
      regionOfSub.set(x.id, region)
      return true
    })
  }
  const payloadFor = (s: Sub, campaignId: string) => {
    const region = regionOfSub.get(s.id)
    const t = region ? (fillPrices(rawTitle, region) as string).slice(0, 80) : title
    const b = region ? (fillPrices(rawBody, region) as string).slice(0, 240) : body
    return JSON.stringify({ title: t, body: b, url, campaignId, tag: campaignId })
  }

  const { data: campaign, error } = await db.from("web_push_campaigns")
    .insert({ title, body, url, template: input.template ?? null, audience: input.testEmail ? `test:${input.testEmail}` : "all", targeted: subs.length })
    .select("id").single()
  if (error || !campaign) throw new Error(error?.message || "Could not create the campaign")
  const id = (campaign as { id: string }).id

  let delivered = 0, failed = 0, expired = 0
  const okIds: number[] = []
  const goneIds: number[] = []
  const failIds: number[] = []
  let next = 0
  const worker = async () => {
    while (next < subs.length) {
      const s = subs[next++]
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payloadFor(s, id), { TTL: 24 * 3600, urgency: "normal" })
        delivered++; okIds.push(s.id)
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode
        if (code === 404 || code === 410) { expired++; goneIds.push(s.id) } else { failed++; failIds.push(s.id) }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(25, subs.length) }, worker))

  const now = new Date().toISOString()
  for (let i = 0; i < okIds.length; i += 500) await db.from("web_push_subscriptions").update({ last_success_at: now, failures: 0 }).in("id", okIds.slice(i, i + 500))
  for (let i = 0; i < goneIds.length; i += 500) await db.from("web_push_subscriptions").update({ revoked_at: now }).in("id", goneIds.slice(i, i + 500))
  await db.from("web_push_campaigns").update({ delivered, failed, expired, finished_at: now }).eq("id", id)
  return { id, targeted: subs.length, delivered, failed, expired }
}
