import { NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { refreshUserPlatforms } from "@/lib/user-platforms"

export const dynamic = "force-dynamic"
export const maxDuration = 60

/** Every 30 min (pg_cron): who was seen on the website / the app. ?hours=24 backfills. */
export async function POST(request: NextRequest) {
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const hours = Number(new URL(request.url).searchParams.get("hours") ?? 1)
  try {
    return NextResponse.json(await refreshUserPlatforms(createAdminClient(), Number.isFinite(hours) ? hours : 1))
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
