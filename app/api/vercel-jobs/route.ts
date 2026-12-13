import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"

export const dynamic = "force-dynamic"

/** Overview › Vercel jobs: the pg_cron jobs that invoke Vercel functions (migration 099). */
export async function GET() {
  const supabase = createAdminClient()
  const { data, error } = await supabase.rpc("admin_vercel_crons")
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  // null until migration 102 is applied: the panel then hides the switch.
  const { data: spread } = await supabase.rpc("admin_sync_spread")
  const { data: atsOff } = await supabase.rpc("admin_sync_ats_off")
  return NextResponse.json({ jobs: data ?? [], spread: spread ?? null, atsOff: atsOff ?? null })
}

export async function POST(req: Request) {
  const { jobname, active, spread, ats, on } = await req.json().catch(() => ({}))
  if (typeof ats === "string" && typeof on === "boolean") {
    const { error } = await createAdminClient().rpc("admin_set_sync_ats", { p_ats: ats, p_on: on })
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  }
  if (typeof spread === "boolean") {
    const { error } = await createAdminClient().rpc("admin_set_sync_spread", { p_on: spread })
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  }
  if (typeof jobname !== "string" || typeof active !== "boolean") {
    return NextResponse.json({ error: "jobname and active are required" }, { status: 400 })
  }
  const supabase = createAdminClient()
  const { data, error } = await supabase.rpc("admin_set_vercel_cron", { p_jobname: jobname, p_active: active })
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  if (!data) return NextResponse.json({ error: "job not found" }, { status: 404 })
  return NextResponse.json({ ok: true })
}
