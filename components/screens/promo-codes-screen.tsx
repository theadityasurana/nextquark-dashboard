"use client"

import { useState } from "react"
import { toast } from "sonner"
import { Dices, RefreshCw, Trash2, Copy, Tag } from "lucide-react"
import { useApi } from "@/lib/api-cache"
import { Panel, PanelHeader, EmptyState } from "@/components/ui/dashboard"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

interface Code { id: string; code: string; name: string; percent: number; expiresAt: string | null; usageLimit: number | null; timesUsed: number; restrictedTo: string[]; cycles: number | null; razorpay: boolean }
interface Data { env: string; codes: Code[]; products: { id: string; name: string }[] }

// No 0/O/1/I so a code read out loud or typed from a screenshot is not mistyped.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const randomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => ALPHABET[n % ALPHABET.length]).join("")

export function PromoCodesScreen() {
  const { data, isLoading, refresh } = useApi<Data>("/api/promo-codes")
  const [code, setCode] = useState(randomCode)
  const [percent, setPercent] = useState("20")
  const [usage, setUsage] = useState("")
  const [expires, setExpires] = useState("")
  const [products, setProducts] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  async function create() {
    setBusy(true)
    try {
      const res = await fetch("/api/promo-codes", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, percent: Number(percent), usageLimit: usage || null, expiresAt: expires || null, productIds: products }) })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || "Failed")
      toast.success(`Created ${code}`)
      setCode(randomCode()); setProducts([]); refresh()
    } catch (e) { toast.error((e as Error).message) } finally { setBusy(false) }
  }

  async function remove(c: Code) {
    if (!confirm(`Delete ${c.code}? People can no longer use it.`)) return
    const res = await fetch(`/api/promo-codes?id=${encodeURIComponent(c.id)}`, { method: "DELETE" })
    if (res.ok) { toast.success("Deleted"); refresh() } else toast.error((await res.json()).error || "Failed")
  }

  const nameOf = (id: string) => data?.products.find((p) => p.id === id)?.name ?? id

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[22px] font-semibold leading-tight tracking-tight">Promo codes</h1>
          <p className="text-[12px] text-muted-foreground">
            Created in Dodo. The website mirrors them on Razorpay too, so one code works on both.
            {data?.env === "test" && <Badge variant="outline" className="ml-2 text-[10px]">Dodo test mode</Badge>}
          </p>
        </div>
        <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={refresh} disabled={isLoading}>
          <RefreshCw className={cn("h-3.5 w-3.5", isLoading && "animate-spin")} /> Refresh
        </Button>
      </div>

      <Panel className="p-4">
        <PanelHeader title="New code" dense />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Code</Label>
            <div className="flex gap-1.5">
              <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="font-mono" maxLength={16} />
              <Button type="button" variant="outline" size="icon" className="shrink-0" title="Generate random" onClick={() => setCode(randomCode())}><Dices className="h-4 w-4" /></Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Discount %</Label>
            <Input type="number" min={1} max={99} value={percent} onChange={(e) => setPercent(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Max uses (optional)</Label>
            <Input type="number" min={1} value={usage} onChange={(e) => setUsage(e.target.value)} placeholder="Unlimited" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Expires (optional)</Label>
            <Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </div>
        </div>

        <div className="mt-3 space-y-1.5">
          <Label className="text-xs">Applies to</Label>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setProducts([])}
              className={cn("rounded-md border px-2 py-1 text-xs", products.length === 0 ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")}>
              All products
            </button>
            {data?.products.map((p) => {
              const on = products.includes(p.id)
              return (
                <button key={p.id} type="button" onClick={() => setProducts(on ? products.filter((x) => x !== p.id) : [...products, p.id])}
                  className={cn("rounded-md border px-2 py-1 text-xs", on ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")}>
                  {p.name}
                </button>
              )
            })}
          </div>
          <p className="text-[11px] text-muted-foreground">
            {products.length === 0
              ? "Works on Dodo and on Razorpay (percentage codes on every product)."
              : "Limited to the picked products. Razorpay only mirrors codes that cover every product, so this one will work on Dodo only."}
          </p>
        </div>

        <Button className="mt-4 gap-1.5" onClick={create} disabled={busy || code.length < 3}><Tag className="h-4 w-4" /> Create code</Button>
      </Panel>

      <Panel className="p-0">
        <div className="p-4 pb-2"><PanelHeader title={`Codes (${data?.codes.length ?? 0})`} dense /></div>
        {!data?.codes.length ? <EmptyState icon={Tag} title={isLoading ? "Loading…" : "No codes yet"} /> : (
          <div className="divide-y">
            {data.codes.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                <button className="flex items-center gap-1.5 font-mono font-semibold" onClick={() => { navigator.clipboard.writeText(c.code); toast.success("Copied") }}>
                  {c.code} <Copy className="h-3 w-3 text-muted-foreground" />
                </button>
                <span className="tabular-nums">{c.percent}% off</span>
                <span className="text-xs text-muted-foreground">
                  {c.timesUsed}{c.usageLimit ? ` / ${c.usageLimit}` : ""} used
                  {c.expiresAt ? ` · expires ${new Date(c.expiresAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}` : ""}
                  {c.restrictedTo.length ? ` · ${c.restrictedTo.map(nameOf).join(", ")}` : ""}
                </span>
                <span className="ml-auto flex items-center gap-1.5">
                  <Badge variant="secondary" className="text-[10px]">Dodo</Badge>
                  <Badge variant={c.razorpay ? "secondary" : "outline"} className="text-[10px]">{c.razorpay ? "Razorpay" : "Not on Razorpay"}</Badge>
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => remove(c)}><Trash2 className="h-3.5 w-3.5" /></Button>
                </span>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}
