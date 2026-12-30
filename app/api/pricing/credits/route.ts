import { createAdminClient } from "@/lib/supabase/admin"
import { creditsLeft } from "@/lib/plans"
import { nextCreditBalance } from "@/lib/credits-edit"
import { NextResponse } from "next/server"
import { invalidateCached } from "@/lib/server-cache"

export const dynamic = "force-dynamic"

const isId = (s: string) => /^[0-9a-f-]{36}$/i.test(s)

/** POST { userId, set } or { userId, delta } → writes the shared wallet and clears leftover website credits. */
export async function POST(req: Request) {
  let body: { userId?: string; set?: number; delta?: number } = {}
  try { body = await req.json() } catch { /* empty */ }
  const userId = String(body.userId ?? "")
  if (!isId(userId)) return NextResponse.json({ error: "Bad user id." }, { status: 400 })
  if (body.set == null && body.delta == null) return NextResponse.json({ error: "Send set or delta." }, { status: 400 })

  const db = createAdminClient()
  const [{ data: profile, error: pErr }, { data: web }] = await Promise.all([
    db.from("profiles").select("applications_remaining").eq("id", userId).maybeSingle(),
    db.from("web_subscriptions").select("credits_remaining").eq("user_id", userId).maybeSingle(),
  ])
  if (pErr) return NextResponse.json({ error: pErr.message }, { status: 500 })
  if (!profile) return NextResponse.json({ error: "User not found." }, { status: 404 })

  const current = creditsLeft(profile.applications_remaining, web?.credits_remaining)
  const next = nextCreditBalance(current, { set: body.set, delta: body.delta })

  const { error: uErr } = await db.from("profiles").update({ applications_remaining: next }).eq("id", userId)
  if (uErr) return NextResponse.json({ error: uErr.message }, { status: 500 })
  if (web) {
    const { error: wErr } = await db.from("web_subscriptions").update({ credits_remaining: 0 }).eq("user_id", userId)
    if (wErr) return NextResponse.json({ error: wErr.message }, { status: 500 })
  }
  invalidateCached("/api/pricing/paid")
  return NextResponse.json({ ok: true, credits_left: next })
}
