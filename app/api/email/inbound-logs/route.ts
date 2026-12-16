import { NextRequest, NextResponse } from 'next/server'
import { cachedValue } from '@/lib/server-cache'

const RESEND_API_KEY = process.env.RESEND_API_KEY

type Log = { id: string; from_email: string; proxy_address: string; subject: string | null; body_text: null; live_application_queue_id: null; created_at: string }
const toLog = (email: any): Log => ({
  id: email.id,
  from_email: email.from,
  proxy_address: Array.isArray(email.to) ? email.to[0] : email.to,
  subject: email.subject,
  body_text: null,
  live_application_queue_id: null,
  created_at: email.created_at,
})

/** Resend has no search, so a search reads the whole mailbox (100 a page) once and keeps it for 2 minutes. */
const MAX_PAGES = 80
async function loadAll(): Promise<{ logs: Log[]; complete: boolean }> {
  const logs: Log[] = []
  let after = ''
  for (let page = 0; page < MAX_PAGES; page++) {
    let res: Response | null = null
    for (let attempt = 0; attempt < 4; attempt++) {
      res = await fetch(`https://api.resend.com/emails/receiving?limit=100${after ? `&after=${after}` : ''}`, { headers: { Authorization: `Bearer ${RESEND_API_KEY}` } })
      if (res.status !== 429) break
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1))) // Resend allows ~2 requests a second
    }
    if (!res || !res.ok) throw new Error(`Resend ${res?.status}: ${(await res?.text())?.slice(0, 200)}`)
    const data = await res.json()
    const rows = data.data || []
    logs.push(...rows.map(toLog))
    if (!data.has_more || !rows.length) return { logs, complete: true }
    after = rows[rows.length - 1].id
  }
  return { logs, complete: false }
}

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const q = (searchParams.get('q') || '').trim().toLowerCase()
  if (q) {
    try {
      const all = await cachedValue('inbound-mailbox', 120_000, loadAll, { staleWhileRevalidate: true })
      const words = q.split(/\s+/).filter(Boolean)
      const logs = all.logs.filter((l) => {
        const hay = `${l.from_email} ${l.proxy_address} ${l.subject ?? ''}`.toLowerCase()
        return words.every((w) => hay.includes(w))
      })
      return NextResponse.json({ logs, total: logs.length, scanned: all.logs.length, complete: all.complete })
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : 'Search failed' }, { status: 502 })
    }
  }
  const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit')) || 50))
  // Resend pages by cursor: `after` is the id of the last email on the previous page.
  const after = (searchParams.get('after') || '').replace(/[^A-Za-z0-9_-]/g, '')

  const res = await fetch(`https://api.resend.com/emails/receiving?limit=${limit}${after ? `&after=${after}` : ''}`, {
    headers: { Authorization: `Bearer ${RESEND_API_KEY}` },
  })

  if (!res.ok) {
    const err = await res.text()
    return NextResponse.json({ error: err }, { status: res.status })
  }

  const data = await res.json()

  const logs = (data.data || []).map((email: any) => ({
    id: email.id,
    from_email: email.from,
    proxy_address: Array.isArray(email.to) ? email.to[0] : email.to,
    subject: email.subject,
    body_text: null,
    live_application_queue_id: null,
    created_at: email.created_at,
  }))

  return NextResponse.json({ logs, total: logs.length, has_more: data.has_more })
}
