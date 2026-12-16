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

export interface SwipeCapRow {
  key: string
  enabled: boolean
  updated_at: string
  value?: {
    applications_per_day?: number; swipes_per_day?: number; break_hours?: number; window_hours?: number
    audience?: "all" | "paid"; title?: string; body?: string
  } | null
}

const DEFAULTS = {
  applications_per_day: 100, swipes_per_day: 0, break_hours: 8, window_hours: 24, audience: "all" as "all" | "paid",
  title: "You've run out of relevant jobs for now",
  body: "Check back in a few hours and Iris will have fresh, relevant roles ready for you.",
}

const hoursWord = (n: number) => `${n} ${n === 1 ? "hour" : "hours"}`

/** Settings → Switches → Daily application limit (site_switches.swipe_cap). Read by the website's database functions. */
export function SwipeCapCard({ row, onSaved }: { row: SwipeCapRow | undefined; onSaved: () => void | Promise<void> }) {
  const { toast } = useToast()
  const [form, setForm] = useState({ ...DEFAULTS })
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)
  const loaded = !!row

  useEffect(() => {
    if (!row) return
    const v = row.value ?? {}
    setForm({
      applications_per_day: v.applications_per_day ?? DEFAULTS.applications_per_day,
      swipes_per_day: v.swipes_per_day ?? DEFAULTS.swipes_per_day,
      break_hours: v.break_hours ?? DEFAULTS.break_hours,
      window_hours: v.window_hours ?? DEFAULTS.window_hours,
      audience: v.audience ?? DEFAULTS.audience,
      title: v.title ?? DEFAULTS.title,
      body: v.body ?? DEFAULTS.body,
    })
  }, [row])

  const on = row?.enabled ?? false
  const num = (k: "applications_per_day" | "swipes_per_day" | "break_hours" | "window_hours") => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value === "" ? 0 : Math.max(0, Math.floor(Number(e.target.value))) }))

  const save = async () => {
    setSaving(true)
    try {
      await irisAdminFetch("/api/site-switches", { method: "POST", body: JSON.stringify({ key: "swipe_cap", value: form }) })
      toast({ title: "Daily application limit saved", description: "Takes effect within about a minute." })
      await onSaved()
    } catch (e) { toast({ title: "Not saved", description: String((e as Error).message), variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const toggle = async (enabled: boolean) => {
    if (enabled && !confirm(`Turn on the daily application limit?\n\nOn the website, anyone who reaches ${form.applications_per_day || form.swipes_per_day} ${form.applications_per_day ? "applications" : "swipes"} gets the "come back later" page for ${hoursWord(form.break_hours)}.`)) return
    setToggling(true)
    try {
      await irisAdminFetch("/api/site-switches", { method: "POST", body: JSON.stringify({ key: "swipe_cap", enabled }) })
      toast({ title: `Daily application limit: ${enabled ? "On" : "Off"}` })
      await onSaved()
    } catch (e) { toast({ title: "Not saved", description: String((e as Error).message), variant: "destructive" }) }
    finally { setToggling(false) }
  }

  const limits = [
    form.applications_per_day > 0 ? `${form.applications_per_day} applications` : null,
    form.swipes_per_day > 0 ? `${form.swipes_per_day} swipes` : null,
  ].filter(Boolean).join(" or ")

  const saved = row?.value
  const dirty = !!saved && JSON.stringify({ ...DEFAULTS, ...saved }) !== JSON.stringify(form)

  return (
    <Card className={on ? "" : "border-amber-500/60"}>
      <CardContent className="space-y-5 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 font-semibold">Daily application limit (Iris Web)
              <Badge variant={on ? "default" : "secondary"}>{on ? "On" : "Off"}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Stops anyone, including unlimited plans, from applying past a daily number. Once someone reaches it, their Jobs and Home screens show a
              &quot;come back later&quot; page for the length of the break below. Website only; takes effect within about a minute.
            </p>
            {row?.updated_at && <p className="mt-1 text-xs text-muted-foreground">Last changed {istString(row.updated_at)}</p>}
          </div>
          <Switch checked={on} disabled={!loaded || toggling} onCheckedChange={v => void toggle(v)} />
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Applications per day" hint="Reaching this number starts the break. 0 = don't count applications.">
            <Input type="number" min={0} value={form.applications_per_day} onChange={num("applications_per_day")} disabled={!loaded} />
          </Field>
          <Field label="Break length (hours)" hint="How long before they see jobs again.">
            <Input type="number" min={1} max={168} value={form.break_hours} onChange={num("break_hours")} disabled={!loaded} />
          </Field>
          <Field label="Count resets after (hours)" hint="Someone who never reaches the limit starts fresh after this.">
            <Input type="number" min={1} max={168} value={form.window_hours} onChange={num("window_hours")} disabled={!loaded} />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Also limit swipes (optional)" hint="Counts skips and saves as well. 0 = off, count only applications.">
            <Input type="number" min={0} value={form.swipes_per_day} onChange={num("swipes_per_day")} disabled={!loaded} />
          </Field>
          <Field label="Applies to" hint="Free users already have their own small allowance.">
            <select
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
              value={form.audience}
              onChange={e => setForm(f => ({ ...f, audience: e.target.value as "all" | "paid" }))}
              disabled={!loaded}
            >
              <option value="all">Everyone on the website</option>
              <option value="paid">Paid plans only</option>
            </select>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Page title">
            <Input value={form.title} maxLength={120} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} disabled={!loaded} />
          </Field>
          <Field label="Page message">
            <Textarea value={form.body} maxLength={300} rows={3} onChange={e => setForm(f => ({ ...f, body: e.target.value }))} disabled={!loaded} />
          </Field>
        </div>

        <div className="rounded-lg bg-muted px-4 py-3 text-sm">
          <b>In plain words:</b>{" "}
          {limits
            ? <>after <b>{limits}</b>, a person sees &quot;{form.title}&quot; for <b>{hoursWord(form.break_hours)}</b>, then starts a fresh count. {form.applications_per_day > 0 && <>If they come back every time, that&apos;s about {Math.floor(24 / form.break_hours) * form.applications_per_day} applications a day at most.</>}</>
            : "set at least one limit above."}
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
