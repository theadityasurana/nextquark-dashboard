"use client"

import { useEffect, useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { Loader } from "lucide-react"
import { useToast } from "@/components/ui/use-toast"
import { irisAdminFetch } from "@/components/iris-admin-gate"
import { istString } from "@/lib/ist"

type Theme = "doom" | "violet" | "light"
export interface PlansBannerRow {
  key: string
  enabled: boolean
  updated_at: string
  value?: { theme?: Theme; eyebrow?: string; title?: string; body?: string; code?: string; cta_text?: string; cta_url?: string } | null
}

const DEFAULTS = {
  theme: "doom" as Theme, eyebrow: "Doomsday special", title: "20% off every plan",
  body: "Use the coupon code at checkout. Works on Starter, Pro and Ultra.", code: "DOOMSDAY", cta_text: "", cta_url: "",
}

const THEMES: Record<Theme, { label: string; bg: string; fg: string }> = {
  doom: { label: "Doomsday (dark + orange)", bg: "linear-gradient(120deg,#0d1511,#1b2a21 55%,#2a1a0c)", fg: "#fff" },
  violet: { label: "Violet", bg: "linear-gradient(120deg,#2b2440,#4a34a8)", fg: "#fff" },
  light: { label: "Light (cream)", bg: "#fff7e3", fg: "#1d1a16" },
}

/** Settings → Switches → Plans page banner (site_switches.plans_banner). Shown above the plans on the website. */
export function PlansBannerCard({ row, onSaved }: { row: PlansBannerRow | undefined; onSaved: () => void | Promise<void> }) {
  const { toast } = useToast()
  const [form, setForm] = useState({ ...DEFAULTS })
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)
  const loaded = !!row

  useEffect(() => {
    if (!row) return
    const v = row.value ?? {}
    setForm({
      theme: v.theme ?? DEFAULTS.theme, eyebrow: v.eyebrow ?? "", title: v.title ?? "", body: v.body ?? "",
      code: v.code ?? "", cta_text: v.cta_text ?? "", cta_url: v.cta_url ?? "",
    })
  }, [row])

  const on = row?.enabled ?? false
  const set = (k: keyof typeof DEFAULTS) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm(f => ({ ...f, [k]: e.target.value }))

  const post = async (payload: object, ok: string) => {
    try {
      await irisAdminFetch("/api/site-switches", { method: "POST", body: JSON.stringify({ key: "plans_banner", ...payload }) })
      toast({ title: ok, description: "Takes effect within about a minute." })
      await onSaved()
    } catch (e) { toast({ title: "Not saved", description: String((e as Error).message), variant: "destructive" }) }
  }
  const save = async () => { setSaving(true); await post({ value: form }, "Plans page banner saved"); setSaving(false) }
  const toggle = async (enabled: boolean) => { setToggling(true); await post({ enabled }, `Plans page banner: ${enabled ? "On" : "Off"}`); setToggling(false) }

  const saved = row?.value
  const dirty = !!saved && JSON.stringify({ ...DEFAULTS, ...saved }) !== JSON.stringify(form)
  const t = THEMES[form.theme]

  return (
    <Card className={on ? "" : "border-amber-500/60"}>
      <CardContent className="space-y-5 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 font-semibold">Plans page banner (Iris Web)
              <Badge variant={on ? "default" : "secondary"}>{on ? "On" : "Off"}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              A promo banner above the plans on the website Plans page, with a tap-to-copy coupon code. Use it for discounts or any announcement.
              Make sure the coupon exists in the payment provider before turning it on. Takes effect within about a minute.
            </p>
            {row?.updated_at && <p className="mt-1 text-xs text-muted-foreground">Last changed {istString(row.updated_at)}</p>}
          </div>
          <Switch checked={on} disabled={!loaded || toggling} onCheckedChange={v => void toggle(v)} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Small label" hint="Optional. e.g. Doomsday special, Diwali offer."><Input value={form.eyebrow} maxLength={40} onChange={set("eyebrow")} disabled={!loaded} /></Field>
          <Field label="Style">
            <select className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm" value={form.theme}
              onChange={e => setForm(f => ({ ...f, theme: e.target.value as Theme }))} disabled={!loaded}>
              {Object.entries(THEMES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </Field>
          <Field label="Headline"><Input value={form.title} maxLength={90} onChange={set("title")} disabled={!loaded} /></Field>
          <Field label="Coupon code" hint="Optional. Shown as a tap-to-copy chip; tapping also saves it so checkout applies it."><Input value={form.code} maxLength={32} onChange={set("code")} disabled={!loaded} /></Field>
        </div>
        <Field label="Message"><Textarea value={form.body} maxLength={220} rows={2} onChange={set("body")} disabled={!loaded} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Button text (optional)"><Input value={form.cta_text} maxLength={30} onChange={set("cta_text")} disabled={!loaded} /></Field>
          <Field label="Button link" hint="https://… or a path like /app/plans. Needs both button text and link."><Input value={form.cta_url} maxLength={300} onChange={set("cta_url")} disabled={!loaded} /></Field>
        </div>

        <div className="rounded-xl p-4" style={{ background: t.bg, color: t.fg }}>
          <div className="text-[11px] font-bold uppercase tracking-widest opacity-70">{form.eyebrow || "Preview"}</div>
          <div className="mt-1 text-xl font-semibold">{form.title || "Headline"}</div>
          <div className="mt-1 text-sm opacity-80">{form.body}</div>
          {form.code && <div className="mt-3 inline-block rounded-lg border-2 border-dashed px-3 py-1.5 font-mono font-bold tracking-wider" style={{ borderColor: "currentColor" }}>{form.code.toUpperCase()}</div>}
        </div>

        <div className="flex items-center gap-3">
          <Button onClick={() => void save()} disabled={!loaded || saving || !dirty}>
            {saving && <Loader className="mr-2 h-4 w-4 animate-spin" />}Save
          </Button>
          {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
        </div>
      </CardContent>
    </Card>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
      {hint && <p className="text-[11.5px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  )
}
