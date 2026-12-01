import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { sendWebPushCampaign } from "@/lib/web-push-send"
import { WEB_PUSH_TEMPLATES } from "@/lib/web-push-templates"

export const dynamic = "force-dynamic"
export const maxDuration = 300

const browserOf = (ua: string | null) => {
  const u = ua || ""
  if (/Edg\//.test(u)) return "Edge"
  if (/Firefox\//.test(u)) return "Firefox"
  if (/iPhone|iPad/.test(u)) return "iPhone (home screen)"
  if (/Chrome\//.test(u)) return /Android/.test(u) ? "Chrome · Android" : "Chrome · desktop"
  if (/Safari\//.test(u)) return "Safari"
  return "Other"
}

/** GET: who allowed notifications, and every campaign with its outcome. */
export async function GET() {
  const db = createAdminClient()
  const subs: { user_id: string | null; user_agent: string | null; revoked_at: string | null; created_at: string; last_success_at: string | null }[] = []
  for (let from = 0; from < 200_000; from += 1000) {
    const { data, error } = await db.from("web_push_subscriptions").select("user_id, user_agent, revoked_at, created_at, last_success_at").order("id").range(from, from + 999)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    subs.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  const active = subs.filter((s) => !s.revoked_at)
  const browsers: Record<string, number> = {}
  for (const s of active) browsers[browserOf(s.user_agent)] = (browsers[browserOf(s.user_agent)] ?? 0) + 1
  const weekAgo = Date.now() - 7 * 86_400_000
  const { data: campaigns, error } = await db.from("web_push_campaigns").select("*").order("created_at", { ascending: false }).limit(50)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({
    stats: {
      activeSubscriptions: active.length,
      people: new Set(active.map((s) => s.user_id).filter(Boolean)).size,
      newThisWeek: active.filter((s) => Date.parse(s.created_at) >= weekAgo).length,
      turnedOff: subs.length - active.length,
      browsers,
    },
    templates: WEB_PUSH_TEMPLATES,
    campaigns: campaigns ?? [],
    configured: !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
  }, { headers: { "Cache-Control": "no-store" } })
}

/** POST { title, body, url?, template?, testEmail? }: send now. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  try {
    const result = await sendWebPushCampaign(createAdminClient(), {
      title: String(body.title ?? ""), body: String(body.body ?? ""), url: body.url ? String(body.url) : undefined,
      template: body.template ? String(body.template) : null, testEmail: body.testEmail ? String(body.testEmail) : null,
    })
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
}
