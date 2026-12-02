import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"

export const dynamic = "force-dynamic"
export const maxDuration = 300

/**
 * Messaging → App push. Everything that needs the service-role key runs here,
 * on the server; the screen used to call Supabase from the browser with the
 * key hardcoded in the bundle.
 *
 * GET                    → { tokenCount, recent }
 * GET ?q=name            → matching profiles for the specific-user picker
 * POST { title, body, targetUserId?, data? } → send-notification's response
 */
export async function GET(req: Request) {
  const db = createAdminClient()
  const q = new URL(req.url).searchParams.get("q")?.trim()
  if (q) {
    const { data, error } = await db.from("profiles").select("id, full_name, email").ilike("full_name", `%${q}%`).limit(8)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json(data ?? [])
  }
  const [{ count }, { data: recent }] = await Promise.all([
    db.from("user_push_tokens").select("*", { count: "exact", head: true }),
    db.from("notifications").select("*").order("created_at", { ascending: false }).limit(10),
  ])
  return NextResponse.json({ tokenCount: count ?? 0, recent: recent ?? [] }, { headers: { "Cache-Control": "no-store" } })
}

export async function POST(req: Request) {
  const payload = await req.json().catch(() => ({}))
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/send-notification`
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    const raw = await res.text()
    return new Response(raw, { status: res.status, headers: { "Content-Type": "application/json" } })
  } catch (e) {
    return NextResponse.json({ error: `send-notification unreachable: ${(e as Error).message}` }, { status: 502 })
  }
}
