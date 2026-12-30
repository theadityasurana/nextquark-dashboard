import Kernel from '@onkernel/sdk'
import { cachedValue, invalidateCached } from '@/lib/server-cache'
import { getKernelApiKey } from '@/lib/kernel'
import { QUEUE_ATS } from '@/lib/queue-ats'
import { createAdminClient } from '@/lib/supabase/admin'
import { planOf, periodOf, subscriptionState, withWebsiteStatus } from '@/lib/plans'

// Columns the queue screen actually renders — avoids pulling large JSONB fields
// (experience, education, run_timeline, answer_bank) on every queue load.
const QUEUE_COLUMNS = [
  'id', 'user_id', 'job_id', 'first_name', 'last_name', 'email', 'phone',
  'company_name', 'job_title', 'job_url', 'status', 'created_at', 'started_at',
  'completed_at', 'attempt_count', 'max_attempts', 'last_error', 'error_message',
  'recording_url', 'live_url', 'verification_otp', 'rejected_at',
  'is_premium', 'confirmation_id', 'failed_step', 'knockout_blocked',
  'knockout_reason', 'coverage_percent', 'coverage_blocking_missing', 'on_hold', 'on_hold_at', 'learning', 'learning_at',
].join(', ')

const STATUSES = ['pending', 'processing', 'completed', 'failed', 'awaiting_otp', 'awaiting_captcha', 'blocked'] as const
const LIVE = ['processing', 'awaiting_otp', 'awaiting_captcha']

/**
 * Status counts for the strip and tabs.
 *
 * This used to be 14 separate count queries per refresh, and a refresh ran after
 * every change to the table — which, with applications running, is many times a
 * minute from every open tab. On the small database that load alone queued up
 * the connections real users need. Now: one SQL function does every count in a
 * single pass (scripts/109_queue_counts_rpc.sql), and the answer is shared for
 * 12 seconds, served stale while one request refreshes it. If the function has
 * not been created yet, the old queries run instead, so nothing breaks.
 */
const COUNTS_TTL_MS = 12_000

function queueCounts(supabase: ReturnType<typeof createAdminClient>, premiumOnly: boolean) {
  return cachedValue(`queue-counts:${premiumOnly}`, COUNTS_TTL_MS, async () => {
    const rpc = await supabase.rpc('queue_counts', { p_premium_only: premiumOnly })
    if (!rpc.error && rpc.data && typeof rpc.data === 'object') {
      const c = rpc.data as Record<string, number>
      const counts: Record<string, number> = { all: c.all ?? 0, premium: c.premium ?? 0, on_hold: c.on_hold ?? 0, learning: c.learning ?? 0 }
      STATUSES.forEach((st) => { counts[st] = c[st] ?? 0 })
      counts.live = LIVE.reduce((n, st) => n + (counts[st] ?? 0), 0)
      return { counts, freePending: c.freePending ?? 0, eligiblePending: c.eligible ?? 0 }
    }
    const head = () => supabase.from('live_application_queue').select('id', { count: 'exact', head: true })
    const [all, premium, freePending, eligible, onHold, learning, ...byStatus] = await Promise.all([
      head(),
      head().eq('is_premium', true),
      head().eq('status', 'pending').or('is_premium.is.null,is_premium.eq.false'),
      premiumOnly ? head().eq('status', 'pending').eq('is_premium', true) : head().eq('status', 'pending'),
      head().eq('on_hold', true),
      head().eq('learning', true),
      // On-hold rows carry status 'completed' (so people see Completed) but are not real completions.
      ...STATUSES.map((st) => (st === 'completed' ? head().eq('status', st).eq('on_hold', false).eq('learning', false) : head().eq('status', st))),
    ])
    const failed = [all, premium, freePending, eligible, onHold, learning, ...byStatus].find((r) => r.error)
    if (failed?.error) throw new Error(failed.error.message)
    const counts: Record<string, number> = { all: all.count ?? 0, premium: premium.count ?? 0, on_hold: onHold.count ?? 0, learning: learning.count ?? 0 }
    STATUSES.forEach((st, i) => { counts[st] = byStatus[i].count ?? 0 })
    counts.live = LIVE.reduce((n, st) => n + (counts[st] ?? 0), 0)
    return { counts, freePending: freePending.count ?? 0, eligiblePending: eligible.count ?? 0 }
  }, { staleWhileRevalidate: true })
}

/**
 * GET /api/live-queue?page=1&limit=25&tab=all|live|premium|<status>&q=&user=&premiumOnly=1
 *   → { rows, total, page, limit, counts, freePending, eligiblePending }
 * GET /api/live-queue?candidates=1 → people with pending applications, for the filter
 *
 * Paged and filtered in Postgres. The screen used to download every row (and
 * re-download it every minute), which grows without bound with the queue.
 */
export async function GET(request: Request) {
  try {
    const supabase = createAdminClient()
    const sp = new URL(request.url).searchParams

    if (sp.get('candidates') === '1') {
      const list = await cachedValue('queue-candidates', 30_000, async () => {
        const map = new Map<string, { user_id: string; name: string; pending: number }>()
        for (let from = 0; from < 20_000; from += 1000) {
          const { data, error } = await supabase
            .from('live_application_queue')
            .select('user_id, first_name, last_name')
            .eq('status', 'pending')
            .order('id', { ascending: true })
            .range(from, from + 999)
          if (error) throw new Error(error.message)
          for (const r of data ?? []) {
            const cur = map.get(r.user_id) ?? { user_id: r.user_id, name: `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim(), pending: 0 }
            cur.pending++
            map.set(r.user_id, cur)
          }
          if (!data || data.length < 1000) break
        }
        return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
      })
      return Response.json(list)
    }

    const page = Math.max(1, Number(sp.get('page')) || 1)
    const limit = Math.min(100, Math.max(1, Number(sp.get('limit')) || 25))
    const tab = sp.get('tab') || 'all'
    const q = (sp.get('q') || '').trim().replace(/[%_,()]/g, ' ')
    const user = sp.get('user')
    const premiumOnly = sp.get('premiumOnly') === '1'
    const from = (page - 1) * limit

    let query = supabase
      .from('live_application_queue')
      .select(QUEUE_COLUMNS, { count: 'exact' })
      .order(({ candidate: 'first_name', company: 'company_name', submitted: 'created_at', status: 'status' } as Record<string, string>)[sp.get('sort') || ''] || 'created_at', { ascending: sp.get('dir') === 'asc' })
      .order('id', { ascending: false })
      .range(from, from + limit - 1)
    if (tab === 'live') query = query.in('status', LIVE)
    else if (tab === 'premium') query = query.eq('is_premium', true)
    else if (tab === 'on_hold') query = query.eq('on_hold', true)
    else if (tab === 'learning') query = query.eq('learning', true)
    else if (tab === 'completed') query = query.eq('status', 'completed').eq('on_hold', false).eq('learning', false)
    else if ((STATUSES as readonly string[]).includes(tab)) query = query.eq('status', tab)
    if (user) query = query.eq('user_id', user)
    const ats = sp.get('ats')
    if (ats === 'other') {
      for (const h of QUEUE_ATS.flatMap(a => a.hosts)) query = query.not('job_url', 'ilike', `%${h}%`)
    } else if (ats) {
      const hosts = QUEUE_ATS.find(a => a.id === ats)?.hosts ?? []
      if (hosts.length) query = query.or(hosts.map(h => `job_url.ilike.%${h}%`).join(','))
    }
    if (q) {
      const words = q.split(/\s+/).filter(Boolean)
      // Each word must match a name, the company or the job title.
      for (const w of words) query = query.or(`first_name.ilike.%${w}%,last_name.ilike.%${w}%,company_name.ilike.%${w}%,job_title.ilike.%${w}%`)
    }

    const [{ data, error, count }, summary] = await Promise.all([query, queueCounts(supabase, premiumOnly)])
    if (error) {
      console.error('Supabase error:', error)
      return Response.json({ error: error.message }, { status: 500 })
    }
    // Each person's plan and whether it is still in force, from the same rules as the Users page.
    const rows = (data ?? []) as unknown as { user_id: string }[]
    const ids = [...new Set(rows.map((r) => r.user_id).filter(Boolean))]
    const info = new Map<string, { plan: string | null; period: string; state: string; ends: string | null }>()
    if (ids.length) {
      const { data: profs } = await supabase.from('profiles')
        .select('id, subscription_type, subscription_plan, subscription_status, subscription_end_date, billing_period').in('id', ids)
      // Lifetime members are stored as an active Ultra profile; this table is the only marker.
      const { data: life } = await supabase.from('web_lifetime_members').select('user_id').in('user_id', ids)
      const { data: webs } = await supabase.from('web_subscriptions').select('user_id, status').in('user_id', ids)
      const lifetime = new Set((life ?? []).map((l: { user_id: string }) => l.user_id))
      const webById = new Map((webs ?? []).map((w: { user_id: string; status: string }) => [w.user_id, w]))
      for (const pr of profs ?? []) {
        const row = withWebsiteStatus(pr, webById.get(pr.id))
        info.set(pr.id, lifetime.has(pr.id)
          ? { plan: 'lifetime', period: 'once', state: 'active', ends: null }
          : { plan: planOf(row), period: periodOf(row), state: subscriptionState(row), ends: pr.subscription_end_date ?? null })
      }
    }
    const withPlan = rows.map((r) => ({ ...r, plan_info: info.get(r.user_id) ?? null }))
    return Response.json({ rows: withPlan, total: count ?? 0, page, limit, ...summary })
  } catch (err) {
    console.error('Fetch error:', err)
    return Response.json({ error: err instanceof Error ? err.message : 'Failed to fetch' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  invalidateCached('queue-')
  try {
    const body = await request.json()
    const supabase = createAdminClient()

    if (body.deleteAllPending) {
      const { error } = await supabase.from('live_application_queue').delete().eq('status', 'pending')
      if (error) return Response.json({ error: error.message }, { status: 500 })
      return Response.json({ success: true })
    }

    const { id } = body
    const { error } = await supabase.from('live_application_queue').delete().eq('id', id)

    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ success: true })
  } catch {
    return Response.json({ error: 'Failed to delete' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  invalidateCached('queue-')
  try {
    const body = await request.json()
    if (body.killKernelSessions) {
      // Emergency stop: delete every active browser session on Kernel. Runs that
      // were mid-application lose their browser and fail on their own.
      const apiKey = await getKernelApiKey()
      if (!apiKey) return Response.json({ error: 'No Kernel API key configured' }, { status: 500 })
      const kernel = new Kernel({ apiKey })
      const ids: string[] = []
      for await (const b of kernel.browsers.list({ status: 'active' })) ids.push((b as any).session_id)
      let killed = 0
      const failed: string[] = []
      for (let i = 0; i < ids.length; i += 10) {
        const results = await Promise.allSettled(ids.slice(i, i + 10).map(id => kernel.browsers.deleteByID(id)))
        results.forEach((r, j) => r.status === 'fulfilled' ? killed++ : failed.push(ids[i + j]))
      }
      return Response.json({ success: true, found: ids.length, killed, failed })
    }
    if (body.completeFreePending) {
      const supabase = createAdminClient()
      const { error } = await supabase
        .from('live_application_queue')
        .update({ status: 'completed', completed_at: new Date().toISOString() })
        .eq('status', 'pending')
        .eq('is_premium', false)
      if (error) return Response.json({ error: error.message }, { status: 500 })
      return Response.json({ success: true })
    }
    if (body.completeFailed) {
      // Failed rows only (not blocked); the same update the single-row status PATCH makes.
      const supabase = createAdminClient()
      const { data, error } = await supabase
        .from('live_application_queue')
        .update({ status: 'completed', completed_at: new Date().toISOString() })
        .eq('status', 'failed')
        .select('id')
      if (error) return Response.json({ error: error.message }, { status: 500 })
      return Response.json({ success: true, moved: data?.length ?? 0 })
    }
    if (body.holdAllPremiumPending) {
      const supabase = createAdminClient()
      const { error } = await supabase
        .from('live_application_queue')
        .update({ on_hold: true })
        .eq('status', 'pending')
        .eq('is_premium', true)
      if (error) return Response.json({ error: error.message }, { status: 500 })
      return Response.json({ success: true })
    }
    return Response.json({ error: 'Unknown action' }, { status: 400 })
  } catch {
    return Response.json({ error: 'Failed to process' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  invalidateCached('queue-')
  try {
    const body = await request.json()
    const { id, recording_url, status, verification_otp, last_error, attempt_count, rejected_at, hold, learning } = body

    if (!id) return Response.json({ error: 'Missing id' }, { status: 400 })

    const updateData: Record<string, unknown> = {}
    // Hold: the person sees Completed, it never runs (DB trigger sets status).
    // Release: back to the queue to run.
    if (hold === true) updateData.on_hold = true
    if (hold === false) Object.assign(updateData, { on_hold: false, status: 'pending', completed_at: null, attempt_count: 0, last_error: null })
    // Learning: marked completed in Supabase (DB trigger sets status + completed_at).
    if (learning === true) Object.assign(updateData, { learning: true, status: 'completed' })
    if (learning === false) updateData.learning = false
    if (recording_url    !== undefined) updateData.recording_url    = recording_url
    if (status           !== undefined) updateData.status           = status
    if (verification_otp !== undefined) updateData.verification_otp = verification_otp
    if (last_error       !== undefined) updateData.last_error       = last_error
    if (attempt_count    !== undefined) updateData.attempt_count    = attempt_count
    if (rejected_at      !== undefined) updateData.rejected_at      = rejected_at

    const supabase = createAdminClient()
    const { error } = await supabase
      .from('live_application_queue')
      .update(updateData)
      .eq('id', id)

    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ success: true })
  } catch {
    return Response.json({ error: 'Failed to update' }, { status: 500 })
  }
}
