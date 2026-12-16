"use client"

import { createContext, useContext, useEffect, useMemo, useState } from "react"
import useSWR from "swr"
import { ShieldCheck, ShieldOff, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Segmented } from "@/components/ui/dashboard"
import { useToast } from "@/components/ui/use-toast"
import { useUIPreferences } from "@/hooks/use-ui-preferences"
import { InfoTip } from "@/components/info-tip"
import { istDateString, istTimeString } from "@/lib/ist"
import {
  DEFAULT_CONFIG, LEVEL_TEXT, SHED_GROUPS, cleanConfig,
  type FromLevel, type GroupMode, type Level, type LoadShedConfig, type LoadShedStatus, type ShedGroup,
} from "@/lib/load-shed"

export const LEVEL_COLOR: Record<Level, string> = { normal: "#34c759", busy: "#ff9500", critical: "#ff3b30" }
export const stamp = (iso: string) => `${istDateString(iso, { day: "2-digit", month: "short" })}, ${istTimeString(iso, { hour: "2-digit", minute: "2-digit", hour12: true })}`

type Resp = LoadShedStatus | { unreachable: true; error: string }
const fetcher = (u: string) => fetch(u).then((r) => r.json())

/* ─────────────────────────── shared state: one set of edits for every section ─────────────────────────── */
interface Ctx {
  status: LoadShedStatus | null
  unreachable: boolean
  isLoading: boolean
  draft: LoadShedConfig
  dirty: boolean
  saving: boolean
  edit: (patch: Partial<LoadShedConfig>) => void
  editGroup: (id: string, patch: { mode?: GroupMode; from?: FromLevel }) => void
  save: () => Promise<void>
  discard: () => void
  reset: () => void
  setGate: (on: boolean) => Promise<void>
}
const LoadShedContext = createContext<Ctx | null>(null)
export function useLoadShed() {
  const c = useContext(LoadShedContext)
  if (!c) throw new Error("useLoadShed outside LoadShedProvider")
  return c
}

export function LoadShedProvider({ children }: { children: React.ReactNode }) {
  const { toast } = useToast()
  const { data, mutate, isLoading } = useSWR<Resp>("/api/load-shed", fetcher, { refreshInterval: 15_000, revalidateOnFocus: false, keepPreviousData: true })
  const status = data && !("unreachable" in data) ? data : null
  const [draft, setDraft] = useState<LoadShedConfig>(DEFAULT_CONFIG)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => { if (status && !dirty) setDraft(cleanConfig(status.config)) }, [status, dirty])

  const value: Ctx = {
    status, unreachable: !!data && "unreachable" in data, isLoading, draft, dirty, saving,
    edit: (patch) => { setDraft((d) => ({ ...d, ...patch })); setDirty(true) },
    editGroup: (id, patch) => { setDraft((d) => ({ ...d, groups: { ...d.groups, [id]: { ...(d.groups[id] ?? {}), ...patch } } })); setDirty(true) },
    save: async () => {
      setSaving(true)
      try {
        const res = await fetch("/api/load-shed", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: draft }) })
        const json = await res.json()
        if (!res.ok) throw new Error(json.error || "Could not save")
        setDraft(cleanConfig(json.config)); setDirty(false); await mutate()
        toast({ title: "Saved", description: "Database protection settings updated. They apply within seconds." })
      } catch (e) { toast({ title: "Could not save", description: (e as Error).message, variant: "destructive" }) }
      finally { setSaving(false) }
    },
    discard: () => { setDirty(false); if (status) setDraft(cleanConfig(status.config)) },
    reset: () => { setDraft(cleanConfig(DEFAULT_CONFIG)); setDirty(true) },
    setGate: async (on) => {
      const res = await fetch("/api/load-shed", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gateJobs: on }) })
      const json = await res.json()
      if (!res.ok) { toast({ title: "Could not change the scheduler", description: json.error, variant: "destructive" }); return }
      toast({ title: on ? "Scheduled jobs check the database first again" : "Scheduled jobs are back to how they were", description: `${(json.changed ?? []).length} job(s) changed.` })
      await mutate()
    },
  }
  return <LoadShedContext.Provider value={value}>{children}</LoadShedContext.Provider>
}

/* ─────────────────────────── small building blocks ─────────────────────────── */
function Explain({ title, children, tone }: { title: string; children: React.ReactNode; tone?: "on" }) {
  return (
    <div className={`rounded-lg px-3 py-2.5 ${tone === "on" ? "bg-success/10" : "bg-muted"}`}>
      <p className="text-xs font-semibold">{title}</p>
      <div className="mt-0.5 text-xs text-muted-foreground">{children}</div>
    </div>
  )
}

function Field({ label, tip, hint, children }: { label: string; tip?: { title: string; body: React.ReactNode }; hint: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm font-medium">{label}{tip && <InfoTip title={tip.title}>{tip.body}</InfoTip>}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  )
}

function NumberBox({ value, onChange, min, max, suffix }: { value: number; onChange: (n: number) => void; min: number; max: number; suffix: string }) {
  return (
    <>
      <Input type="number" min={min} max={max} className="h-8 w-20" value={value} onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))} />
      <span className="text-xs text-muted-foreground">{suffix}</span>
    </>
  )
}

function groupSentence(g: ShedGroup, cfg: LoadShedConfig, c: { mode?: GroupMode; from?: FromLevel }): string {
  const mode = c.mode ?? "auto"
  const from = c.from ?? g.defaultFrom
  if (g.throttle) {
    if (mode === "run") return "Never slowed down. Applications keep starting at your normal number even when the database is struggling."
    if (mode === "pause") return "Nothing new starts, whatever the database is doing, until you change this. Applications already running finish normally."
    return `Normal: your usual number start. Busy: ${cfg.dispatchBusyPercent ?? 50}% of the usual number. Critical: at most ${cfg.dispatchCriticalMax ?? 1} at a time.`
  }
  if (mode === "run") return "Never held back. It runs on its schedule even when the database is struggling."
  if (mode === "pause") return "Always held back, even when the database is fine. It will not run at all until you change this."
  return from === "critical"
    ? "Runs normally. Held back only when the database turns Critical, and it resumes once the database has been calm for a while."
    : "Runs normally. Held back as soon as the database turns Busy or Critical, and it resumes once the database has been calm for a while."
}

/* ─────────────────────────── always-visible strip at the top of the tab ─────────────────────────── */
export function LoadStatusStrip() {
  const { status, unreachable, draft, edit, isLoading } = useLoadShed()
  const st = status?.state
  const level: Level = status?.effective ?? "normal"
  return (
    <Card className="bg-card border-border">
      <CardContent className="flex flex-wrap items-center gap-4 py-4">
        {draft.enabled ? <ShieldCheck className="h-6 w-6 shrink-0 text-success" /> : <ShieldOff className="h-6 w-6 shrink-0 text-muted-foreground" />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              Database protection is {draft.enabled ? "ON" : "OFF"}
              <InfoTip title="Database protection">
                <p>Your database can only handle a fixed number of connections at once (about {st?.max_conns ?? 57}). If too many are in use, sign-in, the job feed and payments start failing for everyone.</p>
                <p>Protection <b>watches how full it is</b>. When it gets crowded, it pauses work that can wait (syncs, reports) and starts fewer applications. Once things are calm again it <b>brings everything back by itself</b>. You do not need to do anything.</p>
                <p>The switch on the right turns the whole thing on or off. Everything you set on the other sections is ignored while it is off.</p>
              </InfoTip>
            </p>
            {unreachable
              ? <span className="rounded-full bg-destructive px-2.5 py-0.5 text-xs font-semibold text-white">Database not answering</span>
              : status && <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold text-white" style={{ background: LEVEL_COLOR[level] }}><span className="h-1.5 w-1.5 rounded-full bg-white/90" /> {LEVEL_TEXT[level].label}</span>}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {unreachable ? "The database did not answer. That is the clearest sign it is overloaded; jobs that need it are held back on their own." : status ? LEVEL_TEXT[level].long : "Reading the database…"}
          </p>
          {st && !unreachable && <p className="mt-0.5 text-[11px] text-muted-foreground">{st.reason ? `${st.reason}. ` : ""}Checked {stamp(st.checked_at)} IST.</p>}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{draft.enabled ? "On" : "Off"}</span>
          <Switch checked={draft.enabled} disabled={isLoading && !status} onCheckedChange={(v) => edit({ enabled: v })} />
        </div>
      </CardContent>
    </Card>
  )
}

/* ─────────────────────────── Protection: how it behaves and when it steps in ─────────────────────────── */
export function ProtectionSection() {
  const { status, draft, edit } = useLoadShed()
  const st = status?.state
  const maxConns = st?.max_conns ?? 57
  const connsAt = (pct: number) => Math.round((pct / 100) * maxConns)
  const modeText = useMemo(() => ({
    auto: "Follows the database by itself. This is the setting to leave it on.",
    force_normal: "Ignores the database and lets everything run, as if all was fine. Use this if protection ever holds back something you need right now.",
    force_shed: "Holds everything back right now, as if the database were in the red. Use this to give the database a rest on purpose, then switch back to Automatic.",
  }), [])
  return (
    <div className="flex flex-col gap-4">
      <Card className="bg-card border-border">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-1.5 text-sm font-medium">What switching it on or off does
            <InfoTip title="On versus off"><p>This is the same switch as the one at the top of the page. It is explained here so you can see the effect before you change it.</p></InfoTip>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2">
          <Explain title="When this is ON (recommended)" tone="on">
            Background work steps aside when the database is crowded, so people using Iris keep getting through. Paused work catches up afterwards, so nothing is lost. The cost: syncs and reports can be a little late during a busy spell.
          </Explain>
          <Explain title="When this is OFF">
            Nothing is ever held back. Every sync, report and application start runs on its normal schedule, even while the database is struggling. That can make sign-in and the job feed fail for people at the worst moment. Your per-job choices are ignored while this is off.
          </Explain>
        </CardContent>
      </Card>

      <Card className="bg-card border-border">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-1.5 text-sm font-medium">Right now, how should it behave?
            <InfoTip title="Manual override">
              <p>Normally you leave this on <b>Automatic</b> and protection decides for itself. The other two are for when you want to take control for a while.</p>
              <p><b>Pretend all is fine</b>: nothing is held back, whatever the database says.</p>
              <p><b>Protect now</b>: everything optional is held back immediately. Remember to switch back to Automatic afterwards.</p>
            </InfoTip>
          </CardTitle>
          <p className="text-xs text-muted-foreground">{modeText[draft.mode]}</p>
        </CardHeader>
        <CardContent>
          <Segmented value={draft.mode} onChange={(v) => edit({ mode: v })} options={[{ value: "auto", label: "Automatic" }, { value: "force_normal", label: "Pretend all is fine" }, { value: "force_shed", label: "Protect now" }]} />
        </CardContent>
      </Card>

      <Card className="bg-card border-border">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-1.5 text-sm font-medium">When does it step in?
            <InfoTip title="How the levels work">
              <p>Protection measures <b>how full the database is</b> as a percentage of its connections, about once a minute.</p>
              <p><b>Normal</b> → everything runs. <b>Busy</b> → heavy background work pauses and fewer applications start. <b>Critical</b> → almost everything optional pauses.</p>
              <p>It moves up the moment things get worse, but only moves back down after a calm stretch, so it does not flicker.</p>
            </InfoTip>
          </CardTitle>
          <p className="text-xs text-muted-foreground">On a calm day about 55% is already used by Supabase&apos;s own services, so these numbers sit above that.</p>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field label="Busy at" tip={{ title: "Busy level", body: <><p>When the database reaches this fullness, protection moves to <b>Busy</b>.</p><p>It also moves to Busy if 10 or more queries are running at once, even if the connection count looks fine.</p><p>Lower = it steps in earlier (safer, more background delay). Higher = it steps in later.</p></> }}
            hint={<>Start protecting at this fullness (about {connsAt(draft.busyAt)} connections). Heavy background work pauses and fewer applications start.</>}>
            <NumberBox value={draft.busyAt} min={30} max={95} suffix="%" onChange={(n) => edit({ busyAt: n })} />
          </Field>
          <Field label="Critical at" tip={{ title: "Critical level", body: <><p>The emergency level. At this fullness the database is close to running out of connections and people are about to see errors.</p><p>Almost all optional work pauses and only the minimum number of applications start.</p></> }}
            hint={<>Emergency level (about {connsAt(draft.criticalAt)} connections). Almost everything optional pauses.</>}>
            <NumberBox value={draft.criticalAt} min={40} max={99} suffix="%" onChange={(n) => edit({ criticalAt: n })} />
          </Field>
          <Field label="Calm again below" tip={{ title: "Calm again", body: <><p>For protection to relax, the database has to drop <b>below this fullness</b> and have fewer than 5 queries running.</p><p>Set it a bit above your normal day-to-day level (about 55%), otherwise it would never count as calm.</p></> }}
            hint={<>Counts as calm under this (about {connsAt(draft.resumeBelow)} connections) with fewer than 5 queries running.</>}>
            <NumberBox value={draft.resumeBelow} min={10} max={90} suffix="%" onChange={(n) => edit({ resumeBelow: n })} />
          </Field>
          <Field label="Resume after being calm for" tip={{ title: "Calm period", body: <><p>A short quiet moment is not enough. The database has to <b>stay calm for this long</b> before paused work starts again.</p><p>This stops jobs from switching on and off every minute during a shaky spell.</p></> }}
            hint="A short calm moment is not enough; it has to stay calm this long before work resumes.">
            <NumberBox value={draft.resumeAfterMin} min={1} max={30} suffix="minutes" onChange={(n) => edit({ resumeAfterMin: n })} />
          </Field>
        </CardContent>
      </Card>
    </div>
  )
}

/* ─────────────────────────── Each job ─────────────────────────── */
export function JobsSection() {
  const { status, draft, edit, editGroup, setGate } = useLoadShed()
  const { prefs } = useUIPreferences()
  const usual = prefs.maxConcurrent ?? 5
  const gated = status?.gatedJobs ?? []
  const wired = SHED_GROUPS.length - 1
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-muted-foreground">
        Each card is one job that protection can hold back. <b>Automatic</b> follows the database. <b>Always run</b> never holds it back. <b>Always pause</b> keeps it off. These only apply while protection is on (the switch at the top).
      </p>
      {SHED_GROUPS.map((g) => {
        const c = draft.groups[g.id] ?? {}
        const mode = c.mode ?? "auto"
        const held = status?.skips24h?.[g.id] ?? 0
        const last = status?.lastSkip?.[g.id]
        return (
          <Card key={g.id} className="bg-card border-border">
            <CardContent className="flex flex-col gap-3 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-semibold">{g.label}
                    <InfoTip title={g.label}>
                      <p><b>What it does:</b> {g.what}</p>
                      <p><b>If it is held back:</b> {g.whilePaused}</p>
                      <p><b>When it is allowed:</b> {g.whileRunning}</p>
                    </InfoTip>
                  </p>
                  <p className="text-[11px] text-muted-foreground">Runs {g.schedule}</p>
                </div>
                <Segmented value={mode} onChange={(v) => editGroup(g.id, { mode: v })} options={[{ value: "auto", label: "Automatic" }, { value: "run", label: "Always run" }, { value: "pause", label: "Always pause" }]} />
              </div>
              <p className="text-xs text-muted-foreground">{g.what}</p>
              <p className="rounded-lg bg-muted px-3 py-2 text-xs"><b className="font-medium">With this setting:</b> <span className="text-muted-foreground">{groupSentence(g, draft, c)}</span></p>
              {mode === "auto" && !g.throttle && (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">Hold it back from
                    <InfoTip title="Hold it back from"><p><b>Busy</b>: held back as soon as the database gets crowded.</p><p><b>Critical only</b>: keeps running until things are really bad. Use this for jobs you would rather not delay.</p></InfoTip>
                  </span>
                  <Segmented value={(c.from ?? g.defaultFrom) as FromLevel} onChange={(v) => editGroup(g.id, { from: v })} options={[{ value: "busy", label: "Busy" }, { value: "critical", label: "Critical only" }]} />
                </div>
              )}
              {g.throttle && mode === "auto" && (
                <div className="flex flex-col gap-3">
                  <Field label="While Busy, start" tip={{ title: "Applications while Busy", body: <p>The share of your usual number of simultaneous applications that is allowed while the database is Busy. Applications already running are never stopped.</p> }}
                    hint={<>Your Queue page is set to {usual} at once, so Busy would start {Math.max(1, Math.ceil((usual * (draft.dispatchBusyPercent ?? 50)) / 100))}.</>}>
                    <NumberBox value={draft.dispatchBusyPercent ?? 50} min={10} max={100} suffix="% of usual" onChange={(n) => edit({ dispatchBusyPercent: n })} />
                  </Field>
                  <Field label="While Critical, start at most" tip={{ title: "Applications while Critical", body: <p>The most applications allowed to start at one time during an emergency. Set <b>0</b> to start none until the database recovers.</p> }}
                    hint="Set 0 to start nothing at all while Critical. Running applications are never stopped.">
                    <NumberBox value={draft.dispatchCriticalMax ?? 1} min={0} max={20} suffix="at a time" onChange={(n) => edit({ dispatchCriticalMax: n })} />
                  </Field>
                </div>
              )}
              {!g.throttle && (
                <p className="text-[11px] text-muted-foreground">
                  {held > 0 ? `Held back ${held} time${held === 1 ? "" : "s"} in the last 24 hours${last ? ` (last: ${stamp(last)} IST)` : ""}.` : "Not held back in the last 24 hours."}
                </p>
              )}
            </CardContent>
          </Card>
        )
      })}

      <Card className="bg-card border-border">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-1.5 text-sm font-medium">Scheduled jobs check the database first
            <InfoTip title="How the jobs are held back">
              <p>Your scheduled jobs live inside the database and start on a timer. Protection works by making each one <b>ask &quot;is it OK to run right now?&quot;</b> before it starts.</p>
              <p>&quot;Put jobs back as they were&quot; removes that question and restores each job exactly as it was before. They will then run whatever the database is doing.</p>
            </InfoTip>
          </CardTitle>
          <p className="text-xs text-muted-foreground">Currently {gated.length} of {wired} scheduled jobs check first.</p>
        </CardHeader>
        <CardContent className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setGate(true)} disabled={gated.length >= wired}>Make jobs check first</Button>
          <Button size="sm" variant="outline" onClick={() => setGate(false)} disabled={gated.length === 0}>Put jobs back as they were</Button>
        </CardContent>
      </Card>
    </div>
  )
}

/* ─────────────────────────── History: what protection did ─────────────────────────── */
export function ActionLog() {
  const { status } = useLoadShed()
  return (
    <Card className="bg-card border-border">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-1.5 text-sm font-medium">What protection has done lately
          <InfoTip title="Protection log">
            <p>Every time the database changed level, and every time a job was held back, newest first (India time).</p>
            <p>If you see many &quot;held back&quot; lines for a job, it is regularly being delayed. You can set it to <b>Always run</b> or <b>Critical only</b> in the Each job section.</p>
          </InfoTip>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {status && status.log.length > 0 ? (
          <div className="flex max-h-96 flex-col gap-1 overflow-y-auto">
            {status.log.map((l, i) => (
              <div key={i} className="flex items-start gap-3 rounded-md px-2 py-1.5 text-xs odd:bg-muted/50">
                <span className="w-32 shrink-0 tabular-nums text-muted-foreground">{stamp(l.at)}</span>
                <span className="min-w-0">
                  {l.kind === "level"
                    ? <><b style={{ color: LEVEL_COLOR[(l.level ?? "normal") as Level] }}>Database became {l.level}.</b> <span className="text-muted-foreground">{l.detail}</span></>
                    : <><b>{SHED_GROUPS.find((g) => g.id === l.group_name)?.label ?? l.group_name}</b> <span className="text-muted-foreground">was held back ({l.detail}).</span></>}
                </span>
              </div>
            ))}
          </div>
        ) : <p className="text-xs text-muted-foreground">Nothing yet. This list fills in the first time the database gets crowded.</p>}
      </CardContent>
    </Card>
  )
}

/* ─────────────────────────── save bar ─────────────────────────── */
export function SaveBar() {
  const { dirty, saving, save, discard, reset } = useLoadShed()
  if (!dirty) return null
  return (
    <div className="sticky bottom-3 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3 shadow-lg">
      <span className="text-xs text-muted-foreground">You have unsaved changes.</span>
      <div className="ml-auto flex gap-2">
        <Button size="sm" variant="outline" className="gap-1.5" onClick={reset}><RotateCcw className="h-3.5 w-3.5" /> Reset to recommended</Button>
        <Button size="sm" variant="outline" onClick={discard}>Discard</Button>
        <Button size="sm" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save changes"}</Button>
      </div>
    </div>
  )
}
