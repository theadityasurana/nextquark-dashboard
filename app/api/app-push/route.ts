import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"

export const dynamic = "force-dynamic"
export const maxDuration = 300

/**
 * Messaging → App push. Everything that needs the service-role key runs here,
 * on the server; the screen used to call Supabase from the browser with the
 * key hardcoded in the bundle.
 *
 * GET                    → { tokenCount, audiences, recent (with stats) }
 * GET ?q=name            → matching profiles for the specific-user picker
 * POST { title, body, audience?: 'all'|'free'|'premium', targetUserId?, data? } → send-notification's response
 */

type Db = ReturnType<typeof createAdminClient>

export interface PushStats {
  targeted: number; accepted: number; failed: number; delivered: number
  undelivered: number; pending_receipts: number; opened: number; errors: Record<string, number>
}

/**
 * Expo keeps receipts (did Apple / Google take the message?) for ~24h after a
 * send. Read them for recent sends that still have unread tickets.
 */
async function readReceipts(db: Db, notificationIds: string[]) {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString()
  const { data: rows } = await db.from("notification_deliveries")
    .select("id, ticket_id")
    .in("notification_id", notificationIds)
    .eq("status", "ok").is("receipt_status", null).not("ticket_id", "is", null)
    .gte("created_at", since)
    .limit(3000)
  if (!rows?.length) return
  const byTicket = new Map(rows.map((r: { id: number; ticket_id: string }) => [r.ticket_id, r.id]))
  const ids = [...byTicket.keys()]
  const now = new Date().toISOString()
  for (let i = 0; i < ids.length; i += 1000) {
    const res = await fetch("https://exp.host/--/api/v2/push/getReceipts", {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ids: ids.slice(i, i + 1000) }),
    }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    const receipts: Record<string, { status: string; details?: { error?: string }; message?: string }> = json?.data ?? {}
    const okIds: number[] = []
    const bad: { id: number; err: string }[] = []
    for (const [ticket, r] of Object.entries(receipts)) {
      const rowId = byTicket.get(ticket)
      if (rowId === undefined) continue
      if (r.status === "ok") okIds.push(rowId)
      else bad.push({ id: rowId, err: r.details?.error || r.message || "Unknown" })
    }
    for (let j = 0; j < okIds.length; j += 500) {
      await db.from("notification_deliveries").update({ receipt_status: "ok", receipt_at: now }).in("id", okIds.slice(j, j + 500))
    }
    for (const b of bad) {
      await db.from("notification_deliveries").update({ receipt_status: "error", receipt_error: b.err, receipt_at: now }).eq("id", b.id)
    }
  }
}

async function audienceCount(db: Db, audience: "all" | "free" | "premium") {
  const { count } = await db.rpc("push_tokens_for_audience", { p_audience: audience }, { count: "exact", head: true })
  return count ?? 0
}

export async function GET(req: Request) {
  const db = createAdminClient()
  const q = new URL(req.url).searchParams.get("q")?.trim()
  if (q) {
    const { data, error } = await db.from("profiles").select("id, full_name, email").ilike("full_name", `%${q}%`).limit(8)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json(data ?? [])
  }
  const [{ count }, all, free, premium, { data: recent }] = await Promise.all([
    db.from("user_push_tokens").select("*", { count: "exact", head: true }),
    audienceCount(db, "all"), audienceCount(db, "free"), audienceCount(db, "premium"),
    db.from("notifications").select("*").order("created_at", { ascending: false }).limit(15),
  ])
  const ids = (recent ?? []).map((n: { id: string }) => n.id)
  let stats: Record<string, PushStats> = {}
  if (ids.length) {
    await readReceipts(db, ids).catch(() => {})
    const { data } = await db.rpc("notification_stats", { p_ids: ids })
    stats = Object.fromEntries((data ?? []).map((s: PushStats & { notification_id: string }) => [s.notification_id, s]))
  }
  return NextResponse.json({
    tokenCount: count ?? 0,
    audiences: { all, free, premium },
    recent: (recent ?? []).map((n: { id: string }) => ({ ...n, stats: stats[n.id] ?? null })),
  }, { headers: { "Cache-Control": "no-store" } })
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
