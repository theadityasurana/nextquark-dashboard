import { useState, useEffect } from "react"

export const OUTREACH_BADGE_EVENT = "outreach-badge-refresh"

/** The sidebar number for Sales & Outreach (see /api/outreach/badge). Refreshed every 3 minutes while the tab is visible. */
export function useOutreachBadge() {
  const [count, setCount] = useState(0)
  useEffect(() => {
    let stop = false
    const load = async () => {
      if (typeof document !== "undefined" && document.hidden) return
      try {
        const res = await fetch("/api/outreach/badge")
        const j = await res.json()
        if (!stop && res.ok && typeof j.total === "number") setCount(j.total)
      } catch {}
    }
    load()
    const t = setInterval(load, 180_000)
    window.addEventListener(OUTREACH_BADGE_EVENT, load) // after marking someone contacted
    const onVisible = () => { if (!document.hidden) load() }
    document.addEventListener("visibilitychange", onVisible)
    return () => { stop = true; clearInterval(t); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener(OUTREACH_BADGE_EVENT, load) }
  }, [])
  return count
}
