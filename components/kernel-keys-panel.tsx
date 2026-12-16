"use client"

import { useState } from "react"
import useSWR from "swr"
import { Loader, RefreshCw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useToast } from "@/components/ui/use-toast"
import { istString } from "@/lib/ist"

interface PoolKey {
  id: string
  label: string | null
  masked: string
  enabled: boolean
  active: boolean
  status: "unknown" | "active" | "exhausted" | "invalid"
  remaining_usd: number | null
  allowance_usd: number | null
  gross_spend_usd: number | null
  checked_at: string | null
  last_error: string | null
}

const fetcher = async (url: string) => {
  const res = await fetch(url)
  const body = await res.json()
  if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`)
  return body as { keys: PoolKey[]; primary: (Omit<PoolKey, 'id' | 'label' | 'enabled' | 'checked_at' | 'last_error'> & { last_error: string | null }) | null }
}

const usd = (v: number | null) => (v == null ? "—" : `$${v.toFixed(2)}`)

function StatusBadge({ k }: { k: PoolKey }) {
  if (!k.enabled) return <Badge variant="outline" className="text-muted-foreground">Off</Badge>
  if (k.active) return <Badge className="bg-success/15 text-success border-0">In use</Badge>
  if (k.status === "exhausted") return <Badge className="bg-destructive/15 text-destructive border-0">Expired · no credit</Badge>
  if (k.status === "invalid") return <Badge className="bg-destructive/15 text-destructive border-0">Rejected</Badge>
  if (k.status === "active") return <Badge variant="outline">Ready · next up</Badge>
  return <Badge variant="outline" className="text-muted-foreground">Unchecked</Badge>
}

/** Settings → Kernel API keys: a pool the app rotates through by itself. */
export function KernelKeysPanel() {
  const { toast } = useToast()
  const { data, error, isLoading, mutate } = useSWR("/api/kernel-keys", fetcher, { refreshInterval: 5 * 60_000, revalidateOnFocus: false })
  const [pasted, setPasted] = useState("")
  const [busy, setBusy] = useState<string | null>(null)

  const call = async (method: string, body: unknown, what: string) => {
    setBusy(what)
    try {
      const res = await fetch("/api/kernel-keys", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const out = await res.json()
      if (!res.ok) throw new Error(out?.error || `HTTP ${res.status}`)
      await mutate()
      return out
    } catch (e) {
      toast({ title: "Kernel keys", description: e instanceof Error ? e.message : "Failed", variant: "destructive" })
    } finally {
      setBusy(null)
    }
  }

  const add = async () => {
    const out = await call("POST", { keys: pasted }, "add")
    if (out) {
      setPasted("")
      toast({ title: "Keys added", description: `${out.added} added${out.skipped ? `, ${out.skipped} skipped (duplicate or empty)` : ""}` })
    }
  }

  const refreshAll = async () => {
    setBusy("refresh")
    try { await mutate(fetcher("/api/kernel-keys?fresh=1"), { revalidate: false }) } finally { setBusy(null) }
  }

  const keys = data?.keys ?? []
  const usable = keys.filter((k) => k.enabled && (k.status === "active" || k.status === "unknown")).length

  return (
    <Card className="bg-card border-border">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="text-sm font-medium">Kernel API keys</CardTitle>
          <Button variant="outline" size="sm" className="gap-1.5" disabled={busy === "refresh"} onClick={refreshAll}>
            {busy === "refresh" ? <Loader className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Check credit
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="rounded-lg bg-muted px-3 py-2.5 text-xs text-muted-foreground">
          The key set in Vercel (<code>KERNEL_API_KEY</code>) is used first. When it runs out or is rejected, the app moves to the first key below that still has credit,
          in the order added, and then the next one — no Vercel change or redeploy. Credit is read from Kernel, which updates it every few minutes.
        </div>

        {data?.primary && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm font-medium">
                <span>Vercel key (first choice)</span>
                {data.primary.active ? <Badge className="bg-success/15 text-success border-0">In use</Badge>
                  : data.primary.status === "exhausted" ? <Badge className="bg-destructive/15 text-destructive border-0">Expired · no credit</Badge>
                  : data.primary.status === "invalid" ? <Badge className="bg-destructive/15 text-destructive border-0">Rejected</Badge>
                  : <Badge variant="outline">Ready</Badge>}
              </p>
              <p className="font-mono text-xs text-muted-foreground">{data.primary.masked}</p>
            </div>
            <div className="text-right text-xs">
              <p className="num text-sm font-semibold">{usd(data.primary.remaining_usd)} <span className="font-normal text-muted-foreground">left</span></p>
              <p className="text-muted-foreground">{data.primary.allowance_usd != null ? `of ${usd(data.primary.allowance_usd)} credit · ` : ""}spent {usd(data.primary.gross_spend_usd)} this month</p>
            </div>
          </div>
        )}

        {error ? (
          <p className="text-xs text-destructive">
            Couldn't load keys: {error.message}. If this mentions a missing table, run migration 104 first.
          </p>
        ) : isLoading ? (
          <p className="text-xs text-muted-foreground">Loading…</p>
        ) : keys.length === 0 ? (
          <p className="text-xs text-muted-foreground">No keys yet. Until you add some, the app uses the key from Vercel or the field below.</p>
        ) : (
          <>
            {usable === 0 && <p className="text-xs font-medium text-destructive">No key has credit left — add a new one so runs can continue.</p>}
            <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {keys.map((k) => (
                <div key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      <span className="truncate">{k.label || "Untitled key"}</span>
                      <StatusBadge k={k} />
                    </p>
                    <p className="font-mono text-xs text-muted-foreground">{k.masked}</p>
                    {k.last_error && <p className="mt-0.5 text-xs text-destructive">{k.last_error}</p>}
                  </div>
                  <div className="text-right text-xs">
                    <p className="num text-sm font-semibold">{usd(k.remaining_usd)} <span className="font-normal text-muted-foreground">left</span></p>
                    <p className="text-muted-foreground">
                      {k.allowance_usd != null ? `of ${usd(k.allowance_usd)} credit · ` : ""}spent {usd(k.gross_spend_usd)} this month
                    </p>
                    {k.checked_at && <p className="text-muted-foreground">checked {istString(k.checked_at)}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch checked={k.enabled} onCheckedChange={(v) => call("PATCH", { id: k.id, enabled: v }, k.id)} aria-label="Use this key" />
                    <Button variant="ghost" size="icon" className="h-8 w-8" disabled={busy === k.id} onClick={() => call("PATCH", { id: k.id, recheck: true }, k.id)} aria-label="Re-check">
                      <RefreshCw className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" disabled={busy === k.id} onClick={() => call("DELETE", { id: k.id }, k.id)} aria-label="Delete">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="flex flex-col gap-2">
          <Textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder={"One key per line. Optionally add a name before it:\nacct-3 sk_live_xxxxxxxx\nsk_live_yyyyyyyy"}
            className="min-h-24 bg-accent/30 border-border font-mono text-xs"
          />
          <div>
            <Button size="sm" disabled={!pasted.trim() || busy === "add"} onClick={add} className="gap-1.5">
              {busy === "add" && <Loader className="h-3.5 w-3.5 animate-spin" />} Add keys
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
