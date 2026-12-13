"use client"

import { useCallback, useEffect, useState } from "react"
import { Cpu, Info } from "lucide-react"
import { toast } from "sonner"
import { Panel, PanelHeader } from "@/components/ui/dashboard"
import { Switch } from "@/components/ui/switch"
import { istString } from "@/lib/ist"

interface CronJob { jobname: string; schedule: string; active: boolean; runs_24h: number; last_run: string | null }

type Impact = "High" | "Medium" | "Low"

/** Plain-language guide for each job: what it is, what it costs, and what changes when it's on or off. */
const INFO: Record<string, {
  label: string
  impact: Impact
  schedule: string
  what: string
  on: string
  off: string
  safeToPause: string
}> = {
  "dispatch-applications": {
    label: "Application runs",
    impact: "High",
    schedule: "Every minute",
    what: "Picks up pending applications from the live queue and fills them on the company's job portal (Kernel browser + AI). Each application runs inside a Vercel function for up to 5 minutes. This is where almost all Vercel CPU goes.",
    on: "Applications users swipe on are submitted automatically, within about a minute (still subject to Auto Start, Premium only and Concurrency in the live queue).",
    off: "Nothing is submitted. New applications pile up in the queue as Pending, and users see them waiting. Applications already running finish. When you turn it back on, the backlog is processed in order.",
    safeToPause: "Only for short breaks, e.g. while debugging or if the CPU limit is close. Users are waiting on these.",
  },
  "process-job-sync": {
    label: "ATS job sync",
    impact: "Medium",
    schedule: "Every 10 min, 00:30–06:30 IST",
    what: "Downloads job listings from company job boards (Greenhouse, Ashby, Lever, SmartRecruiters) and adds new roles / removes closed ones. Writes slowly and only what changed, so users aren't affected.",
    on: "The job feed stays up to date: new roles appear and closed roles disappear as each company's turn comes.",
    off: "No new jobs are imported and closed roles stay listed. The feed slowly goes stale (noticeable after a day or two). Nothing is lost: turning it back on resumes where it left off.",
    safeToPause: "Yes, for a day or two. Turn it back on before the feed looks stale.",
  },
  "admin-notify": {
    label: "Admin push alerts",
    impact: "Low",
    schedule: "Every 5 min",
    what: "Checks for new signups and plan upgrades and sends you desktop notifications.",
    on: "You get a desktop notification within ~5 minutes of each signup or upgrade.",
    off: "No signup/upgrade notifications. Users are not affected. Events that happen while paused are not sent later.",
    safeToPause: "Yes, any time. It costs very little CPU.",
  },
  "user-platforms": {
    label: "Web / app platform tags",
    impact: "Low",
    schedule: "Every 30 min",
    what: "Works out whether each user uses Iris on the web, the app, or both, for the platform pills in the dashboard.",
    on: "Web / App pills in the dashboard stay current.",
    off: "Pills stop updating (they keep their last value). Users are not affected. It catches up on the next run after you resume.",
    safeToPause: "Yes, any time. It costs very little CPU.",
  },
}

const ATS_SOURCES = [
  ["greenhouse", "Greenhouse"],
  ["ashby", "Ashby"],
  ["lever", "Lever"],
  ["smartrecruiters", "SmartRecruiters"],
] as const

const IMPACT_STYLE: Record<Impact, string> = {
  High: "bg-destructive/10 text-destructive",
  Medium: "bg-warning/15 text-warning",
  Low: "bg-muted text-muted-foreground",
}

export function VercelJobsPanel() {
  const [jobs, setJobs] = useState<CronJob[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [spread, setSpread] = useState<boolean | null>(null)
  const [atsOff, setAtsOff] = useState<string[] | null>(null)

  const load = useCallback(async () => {
    const res = await fetch("/api/vercel-jobs")
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setError(data.error || "Couldn't load jobs"); return }
    setError(null)
    setSpread(data.spread ?? null)
    setAtsOff(data.atsOff ?? null)
    const order = Object.keys(INFO)
    setJobs((data.jobs as CronJob[]).sort((a, b) => order.indexOf(a.jobname) - order.indexOf(b.jobname)))
  }, [])

  useEffect(() => { load() }, [load])

  const toggle = async (job: CronJob, active: boolean) => {
    if (!active && job.jobname === "dispatch-applications" &&
        !window.confirm("Pause application runs?\n\nNo applications will be submitted until you turn this back on. New ones will wait in the queue as Pending.")) return
    setBusy(job.jobname)
    setJobs((js) => js?.map((j) => (j.jobname === job.jobname ? { ...j, active } : j)) ?? js)
    const res = await fetch("/api/vercel-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobname: job.jobname, active }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) toast.success(`${INFO[job.jobname]?.label ?? job.jobname} ${active ? "turned on" : "paused"}`)
    else toast.error(data.error || "Couldn't change the job")
    setBusy(null)
    load()
  }

  const toggleSpread = async (on: boolean) => {
    setBusy("spread")
    setSpread(on)
    const res = await fetch("/api/vercel-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spread: on }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) toast.success(on ? "Job sync spread over 2 weeks" : "Job sync back to overnight")
    else toast.error(data.error || "Couldn't change the schedule")
    setBusy(null)
    load()
  }

  const toggleAts = async (ats: string, label: string, on: boolean) => {
    setBusy("ats")
    const res = await fetch("/api/vercel-jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ats, on }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) toast.success(`${label} sync ${on ? "turned on" : "turned off"}`)
    else toast.error(data.error || "Couldn't change the job boards")
    await load()
    setBusy(null)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3 text-[13px] text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          These scheduled jobs run on Vercel and are what use <span className="font-medium text-foreground">Fluid Active CPU</span>.
          Pausing one stops Vercel from being called at all, so it uses no CPU while paused. Nothing is deleted: turning a job back on
          picks up where it left off. Changes take effect within a minute.
        </p>
      </div>

      <Panel>
        <PanelHeader title="Vercel background jobs" description="Turn jobs off to save Vercel CPU" icon={Cpu} />
        {error ? (
          <p className="px-5 pb-4 text-[13px] text-destructive">{error}</p>
        ) : !jobs ? (
          <div className="mx-5 mb-4 h-40 shimmer rounded-lg" />
        ) : (
          <div className="divide-y divide-border">
            {jobs.map((j) => {
              const info = INFO[j.jobname]
              if (!info) return null
              return (
                <div key={j.jobname} className="flex flex-col gap-3 px-5 py-4">
                  <div className="flex items-start gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-[14px] font-semibold">{info.label}</p>
                        <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${IMPACT_STYLE[info.impact]}`}>{info.impact} CPU</span>
                        <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${j.active ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}>
                          {j.active ? "On" : "Paused"}
                        </span>
                      </div>
                      <p className="mt-1 text-[13px] text-muted-foreground">{info.what}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {j.jobname === "process-job-sync" && spread ? "Every 10 min, all day" : info.schedule} · {Number(j.runs_24h).toLocaleString()} calls in the last 24h
                        {j.last_run ? ` · last run ${istString(j.last_run, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} IST` : ""}
                      </p>
                    </div>
                    <Switch
                      checked={j.active}
                      disabled={busy === j.jobname}
                      onCheckedChange={(v) => toggle(j, v)}
                      aria-label={`${j.active ? "Pause" : "Turn on"} ${info.label}`}
                    />
                  </div>
                  {j.jobname === "process-job-sync" && spread !== null && (
                    <div className="flex items-start gap-4 rounded-md border border-border px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-medium">Spread over 2 weeks</p>
                        <p className="text-[12px] text-muted-foreground">
                          {spread
                            ? "A few companies every 10 minutes, so each is checked once in 14 days. Lightest on the database; new and closed roles can be up to 2 weeks behind."
                            : "Up to 1,400 companies a night between 00:30 and 06:30 IST."}
                        </p>
                      </div>
                      <Switch checked={spread} disabled={busy === "spread"} onCheckedChange={toggleSpread} aria-label="Spread job sync over 2 weeks" />
                    </div>
                  )}
                  {j.jobname === "process-job-sync" && atsOff !== null && (
                    <div className="rounded-md border border-border px-3 py-2">
                      <p className="text-[13px] font-medium">Job boards to sync</p>
                      <p className="text-[12px] text-muted-foreground">
                        A board that is off isn't checked: its jobs stay listed as they are, with nothing new added or closed.
                      </p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        {ATS_SOURCES.map(([ats, label]) => (
                          <label key={ats} className="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-2 text-[13px]">
                            {label}
                            <Switch checked={!atsOff.includes(ats)} disabled={busy === "ats"} onCheckedChange={(v) => toggleAts(ats, label, v)} aria-label={`Sync ${label} jobs`} />
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="grid gap-2 text-[12px] sm:grid-cols-2">
                    <div className={`rounded-md px-3 py-2 ${j.active ? "bg-success/10 ring-1 ring-success/30" : "bg-muted/50"}`}>
                      <p className="font-medium text-foreground">When on</p>
                      <p className="text-muted-foreground">{info.on}</p>
                    </div>
                    <div className={`rounded-md px-3 py-2 ${!j.active ? "bg-warning/10 ring-1 ring-warning/30" : "bg-muted/50"}`}>
                      <p className="font-medium text-foreground">When off</p>
                      <p className="text-muted-foreground">{info.off}</p>
                    </div>
                  </div>
                  <p className="text-[12px] text-muted-foreground"><span className="font-medium text-foreground">Safe to pause?</span> {info.safeToPause}</p>
                </div>
              )
            })}
          </div>
        )}
      </Panel>
    </div>
  )
}
