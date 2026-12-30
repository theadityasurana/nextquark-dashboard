import { planOf, subscriptionState, withWebsiteStatus } from '@/lib/plans'
import { cachedRoute, cachedValue, invalidateCached } from "@/lib/server-cache"
import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'
import { startOfTodayIst } from "@/lib/ist"
import { listAllAuthUsers } from "@/lib/auth-users"

// PostgREST caps responses at 1000 rows, so these page through.
async function collectIds(supabase: ReturnType<typeof createAdminClient>, table: string, column: string): Promise<Set<string>> {
  const ids = new Set<string>()
  const size = 1000
  for (let from = 0; ; from += size) {
    const { data, error } = await supabase.from(table).select(column).range(from, from + size - 1)
    if (error) throw new Error(`${table}: ${error.message}`)
    for (const row of (data ?? []) as unknown as Record<string, string | null>[]) {
      const id = row[column]
      if (id) ids.add(id)
    }
    if (!data || data.length < size) break
  }
  return ids
}

type FunnelProfile = { id: string; is_onboarding_complete: boolean | null; heard_about_us: string | null; first_name: string | null; last_name: string | null; subscription_type: string | null; em_exported_at: string | null }

async function collectProfiles(supabase: ReturnType<typeof createAdminClient>): Promise<Map<string, FunnelProfile>> {
  const profiles = new Map<string, FunnelProfile>()
  const size = 1000
  for (let from = 0; ; from += size) {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, is_onboarding_complete, heard_about_us, first_name, last_name, subscription_type, em_exported_at')
      .order('id')
      .range(from, from + size - 1)
    if (error) throw new Error(`profiles: ${error.message}`)
    for (const row of (data ?? []) as FunnelProfile[]) profiles.set(row.id, row)
    if (!data || data.length < size) break
  }
  return profiles
}

type AuthUser = Awaited<ReturnType<ReturnType<typeof createAdminClient>['auth']['admin']['listUsers']>>['data']['users'][number]

/** Every auth user, paged from GoTrue and shared for 2 minutes across requests. */
function allAuthUsers(supabase: ReturnType<typeof createAdminClient>): Promise<AuthUser[]> {
  return listAllAuthUsers(supabase)
}

const slim = (user: AuthUser) => ({
  id: user.id,
  email: user.email || 'No email',
  phone: user.phone || null,
  created_at: user.created_at,
  last_sign_in_at: user.last_sign_in_at ?? null,
  email_confirmed_at: user.email_confirmed_at ?? null,
  phone_confirmed_at: user.phone_confirmed_at ?? null,
  role: user.role,
  app_metadata: user.app_metadata,
  user_metadata: user.user_metadata,
  confirmed: !!user.email_confirmed_at,
  banned: !!(user as { banned_until?: string }).banned_until,
  provider: (user.app_metadata?.provider as string) || 'email',
})

/**
 * GET /api/users?page=1&perPage=25&q=   → { rows, total, stats }  (Users page)
 * GET /api/users?funnel=1               → per-user funnel flags   (Marketing page)
 *
 * The list is paged here rather than shipping every auth user (with metadata)
 * to the browser on each visit.
 */
export async function GET(request: Request) {
  const supabase = createAdminClient()
  const sp = new URL(request.url).searchParams

  if (sp.get('funnel') === '1') {
    return cachedRoute(request, 5 * 60_000, () => loadFunnel(supabase))
  }

  if (sp.get('email_marketing') === '1') {
    return cachedRoute(request, 5 * 60_000, () => loadEmailMarketing(supabase))
  }


  try {
    const [users, counterRes] = await Promise.all([
      allAuthUsers(supabase),
      // Running signup count, the same number the Telegram signup alert shows
      // (deleted accounts are not subtracted). See scripts/112.
      supabase.from('profile_counter').select('total').maybeSingle(),
    ])
    const page = Math.max(1, Number(sp.get('page')) || 1)
    const perPage = Math.min(100, Math.max(1, Number(sp.get('perPage')) || 25))
    const q = (sp.get('q') || '').trim().toLowerCase()

    const sortKey = sp.get('sort') || 'created_at'
    const sortDir = sp.get('dir') === 'asc' ? 1 : -1
    const userVal = (u: AuthUser) => {
      if (sortKey === 'email') return (u.email || '').toLowerCase()
      if (sortKey === 'provider') return String(u.app_metadata?.provider || 'email')
      if (sortKey === 'confirmed') return u.email_confirmed_at ? 1 : 0
      if (sortKey === 'last_sign_in_at') return u.last_sign_in_at || ''
      return u.created_at || ''
    }
    const sorted = [...users].sort((a, b) => {
      const av = userVal(a), bv = userVal(b)
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * sortDir
      return String(av).localeCompare(String(bv)) * sortDir
    })
    const matched = q ? sorted.filter((u) => (u.email || '').toLowerCase().includes(q) || u.id.includes(q)) : sorted

    const now = Date.now()
    const DAY = 86_400_000
    const startOfToday = startOfTodayIst()
    const age = (d?: string | null) => (d ? now - new Date(d).getTime() : Infinity)
    const providers: Record<string, number> = {}
    for (const u of users) {
      const p = (u.app_metadata?.provider as string) || 'email'
      providers[p] = (providers[p] || 0) + 1
    }
    const stats = {
      total: users.length,
      signupsEver: (counterRes.data as { total: number } | null)?.total ?? users.length,
      newToday: users.filter((u) => new Date(u.created_at) >= startOfToday).length,
      new7d: users.filter((u) => age(u.created_at) < 7 * DAY).length,
      prev7d: users.filter((u) => { const t = age(u.created_at); return t >= 7 * DAY && t < 14 * DAY }).length,
      active7d: users.filter((u) => age(u.last_sign_in_at) < 7 * DAY).length,
      providers,
    }

    // Plan for the people on this page: paid plan, whether it is in force, or Lifetime.
    const pageUsers = matched.slice((page - 1) * perPage, page * perPage)
    const ids = pageUsers.map((u) => u.id)
    const [{ data: profs }, { data: life }, { data: webs }] = await Promise.all([
      supabase.from('profiles').select('id, subscription_type, subscription_plan, subscription_status, subscription_end_date').in('id', ids),
      supabase.from('web_lifetime_members').select('user_id').in('user_id', ids),
      supabase.from('web_subscriptions').select('user_id, status').in('user_id', ids),
    ])
    const lifetime = new Set((life ?? []).map((l: { user_id: string }) => l.user_id))
    const planById = new Map((profs ?? []).map((pr) => [pr.id, pr]))
    const webById = new Map((webs ?? []).map((w: { user_id: string; status: string }) => [w.user_id, w]))
    const withPlan = (u: AuthUser) => {
      const pr = planById.get(u.id)
      const row = pr ? withWebsiteStatus(pr, webById.get(u.id)) : pr
      const state = lifetime.has(u.id) ? 'active' : row ? subscriptionState(row) : 'free'
      return { ...slim(u), plan: lifetime.has(u.id) ? 'lifetime' : state === 'free' ? null : planOf(row ?? {}), plan_state: state }
    }

    return NextResponse.json({
      rows: pageUsers.map(withPlan),
      total: matched.length,
      page,
      perPage,
      stats,
    })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed to load users' }, { status: 500 })
  }
}

async function loadEmailMarketing(supabase: ReturnType<typeof createAdminClient>) {
  try {
    const [allUsers, profiles, appliedIds] = await Promise.all([
      allAuthUsers(supabase),
      collectProfiles(supabase),
      collectIds(supabase, 'live_application_queue', 'user_id'),
    ])
    const exhausted: { id: string; first_name: string | null; last_name: string | null; email: string }[] = []
    const incomplete: { id: string; first_name: string | null; last_name: string | null; email: string }[] = []
    for (const user of allUsers) {
      const profile = profiles.get(user.id)
      if (profile?.em_exported_at) continue
      const isFree = !profile || profile.subscription_type !== 'premium'
      if (isFree && appliedIds.has(user.id)) {
        exhausted.push({ id: user.id, first_name: profile?.first_name ?? null, last_name: profile?.last_name ?? null, email: user.email || '' })
      }
      if (!profile || !profile.is_onboarding_complete) {
        incomplete.push({ id: user.id, first_name: profile?.first_name ?? null, last_name: profile?.last_name ?? null, email: user.email || '' })
      }
    }
    return NextResponse.json({ exhausted, incomplete })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 })
  }
}

async function loadFunnel(supabase: ReturnType<typeof createAdminClient>) {
  try {
    const [allUsers, profiles, appliedIds] = await Promise.all([
      allAuthUsers(supabase),
      collectProfiles(supabase),
      collectIds(supabase, 'live_application_queue', 'user_id'),
    ])
    return NextResponse.json(
      allUsers.map((user) => {
        const profile = profiles.get(user.id)
        return {
          id: user.id,
          created_at: user.created_at,
          provider: user.app_metadata?.provider || 'email',
          confirmed: !!user.email_confirmed_at,
          profile_started: !!profile,
          onboarding_complete: !!profile?.is_onboarding_complete,
          has_applied: appliedIds.has(user.id),
          heard_about_us: profile?.heard_about_us ?? null,
        }
      }),
    )
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed to load funnel data' }, { status: 500 })
  }
}

/** POST /api/users?email_marketing=mark  { ids: string[] }
 *  Stamps em_exported_at on each profile so they won't appear in future exports. */
export async function POST(request: Request) {
  const sp = new URL(request.url).searchParams
  if (sp.get('email_marketing') !== 'mark') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  try {
    const { ids } = await request.json() as { ids: string[] }
    if (!Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json({ error: 'ids required' }, { status: 400 })
    }
    const supabase = createAdminClient()
    const now = new Date().toISOString()
    // Batch in chunks of 500 to stay within PostgREST limits
    const size = 500
    for (let i = 0; i < ids.length; i += size) {
      const chunk = ids.slice(i, i + size)
      const { error } = await supabase
        .from('profiles')
        .update({ em_exported_at: now })
        .in('id', chunk)
        .is('em_exported_at', null)
      if (error) throw new Error(error.message)
    }
    invalidateCached('/api/users?email_marketing=1')
    return NextResponse.json({ marked: ids.length })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 })
  }
}
