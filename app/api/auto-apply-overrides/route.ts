import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * Per-person Iris auto-apply overrides (table iris_auto_apply_overrides), used with the
 * master switch site_switches.iris_auto_apply:
 *   master on  → people with enabled=false are skipped
 *   master off → only people with enabled=true are auto-applied for
 * Read by the iris-auto-apply edge function (rork) and lib/web-auto-apply.ts.
 *
 * GET               → { overrides: [{ user_id, enabled, updated_at, email, name, iris_enabled, premium }], eligible }
 * GET ?q=text       → { users: [...] } profile search by email or name (max 10)
 * POST { userId, enabled } → upsert;  DELETE ?userId= → remove
 */
const PROFILE_COLS = 'id, email, full_name, first_name, last_name, iris_enabled, subscription_type'
type P = { id: string; email: string | null; full_name: string | null; first_name: string | null; last_name: string | null; iris_enabled: boolean | null; subscription_type: string | null }
const slim = (p: P) => ({
  user_id: p.id,
  email: p.email,
  name: p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || null,
  iris_enabled: !!p.iris_enabled,
  premium: p.subscription_type === 'premium',
})

export async function GET(req: Request) {
  const db = createAdminClient()
  const q = new URL(req.url).searchParams.get('q')?.trim()
  if (q) {
    const term = q.replace(/[%_,()]/g, ' ').trim()
    if (term.length < 2) return Response.json({ users: [] })
    const { data, error } = await db.from('profiles').select(PROFILE_COLS)
      .or(`email.ilike.%${term}%,full_name.ilike.%${term}%`).limit(10)
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ users: ((data ?? []) as P[]).map(slim) })
  }
  const { data: rows, error } = await db.from('iris_auto_apply_overrides').select('user_id, enabled, updated_at').order('updated_at', { ascending: false })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  const ids = (rows ?? []).map(r => r.user_id)
  const { data: profiles } = ids.length ? await db.from('profiles').select(PROFILE_COLS).in('id', ids) : { data: [] }
  const byId = new Map(((profiles ?? []) as P[]).map(p => [p.id, slim(p)]))
  const { count: eligible } = await db.from('profiles').select('id', { count: 'exact', head: true })
    .eq('iris_enabled', true).eq('subscription_type', 'premium')
  return Response.json({
    eligible: eligible ?? 0,
    overrides: (rows ?? []).map(r => ({ ...(byId.get(r.user_id) ?? { user_id: r.user_id, email: null, name: null, iris_enabled: false, premium: false }), enabled: r.enabled, updated_at: r.updated_at })),
  })
}

export async function POST(req: Request) {
  let body: { userId?: string; enabled?: boolean }
  try { body = await req.json() } catch { return Response.json({ error: 'Invalid request.' }, { status: 400 }) }
  if (!body.userId || typeof body.enabled !== 'boolean') return Response.json({ error: 'userId and enabled are required.' }, { status: 400 })
  const db = createAdminClient()
  const { error } = await db.from('iris_auto_apply_overrides')
    .upsert({ user_id: body.userId, enabled: body.enabled, updated_at: new Date().toISOString() })
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json({ ok: true })
}

export async function DELETE(req: Request) {
  const userId = new URL(req.url).searchParams.get('userId')
  if (!userId) return Response.json({ error: 'userId is required.' }, { status: 400 })
  const db = createAdminClient()
  const { error } = await db.from('iris_auto_apply_overrides').delete().eq('user_id', userId)
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json({ ok: true })
}
