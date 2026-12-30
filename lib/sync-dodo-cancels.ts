// Dodo cancel webhooks have not been landing in web_billing_events, so website
// rows stay "active" after a customer cancels. Pull the live Dodo status and
// write cancelled onto the website row and the profile the revenue page reads.

import { dodoConfigured, loadDodoCancellations } from "@/lib/dodo"

type Db = { from: (t: string) => any }

const sameInstant = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && new Date(a).getTime() === new Date(b).getTime()

export async function syncDodoCancellations(db: Db): Promise<void> {
  if (!dodoConfigured()) return
  const cancelled = await loadDodoCancellations()
  if (!cancelled.size) return

  const { data } = await db.from("web_subscriptions").select("user_id, dodo_subscription_id, status, current_period_end, provider")
  const rows = (data ?? []) as { user_id: string; dodo_subscription_id: string | null; status: string; current_period_end: string | null; provider?: string | null }[]
  const now = new Date().toISOString()

  for (const w of rows) {
    if ((w.provider ?? "dodo") === "razorpay") continue
    if (!w.dodo_subscription_id || !cancelled.has(w.dodo_subscription_id)) continue
    if (w.status === "cancelled" || w.status === "expired") {
      // Still make sure the profile matches, in case only the website row was updated.
    } else {
      await db.from("web_subscriptions").update({ status: "cancelled", updated_at: now }).eq("user_id", w.user_id)
    }

    const { data: profiles } = await db.from("profiles")
      .select("id, subscription_type, subscription_status, subscription_end_date, google_play_purchase_token")
      .eq("id", w.user_id).limit(1)
    const p = profiles?.[0]
    if (!p || p.google_play_purchase_token) continue
    if (p.subscription_status === "cancelled" || p.subscription_type !== "premium") continue
    if (p.subscription_end_date && w.current_period_end && !sameInstant(p.subscription_end_date, w.current_period_end)) continue
    await db.from("profiles").update({ subscription_status: "cancelled" }).eq("id", w.user_id)
  }
}
