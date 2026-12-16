"use client"

import { useEffect, useMemo, useState } from "react"
import useSWR from "swr"
import { ShieldCheck, ShieldOff, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Segmented } from "@/components/ui/dashboard"
import { useToast } from "@/components/ui/use-toast"
import { useUIPreferences } from "@/hooks/use-ui-preferences"
import { istDateString, istTimeString } from "@/lib/ist"
import {
  DEFAULT_CONFIG, LEVEL_TEXT, SHED_GROUPS, cleanConfig,
  type FromLevel, type GroupMode, type Level, type LoadShedConfig, type LoadShedStatus, type ShedGroup,
} from "@/lib/load-shed"

type Resp = LoadShedStatus | { unreachable: true; error: string }
const fetcher = (u: string) => fetch(u).then((r) => r.json())
const LEVEL_COLOR: Record<Level, string> = { normal: "#34c759", busy: "#ff9500", critical: "#ff3b30" }
const stamp = (iso: string) => `${istDateString(iso, { day: "2-digit", month: "short" })}, ${istTimeString(iso, { hour: "2-digit", minute: "2-digit", hour12: true })}`

function Explain({ title, children, tone }: { title: string; children: React.ReactNode; tone?: "on" | "off" }) {
  const bg = tone === "on" ? "bg-success/10" : tone === "off" ? "bg-muted" : "bg-muted"
  return (
    <div className={`rounded-lg px-3 py-2.5 ${bg}`}>
      <p className="text-xs font-semibold">{title}</p>
      <div className="mt-0.5 text-xs text-muted-foreground">{children}</div>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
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

export function LoadShedCard({ onStatus }: { onStatus?: (s: LoadShedStatus | null) => void }) {
  const { toast } = useToast()
  const { prefs } = useUIPreferences()
  const { data, mutate, isLoading } = useSWR<Resp>("/api/load-shed", fetcher, { refreshInterval: 15_000, revalidateOnFocus: false, keepPreviousData: true })
  const status = data && !("unreachable" in data) ? data : null
  const [draft, setDraft] = useState<LoadShedConfig>(DEFAULT_CONFIG)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => { onStatus?.(status) }, [status, onStatus])
  useEffect(() => { if (status && !dirty) setDraft(cleanConfig(status.config)) }, [status, dirty])

  const edit = (patch: Partial<LoadShedConfig>) => { setDraft((d) => ({ ...d, ...patch })); setDirty(true) }
  const editGroup = (id: string, patch: { mode?: GroupMode; from?: FromLevel }) => {
    setDraft((d) => ({ ...d, groups: { ...d.groups, [id]: { ...(d.groups[id] ?? {}), ...patch } } })); setDirty(true)
  }
  const save = async () => {
    setSaving(true)
    try {
      const res = await fetch("/api/load-shed", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: draft }) })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Could not save")
      setDraft(cleanConfig(json.config)); setDirty(false); await mutate()
      toast({ title: "Saved", description: "Database protection settings updated. They apply within seconds." })
    } catch (e) { toast({ title: "Could not save", description: (e as Error).message, variant: "destructive" }) }
    finally { setSaving(false) }
  }
  const setGate = async (on: boolean) => {
    const res = await fetch("/api/load-shed", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gateJobs: on }) })
    const json = await res.json()
    if (!res.ok) { toast({ title: "Could not change the scheduler", description: json.error, variant: "destructive" }); return }
    toast({ title: on ? "Scheduled jobs are protected again" : "Scheduled jobs no longer check the database", description: `${(json.changed ?? []).length} job(s) changed.` })
    await mutate()
  }

  const st = status?.state
  const level: Level = status?.effective ?? "normal"
  const maxConns = st?.max_conns ?? 57
  const connsAt = (pct: number) => Math.round((pct / 100) * maxConns)
  const usual = prefs.maxConcurrent ?? 5
  const gated = status?.gatedJobs ?? []
  const modeText = useMemo(() => ({
    auto: "Follows the database by itself. This is the setting to leave it on.",
    force_normal: "Ignores the database and lets everything run, as if all was fine. Use this if protection ever holds back something you need right now.",
    force_shed: "Holds everything back right now, as if the database were in the red. Use this to give the database a rest on purpose, then switch back to Automatic.",
  }), [])

  return (
    <Card className="bg-card border-border">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              {draft.enabled ? <ShieldCheck className="h-4 w-4 text-success" /> : <ShieldOff className="h-4 w-4 text-muted-foreground" />}
              Database protection
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Your database can only handle a fixed number of connections at once (about {maxConns}). When too many are in use, sign-in, the job feed and payments start failing for everyone.
              This watches how full it is. When it gets crowded, it pauses work that can wait (syncs, reports) and starts fewer applications, then brings everything back by itself once things are calm.
            </p>
          </div>
          <Switch checked={draft.enabled} disabled={isLoading && !status} onCheckedChange={(v) => edit({ enabled: v })} />
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="grid gap-2 sm:grid-cols-2">
          <Explain title="When this is ON (recommended)" tone="on">
            Background work steps aside when the database is crowded, so people using Iris keep getting through. Paused work catches up afterwards, so nothing is lost. The cost: syncs and reports can be a little late during a busy spell.
          </Explain>
          <Explain title="When this is OFF">
            Nothing is ever held back. Every sync, report and application start runs on its normal schedule, even while the database is struggling. That can make sign-in and the job feed fail for people at the worst moment. Your per-job choices below are ignored while this is off.
          </Explain>
        </div>

        {/* status */}
        {data && "unreachable" in data ? (
          <div className="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">
            The database did not answer. That is the clearest sign it is overloaded. Scheduled jobs that check it are being held back on their own until it responds again.
          </div>
        ) : st && (
          <div className="rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold text-white" style={{ background: LEVEL_COLOR[level] }}>
                <span className="h-1.5 w-1.5 rounded-full bg-white/90" /> {LEVEL_TEXT[level].label}
              </span>
              <span className="text-sm font-medium">{LEVEL_TEXT[level].short}</span>
              <span className="ml-auto text-[11px] text-muted-foreground">checked {stamp(st.checked_at)} IST · in this state since {stamp(st.since)}</span>
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">{LEVEL_TEXT[level].long}</p>
            {st.reason && <p className="mt-1 text-xs text-muted-foreground">Last reading: {st.reason}.</p>}
            {st.below_since && <p className="mt-1 text-xs text-muted-foreground">It has been calm since {stamp(st.below_since)}. It will relax once that has lasted {draft.resumeAfterMin} minutes.</p>}
            {!draft.enabled && <p className="mt-1 text-xs font-medium text-warning">Protection is switched off, so nothing is being held back whatever the reading says.</p>}
          </div>
        )}

        {/* override */}
        <div className="flex flex-col gap-2">
          <div>
            <p className="text-sm font-medium">Right now, how should it behave?</p>
            <p className="text-xs text-muted-foreground">{modeText[draft.mode]}</p>
          </div>
          <div><Segmented value={draft.mode} onChange={(v) => edit({ mode: v })} options={[{ value: "auto", label: "Automatic" }, { value: "force_normal", label: "Pretend all is fine" }, { value: "force_shed", label: "Protect now" }]} /></div>
        </div>

        {/* thresholds */}
        <div className="flex flex-col gap-4 rounded-xl border border-border p-4">
          <div>
            <p className="text-sm font-medium">When does it step in?</p>
            <p className="text-xs text-muted-foreground">Measured as the share of database connections in use. On a calm day about 55% is already used by Supabase&apos;s own services, so these numbers sit above that.</p>
          </div>
          <Field label="Busy at" hint={<>Start protecting at this fullness (about {connsAt(draft.busyAt)} connections). Heavy background work pauses and fewer applications start. Also triggers when 10 or more queries run at once.</>}>
            <NumberBox value={draft.busyAt} min={30} max={95} suffix="%" onChange={(n) => edit({ busyAt: n })} />
          </Field>
          <Field label="Critical at" hint={<>Emergency level (about {connsAt(draft.criticalAt)} connections). Almost everything optional pauses and only the minimum of applications start.</>}>
            <NumberBox value={draft.criticalAt} min={40} max={99} suffix="%" onChange={(n) => edit({ criticalAt: n })} />
          </Field>
          <Field label="Calm again below" hint={<>It counts as calm when fullness drops under this (about {connsAt(draft.resumeBelow)} connections) and fewer than 5 queries are running.</>}>
            <NumberBox value={draft.resumeBelow} min={10} max={90} suffix="%" onChange={(n) => edit({ resumeBelow: n })} />
          </Field>
          <Field label="Resume after being calm for" hint="Stops jobs flicking on and off. A short calm moment is not enough; it has to stay calm this long before work resumes.">
            <NumberBox value={draft.resumeAfterMin} min={1} max={30} suffix="minutes" onChange={(n) => edit({ resumeAfterMin: n })} />
          </Field>
        </div>

        {/* per job */}
        <div className="flex flex-col gap-3">
          <div>
            <p className="text-sm font-medium">Control each job on its own</p>
            <p className="text-xs text-muted-foreground">
              Automatic = follow the database. Always run = never hold it back. Always pause = keep it off. These only matter while protection is on (the top switch).
            </p>
          </div>
          {SHED_GROUPS.map((g) => {
            const c = draft.groups[g.id] ?? {}
            const mode = c.mode ?? "auto"
            const held = status?.skips24h?.[g.id] ?? 0
            const last = status?.lastSkip?.[g.id]
            return (
              <div key={g.id} className="rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{g.label}</p>
                    <p className="text-[11px] text-muted-foreground">Runs {g.schedule}</p>
                  </div>
                  <Segmented value={mode} onChange={(v) => editGroup(g.id, { mode: v })} options={[{ value: "auto", label: "Automatic" }, { value: "run", label: "Always run" }, { value: "pause", label: "Always pause" }]} />
                </div>
                <p className="mt-2 text-xs text-muted-foreground"><b className="font-medium text-foreground">What it does:</b> {g.what}</p>
                <p className="mt-1 text-xs"><b className="font-medium">With this setting:</b> <span className="text-muted-foreground">{groupSentence(g, draft, c)}</span></p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <Explain title="While it is held back">{g.whilePaused}</Explain>
                  <Explain title="While it is allowed">{g.whileRunning}</Explain>
                </div>
                {mode === "auto" && !g.throttle && (
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <span className="text-xs text-muted-foreground">Hold it back from</span>
                    <Segmented value={(c.from ?? g.defaultFrom) as FromLevel} onChange={(v) => editGroup(g.id, { from: v })} options={[{ value: "busy", label: "Busy" }, { value: "critical", label: "Critical only" }]} />
                  </div>
                )}
                {g.throttle && mode === "auto" && (
                  <div className="mt-3 flex flex-col gap-3">
                    <Field label="While Busy, start" hint={<>Share of your usual number. Your Queue page is set to {usual} at once, so Busy would start {Math.max(1, Math.ceil((usual * (draft.dispatchBusyPercent ?? 50)) / 100))}.</>}>
                      <NumberBox value={draft.dispatchBusyPercent ?? 50} min={10} max={100} suffix="% of usual" onChange={(n) => edit({ dispatchBusyPercent: n })} />
                    </Field>
                    <Field label="While Critical, start at most" hint="Set 0 to start nothing at all while Critical. Running applications are never stopped.">
                      <NumberBox value={draft.dispatchCriticalMax ?? 1} min={0} max={20} suffix="at a time" onChange={(n) => edit({ dispatchCriticalMax: n })} />
                    </Field>
                  </div>
                )}
                {!g.throttle && (
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    {held > 0 ? `Held back ${held} time${held === 1 ? "" : "s"} in the last 24 hours${last ? ` (last: ${stamp(last)} IST)` : ""}.` : "Not held back in the last 24 hours."}
                  </p>
                )}
              </div>
            )
          })}
        </div>

        {/* scheduler wiring */}
        <div className="flex flex-col gap-2 rounded-xl border border-border p-4">
          <p className="text-sm font-medium">Scheduled jobs check the database first</p>
          <p className="text-xs text-muted-foreground">
            Your scheduled jobs live in the database. Protection works by making each one ask &quot;is it OK to run?&quot; before it starts. Currently {gated.length} of {SHED_GROUPS.length - 1} do.
            {gated.length > 0 ? " Removing this puts every job back exactly as it was before; they then run whatever the database is doing." : " Re-attaching adds the check again."}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setGate(true)} disabled={gated.length >= SHED_GROUPS.length - 1}>Make jobs check first</Button>
            <Button size="sm" variant="outline" onClick={() => setGate(false)} disabled={gated.length === 0}>Put jobs back as they were</Button>
          </div>
        </div>

        {/* history */}
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">What protection has done lately</p>
          {status && status.log.length > 0 ? (
            <div className="flex max-h-72 flex-col gap-1 overflow-y-auto">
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
        </div>

        {dirty && (
          <div className="sticky bottom-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3 shadow-lg">
            <span className="text-xs text-muted-foreground">You have unsaved changes.</span>
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { setDraft(cleanConfig(DEFAULT_CONFIG)); setDirty(true) }}><RotateCcw className="h-3.5 w-3.5" /> Reset to recommended</Button>
              <Button size="sm" variant="outline" onClick={() => { setDirty(false); if (status) setDraft(cleanConfig(status.config)) }}>Discard</Button>
              <Button size="sm" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save changes"}</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
