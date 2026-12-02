import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"

export const dynamic = "force-dynamic"

/** Overview › Vercel jobs: the pg_cron jobs that invoke Vercel functions (migration 099). */
export async function GET() {
  const supabase = createAdminClient()
  const { data, error } = await supabase.rpc("admin_vercel_crons")
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ jobs: data ?? [] })
}

export async function POST(req: Request) {
  const { jobname, active } = await req.json().catch(() => ({}))
  if (typeof jobname !== "string" || typeof active !== "boolean") {
    return NextResponse.json({ error: "jobname and active are required" }, { status: 400 })
  }
  const supabase = createAdminClient()
  const { data, error } = await supabase.rpc("admin_set_vercel_cron", { p_jobname: jobname, p_active: active })
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  if (!data) return NextResponse.json({ error: "job not found" }, { status: 404 })
  return NextResponse.json({ ok: true })
}
