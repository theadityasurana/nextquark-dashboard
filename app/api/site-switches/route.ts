import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * Global on/off switches (table site_switches):
 *   email_auto_forward  — off: no candidate's inbound mail is auto-forwarded to their personal
 *                         inbox, whatever they set (read by the resend-inbound edge function).
 *   app_store_buttons   — off: the website (irisjobs.live) hides every App Store / Google Play button.
 *   web_inbox_reply     — off: the website inbox hides the "Send reply" box under a conversation.
 *   web_inbox_compose   — off: the website inbox hides the Compose button.
 *   web_inbox_forward   — off: the website inbox hides the Forward button on each email.
 *   web_inbox_lock      — on: free users see the website inbox blurred with an upgrade button. Off until set.
 *   iris_auto_apply     — off: Iris auto-apply runs only for people overridden on (see /api/auto-apply-overrides).
 *   swipe_cap           — on: the website pauses apply/swipe for a break once someone reaches the daily limit.
 *                         Its numbers and wording live in `value` (see SWIPE_CAP below).
 *   plans_banner        — on: the website Plans page shows a promo banner. Its wording lives in `value`.
 */
const KEYS = new Set(['email_auto_forward', 'app_store_buttons', 'web_inbox_reply', 'web_inbox_compose', 'web_inbox_forward', 'web_inbox_lock', 'iris_auto_apply', 'swipe_cap', 'plans_banner'])

export async function GET() {
  const db = createAdminClient()
  const { data, error } = await db.from('site_switches').select('key, enabled, value, updated_at')
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json({ switches: data ?? [] })
}

/** Checks the daily-limit settings and returns the cleaned value, or the reason it is not acceptable. */
function cleanSwipeCap(v: Record<string, unknown>): { value: Record<string, unknown> } | { error: string } {
  const int = (x: unknown, min: number, max: number, name: string) => {
    const n = Number(x)
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`)
    return n
  }
  try {
    const title = String(v.title ?? '').trim()
    const body = String(v.body ?? '').trim()
    if (!title || title.length > 120) throw new Error('The page title is required (up to 120 characters).')
    if (!body || body.length > 300) throw new Error('The page message is required (up to 300 characters).')
    if (v.audience !== 'all' && v.audience !== 'paid') throw new Error('Choose who the limit applies to.')
    const applications_per_day = int(v.applications_per_day, 0, 10000, 'Applications per day')
    const swipes_per_day = int(v.swipes_per_day, 0, 100000, 'Swipes per day')
    if (applications_per_day === 0 && swipes_per_day === 0) throw new Error('Set applications per day, swipes per day, or both. Zero means off.')
    return { value: {
      applications_per_day, swipes_per_day, title, body, audience: v.audience,
      break_hours: int(v.break_hours, 1, 168, 'Break length'),
      window_hours: int(v.window_hours, 1, 168, 'Count resets after'),
    } }
  } catch (e) { return { error: (e as Error).message } }
}

/** Cleans the Plans page banner wording. Any field may be empty; at least a title or message is needed. */
function cleanPlansBanner(v: Record<string, unknown>): { value: Record<string, unknown> } | { error: string } {
  const str = (x: unknown, max: number, name: string) => {
    const t = String(x ?? '').trim()
    if (t.length > max) throw new Error(`${name} is too long (up to ${max} characters).`)
    return t
  }
  try {
    const theme = String(v.theme ?? 'doom')
    if (!['doom', 'violet', 'light'].includes(theme)) throw new Error('Choose a banner style.')
    const out = {
      theme,
      eyebrow: str(v.eyebrow, 40, 'The small label'),
      title: str(v.title, 90, 'The headline'),
      body: str(v.body, 220, 'The message'),
      code: str(v.code, 32, 'The coupon code').toUpperCase(),
      cta_text: str(v.cta_text, 30, 'The button text'),
      cta_url: str(v.cta_url, 300, 'The button link'),
    }
    if (!out.title && !out.body) throw new Error('Add a headline or a message.')
    if (out.code && !/^[A-Z0-9_-]{3,32}$/.test(out.code)) throw new Error('The coupon code can only use letters, numbers, - and _ (3 to 32 characters).')
    if (out.cta_url && !/^(https?:\/\/|\/)/i.test(out.cta_url)) throw new Error('The button link must start with https:// or /.')
    if ((out.cta_text && !out.cta_url) || (!out.cta_text && out.cta_url)) throw new Error('A button needs both its text and its link, or neither.')
    return { value: out }
  } catch (e) { return { error: (e as Error).message } }
}

/** { key, enabled?, value? } — `value` is only for swipe_cap and plans_banner. */
export async function POST(req: Request) {
  let body: { key?: string; enabled?: boolean; value?: Record<string, unknown> }
  try { body = await req.json() } catch { return Response.json({ error: 'Invalid request.' }, { status: 400 }) }
  if (!body.key || !KEYS.has(body.key)) return Response.json({ error: 'Unknown switch.' }, { status: 400 })
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') return Response.json({ error: 'Unknown switch.' }, { status: 400 })
  if (body.enabled === undefined && !((body.key === 'swipe_cap' || body.key === 'plans_banner') && body.value)) return Response.json({ error: 'Unknown switch.' }, { status: 400 })

  const row: Record<string, unknown> = { key: body.key, updated_at: new Date().toISOString() }
  if (body.enabled !== undefined) row.enabled = body.enabled
  if (body.value !== undefined) {
    if (body.key !== 'swipe_cap' && body.key !== 'plans_banner') return Response.json({ error: 'This switch has no settings.' }, { status: 400 })
    const cleaned = body.key === 'plans_banner' ? cleanPlansBanner(body.value) : cleanSwipeCap(body.value)
    if ('error' in cleaned) return Response.json({ error: cleaned.error }, { status: 400 })
    row.value = cleaned.value
  }
  const db = createAdminClient()
  const { data, error } = await db.from('site_switches')
    .upsert(row)
    .select('key, enabled, value, updated_at').maybeSingle()
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json({ switch: data })
}
