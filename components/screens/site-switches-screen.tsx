"use client"

import { useCallback, useEffect, useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { useToast } from "@/components/ui/use-toast"
import { IrisAdminGate, irisAdminFetch } from "@/components/iris-admin-gate"
import { istString } from "@/lib/ist"

type Row = { key: string; enabled: boolean; updated_at: string }

const SWITCHES: { key: string; title: string; on: string; off: string; body: string; confirmOff?: string }[] = [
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
    body: "The Compose button at the top of the irisjobs.live inbox. Turning it off hides it within about a minute (after a reload for open pages). The Forward button on each email is not affected. The mobile app's inbox is not affected.",
  },
]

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
      {SWITCHES.map(s => {
        const row = rows?.find(r => r.key === s.key)
        const on = row ? row.enabled : true
        return (
          <Card key={s.key} className={on ? "" : "border-amber-500/60"}>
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
    </div>
  )
}

export function SiteSwitchesScreen() {
  return <IrisAdminGate>{() => <Switches />}</IrisAdminGate>
}
