"use client"

import { useMemo, useState } from "react"
import { useApi } from "@/lib/api-cache"
import { KpiGrid, Panel, PanelHeader, StatCard, EmptyState } from "@/components/ui/dashboard"
import { Spotlight } from "@/components/spotlight"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { PricePreview } from "@/components/price-preview"
import { BellRing, Users, Sparkles, BellOff, Send, FlaskConical, Globe } from "lucide-react"
import { istString } from "@/lib/ist"
import { cn } from "@/lib/utils"

interface Template { id: string; name: string; title: string; body: string; url: string }
interface Campaign {
  id: string; template: string | null; title: string; body: string; url: string | null; audience: string
  created_at: string; finished_at: string | null
  targeted: number; delivered: number; failed: number; expired: number; shown: number; clicked: number
}
interface Data {
  stats: { activeSubscriptions: number; people: number; newThisWeek: number; turnedOff: number; browsers: Record<string, number> }
  templates: Template[]
  campaigns: Campaign[]
  configured: boolean
  error?: string
}

const LINKS = [
  { value: "/app/jobs", label: "Jobs feed" },
  { value: "/app/plans", label: "Plans (upgrade)" },
  { value: "/app/applications", label: "Applications" },
  { value: "/app/home", label: "Home" },
]
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—")

/** Messaging → Web notifications: browser push to people who use Iris on the website. */
export function WebNotificationsScreen() {
  const { data, error, isLoading, refresh } = useApi<Data>("/api/web-push")
  const [template, setTemplate] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [url, setUrl] = useState("/app/jobs")
  const [testEmail, setTestEmail] = useState("")
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState<"" | "test" | "all">("")
  const [result, setResult] = useState<string | null>(null)
  const stats = data?.stats
  const audience = stats?.activeSubscriptions ?? 0
  const valid = title.trim().length > 0 && body.trim().length > 0

  const pick = (t: Template) => { setTemplate(t.id); setTitle(t.title); setBody(t.body); setUrl(t.url); setArmed(false); setResult(null) }
  const send = async (mode: "test" | "all") => {
    setBusy(mode); setResult(null)
    try {
      const res = await fetch("/api/web-push", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, body, url, template, testEmail: mode === "test" ? testEmail : null }),
      })
      const out = await res.json()
      if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`)
      setResult(out.targeted === 0
        ? (mode === "test" ? `No notification-enabled browser for ${testEmail}. They need to turn notifications on first.` : "Nobody has turned notifications on yet.")
        : `Sent to ${out.targeted}: ${out.delivered} delivered, ${out.failed} failed, ${out.expired} no longer subscribed (removed).`)
      setArmed(false)
      await refresh()
    } catch (e) {
      setResult(`Couldn't send: ${(e as Error).message}`)
    } finally {
      setBusy("")
    }
  }

  const browsers = useMemo(() => Object.entries(stats?.browsers ?? {}).sort((a, b) => b[1] - a[1]), [stats?.browsers])

  return (
    <div className="flex flex-col gap-3">
      {error && <p className="text-sm text-destructive">Couldn&apos;t load: {error.message}</p>}
      {data && !data.configured && <p className="text-sm text-destructive">VAPID keys are missing on the server, so sending will fail.</p>}

      <Panel>
        <div className="grid grid-cols-2 divide-border lg:grid-cols-4 lg:divide-x">
          {[
            { l: "Allowed notifications", v: audience, s: "Browsers that will receive a send" },
            { l: "People", v: stats?.people ?? 0, s: "Signed-in people behind them" },
            { l: "New this week", v: stats?.newThisWeek ?? 0, s: "Turned notifications on" },
            { l: "Turned off / expired", v: stats?.turnedOff ?? 0, s: "Removed from sends" },
          ].map((k) => (
            <Spotlight key={k.l} className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
              <span className="text-[11.5px] font-medium text-muted-foreground">{k.l}</span>
              <span className="num text-[22px] font-semibold leading-tight">{isLoading ? "—" : Number(k.v).toLocaleString()}</span>
              <span className="truncate text-[11px] text-muted-foreground">{k.s}</span>
            </Spotlight>
          ))}
        </div>
      </Panel>
      {browsers.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {browsers.map(([b, n]) => <Badge key={b} variant="secondary" className="text-[12px]"><Globe className="mr-1 h-3 w-3" />{b} · {n}</Badge>)}
        </div>
      )}

      <Panel>
        <PanelHeader dense title="New notification" description="to everyone on the website who allowed notifications" />
        <div className="grid gap-4 px-4 py-4 lg:grid-cols-[1fr_320px]">
          <div className="flex flex-col gap-4">
            <div>
              <p className="eyebrow mb-2">Templates</p>
              <div className="flex flex-wrap gap-2">
                {data?.templates.map((t) => (
                  <button key={t.id} type="button" onClick={() => pick(t)}
                    className={cn("rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors", template === t.id ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted")}>
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">Title <span className="text-[11px] font-normal text-muted-foreground">{title.length}/80</span>
              <Input value={title} maxLength={80} onChange={(e) => { setTitle(e.target.value); setTemplate(null); setArmed(false) }} placeholder="500+ new jobs added for you" />
            </label>
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">Message <span className="text-[11px] font-normal text-muted-foreground">{body.length}/240</span>
              <Textarea value={body} maxLength={240} rows={3} onChange={(e) => { setBody(e.target.value); setTemplate(null); setArmed(false) }} placeholder="Fresh roles that match your profile just landed." />
            </label>
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">Opens
              <select value={url} onChange={(e) => setUrl(e.target.value)} className="h-9 rounded-md border border-border bg-background px-2 text-sm">
                {LINKS.map((l) => <option key={l.value} value={l.value}>{l.label} ({l.value})</option>)}
              </select>
            </label>
            <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <p className="text-[13px] font-medium">Send a test first</p>
              <div className="flex flex-wrap gap-2">
                <Input className="h-9 max-w-xs" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="email of a person who allowed notifications" />
                <Button variant="outline" size="sm" disabled={!valid || !testEmail.includes("@") || !!busy} onClick={() => send("test")}>
                  <FlaskConical className="h-4 w-4" />{busy === "test" ? "Sending…" : "Send test"}
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {!armed ? (
                <Button disabled={!valid || audience === 0 || !!busy} onClick={() => setArmed(true)}><Send className="h-4 w-4" />Send to everyone ({audience})</Button>
              ) : (
                <>
                  <Button variant="destructive" disabled={!!busy} onClick={() => send("all")}><Send className="h-4 w-4" />{busy === "all" ? "Sending…" : `Yes, send to ${audience} now`}</Button>
                  <Button variant="ghost" disabled={!!busy} onClick={() => setArmed(false)}>Cancel</Button>
                </>
              )}
              {result && <p className="text-[13px] text-muted-foreground">{result}</p>}
            </div>
          </div>

          {/* Preview */}
          <div className="flex flex-col gap-2">
            <p className="eyebrow">Preview</p>
            <div className="rounded-2xl border border-border bg-muted/40 p-3 shadow-sm">
              <div className="flex items-start gap-3">
                <img src="https://irisjobs.live/pwa/icon-192.png" alt="" className="h-9 w-9 rounded-lg" />
                <div className="min-w-0">
                  <p className="text-[11px] text-muted-foreground">Iris · irisjobs.live · now</p>
                  <p className="truncate text-[14px] font-semibold">{title || "Notification title"}</p>
                  <p className="text-[13px] leading-snug text-muted-foreground">{body || "Your message appears here."}</p>
                </div>
              </div>
            </div>
            <PricePreview title={title} body={body} />
            <p className="text-[11px] text-muted-foreground">Looks slightly different per browser and OS.</p>
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader dense title="Sent" description="Delivered = accepted by the browser's push service. Shown = the device displayed it. Clicked = they tapped it. Times in IST." />
        {!data?.campaigns.length ? (
          <EmptyState icon={BellRing} title="Nothing sent yet" description="Pick a template above and send a test to yourself first." />
        ) : (
          <div className="max-h-[360px] overflow-auto overscroll-contain">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 z-10 bg-card/95 backdrop-blur">
                <tr className="border-b border-border">
                  {["Sent", "Notification", "To", "Delivered", "Failed", "Expired", "Shown", "Clicked", "Click rate"].map((h, i) => (
                    <th key={h} className={cn("eyebrow whitespace-nowrap px-4 py-2 font-semibold", i < 2 ? "text-left" : "text-right")}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.campaigns.map((c) => (
                  <tr key={c.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{istString(c.created_at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</td>
                    <td className="max-w-[360px] px-4 py-2.5">
                      <p className="font-medium">{c.title}</p>
                      <p className="truncate text-muted-foreground">{c.body}</p>
                      {c.audience.startsWith("test:") && <Badge variant="outline" className="mt-1 text-[10px]">Test · {c.audience.slice(5)}</Badge>}
                    </td>
                    <td className="num px-4 py-2.5 text-right">{c.targeted}</td>
                    <td className="num px-4 py-2.5 text-right">{c.delivered}</td>
                    <td className={cn("num px-4 py-2.5 text-right", c.failed > 0 && "text-destructive")}>{c.failed}</td>
                    <td className="num px-4 py-2.5 text-right text-muted-foreground">{c.expired}</td>
                    <td className="num px-4 py-2.5 text-right">{c.shown}</td>
                    <td className="num px-4 py-2.5 text-right font-semibold">{c.clicked}</td>
                    <td className="num px-4 py-2.5 text-right">{pct(c.clicked, c.delivered)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  )
}
