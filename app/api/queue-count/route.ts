import { createAdminClient } from '@/lib/supabase/admin'
import { cachedRoute } from '@/lib/server-cache'

/**
 * Pending applications, for the sidebar number. One head-only count, shared for
 * 20 seconds by every open tab, instead of each tab counting for itself.
 */
export async function GET(request: Request) {
  return cachedRoute(request, 20_000, async () => {
    const { count, error } = await createAdminClient()
      .from('live_application_queue').select('id', { count: 'exact', head: true }).eq('status', 'pending')
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ pending: count ?? 0 })
  })
}
