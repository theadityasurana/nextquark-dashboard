import { createAdminClient } from "@/lib/supabase/admin"
import { platformsFor } from "@/lib/user-platforms"

export const dynamic = "force-dynamic"

/** GET ?ids=a,b → { [userId]: { platform: 'web' | 'app' | 'both', os } } */
export async function GET(req: Request) {
  const ids = (new URL(req.url).searchParams.get("ids") || "")
    .split(",").map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 500)
  if (!ids.length) return Response.json({})
  return Response.json(await platformsFor(createAdminClient(), ids), { headers: { "Cache-Control": "no-store" } })
}
