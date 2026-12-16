import { createAdminClient } from '@/lib/supabase/admin'
import { clearCachedKernelKey } from '@/lib/kernel'
import { checkKernelKey, listKeyRows, maskKey, pickActiveKey, primaryKeyUsage, refreshKeyRow, type KernelKeyRow } from '@/lib/kernel-keys'

/**
 * The Kernel key pool behind Settings → Kernel API keys.
 * Secrets never leave the server: rows go out with the key masked.
 */

const supabase = () => createAdminClient()

function present(row: KernelKeyRow, activeKey: string | null) {
  const { api_key, ...rest } = row
  return { ...rest, masked: maskKey(api_key), active: api_key === activeKey }
}

/** GET /api/kernel-keys?fresh=1 — every key with its credit; fresh=1 re-reads all from Kernel. */
export async function GET(request: Request) {
  try {
    const fresh = new URL(request.url).searchParams.get('fresh') === '1'
    let rows = await listKeyRows()
    const FIVE_MIN = 5 * 60_000
    rows = await Promise.all(
      rows.map((r) =>
        fresh || !r.checked_at || Date.now() - new Date(r.checked_at).getTime() > FIVE_MIN ? refreshKeyRow(r) : r,
      ),
    )
    clearCachedKernelKey()
    const vercelKey = process.env.KERNEL_API_KEY
    const active = await pickActiveKey(vercelKey)
    const primary = vercelKey ? { masked: maskKey(vercelKey), active: active === vercelKey, ...(await primaryKeyUsage(vercelKey)) } : null
    return Response.json({ primary, keys: rows.map((r) => present(r, active)) })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Failed to load keys' }, { status: 500 })
  }
}

/** POST { keys: "one per line: key, or label key" } — add one or many keys. */
export async function POST(request: Request) {
  try {
    const { keys } = (await request.json()) as { keys?: string }
    const lines = String(keys ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    if (!lines.length) return Response.json({ error: 'Paste at least one key' }, { status: 400 })

    const existing = new Set((await listKeyRows()).map((r) => r.api_key))
    const added: string[] = []
    const skipped: string[] = []
    for (const line of lines) {
      // "key" or "label key" (separated by space, comma or =); the key is the last token.
      const m = line.match(/^(.*?)[\s,=]+(\S+)$/)
      const [label, key] = m ? [m[1].trim() || null, m[2]] : [null, line]
      if (!key || existing.has(key)) { skipped.push(maskKey(key || line)); continue }
      const usage = await checkKernelKey(key)
      const { error } = await supabase().from('kernel_api_keys').insert({ api_key: key, label, ...usage, checked_at: new Date().toISOString() })
      if (error) { skipped.push(maskKey(key)); continue }
      existing.add(key)
      added.push(maskKey(key))
    }
    clearCachedKernelKey()
    return Response.json({ added: added.length, skipped: skipped.length })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Failed to add keys' }, { status: 500 })
  }
}

/** PATCH { id, enabled?, label?, recheck? } */
export async function PATCH(request: Request) {
  try {
    const body = await request.json()
    if (!body.id) return Response.json({ error: 'id required' }, { status: 400 })
    const patch: Record<string, unknown> = {}
    if (typeof body.enabled === 'boolean') patch.enabled = body.enabled
    if (typeof body.label === 'string') patch.label = body.label.trim() || null
    if (Object.keys(patch).length) {
      const { error } = await supabase().from('kernel_api_keys').update(patch).eq('id', body.id)
      if (error) throw new Error(error.message)
    }
    if (body.recheck) {
      const row = (await listKeyRows()).find((r) => r.id === body.id)
      if (row) await refreshKeyRow(row)
    }
    clearCachedKernelKey()
    return Response.json({ ok: true })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Failed to update key' }, { status: 500 })
  }
}

/** DELETE { id } */
export async function DELETE(request: Request) {
  try {
    const { id } = await request.json()
    if (!id) return Response.json({ error: 'id required' }, { status: 400 })
    const { error } = await supabase().from('kernel_api_keys').delete().eq('id', id)
    if (error) throw new Error(error.message)
    clearCachedKernelKey()
    return Response.json({ ok: true })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Failed to delete key' }, { status: 500 })
  }
}
