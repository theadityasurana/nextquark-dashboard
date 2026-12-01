import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * GET ?ids=a,b,c → { [userId]: 'paywall' | 'control' } for the website A/B test.
 *
 * Mirrors billing (webhooks/profile-created inPaywallGroup): with
 * "everyone pays after the first application" (force_all) on, every person is
 * in the paywall group whatever their stored assignment says; otherwise an
 * assignment counts only while the experiment is on and in the same run.
 */
export async function GET(req: Request) {
  const ids = (new URL(req.url).searchParams.get('ids') || '')
    .split(',').map(s => s.trim()).filter(s => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 500)
  if (!ids.length) return Response.json({})
  const db = createAdminClient()
  const [{ data: exp }, { data, error }] = await Promise.all([
    db.from('web_experiments').select('enabled, run, force_all').eq('key', 'paywall_after_first').maybeSingle(),
    db.from('web_experiment_assignments').select('user_id, variant, run').eq('experiment', 'paywall_after_first').in('user_id', ids),
  ])
  if (error) return Response.json({ error: error.message }, { status: 500 })
  const headers = { 'Cache-Control': 'no-store' }
  if (exp?.force_all) return Response.json(Object.fromEntries(ids.map(id => [id, 'paywall'])), { headers })
  const live = (data ?? []).filter(r => exp?.enabled && r.run === exp.run)
  return Response.json(Object.fromEntries(live.map(r => [r.user_id, r.variant])), { headers })
}
