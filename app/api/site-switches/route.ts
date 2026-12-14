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
 */
const KEYS = new Set(['email_auto_forward', 'app_store_buttons', 'web_inbox_reply', 'web_inbox_compose', 'web_inbox_forward', 'web_inbox_lock', 'iris_auto_apply'])

export async function GET() {
  const db = createAdminClient()
  const { data, error } = await db.from('site_switches').select('key, enabled, updated_at')
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json({ switches: data ?? [] })
}

/** { key, enabled } */
export async function POST(req: Request) {
  let body: { key?: string; enabled?: boolean }
  try { body = await req.json() } catch { return Response.json({ error: 'Invalid request.' }, { status: 400 }) }
  if (!body.key || !KEYS.has(body.key) || typeof body.enabled !== 'boolean') {
    return Response.json({ error: 'Unknown switch.' }, { status: 400 })
  }
  const db = createAdminClient()
  const { data, error } = await db.from('site_switches')
    .upsert({ key: body.key, enabled: body.enabled, updated_at: new Date().toISOString() })
    .select('key, enabled, updated_at').maybeSingle()
  if (error) return Response.json({ error: error.message }, { status: 500 })
  return Response.json({ switch: data })
}
