"use client"

import { useCallback, useEffect, useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { useToast } from "@/components/ui/use-toast"
import { IrisAdminGate, irisAdminFetch } from "@/components/iris-admin-gate"
import { istString } from "@/lib/ist"
import { SwipeCapCard, type SwipeCapRow } from "@/components/swipe-cap-card"
import { PlansBannerCard, type PlansBannerRow } from "@/components/plans-banner-card"

type Row = { key: string; enabled: boolean; updated_at: string; value?: SwipeCapRow["value"] }

const SWITCHES: { key: string; title: string; on: string; off: string; body: string; confirmOff?: string; defaultOff?: boolean }[] = [
  {
    key: "iris_auto_apply",
    title: "Iris auto-apply",
    on: "On for everyone",
    off: "Off (only people turned on below)",
    body: "Iris applies to jobs overnight (2, 4 and 6 am) for premium users who have Iris turned on. Turn this off to stop auto-apply for everyone except the people you turn on below. While it's on, people you turn off below are skipped. Takes effect from the next run. App and website.",
    confirmOff: "Turn off Iris auto-apply?\n\nOnly people you turn on in the list below will keep getting automatic applications.",
  },
  {
    key: "email_auto_forward",
    title: "Forward candidates' emails to their personal inbox",
    on: "Forwarding allowed",
    off: "Forwarding off for everyone",
    body: "When a recruiter writes to a candidate's Iris address, a copy is auto-forwarded to the personal email they set (by default the one they signed up with). Turn this off to stop all auto-forwarding for every candidate, whatever their own setting says. Emails still arrive in the Iris inbox (app and website) and push notifications still go out. Applies to the app and the website. Their own setting is kept, so turning this back on restores it.",
    confirmOff: "Stop auto-forwarding emails for every candidate?\n\nRecruiter emails will only appear in the Iris inbox.",
  },
  {
    key: "app_store_buttons",
    title: "Show App Store / Google Play buttons on the website",
    on: "Visible",
    off: "Hidden",
    body: "Every \"Download on the App Store\" / \"Get it on Google Play\" button and link on irisjobs.live: landing page, blog, about pages, sign-in, the web app sidebar and settings. Turning it off hides them all within about a minute. The mobile apps themselves are not affected.",
  },
  {
    key: "web_inbox_lock",
    title: "Lock the website inbox for free users",
    on: "Locked for free users",
    off: "Open to everyone",
    body: "When on, people on the free plan see their irisjobs.live inbox blurred, with an Upgrade button that leads to pricing. Premium users and anyone with web credits are not affected. Takes effect within about a minute (after a reload for open pages). The mobile app's inbox is not affected.",
    defaultOff: true,
  },
  {
    key: "web_inbox_reply",
    title: "Let candidates reply to emails from the website inbox",
    on: "Reply box shown",
    off: "Reply box hidden",
    body: "The \"Reply to …\" box and Send reply button under each conversation in the irisjobs.live inbox. Turning it off hides it within about a minute (people with the page already open see the change after a reload). The mobile app's inbox is not affected.",
  },
  {
    key: "web_inbox_compose",
    title: "Let candidates compose new emails from the website inbox",
    on: "Compose shown",
    off: "Compose hidden",
    body: "The Compose button at the top of the irisjobs.live inbox. Turning it off hides it within about a minute (after a reload for open pages). The mobile app's inbox is not affected.",
  },
  {
    key: "web_inbox_forward",
    title: "Let candidates forward emails from the website inbox",
    on: "Forward shown",
    off: "Forward hidden",
    body: "The Forward button on each email in an irisjobs.live conversation. Turning it off hides it within about a minute (after a reload for open pages). Auto-forwarding to their personal inbox is a separate switch above. The mobile app's inbox is not affected.",
  },
]

type Person = { user_id: string; email: string | null; name: string | null; iris_enabled: boolean; premium: boolean }
type Override = Person & { enabled: boolean; updated_at: string }

/** Per-person exceptions to the Iris auto-apply master switch (table iris_auto_apply_overrides). */
function AutoApplyPeople({ masterOn }: { masterOn: boolean }) {
  const { toast } = useToast()
  const [data, setData] = useState<{ overrides: Override[]; eligible: number } | null>(null)
  const [q, setQ] = useState("")
  const [found, setFound] = useState<Person[]>([])
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try { setData(await irisAdminFetch("/api/auto-apply-overrides")) }
    catch (e) { toast({ title: "Could not load auto-apply list", description: String((e as Error).message), variant: "destructive" }) }
  }, [toast])
  useEffect(() => { void load() }, [load])

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setFound([]); return }
    const t = setTimeout(async () => {
      try { setFound((await irisAdminFetch(`/api/auto-apply-overrides?q=${encodeURIComponent(term)}`)).users) } catch { setFound([]) }
    }, 300)
    return () => clearTimeout(t)
  }, [q])

  const setPerson = async (userId: string, enabled: boolean | null) => {
    setBusy(userId)
    try {
      if (enabled === null) await irisAdminFetch(`/api/auto-apply-overrides?userId=${userId}`, { method: "DELETE" })
      else await irisAdminFetch("/api/auto-apply-overrides", { method: "POST", body: JSON.stringify({ userId, enabled }) })
      await load()
    } catch (e) { toast({ title: "Not saved", description: String((e as Error).message), variant: "destructive" }) }
    finally { setBusy(null) }
  }

  const label = (p: Person) => p.name ? `${p.name} · ${p.email ?? "no email"}` : (p.email ?? p.user_id)
  const note = (p: Person) => !p.premium ? "not premium: auto-apply never runs for them" : !p.iris_enabled ? "has Iris turned off in the app" : null

  return (
    <Card>
      <CardContent className="space-y-4 py-5">
        <div>
          <div className="font-semibold">Iris auto-apply per person</div>
          <p className="mt-1 text-sm text-muted-foreground">
            {masterOn
              ? "Auto-apply is on for everyone. Turn it off here for particular people."
              : "Auto-apply is off. Only the people turned on here get automatic applications."}
            {data && ` ${data.eligible} premium users have Iris turned on.`}
          </p>
        </div>
        <div className="relative max-w-xl">
          <Input placeholder="Search by email or name to add someone" value={q} onChange={e => setQ(e.target.value)} />
          {found.length > 0 && (
            <div className="absolute z-10 mt-1 w-full rounded-md border bg-popover p-1 shadow-md">
              {found.map(p => (
                <div key={p.user_id} className="flex items-center justify-between gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted">
                  <div className="min-w-0">
                    <div className="truncate">{label(p)}</div>
                    {note(p) && <div className="text-xs text-muted-foreground">{note(p)}</div>}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button size="sm" variant="outline" disabled={busy === p.user_id} onClick={() => { void setPerson(p.user_id, true); setQ("") }}>Turn on</Button>
                    <Button size="sm" variant="outline" disabled={busy === p.user_id} onClick={() => { void setPerson(p.user_id, false); setQ("") }}>Turn off</Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        {!data ? <p className="text-sm text-muted-foreground">Loading…</p> : data.overrides.length === 0 ? (
          <p className="text-sm text-muted-foreground">No one listed yet.</p>
        ) : (
          <div className="divide-y rounded-md border">
            {data.overrides.map(o => {
              const counts = o.enabled !== masterOn
              return (
                <div key={o.user_id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <span className="truncate">{label(o)}</span>
                      <Badge variant={o.enabled ? "default" : "secondary"}>{o.enabled ? "On" : "Off"}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {note(o) ?? (counts ? "" : `Same as the master switch right now`)}{note(o) || !counts ? " · " : ""}changed {istString(o.updated_at)}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <Switch checked={o.enabled} disabled={busy === o.user_id} onCheckedChange={v => void setPerson(o.user_id, v)} />
                    <Button size="sm" variant="ghost" disabled={busy === o.user_id} onClick={() => void setPerson(o.user_id, null)}>Remove</Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Switches() {
  const { toast } = useToast()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try { setRows((await irisAdminFetch("/api/site-switches")).switches) }
    catch (e) { toast({ title: "Could not load", description: String((e as Error).message), variant: "destructive" }) }
  }, [toast])
  useEffect(() => { void load() }, [load])

  const set = async (key: string, enabled: boolean, msg: string) => {
    setBusy(key)
    try {
      await irisAdminFetch("/api/site-switches", { method: "POST", body: JSON.stringify({ key, enabled }) })
      toast({ title: msg })
      await load()
    } catch (e) { toast({ title: "Not saved", description: String((e as Error).message), variant: "destructive" }) }
    finally { setBusy(null) }
  }

  return (
    <div className="space-y-5">
      <SwipeCapCard row={rows?.find(r => r.key === "swipe_cap")} onSaved={load} />
      <PlansBannerCard row={rows?.find(r => r.key === "plans_banner") as PlansBannerRow | undefined} onSaved={load} />
      {SWITCHES.map(s => {
        const row = rows?.find(r => r.key === s.key)
        const on = row ? row.enabled : !s.defaultOff
        return (
          <Card key={s.key} className={on || s.defaultOff ? "" : "border-amber-500/60"}>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 py-5">
              <div className="max-w-2xl">
                <div className="flex items-center gap-2 font-semibold">{s.title}
                  <Badge variant={on ? "default" : "secondary"}>{on ? s.on : s.off}</Badge>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{s.body}</p>
                {row?.updated_at && <p className="mt-1 text-xs text-muted-foreground">Last changed {istString(row.updated_at)}</p>}
              </div>
              <Switch
                checked={on}
                disabled={!rows || busy === s.key}
                onCheckedChange={v => {
                  if (!v && s.confirmOff && !confirm(s.confirmOff)) return
                  void set(s.key, v, `${s.title}: ${v ? s.on : s.off}`)
                }}
              />
            </CardContent>
          </Card>
        )
      })}
      <AutoApplyPeople masterOn={rows?.find(r => r.key === "iris_auto_apply")?.enabled ?? true} />
    </div>
  )
}

export function SiteSwitchesScreen() {
  return <IrisAdminGate>{() => <Switches />}</IrisAdminGate>
}
