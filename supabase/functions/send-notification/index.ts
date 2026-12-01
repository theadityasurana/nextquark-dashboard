import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { notifyDeveloper } from '../_shared/notify-developer.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { title, body, data, targetUserId, type } = await req.json()

    if (!title || !body) {
      return new Response(
        JSON.stringify({ error: 'title and body are required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Save notification to DB
    const notifType = targetUserId ? 'user_specific' : (type || 'broadcast')
    const { data: notif, error: insertError } = await supabase
      .from('notifications')
      .insert({
        title,
        body,
        data: data || {},
        target_user_id: targetUserId || null,
        type: notifType,
      })
      .select('id')
      .single()

    if (insertError) console.error('Error saving notification:', insertError)

    // Get push tokens
    let query = supabase.from('user_push_tokens').select('push_token')
    if (targetUserId) {
      query = query.eq('user_id', targetUserId)
    }
    const { data: tokens, error: tokensError } = await query

    if (tokensError) throw tokensError
    if (!tokens || tokens.length === 0) {
      return new Response(
        JSON.stringify({ success: true, message: 'Notification saved, no tokens to push to' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Send via Expo Push API
    const messages = tokens.map((t: any) => ({
      to: t.push_token,
      sound: 'default',
      title,
      body,
      data: { ...(data || {}), notificationId: notif?.id },
    }))

    // Expo accepts max 100 per request
    const chunks = []
    for (let i = 0; i < messages.length; i += 100) {
      chunks.push(messages.slice(i, i + 100))
    }

    // Expo answers with one ticket per message: { status: 'ok' } or
    // { status: 'error', details: { error: 'DeviceNotRegistered' | 'InvalidCredentials' | ... } }.
    // Tally them so the dashboard shows whether pushes actually go out.
    const results = []
    let ok = 0
    const errors: Record<string, number> = {}
    const deadTokens: string[] = []
    for (const chunk of chunks) {
      const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(chunk),
      })
      const json = await response.json().catch(() => ({}))
      results.push(json)
      const tickets: any[] = Array.isArray(json?.data) ? json.data : []
      if (!tickets.length) {
        const kind = json?.errors?.[0]?.code || `HTTP ${response.status}`
        errors[kind] = (errors[kind] ?? 0) + chunk.length
      }
      tickets.forEach((t, i) => {
        if (t?.status === 'ok') { ok++; return }
        const kind = t?.details?.error || t?.message || 'Unknown'
        errors[kind] = (errors[kind] ?? 0) + 1
        if (kind === 'DeviceNotRegistered' && chunk[i]?.to) deadTokens.push(chunk[i].to)
      })
    }

    // Phones that uninstalled the app: stop sending to them.
    for (let i = 0; i < deadTokens.length; i += 100) {
      await supabase.from('user_push_tokens').delete().in('push_token', deadTokens.slice(i, i + 100))
    }

    const failed = Object.values(errors).reduce((n, v) => n + v, 0)
    const delivery = { tokens: tokens.length, ok, failed, errors, removedTokens: deadTokens.length, at: new Date().toISOString() }

    // Mark as sent, with what Expo said.
    if (notif?.id) {
      await supabase
        .from('notifications')
        .update({ sent_at: new Date().toISOString(), data: { ...(notif.data ?? data ?? {}), delivery } })
        .eq('id', notif.id)
    }

    return new Response(
      JSON.stringify({ success: true, tokenCount: tokens.length, delivery, results }),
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
