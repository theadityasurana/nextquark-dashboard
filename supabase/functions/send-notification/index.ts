import { fillPrices, regionOf, usesPrices } from './prices.ts'
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { notifyDeveloper } from '../_shared/notify-developer.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

type Audience = 'all' | 'free' | 'premium'
const AUDIENCES: Audience[] = ['all', 'free', 'premium']

// ── Sending in small, safe groups ────────────────────────────────────────────
// Expo takes at most 100 messages per request, and every message in one request
// must belong to the same Expo project. A batch that mixes projects (old app
// builds, a changed slug) is refused whole with PUSH_TOO_MANY_EXPERIENCE_IDS,
// which is what made an entire broadcast fail. We split such a batch by project
// and resend the parts, retry rate limits and server errors, and send a few
// batches at a time rather than one long line.
const BATCH_SIZE = 100
const PARALLEL_BATCHES = 4
const PAUSE_BETWEEN_WAVES_MS = 150
const MAX_ATTEMPTS = 3

type Msg = { to: string; [k: string]: unknown }
type Ticket = { status: 'ok' | 'error'; id?: string; message?: string; details?: { error?: string } }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const errorTicket = (kind: string): Ticket => ({ status: 'error', details: { error: kind } })

async function postToExpo(chunk: Msg[]): Promise<{ tickets: Ticket[]; code: string | null; details: unknown; http: number }> {
  let last = { tickets: [] as Ticket[], code: null as string | null, details: null as unknown, http: 0 }
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(chunk),
      })
      const json: any = await res.json().catch(() => ({}))
      last = {
        tickets: Array.isArray(json?.data) ? json.data : [],
        code: json?.errors?.[0]?.code ?? null,
        details: json?.errors?.[0]?.details ?? null,
        http: res.status,
      }
      // Rate limited or Expo having a bad moment: wait and try again.
      if ((res.status === 429 || res.status >= 500) && attempt < MAX_ATTEMPTS) {
        const wait = Number(res.headers.get('retry-after')) * 1000 || 500 * 2 ** attempt
        await sleep(Math.min(wait, 5000))
        continue
      }
      return last
    } catch (e) {
      last = { tickets: [], code: `fetch failed: ${(e as Error).message}`, details: null, http: 0 }
      if (attempt < MAX_ATTEMPTS) await sleep(500 * 2 ** attempt)
    }
  }
  return last
}

/** One ticket per message, in order. Splits a batch that spans Expo projects. */
async function sendBatch(chunk: Msg[]): Promise<Ticket[]> {
  const r = await postToExpo(chunk)
  if (r.tickets.length === chunk.length) return r.tickets

  if (r.code === 'PUSH_TOO_MANY_EXPERIENCE_IDS' && chunk.length > 1) {
    // Expo says which tokens belong to which project; use that, else just halve the batch.
    const groups: string[][] =
      r.details && typeof r.details === 'object'
        ? Object.values(r.details as Record<string, unknown>).filter(Array.isArray) as string[][]
        : []
    let parts: number[][] = []
    if (groups.length > 1) {
      const owner = new Map<string, number>()
      groups.forEach((tokens, gi) => tokens.forEach((t) => owner.set(t, gi)))
      const byGroup = new Map<number, number[]>()
      chunk.forEach((m, i) => {
        const gi = owner.get(m.to) ?? -1
        byGroup.set(gi, [...(byGroup.get(gi) ?? []), i])
      })
      parts = [...byGroup.values()]
    }
    if (parts.length < 2) {
      const mid = Math.ceil(chunk.length / 2)
      parts = [chunk.slice(0, mid).map((_, i) => i), chunk.slice(mid).map((_, i) => mid + i)]
    }
    const out: Ticket[] = new Array(chunk.length)
    for (const idxs of parts) {
      const sub = await sendBatch(idxs.map((i) => chunk[i]))
      idxs.forEach((i, k) => { out[i] = sub[k] })
    }
    return out
  }

  return chunk.map(() => errorTicket(r.code || `HTTP ${r.http}`))
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { title, body, data, targetUserId, type, audience: rawAudience } = await req.json()

    if (!title || !body) {
      return new Response(
        JSON.stringify({ error: 'title and body are required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
    const audience: Audience = AUDIENCES.includes(rawAudience) ? rawAudience : 'all'

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Save notification to DB
    const notifType = targetUserId ? 'user_specific' : (type || 'broadcast')
    const { data: notif, error: insertError } = await supabase
      .from('notifications')
      .insert({
        // History shows the India wording; each person gets their own currency when it is sent.
        title: fillPrices(title, 'IN') ?? title,
        body: fillPrices(body, 'IN') ?? body,
        data: data || {},
        target_user_id: targetUserId || null,
        type: notifType,
        audience: targetUserId ? 'user' : audience,
      })
      .select('id, data')
      .single()

    if (insertError) console.error('Error saving notification:', insertError)

    // Push tokens. Paged: a plain select stops at 1,000 rows, so broadcasts
    // used to skip everyone past the first thousand.
    const tokens: { user_id: string | null; push_token: string }[] = []
    if (targetUserId) {
      const { data: rows, error } = await supabase.from('user_push_tokens').select('user_id, push_token').eq('user_id', targetUserId)
      if (error) throw error
      tokens.push(...(rows ?? []))
    } else {
      for (let from = 0; from < 500_000; from += 1000) {
        const { data: rows, error } = await supabase.rpc('push_tokens_for_audience', { p_audience: audience }).range(from, from + 999)
        if (error) throw error
        tokens.push(...(rows ?? []))
        if (!rows || rows.length < 1000) break
      }
    }

    // The same phone can be registered twice; it should only get one copy.
    {
      const seen = new Set<string>()
      for (let i = tokens.length - 1; i >= 0; i--) {
        if (seen.has(tokens[i].push_token)) tokens.splice(i, 1)
        else seen.add(tokens[i].push_token)
      }
    }

    if (tokens.length === 0) {
      return new Response(
        JSON.stringify({ success: true, tokenCount: 0, message: 'Notification saved, no tokens to push to' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Prices like {{pro}} become rupees for people in India and dollars for everyone else.
    // Anyone the text does not exist for (a top-up outside India) is left out.
    const texts: { title: string; body: string }[] = []
    if (usesPrices(title) || usesPrices(body)) {
      const regions = new Map<string, string | null>()
      const ids = [...new Set(tokens.map((t) => t.user_id).filter((x): x is string => !!x))]
      for (let i = 0; i < ids.length; i += 200) {
        const { data: rows } = await supabase.from('profiles').select('id, pricing_region').in('id', ids.slice(i, i + 200))
        for (const r of rows ?? []) regions.set(r.id, r.pricing_region)
      }
      for (let i = tokens.length - 1; i >= 0; i--) {
        const region = regionOf(tokens[i].user_id ? regions.get(tokens[i].user_id as string) : null)
        const t = fillPrices(title, region)
        const b = fillPrices(body, region)
        if (t === null || b === null) tokens.splice(i, 1)
      }
      for (const t of tokens) {
        const region = regionOf(t.user_id ? regions.get(t.user_id) : null)
        texts.push({ title: fillPrices(title, region) as string, body: fillPrices(body, region) as string })
      }
    }
    if (tokens.length === 0) {
      return new Response(
        JSON.stringify({ success: true, tokenCount: 0, message: 'Nobody to send to: this text does not apply to the chosen people (top-ups are India only)' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Send via Expo Push API (max 100 per request)
    const messages = tokens.map((t, i) => ({
      to: t.push_token,
      sound: 'default',
      title: texts[i]?.title ?? title,
      body: texts[i]?.body ?? body,
      data: { ...(data || {}), notificationId: notif?.id },
    }))

    // Expo answers with one ticket per message: { status: 'ok', id } or
    // { status: 'error', details: { error: 'DeviceNotRegistered' | 'InvalidCredentials' | ... } }.
    let ok = 0
    const errors: Record<string, number> = {}
    const deadTokens: string[] = []
    const deliveries: Record<string, unknown>[] = []
    const chunks: { start: number; msgs: Msg[] }[] = []
    for (let i = 0; i < messages.length; i += BATCH_SIZE) chunks.push({ start: i, msgs: messages.slice(i, i + BATCH_SIZE) })

    for (let w = 0; w < chunks.length; w += PARALLEL_BATCHES) {
      const wave = chunks.slice(w, w + PARALLEL_BATCHES)
      const waveTickets = await Promise.all(wave.map((c) => sendBatch(c.msgs)))
      wave.forEach((c, wi) => {
        c.msgs.forEach((m, j) => {
          const t = waveTickets[wi][j]
          const user_id = tokens[c.start + j]?.user_id ?? null
          if (t?.status === 'ok') {
            ok++
            deliveries.push({ notification_id: notif?.id, user_id, push_token: m.to, ticket_id: t.id ?? null, status: 'ok' })
            return
          }
          const kind = t?.details?.error || t?.message || 'Unknown'
          errors[kind] = (errors[kind] ?? 0) + 1
          if (kind === 'DeviceNotRegistered') deadTokens.push(m.to)
          deliveries.push({ notification_id: notif?.id, user_id, push_token: m.to, status: 'error', error: kind })
        })
      })
      if (w + PARALLEL_BATCHES < chunks.length) await sleep(PAUSE_BETWEEN_WAVES_MS)
    }

    // One row per phone, for the dashboard's stats (receipts are read later).
    if (notif?.id) {
      for (let i = 0; i < deliveries.length; i += 500) {
        const { error } = await supabase.from('notification_deliveries').insert(deliveries.slice(i, i + 500))
        if (error) console.error('Error saving deliveries:', error.message)
      }
    }

    // Phones that uninstalled the app: stop sending to them.
    for (let i = 0; i < deadTokens.length; i += 100) {
      await supabase.from('user_push_tokens').delete().in('push_token', deadTokens.slice(i, i + 100))
    }

    const failed = Object.values(errors).reduce((n, v) => n + v, 0)
    const delivery = { tokens: tokens.length, ok, failed, errors, removedTokens: deadTokens.length, at: new Date().toISOString() }

    if (notif?.id) {
      await supabase
        .from('notifications')
        .update({ sent_at: new Date().toISOString(), data: { ...(notif.data ?? data ?? {}), delivery } })
        .eq('id', notif.id)
    }

    return new Response(
      JSON.stringify({ success: true, notificationId: notif?.id ?? null, audience: targetUserId ? 'user' : audience, tokenCount: tokens.length, delivery }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    console.error('Error:', error)
    await notifyDeveloper('send-notification', (error as Error).message || 'Push notification delivery failed', undefined, 'warning')
    return new Response(
      JSON.stringify({ error: (error as Error).message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
