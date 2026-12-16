/**
 * The serverless dispatcher lives for a fixed time (maxDuration). Anything still
 * running when it ends is killed with no cleanup, and used to land in Failed —
 * sometimes after Submit had already been clicked. So the dispatcher sets a cutoff
 * a little before the end: no Submit click happens after it, and anything unfinished
 * goes back to the queue (see app/api/cron/dispatch/route.ts).
 *
 * Module-level on purpose: every run in one function instance shares one deadline.
 * A long-lived worker never sets it, so it stays off there.
 */
// One entry per dispatcher invocation sharing this instance; the earliest one wins.
const cutoffs = new Map<string, number>()

export const DEADLINE_MESSAGE = "Function time limit reached before Submit; the run will start again"

export function setRunCutoff(owner: string, at: number) { cutoffs.set(owner, at) }
export function clearRunCutoff(owner: string) { cutoffs.delete(owner) }
export const pastRunCutoff = () => {
  const now = Date.now()
  for (const at of cutoffs.values()) if (now >= at) return true
  return false
}

/** Throws, before anything irreversible, when the function is about to be cut off. */
export function assertBeforeCutoff() {
  if (pastRunCutoff()) throw new Error(DEADLINE_MESSAGE)
}
