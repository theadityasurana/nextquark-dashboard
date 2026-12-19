import { randomUUID } from "node:crypto"
import { after, NextRequest, NextResponse } from "next/server"
import { LEASE_SECONDS, runClaimedApplication } from "@/lib/application-runner"
import { reconcileSubmissionsFromEmail } from "@/lib/submission-email"
import { submitMayHaveLanded } from "@/lib/submit-landed"
import { createAdminClient } from "@/lib/supabase/admin"
import { kernelFreeSlots, closeOrphanBrowsers } from "@/lib/kernel-capacity"
import { kernelCreditGate } from "@/lib/kernel-credit-gate"
import Kernel from "@onkernel/sdk"
import { getKernelApiKey } from "@/lib/kernel"
import { setRunCutoff, clearRunCutoff, runSessionFor, forgetRunSession } from "@/lib/run-deadline"
import { loadShedCapacity } from "@/lib/load-shed"

/**
 * Server-side automatic dispatch, so applications start whether or not any
 * laptop is running `npm run worker`.
 *
 * Supabase pg_cron calls this every minute (job `dispatch-applications`).
 * claim_applications reads Auto Start, Premium Only and Concurrency from the
 * dashboard settings and counts live leases across every dispatcher, so this
 * route and a local worker can run side by side without exceeding the limit.
 *
 * The response returns immediately; the runs continue in after() until they
 * finish or the function hits maxDuration. A run cut off there stops renewing
 * its lease, and reclaim_expired_leases puts the row back for a later tick.
 */
// The Vercel plan caps functions at 300s (a deploy with 800 was rejected).
export const maxDuration = 300
export const dynamic = "force-dynamic"

const SESSION_STAGGER_MS = 2_000
/** No Submit click after this many seconds into the function; unfinished runs are put back a few seconds later. */
const CUTOFF_SECONDS = maxDuration - 35
const REQUEUE_SECONDS = maxDuration - 20

/**
 * The function is about to be cut off. Put every run that has not clicked Submit
 * back in the queue (a run that did stays as it is: the email check settles it).
 * Only touches a row this function still owns and that is still processing.
 */
async function requeueUnfinished(supabase: ReturnType<typeof createAdminClient>, ids: string[], workerId: string, since: string) {
  for (const id of ids) {
    try {
      // Only a Submit the portal may really have accepted is left alone. One
      // answered 428 (emailed code needed) was not accepted, so it is requeued.
      const { data: submitLogs } = await supabase
        .from("application_logs").select("message").eq("application_id", id).gte("timestamp", since)
        .or("message.ilike.%Submit click: clicked=true%,message.ilike.%Resubmitted after entering the code%")
        .order("timestamp", { ascending: true }).limit(50)
      if (submitMayHaveLanded((submitLogs ?? []).map((l) => String(l.message)))) continue
      const sessionId = runSessionFor(id)
      if (sessionId) {
        // Close this run's browser now; its own cleanup may not finish before the function is killed.
        try {
          const apiKey = await getKernelApiKey()
          if (apiKey) await new Kernel({ apiKey, timeout: 8_000 }).browsers.deleteByID(sessionId)
          forgetRunSession(id)
        } catch { /* already gone */ }
      }
      // The claim already counted this run as an attempt; a cut-off one must not spend it.
      const { data: cur } = await supabase.from("live_application_queue").select("attempt_count").eq("id", id).maybeSingle()
      const { data } = await supabase
        .from("live_application_queue")
        .update({ status: "pending", attempt_count: Math.max(0, (cur?.attempt_count ?? 1) - 1), lease_owner: null, lease_expires_at: null, last_error: "Run reached the dispatcher time limit before Submit; starting it again" })
        .eq("id", id).eq("status", "processing").eq("lease_owner", workerId)
        .select("id")
      if (data && data.length > 0) console.log(`[dispatch] REQUEUED ${id} at the time limit (no Submit yet)`)
    } catch (err) {
      console.error(`[dispatch] requeue failed ${id}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}

export async function GET(request: NextRequest) {
  return handler(request)
}
export async function POST(request: NextRequest) {
  return handler(request)
}

async function handler(request: NextRequest) {
  const t0 = Date.now()
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const supabase = createAdminClient()
  const workerId = `vercel-${randomUUID()}`

  const { data: reclaimed, error: reclaimError } = await supabase.rpc("reclaim_expired_leases")
  if (reclaimError) console.error(`[dispatch] reclaim failed: ${reclaimError.message}`)

  // No Kernel key with credit: close every session and leave the queue pending
  // until a new key (or a top-up) is in, rather than failing everything.
  const credit = await kernelCreditGate()
  if (!credit.ok) {
    console.log(`[dispatch] ${credit.reason} Closed ${credit.killed} session(s).`)
    await supabase.from("worker_heartbeats").upsert({ worker_id: "vercel-cron", last_seen: new Date().toISOString(), active: 0 })
    return NextResponse.json({ claimed: 0, ids: [], reclaimed: reclaimed ?? 0, waiting: credit.reason, closedSessions: credit.killed })
  }

  // Start only as many as Kernel really has free browsers for (see lib/kernel-capacity.ts).
  let free = await kernelFreeSlots()
  if (free === 0) {
    const closed = await closeOrphanBrowsers(supabase)
    if (closed > 0) {
      console.log(`[dispatch] closed ${closed} orphaned Kernel browser(s) no run owned`)
      free = await kernelFreeSlots()
    }
  }
  if (free === 0) {
    console.log("[dispatch] Kernel has no free browser, waiting for one to close")
    await supabase.from("worker_heartbeats").upsert({ worker_id: "vercel-cron", last_seen: new Date().toISOString(), active: 0 })
    return NextResponse.json({ claimed: 0, ids: [], reclaimed: reclaimed ?? 0, waiting: "Kernel has no free browser" })
  }
  // Database under pressure: start fewer at once (or none), so users keep getting connections.
  const allowed = await loadShedCapacity(supabase, free)
  if (allowed === 0) {
    console.log("[dispatch] database protection: starting nothing for now")
    await supabase.from("worker_heartbeats").upsert({ worker_id: "vercel-cron", last_seen: new Date().toISOString(), active: 0 })
    return NextResponse.json({ claimed: 0, ids: [], reclaimed: reclaimed ?? 0, waiting: "Database protection is holding applications back" })
  }
  let { data, error } = await supabase.rpc("claim_applications", {
    p_worker: workerId,
    p_lease_seconds: LEASE_SECONDS,
    ...(allowed === null ? {} : { p_max: allowed }),
  })
  if (error && allowed !== null && /p_max|schema cache|could not find/i.test(error.message)) {
    ;({ data, error } = await supabase.rpc("claim_applications", { p_worker: workerId, p_lease_seconds: LEASE_SECONDS }))
  }
  if (error) {
    console.error(`[dispatch] claim failed: ${error.message}`)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  const ids = ((data ?? []) as Array<{ id: string }>).map((row) => row.id)

  await supabase
    .from("worker_heartbeats")
    .upsert({ worker_id: "vercel-cron", last_seen: new Date().toISOString(), active: ids.length })

  const finished = new Set<string>()
  const since = new Date(t0 - 60_000).toISOString()
  setRunCutoff(workerId, t0 + CUTOFF_SECONDS * 1000)
  let watchdog: ReturnType<typeof setTimeout> | null = null

  after(async () => {
    const unfinished = () => ids.filter((id) => !finished.has(id))
    watchdog = setTimeout(() => { void requeueUnfinished(supabase, unfinished(), workerId, since) }, Math.max(0, t0 + REQUEUE_SECONDS * 1000 - Date.now()))
    await Promise.allSettled(
      ids.map(async (id, i) => {
        // Staggered, so a full batch does not hit Kernel's session API at once.
        await new Promise((r) => setTimeout(r, i * SESSION_STAGGER_MS))
        const startedAt = Date.now()
        try {
          const summary = await runClaimedApplication(id, workerId)
          console.log(`[dispatch] END ${id} ${summary.outcome} in ${Math.round((Date.now() - startedAt) / 1000)}s`)
        } catch (err) {
          console.error(`[dispatch] CRASH ${id}: ${err instanceof Error ? err.message : String(err)}`)
        } finally {
          finished.add(id)
        }
      })
    )
    if (watchdog) clearTimeout(watchdog)
    clearRunCutoff(workerId)
    try {
      for (const proof of await reconcileSubmissionsFromEmail(supabase)) console.log(`[dispatch] CONFIRMED BY EMAIL ${proof}`)
    } catch (err) {
      console.error(`[dispatch] email reconcile failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  })

  return NextResponse.json({ claimed: ids.length, ids, reclaimed: reclaimed ?? 0 })
}
