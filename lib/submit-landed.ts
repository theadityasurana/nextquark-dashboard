/**
 * Did Submit possibly reach the portal? Read from the run's own log lines, oldest
 * first.
 *
 * A Submit the portal answers with 428 (Greenhouse: "enter the emailed code") was
 * NOT accepted: the application only exists once the code is typed and Submit is
 * answered again. A run cut off in that wait used to be filed as "Submit was
 * clicked, but the run was cut off" and left in Failed with no retry, because a
 * retry after a real Submit could apply twice. A 428 is not a real Submit, so
 * those runs are safe to start again.
 *
 * Conservative on purpose: any click or resubmit whose last known answer is not a
 * 428 counts as possibly landed.
 */
const CLICK_RE = /Submit click: clicked=true \| HTTP status=(\w+)/i
const RESUBMIT_RE = /Resubmitted after entering the code \(status (\w+)/i

export function submitMayHaveLanded(messagesOldestFirst: string[]): boolean {
  let last: string | null = null
  for (const m of messagesOldestFirst) {
    const hit = CLICK_RE.exec(m) || RESUBMIT_RE.exec(m)
    if (hit) last = hit[1]
  }
  if (last === null) return false
  return last !== "428"
}
