import { createAdminClient } from '@/lib/supabase/admin'
import { syncCompanyJobs } from '@/lib/ats-sync'
import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'

export const maxDuration = 300

// Most that one tick picks up. With the 2-week spread on, about 8 are due.
const BATCH_SIZE = 40

// Two at a time, writing slowly (gentle mode): the database serves live users.
const CONCURRENCY = 2

// Stop starting work and writing after this, well inside maxDuration.
const BUDGET_MS = 230_000

async function runSyncBatch(entries: Array<{ id: string; company_id: string }>) {
  const supabase = createAdminClient()
  const deadline = Date.now() + BUDGET_MS

  // Fetch all company configs in one query instead of N queries inside the loop
  const { data: companies } = await supabase
    .from('companies')
    .select('id, name, ats_type, ats_company_id')
    .in('id', entries.map(e => e.company_id))

  const companyMap = new Map((companies || []).map(c => [c.id, c]))

  const finish = async (entry: { id: string; company_id: string }, status: 'done' | 'failed', result: unknown) => {
    const now = new Date().toISOString()
    await supabase.from('job_sync_queue').update({ status, synced_at: now, result }).eq('id', entry.id)
    await supabase.from('companies')
      .update({ sync_status: status === 'done' ? 'success' : 'failed', last_synced_at: now })
      .eq('id', entry.company_id)
  }

  const syncEntry = async (entry: { id: string; company_id: string }) => {
    const company = companyMap.get(entry.company_id)
    if (!company?.ats_type || !company?.ats_company_id) {
      return finish(entry, 'failed', { error: 'Missing ATS config' })
    }

    await supabase.from('job_sync_queue').update({ status: 'running' }).eq('id', entry.id)
    try {
      const result = await syncCompanyJobs(company.id, company.ats_type, company.ats_company_id, { deadline })
      // Unfinished: back in the queue, the next tick carries on where this stopped.
      if (result.partial) await supabase.from('job_sync_queue').update({ status: 'pending' }).eq('id', entry.id)
      else await finish(entry, 'done', result)
    } catch (err: any) {
      console.error(`[process-sync] failed for ${company.name}: ${err?.message || err}`)
      await finish(entry, 'failed', { error: err?.message || String(err) })
    }
  }

  // Companies not reached before the deadline stay pending for the next tick.
  const pending = [...entries]
  await Promise.allSettled(Array.from({ length: CONCURRENCY }, async () => {
    for (let entry = pending.shift(); entry && Date.now() < deadline; entry = pending.shift()) {
      try { await syncEntry(entry) } catch (err) { console.error('[process-sync] entry crashed:', err) }
    }
  }))
}

// Called by pg_cron via pg_net (POST) while companies are due
export async function GET(request: NextRequest) {
  return handler(request)
}
export async function POST(request: NextRequest) {
  return handler(request)
}

async function handler(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = createAdminClient()

  // When called from the Edge Function, a single entry is passed in the body.
  // When called directly (Vercel cron fallback), we query for the batch ourselves.
  let entries: Array<{ id: string; company_id: string }> | null = null

  const body = request.method === 'POST'
    ? await request.json().catch(() => ({}))
    : {}

  if (body.entryId && body.companyId) {
    // Single-entry mode: Edge Function already marked it running
    entries = [{ id: body.entryId, company_id: body.companyId }]
  } else {
    const { data, error } = await supabase
      .from('job_sync_queue')
      .select('id, company_id')
      .eq('status', 'pending')
      .lte('scheduled_at', new Date().toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(BATCH_SIZE)

    if (error || !data || data.length === 0) {
      return NextResponse.json({ message: 'No pending syncs due' })
    }

    entries = data
  }

  after(runSyncBatch(entries))

  return NextResponse.json({ message: `Sync started for ${entries.length} companies`, entryIds: entries.map(e => e.id) })
}
