"use client"

import { useState, useEffect } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { LiveApplicationQueue, ApplicationStats } from "@/lib/types/live-queue.types"
import { useLogs, LogEntry } from "@/lib/logs-context"
import { RunTimeline } from "@/components/run-timeline"
import { PreflightPanel } from "@/components/preflight-panel"
import { AnswerBankPanel } from "@/components/answer-bank-panel"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  User as UserIcon, Heart, Shield, ExternalLink, FileText,
  Globe, Briefcase, GraduationCap, Award, DollarSign, MapPin, Clock, Terminal, RotateCcw,
  Activity, ShieldCheck, MessagesSquare, Loader, MonitorPlay
} from "lucide-react"

/**
 * Panel tabs. Defaults to Run: when an operator opens an application it is nearly
 * always to find out what the automation did, not to read the candidate's
 * certifications — which is what the old single-scroll layout showed first.
 */
type DetailTab = "run" | "screening" | "answers" | "profile" | "logs"

const ALL_STATUSES = [
  'pending', 'processing', 'completed', 'failed',
  'awaiting_otp', 'awaiting_captcha', 'blocked',
] as const

interface ApplicationDetailsProps {
  application: LiveApplicationQueue
  stats: ApplicationStats
  onStartApplication?: () => void
  isStreaming?: boolean
  recordingUrl?: string | null
  /** False when all 3 concurrent slots are taken — disables Start with a clear reason */
  canStart?: boolean
  /** e.g. "5/5" — shown when Start is locked because every slot is busy. */
  slotsLabel?: string
  onStatusChange?: (id: string, status: LiveApplicationQueue['status']) => void
  onLearningChange?: (id: string, learning: boolean) => void
}

export function ApplicationDetails({ 
  application, 
  stats, 
  onStartApplication,
  isStreaming = false,
  recordingUrl = null,
  canStart = true,
  slotsLabel,
  onStatusChange,
  onLearningChange,
}: ApplicationDetailsProps) {
  const fullName = `${application.first_name} ${application.last_name}`
  const { logs } = useLogs()
  const [dbLogs, setDbLogs] = useState<LogEntry[]>([])
  const [tab, setTab] = useState<DetailTab>("run")
  const [savingStatus, setSavingStatus] = useState(false)
  const [fullProfile, setFullProfile] = useState<(LiveApplicationQueue & {
    user_stats?: ApplicationStats
    resume_download_url?: string | null
  }) | null>(null)
  const [profileLoading, setProfileLoading] = useState(false)
  const [liveViewMsg, setLiveViewMsg] = useState<string | null>(null)
  const [savingLearning, setSavingLearning] = useState(false)

  // The live view link (Kernel's browser_live_view_url) is written to the row
  // when a session starts, often after this panel opened, so read it fresh.
  const openLiveView = async () => {
    setLiveViewMsg(null)
    const win = window.open("", "_blank")
    try {
      let url = application.live_url
      const res = await fetch(`/api/live-queue/${application.id}`, { cache: "no-store" })
      if (res.ok) url = (await res.json())?.live_url || url
      if (url) { if (win) win.location.href = url; else window.open(url, "_blank") }
      else { win?.close(); setLiveViewMsg("No live session yet. It appears once a Kernel browser starts for this application.") }
    } catch {
      win?.close(); setLiveViewMsg("Couldn't load the live view link.")
    }
  }

  const toggleLearning = async () => {
    setSavingLearning(true)
    try {
      const next = !application.learning
      const res = await fetch("/api/live-queue", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: application.id, learning: next }) })
      if (res.ok) onLearningChange?.(application.id, next)
    } finally { setSavingLearning(false) }
  }

  // Drop the cached profile when a different application is opened.
  useEffect(() => { setFullProfile(null) }, [application.id])

  useEffect(() => {
    if (tab !== "profile" || fullProfile) return
    setProfileLoading(true)
    fetch(`/api/live-queue/${application.id}`)
      .then(r => r.json())
      .then(data => { if (data && !data.error) setFullProfile(data) })
      .catch(() => {})
      .finally(() => setProfileLoading(false))
  }, [tab, application.id, fullProfile])

  const app = (tab === "profile" && fullProfile) ? fullProfile : application
  // Stats in the Profile tab are this candidate's, not the whole queue's.
  const profileStats = fullProfile?.user_stats ?? null
  const resumeHref = fullProfile?.resume_download_url ?? null
  
  // Fetch logs from database: the full log once, then only new lines, and only
  // while the run is still going. Re-reading 1000 rows every 3s for a finished
  // run was pure egress.
  const isLiveRun = ['processing', 'awaiting_otp', 'awaiting_captcha', 'pending'].includes(application.status)
  useEffect(() => {
    let cancelled = false
    let lastTs: string | null = null
    const fetchLogs = async () => {
      if (document.hidden) return
      try {
        const url = `/api/logs?applicationId=${application.id}` + (lastTs ? `&after=${encodeURIComponent(lastTs)}` : '')
        const response = await fetch(url)
        const data = await response.json()
        if (cancelled || !Array.isArray(data.logs)) return
        if (data.logs.length > 0) lastTs = data.logs[data.logs.length - 1].timestamp ?? lastTs
        if (!url.includes('&after=')) setDbLogs(data.logs)
        else if (data.logs.length > 0) setDbLogs((prev: any[]) => [...prev, ...data.logs])
      } catch (err) {
        console.error('Failed to fetch logs:', err)
      }
    }

    fetchLogs()
    if (!isLiveRun) return () => { cancelled = true }
    const interval = setInterval(fetchLogs, 4000)
    return () => { cancelled = true; clearInterval(interval) }
  }, [application.id, isLiveRun])
  
  // Combine context logs (real-time) with database logs
  const contextLogs = logs.filter(log => log.applicationId === application.id)
  const allLogs = [...contextLogs, ...dbLogs]
  const uniqueLogs = Array.from(new Map(allLogs.map(log => [log.id, log])).values())
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
  


  return (
    <div className="flex min-w-0 w-full max-w-full flex-col">
      {/* Header */}
      <div className="px-4 sm:px-6 pt-4 sm:pt-6 pb-4 border-b border-border">
        <div className="flex flex-col gap-2 mb-3">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-base sm:text-lg font-semibold">Application Details</h2>
            <div className="flex items-center gap-1.5">
            {savingStatus && <Loader className="h-3 w-3 animate-spin text-muted-foreground" />}
            <Select
              value={application.status}
              onValueChange={async (val) => {
                const newStatus = val as LiveApplicationQueue['status']
                setSavingStatus(true)
                try {
                  await fetch('/api/live-queue', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id: application.id, status: newStatus }),
                  })
                  onStatusChange?.(application.id, newStatus)
                } finally {
                  setSavingStatus(false)
                }
              }}
            >
              <SelectTrigger className="h-7 text-xs w-32 sm:w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ALL_STATUSES.map(s => (
                  <SelectItem key={s} value={s} className="text-xs">{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          </div>
          <Badge variant="outline" className="font-mono text-[10px] w-fit truncate max-w-full">{application.id}</Badge>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <Button
            size="sm"
            className="text-xs gap-1.5"
            onClick={onStartApplication}
            disabled={isStreaming || !canStart}
            title={!canStart ? 'Every browser slot is in use. Wait for one to finish.' : undefined}
          >
            {isStreaming ? 'Running…' : !canStart ? (slotsLabel ? `Slots full (${slotsLabel})` : 'Slots full') : 'Start Application'}
          </Button>
          <Button size="sm" variant="outline" className="text-xs gap-1.5" onClick={openLiveView}>
            <MonitorPlay className="h-3 w-3" /> Open live view
          </Button>
          <Button size="sm" variant={application.learning ? "secondary" : "outline"} className="text-xs gap-1.5" disabled={savingLearning} onClick={toggleLearning}>
            {savingLearning ? <Loader className="h-3 w-3 animate-spin" /> : <GraduationCap className="h-3 w-3" />}
            {application.learning ? "In Learning · remove" : "Add to Learning"}
          </Button>
          {application.attempt_count > 0 && (
            <Badge variant="outline" className="text-[10px] gap-1">
              <RotateCcw className="h-2.5 w-2.5" />
              Attempt {application.attempt_count}/{application.max_attempts || 2}
            </Badge>
          )}
        </div>

        {liveViewMsg && <p className="mt-2 text-[11px] text-muted-foreground">{liveViewMsg}</p>}

        {/* Tabs — Run first, because that's what the panel is usually opened for. */}
        <div className="flex items-center gap-1 mt-4 -mb-4 -mx-4 px-4 sm:mx-0 sm:px-0 border-b border-transparent overflow-x-auto" role="tablist">
          {([
            { id: "run" as const, label: "Run", icon: Activity },
            { id: "screening" as const, label: "Screening", icon: ShieldCheck },
            { id: "answers" as const, label: "Answers", icon: MessagesSquare },
            { id: "profile" as const, label: "Profile", icon: UserIcon },
            { id: "logs" as const, label: "Logs", icon: Terminal },
          ]).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`flex shrink-0 items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${
                tab === id
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3 w-3" />
              {label}
              {id === "logs" && uniqueLogs.length > 0 && (
                <span className="text-[10px] text-muted-foreground tabular-nums">
                  {uniqueLogs.length}
                </span>
              )}
              {/* A blocked application is the one case where Screening, not Run,
                  holds the answer — mark the tab so it isn't missed. */}
              {id === "screening" && application.knockout_blocked && (
                <span className="h-1.5 w-1.5 rounded-full bg-destructive" aria-label="blocked" />
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Job link — context for every tab, so it sits outside the panels. */}
      <div className="px-4 sm:px-6 py-4 border-b border-border">
        <div className="rounded-lg bg-primary/10 p-4">
          <h4 className="text-xs font-semibold text-primary mb-2">Job Application Link</h4>
          <div className="flex flex-col gap-3">
            <p className="text-sm font-semibold break-words">{application.job_title} at {application.company_name}</p>
            <div className="flex flex-wrap items-center gap-2">
              <a href={application.job_url} target="_blank" rel="noopener noreferrer">
                <Button size="sm" variant="outline" className="text-xs gap-1.5">
                  <ExternalLink className="h-3 w-3" /> Application Portal
                </Button>
              </a>
              <a href={application.job_url} target="_blank" rel="noopener noreferrer">
                <Button size="sm" variant="outline" className="text-xs gap-1.5">
                  <Globe className="h-3 w-3" /> Job Listing
                </Button>
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* ── Run tab ── */}
      {tab === "run" && (
        <div className="px-4 sm:px-6 py-4 sm:py-5">
          <RunTimeline
            timeline={application.run_timeline}
            confirmationId={application.confirmation_id}
            confirmationLabel={application.confirmation_label}
          />
        </div>
      )}

      {/* Task Recording Viewer */}
      {tab === "run" && (recordingUrl || application.recording_url) && (
        <div className="px-6 py-5 border-b border-border">
          <div className="rounded-lg bg-green-500/10 p-4">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-xs font-semibold text-green-600">Task Recording</h4>
              <Badge variant="outline" className="text-[10px]">● SAVED</Badge>
            </div>
            <p className="text-xs text-muted-foreground mb-2">Recording URL: {recordingUrl || application.recording_url}</p>
            <div className="relative w-full bg-black rounded-lg" style={{ paddingBottom: '56.25%' }}>
              <iframe
                src={recordingUrl || application.recording_url || ""}
                className="absolute top-0 left-0 w-full h-full rounded-lg"
                allow="clipboard-read; clipboard-write; autoplay"
                title="Task Recording"
              />
            </div>
            <p className="text-xs text-muted-foreground mt-2">Playback of the completed task</p>
          </div>
        </div>
      )}
      
      {/* Processing indicator */}
      {tab === "run" && isStreaming && !recordingUrl && !application.recording_url && (
        <div className="px-6 py-5 border-b border-border">
          <div className="rounded-lg bg-yellow-500/10 p-4">
            <p className="text-xs text-yellow-600">Task is running... Recording will be available once the task completes. Check logs below for progress.</p>
          </div>
        </div>
      )}

      {/* Retry Info */}
      {tab === "run" && application.attempt_count > 0 && application.last_error && (
        <div className="px-6 py-4 border-b border-border">
          <div className={`rounded-lg border p-4 ${
            application.status === 'failed' 
              ? 'border-destructive/30 bg-destructive/5' 
              : 'border-orange-500/30 bg-orange-500/5'
          }`}>
            <div className="flex items-center justify-between mb-2">
              <h4 className={`text-xs font-semibold flex items-center gap-1.5 ${
                application.status === 'failed' ? 'text-destructive' : 'text-orange-600'
              }`}>
                <RotateCcw className="h-3 w-3" />
                {application.status === 'failed' 
                  ? `Failed after ${application.attempt_count} attempt${application.attempt_count > 1 ? 's' : ''}` 
                  : `Attempt ${application.attempt_count} failed — retrying`
                }
              </h4>
              <Badge variant="outline" className="text-[10px]">
                {application.attempt_count}/{application.max_attempts || 2} attempts used
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">{application.last_error}</p>
          </div>
        </div>
      )}

      {/* ── Screening tab ── */}
      {tab === "screening" && (
        <div className="px-4 sm:px-6 py-4 sm:py-5">
          <PreflightPanel
            checks={application.knockout_checks}
            blocked={application.knockout_blocked}
            blockReason={application.knockout_reason || application.last_error}
            coveragePercent={application.coverage_percent}
            blockingMissing={application.coverage_blocking_missing}
            portalName={application.portal_name}
            portalConfidence={application.portal_confidence}
            screenedAt={application.screened_at}
          />
        </div>
      )}

      {/* ── Answers tab ── */}
      {tab === "answers" && (
        <div className="px-4 sm:px-6 py-4 sm:py-5">
          <AnswerBankPanel
            userId={application.user_id}
            unanswered={application.unanswered_questions}
            needsHuman={application.questions_needing_human}
            coveragePercent={application.answer_coverage_percent}
            llmAnsweredCount={application.llm_answered_count}
          />
        </div>
      )}

      {/* ── Logs tab ── */}
      {tab === "logs" && (
        <div className="px-4 sm:px-6 py-4 sm:py-5">
          {uniqueLogs.length > 0 ? (
            <div className="rounded-lg border border-border bg-background p-4">
              <h4 className="text-xs font-semibold mb-3 flex items-center gap-2">
                <Terminal className="h-3 w-3" /> Application Logs
              </h4>
              {/* Taller than the old inline box — this tab is now the only thing on screen. */}
              <div className="space-y-2 max-h-[32rem] overflow-y-auto overflow-x-hidden">
                {uniqueLogs.map((log) => (
                  <div key={log.id} className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1 text-xs font-mono">
                    <span className="text-muted-foreground shrink-0">{log.timestamp}</span>
                    <Badge variant={log.level === "error" ? "destructive" : log.level === "warn" ? "secondary" : "outline"} className="text-[9px] h-4 shrink-0">
                      {log.level}
                    </Badge>
                    <span className="min-w-0 basis-full sm:basis-0 sm:flex-1 text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">{log.message}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-lg bg-muted/60 p-6 text-center">
              <p className="text-xs text-muted-foreground">No logs recorded for this application yet.</p>
            </div>
          )}
        </div>
      )}

      {/* ── Profile tab ── */}
      <div className={`px-4 sm:px-6 py-4 sm:py-5 flex-col gap-5 ${tab === "profile" ? "flex" : "hidden"}`}>
        {profileLoading ? (
          <div className="flex items-center justify-center h-48">
            <div className="h-5 w-5 rounded-full border-2 border-primary border-t-transparent animate-spin" />
          </div>
        ) : (
        <>
        {/* User Header */}
        <div className="rounded-lg border border-border p-5 bg-foreground/5">
          <div className="text-center mb-4 pb-3 border-b border-border">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-xl font-semibold text-primary mx-auto mb-2">
              {application.first_name?.[0]}{application.last_name?.[0]}
            </div>
            <h3 className="text-lg font-semibold">{fullName}</h3>
            <p className="text-sm text-muted-foreground">{app.headline}</p>
            <p className="text-xs text-muted-foreground mt-1">
              {[app.phone, app.location].filter(Boolean).join(' | ')}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 mt-2 break-all">
              {app.linkedin_url && (
                <a href={app.linkedin_url} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">
                  {app.linkedin_url}
                </a>
              )}
              {app.github_url && (
                <a href={app.github_url} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">
                  {app.github_url}
                </a>
              )}
            </div>
          </div>

          {/* Professional Summary */}
          <div className="mb-4">
            <h4 className="text-xs font-semibold mb-1.5">Professional Summary</h4>
            <p className="text-xs text-muted-foreground leading-relaxed">{app.bio}</p>
          </div>

          <Separator className="my-3" />

          {/* Personal Information */}
          <div className="mb-4">
            <h4 className="text-xs font-semibold mb-2">Personal Information</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-2 gap-y-1.5 text-sm">
              <span className="text-muted-foreground flex items-center gap-1"><UserIcon className="h-3 w-3" /> Gender</span>
              <span className="font-medium sm:col-span-2">{app.gender || 'Not specified'}</span>
              <span className="text-muted-foreground flex items-center gap-1"><Heart className="h-3 w-3" /> Ethnicity</span>
              <span className="font-medium sm:col-span-2">{app.ethnicity}</span>
              <span className="text-muted-foreground flex items-center gap-1"><Shield className="h-3 w-3" /> Disability</span>
              <span className="font-medium sm:col-span-2">{app.disability_status}</span>
              <span className="text-muted-foreground flex items-center gap-1"><Shield className="h-3 w-3" /> Veteran Status</span>
              <span className="font-medium sm:col-span-2">{app.veteran_status}</span>
              {app.work_authorization_status && (
                <>
                  <span className="text-muted-foreground flex items-center gap-1"><FileText className="h-3 w-3" /> Work Authorization</span>
                  <span className="font-medium sm:col-span-2">{app.work_authorization_status}</span>
                </>
              )}
            </div>
          </div>

          <Separator className="my-3" />

          {/* Work Experience */}
          <div className="mb-4">
            <h4 className="text-xs font-semibold mb-2">Work Experience</h4>
            {(app.experience ?? []).map((exp) => (
              <div key={exp.id} className="mb-3">
                <div className="flex flex-wrap justify-between gap-x-2">
                  <span className="text-xs font-semibold min-w-0">{exp.title} - {exp.company}</span>
                  <span className="text-[10px] text-muted-foreground">
                    {exp.startDate} - {exp.isCurrent ? 'Present' : exp.endDate}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">{exp.description}</p>
                <p className="text-[10px] text-muted-foreground mt-1">
                  {exp.jobLocation} • {exp.employmentType} • {exp.workMode}
                </p>
                {exp.skills?.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {exp.skills.map((skill) => (
                      <Badge key={skill} variant="secondary" className="text-[9px] h-4">{skill}</Badge>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <Separator className="my-3" />

          {/* Education */}
          <div className="mb-4">
            <h4 className="text-xs font-semibold mb-2">Education</h4>
            {(app.education ?? []).map((edu) => (
              <div key={edu.id} className="mb-2">
                <div className="flex justify-between">
                  <span className="text-xs font-semibold">{edu.degree} in {edu.field} - {edu.institution}</span>
                  <span className="text-[10px] text-muted-foreground">{edu.startDate} - {edu.endDate}</span>
                </div>
              </div>
            ))}
          </div>

          <Separator className="my-3" />

          {/* Certifications */}
          {(app.certifications ?? []).length > 0 && (
            <>
              <div className="mb-4">
                <h4 className="text-xs font-semibold mb-2">Certifications</h4>
                {(app.certifications ?? []).map((cert) => (
                  <div key={cert.id} className="mb-3 rounded-lg bg-accent/30 p-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <span className="text-xs font-semibold">{cert.name}</span>
                        <p className="text-[10px] text-muted-foreground mt-0.5">{cert.issuingOrganization}</p>
                      </div>
                      {cert.credentialUrl && (
                        <a href={cert.credentialUrl} target="_blank" rel="noopener noreferrer">
                          <Button size="sm" variant="ghost" className="h-6 text-[10px]">
                            <ExternalLink className="h-3 w-3" />
                          </Button>
                        </a>
                      )}
                    </div>
                    {cert.skills?.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {(cert.skills ?? []).map((skill) => (
                          <Badge key={skill} variant="outline" className="text-[9px] h-4">{skill}</Badge>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <Separator className="my-3" />
            </>
          )}

          {/* Achievements */}
          {(app.achievements ?? []).length > 0 && (
            <>
              <div className="mb-4">
                <h4 className="text-xs font-semibold mb-2">Achievements</h4>
                {(app.achievements ?? []).map((ach) => (
                  <div key={ach.id} className="mb-3 rounded-lg bg-accent/30 p-3">
                    <div className="flex items-start justify-between">
                      <span className="text-xs font-semibold">{ach.title}</span>
                      <span className="text-[10px] text-muted-foreground">{ach.date}</span>
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-0.5">{ach.issuer}</p>
                    <p className="text-[11px] text-muted-foreground mt-1">{ach.description}</p>
                  </div>
                ))}
              </div>
              <Separator className="my-3" />
            </>
          )}

          {/* Job Preferences */}
          <div className="mb-4">
            <h4 className="text-xs font-semibold mb-2">Job Preferences</h4>
            <div className="space-y-2">
              <div>
                <span className="text-[10px] text-muted-foreground">Job Types:</span>
                <div className="flex flex-wrap gap-1 mt-1">
                  {(app.job_preferences ?? []).map((pref) => (
                    <Badge key={pref} variant="secondary" className="text-[9px] h-4">{pref}</Badge>
                  ))}
                </div>
              </div>
              <div>
                <span className="text-[10px] text-muted-foreground">Work Mode:</span>
                <div className="flex flex-wrap gap-1 mt-1">
                  {(app.work_mode_preferences ?? []).map((mode) => (
                    <Badge key={mode} variant="secondary" className="text-[9px] h-4">{mode}</Badge>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <Separator className="my-3" />

          {/* Salary Expectations */}
          <div className="mb-4">
            <h4 className="text-xs font-semibold mb-2">Salary Expectations</h4>
            <div className="flex items-center gap-2">
              <DollarSign className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm font-medium">
                {app.salary_currency} {app.salary_min ? `${app.salary_min.toLocaleString()} - ` : ''}
                {app.salary_max?.toLocaleString() ?? 'N/A'}
              </span>
            </div>
          </div>

          <Separator className="my-3" />

          {/* Skills */}
          <div className="mb-4">
            <h4 className="text-xs font-semibold mb-2">Skills</h4>
            <div className="flex flex-wrap gap-1.5">
              {((app.top_skills?.length > 0 ? app.top_skills : app.skills) ?? []).map((skill) => (
                <Badge key={skill} variant="secondary" className="text-[10px] bg-accent text-accent-foreground">{skill}</Badge>
              ))}
            </div>
          </div>

          <Separator className="my-3" />

          {/* Candidate's application stats */}
          <h4 className="text-xs font-semibold mb-2">This Candidate&apos;s Applications</h4>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
            {[
              { label: "Total Apps", value: profileStats?.totalApps ?? "—" },
              { label: "Successful", value: profileStats?.successful ?? "—" },
              { label: "Failed", value: profileStats?.failed ?? "—" },
              { label: "In Progress", value: profileStats?.inProgress ?? "—" },
            ].map((s) => (
              <div key={s.label} className="rounded-lg bg-accent/50 p-3 text-center">
                <p className="text-lg font-semibold">{s.value}</p>
                <p className="text-[10px] text-muted-foreground">{s.label}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Resume Download */}
        <div className="rounded-lg border border-border p-5 bg-foreground/5">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold flex items-center gap-2">
              <FileText className="h-4 w-4 text-primary" /> Resume
            </h4>
            {resumeHref ? (
              <a href={resumeHref} target="_blank" rel="noopener noreferrer">
                <Button variant="outline" size="sm" className="text-xs gap-1.5 h-7">
                  <FileText className="h-3 w-3" /> Download PDF
                </Button>
              </a>
            ) : (
              <Button variant="outline" size="sm" className="text-xs gap-1.5 h-7" disabled>
                <FileText className="h-3 w-3" /> No resume
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-2 break-all">
            {resumeHref ? (app.resume_url?.split('/').pop() || 'Resume on file') : 'No resume found for this candidate'}
          </p>
        </div>

        {/* Cover Letter */}
        {app.cover_letter && (
          <div className="rounded-lg border border-border p-5">
            <h4 className="text-sm font-semibold mb-3 flex items-center gap-2">
              <FileText className="h-4 w-4 text-primary" /> Cover Letter
            </h4>
            <div className="rounded-lg bg-accent/30 p-4">
              {app.cover_letter.split('\n').map((line, i) => (
                <p key={i} className={`text-sm leading-relaxed text-muted-foreground ${line === '' ? 'h-3' : ''}`}>
                  {line}
                </p>
              ))}
            </div>
          </div>
        )}
        </>
        )}
      </div>
    </div>
  )
}
