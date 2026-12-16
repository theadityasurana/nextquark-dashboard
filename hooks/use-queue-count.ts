import { useState, useEffect } from 'react'

/**
 * Pending applications for the sidebar. Reads one cached server answer every 45s
 * while the tab is visible. It used to hold its own live subscription to the
 * queue table plus a database count per tab: with applications running, that
 * meant a count query every few seconds from every open dashboard.
 */
export function useQueueCount() {
  const [pendingCount, setPendingCount] = useState(0)

  useEffect(() => {
    let alive = true
    const load = () => {
      if (document.hidden) return
      fetch('/api/queue-count').then(r => r.json()).then(d => { if (alive && typeof d.pending === 'number') setPendingCount(d.pending) }).catch(() => {})
    }
    load()
    const id = setInterval(load, 45_000)
    const onVisible = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', onVisible) }
  }, [])

  return pendingCount
}
