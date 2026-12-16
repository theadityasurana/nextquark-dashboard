"use client"

import { istString, istTimeString } from "@/lib/ist"
import { useState, useEffect, useRef, useCallback } from "react"
import { GroupBadge, PlatformBadge, useExperimentGroups, usePlatforms } from "@/components/iris-user-tools"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Switch } from "@/components/ui/switch"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Checkbox } from "@/components/ui/checkbox"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { StatusBadge } from "@/components/status-badge"
import { ApplicationDetails } from "@/components/application-details"
import { LiveApplicationQueue, ApplicationStats } from "@/lib/types/live-queue.types"
// ApplicationStats is used by ApplicationDetails prop type
import { useLogs } from "@/lib/logs-context"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { stepLabel } from "@/lib/run-timeline"
import { runCost, runSeconds, formatCost, KERNEL_RATES } from "@/lib/run-cost"
import { useUIPreferences } from "@/hooks/use-ui-preferences"
import { QUEUE_ATS } from "@/lib/queue-ats"
import { PortalHealthStrip } from "@/components/portal-health-strip"
import { PerformanceDialog } from "@/components/performance-dialog"
import { PageHeader, Panel, PanelHeader, MiniStat, Toolbar, SearchField, TableHead, EmptyState, Pagination, Avatar, TableSkeleton } from "@/components/ui/dashboard"
import useSWR from "swr"

type QueueResponse = {
  rows: LiveApplicationQueue[]
  total: number
  counts: Record<string, number>
  freePending: number
  eligiblePending: number
}
const queueFetcher = async (url: string) => {
  const res = await fetch(url)
  const body = await res.json()
  if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`)
  return body
}
import {
  Search, Eye, Trash2, Loader, KeyRound, ShieldAlert, ExternalLink,
  Receipt, XCircle, CircleSlash, TriangleAlert, Info, Crown, Play,
  BarChart3, Timer, RotateCcw, PauseCircle, PlayCircle,
  GraduationCap,
  ChevronDown,
} from "lucide-react"

const ATS_PATTERNS: { name: string; pattern: RegExp }[] = [
  { name: "Lever",           pattern: /lever\.co/ },
  { name: "Greenhouse",      pattern: /greenhouse\.io/ },
  { name: "Ashby",           pattern: /ashbyhq\.com/ },
  { name: "Workday",         pattern: /myworkdayjobs\.com|workday\.com/ },
  { name: "SmartRecruiters", pattern: /smartrecruiters\.com/ },
  { name: "BambooHR",        pattern: /bamboohr\.com/ },
  { name: "Jobvite",         pattern: /jobvite\.com/ },
  { name: "iCIMS",           pattern: /icims\.com/ },
  { name: "LinkedIn",        pattern: /linkedin\.com\/jobs/ },
]

function detectAts(url: string): string | null {
  if (!url) return null
  return ATS_PATTERNS.find(p => p.pattern.test(url))?.name ?? null
}

// Small inline tooltip helper so every control gets an (i) icon
function InfoTip({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Info className="h-3 w-3 text-muted-foreground cursor-help shrink-0" />
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-[220px] text-xs">
        {text}
      </TooltipContent>
    </Tooltip>
  )
}

// Kept in memory only, for the moment between leaving this tab and coming back.

interface KernelCredits {
  available: boolean
  reason?: string
  remainingUsd?: number | null
  allowanceUsd?: number | null
  grossSpendUsd?: number | null
  netSpendUsd?: number | null
}

const usd = (v: number | null | undefined) =>
  v == null ? "—" : `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Kernel credit left on the key in use (Kernel caches it for 5 min). Sits at the top so a dry key is the first thing seen. */
function KernelCreditsStat() {
  const { data, error } = useSWR<KernelCredits & { keyHint?: string }>("/api/kernel-credits", queueFetcher, { refreshInterval: 5 * 60_000, revalidateOnFocus: false })
  const out = data?.available && data.remainingUsd != null && data.remainingUsd <= 0
  const low = data?.available && data.remainingUsd != null && data.allowanceUsd ? data.remainingUsd / data.allowanceUsd < 0.1 : false
  const body = error ? "Couldn't reach Kernel"
    : !data ? "Loading…"
    : !data.available ? (data.reason ?? "Unavailable")
    : null
  return (
    <div className={`panel flex flex-wrap items-center gap-x-8 gap-y-2 px-5 py-3.5 ${out ? "ring-2 ring-destructive" : ""}`}>
      <div className="flex flex-col gap-1">
        <span className="text-[13px] font-semibold text-muted-foreground">Kernel credits left</span>
        {body ? (
          <span className="text-sm text-muted-foreground">{body}</span>
        ) : (
          <span className={`num text-[26px] font-bold leading-none tracking-[-0.03em] ${out || low ? "text-destructive" : "text-foreground"}`}>
            {usd(data!.remainingUsd)}
            {data!.allowanceUsd != null && <span className="ml-2 text-xs font-normal tracking-normal text-muted-foreground">of {usd(data!.allowanceUsd)}</span>}
          </span>
        )}
      </div>
      {data?.available && (
        <>
          <div className="flex flex-col gap-1">
            <span className="text-[13px] font-semibold text-muted-foreground">Spent this month</span>
            <span className="num text-lg font-semibold leading-none">{usd(data.grossSpendUsd)}</span>
          </div>
          {data.keyHint && (
            <div className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-muted-foreground">Key in use</span>
              <span className="font-mono text-sm leading-none">{data.keyHint}</span>
            </div>
          )}
        </>
      )}
      {(out || low) && (
        <a href="/settings" className="ml-auto text-xs font-medium text-destructive hover:underline">
          {out ? "Out of credit — runs fall through to the next key. Add one in Settings →" : "Running low — add another key in Settings →"}
        </a>
      )}
    </div>
  )
}

export function QueueScreen() {
  const [selectedApp, setSelectedApp] = useState<LiveApplicationQueue | null>(null)
  const [searchQuery, setSearchQuery] = useState("")
  const [atsFilter, setAtsFilter] = useState("")
  const [activeTab, setActiveTab] = useState("all")
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [confirmDeleteAllPending, setConfirmDeleteAllPending] = useState(false)
  // Per-application streaming state — replaces the single isStreaming boolean
  // that was disabling Start for every app whenever any one was running.
  const [streamingApps, setStreamingApps] = useState<Set<string>>(new Set())
  // Active runs tray — minimizable floating cards at the bottom
  const [activeTray, setActiveTray] = useState<Array<{ app: LiveApplicationQueue; minimized: boolean }>>([])
  const { prefs, setPrefs, loaded: prefsLoaded } = useUIPreferences()
  const autoStart = prefs.autoStart
  const premiumOnly = prefs.premiumOnly
  const maxConcurrent = prefs.maxConcurrent ?? 5
  const setAutoStart = (val: boolean) => setPrefs({ autoStart: val })
  // Which ATSs auto start: null = all. Hosts are derived here so the SQL
  // (claim_applications) can match job URLs without knowing the ATS list.
  const autoStartAts: string[] | null = Array.isArray(prefs.autoStartAts) ? prefs.autoStartAts : null
  const setAutoStartAts = (ids: string[] | null) => {
    const allIds = [...QUEUE_ATS.map(a => a.id), "other"]
    const list = ids && allIds.every(id => ids.includes(id)) ? null : ids
    setPrefs({
      autoStartAts: list,
      autoStartHosts: list ? QUEUE_ATS.filter(a => list.includes(a.id)).flatMap(a => a.hosts) : [],
      autoStartOther: list ? list.includes("other") : true,
      autoStartAllHosts: QUEUE_ATS.flatMap(a => a.hosts),
    })
  }
  const autoStartAtsLabel = autoStartAts === null ? "All ATS"
    : autoStartAts.length === 0 ? "No ATS (nothing auto-starts)"
    : autoStartAts.map(id => QUEUE_ATS.find(a => a.id === id)?.label ?? (id === "other" ? "Other" : id)).join(", ")
  const setPremiumOnly = (val: boolean) => setPrefs({ premiumOnly: val })
  const autoCompleteFree = prefs.autoCompleteFree
  const setAutoCompleteFree = (val: boolean) => setPrefs({ autoCompleteFree: val })
  const retriesEnabled = prefs.retriesEnabled ?? true
  const maxAttempts = prefs.maxAttempts ?? 3
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({})
  const [savingOtp, setSavingOtp] = useState<Record<string, boolean>>({})
  const [resolvingCaptcha, setResolvingCaptcha] = useState<Record<string, boolean>>({})
  const [realtimeConnected, setRealtimeConnected] = useState(true)
  const [queuePage, setQueuePage] = useState(1)
  const [performanceOpen, setPerformanceOpen] = useState(false)
  const [selectedCandidateFilter, setSelectedCandidateFilter] = useState<string>("")

  const QUEUE_PER_PAGE = 25

  // AbortControllers keyed by app id — cancelled when an app is deleted mid-run
  const abortControllersRef = useRef<Record<string, AbortController>>({})

  const { addLog } = useLogs()

  // ─── OTP / CAPTCHA handlers ───────────────────────────────────────────────

  const handleSaveOtp = async (appId: string, otp: string) => {
    setSavingOtp(prev => ({ ...prev, [appId]: true }))
    try {
      await fetch('/api/live-queue', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: appId, verification_otp: otp }),
      })
      addLog({ id: `log-${Date.now()}-${Math.random()}`, timestamp: istTimeString(new Date()), level: "info", agentId: appId, message: `OTP saved. Backend will pick it up and resume automation automatically.`, applicationId: appId })
      setOtpInputs(prev => { const n = { ...prev }; delete n[appId]; return n })
    } catch (error) {
      addLog({ id: `log-${Date.now()}-${Math.random()}`, timestamp: istTimeString(new Date()), level: "error", agentId: appId, message: `Failed to save OTP: ${error instanceof Error ? error.message : 'Unknown error'}`, applicationId: appId })
    } finally {
      setSavingOtp(prev => ({ ...prev, [appId]: false }))
    }
  }

  const handleResolveCaptcha = async (appId: string) => {
    setResolvingCaptcha(prev => ({ ...prev, [appId]: true }))
    try {
      await fetch('/api/live-queue', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: appId, status: 'processing' }),
      })
      setApplications(prev => prev.map(a => a.id === appId ? { ...a, status: 'processing' as const } : a))
      addLog({ id: `log-${Date.now()}-${Math.random()}`, timestamp: istTimeString(new Date()), level: "info", agentId: appId, message: `CAPTCHA marked as solved. A live run resumes; a finished one goes back to the queue.`, applicationId: appId })
    } catch (error) {
      addLog({ id: `log-${Date.now()}-${Math.random()}`, timestamp: istTimeString(new Date()), level: "error", agentId: appId, message: `Failed to mark CAPTCHA as solved: ${error instanceof Error ? error.message : 'Unknown error'}`, applicationId: appId })
    } finally {
      setResolvingCaptcha(prev => ({ ...prev, [appId]: false }))
    }
  }

  // ─── Manual start ─────────────────────────────────────────────────────────
  // Automatic dispatch lives in the server-side worker, so it does not depend on
  // this page being open. This only streams progress for a run started by hand.

  const startApplication = useCallback(async (app: LiveApplicationQueue) => {
    setActiveTray(prev => prev.some(t => t.app.id === app.id) ? prev : [...prev, { app, minimized: false }])
    setStreamingApps(prev => { const n = new Set(prev); n.add(app.id); return n })
    addLog({ id: `log-${Date.now()}-${Math.random()}`, timestamp: istTimeString(new Date()), level: "info", agentId: app.id, message: `Starting task for ${app.first_name} ${app.last_name} - ${app.job_title} at ${app.company_name}`, applicationId: app.id })

    const abortController = new AbortController()
    abortControllersRef.current[app.id] = abortController

    try {
      const response = await fetch("/api/auto-apply-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ applicationId: app.id, stream: true }),
        signal: abortController.signal,
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        throw new Error(body?.error || `Server error: ${response.status}`)
      }

      const reader = response.body?.getReader()
      const decoder = new TextDecoder()
      if (!reader) throw new Error('No response stream')

      // The row's status arrives through realtime; only the log lines come from here.
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        for (const line of decoder.decode(value).split("\n")) {
          if (!line.startsWith("data: ")) continue
          try {
            const data = JSON.parse(line.slice(6))
            if (data.log) addLog({ id: `log-${Date.now()}-${Math.random()}`, timestamp: istTimeString(new Date()), level: data.status === "error" ? "error" : "info", agentId: app.id, message: data.log, applicationId: app.id })
            if (data.outcome) {
              addLog({ id: `log-${Date.now()}-${Math.random()}`, timestamp: istTimeString(new Date()), level: data.outcome === "completed" ? "info" : "warn", agentId: app.id, message: `Finished: ${data.outcome}${data.error ? ` (${data.error})` : ""}`, applicationId: app.id })
              setActiveTray(prev => prev.map(t => t.app.id === app.id ? { ...t, app: { ...t.app, status: data.outcome === "completed" ? 'completed' as const : 'failed' as const } } : t))
            }
          } catch { /* partial chunk */ }
        }
      }
    } catch (error) {
      addLog({ id: `log-${Date.now()}-${Math.random()}`, timestamp: istTimeString(new Date()), level: "error", agentId: app.id, message: `Task error: ${error instanceof Error ? error.message : 'Unknown error'}`, applicationId: app.id })
    } finally {
      delete abortControllersRef.current[app.id]
      setStreamingApps(prev => { const n = new Set(prev); n.delete(app.id); return n })
    }
  }, [addLog])

  // ─── Data loading ─────────────────────────────────────────────────────────
  // One page, filtered and counted in Postgres. Realtime only tells us that
  // something changed; we then refetch this page (coalesced), never the table.

  const [debouncedSearch, setDebouncedSearch] = useState("")
  useEffect(() => { const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300); return () => clearTimeout(t) }, [searchQuery])
  const queueKey = `/api/live-queue?page=${queuePage}&limit=${QUEUE_PER_PAGE}&tab=${activeTab}` +
    (debouncedSearch ? `&q=${encodeURIComponent(debouncedSearch)}` : "") +
    (selectedCandidateFilter ? `&user=${selectedCandidateFilter}` : "") +
    (atsFilter ? `&ats=${atsFilter}` : "") +
    (premiumOnly ? "&premiumOnly=1" : "")
  const { data: queueResp, isLoading: queueLoading, isValidating: queueValidating, mutate: mutateQueue } = useSWR<QueueResponse>(queueKey, queueFetcher, {
    keepPreviousData: true,
    revalidateOnFocus: false,
  })
  const { data: candidates = [], mutate: mutateCandidates } = useSWR<{ user_id: string; name: string; pending: number }[]>(
    "/api/live-queue?candidates=1", queueFetcher, { revalidateOnFocus: false })
  const applications: LiveApplicationQueue[] = queueResp?.rows ?? []
  const counts = queueResp?.counts ?? {}
  const refreshQueue = useCallback(() => { void mutateQueue(); void mutateCandidates() }, [mutateQueue, mutateCandidates])
  const setApplications = (fn: (prev: LiveApplicationQueue[]) => LiveApplicationQueue[]) => {
    void mutateQueue(prev => prev ? { ...prev, rows: fn(prev.rows) } : prev, { revalidate: false })
  }

  useEffect(() => {
    const { createClient } = require('@/lib/supabase/client')
    const supabase = createClient()
    let timer: ReturnType<typeof setTimeout> | null = null
    const schedule = () => {
      if (timer) return
      timer = setTimeout(() => { timer = null; if (!document.hidden) refreshQueue() }, 1_500)
    }

    const channel = supabase
      .channel('live-queue-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_application_queue' }, schedule)
      .subscribe((status: string) => {
        setRealtimeConnected(status === 'SUBSCRIBED')
        if (status === 'SUBSCRIBED') schedule()
      })

    // Safety net for dropped events: one page, only while the tab is visible.
    const resync = setInterval(() => { if (!document.hidden) refreshQueue() }, 60_000)

    return () => {
      if (timer) clearTimeout(timer)
      supabase.removeChannel(channel)
      clearInterval(resync)
    }
  }, [refreshQueue])

  const handleDeleteAllPending = async () => {
    try {
      await fetch('/api/live-queue', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deleteAllPending: true }) })
      setConfirmDeleteAllPending(false)
      refreshQueue()
    } catch (err) { console.error('Failed to delete all pending:', err) }
  }

  const [holdingPremiumPending, setHoldingPremiumPending] = useState(false)
  const handleHoldAllPremiumPending = async () => {
    setHoldingPremiumPending(true)
    try {
      await fetch('/api/live-queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ holdAllPremiumPending: true }) })
      refreshQueue()
    } catch (err) { console.error('Failed to hold premium pending:', err) }
    finally { setHoldingPremiumPending(false) }
  }

  const [confirmKillKernel, setConfirmKillKernel] = useState(false)
  const [killingKernel, setKillingKernel] = useState(false)
  const [killKernelResult, setKillKernelResult] = useState<string | null>(null)
  const handleKillKernelSessions = async () => {
    setKillingKernel(true)
    setKillKernelResult(null)
    try {
      const res = await fetch('/api/live-queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ killKernelSessions: true }) })
      const data = await res.json()
      if (!res.ok) setKillKernelResult(`Failed: ${data.error || res.status}`)
      else setKillKernelResult(data.found === 0 ? 'No active Kernel sessions' : `Killed ${data.killed} of ${data.found} Kernel sessions${data.failed?.length ? ` · ${data.failed.length} failed` : ''}`)
      refreshQueue()
    } catch (err) { setKillKernelResult(`Failed: ${(err as Error).message}`) }
    finally { setKillingKernel(false); setConfirmKillKernel(false) }
  }

  const [completingFreePending, setCompletingFreePending] = useState(false)
  const handleCompleteFreePending = async () => {
    setCompletingFreePending(true)
    try {
      await fetch('/api/live-queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ completeFreePending: true }) })
      refreshQueue()
    } catch (err) { console.error('Failed to complete free pending:', err) }
    finally { setCompletingFreePending(false) }
  }

  const handleDelete = async (id: string) => {
    try {
      // Fix #15: abort any in-flight SSE stream before deleting
      if (abortControllersRef.current[id]) {
        abortControllersRef.current[id].abort()
        delete abortControllersRef.current[id]
      }
      await fetch('/api/live-queue', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
      setApplications(prev => prev.filter(app => app.id !== id))
      setDeleteId(null)
      refreshQueue()
    } catch (err) { console.error('Failed to delete:', err) }
  }

  // ─── Derived state (Fix #14: stats derived from applications, no separate state) ──

  const n = (k: string) => counts[k] ?? 0
  const liveCount = Math.max(n('live'), streamingApps.size)
  const stats = {
    totalApps: n('all'),
    successful: n('completed'),
    failed: n('failed'),
    inProgress: n('live'),
  }
  // Eligible pending apps (respecting Premium only) not already streaming here.
  const waitingForSlot = Math.max(0, (queueResp?.eligiblePending ?? 0) - streamingApps.size)

  const totalFilteredApps = queueResp?.total ?? 0
  const totalQueuePages = Math.max(1, Math.ceil(totalFilteredApps / QUEUE_PER_PAGE))
  const safePage = Math.min(queuePage, totalQueuePages)
  const paginatedApps = applications
  const groups = useExperimentGroups(paginatedApps.map((a) => a.user_id))
  const platforms = usePlatforms(paginatedApps.map((a) => a.user_id))

  // ─── Render ───────────────────────────────────────────────────────────────

  const freePending = queueResp?.freePending ?? 0
  const statFilters: { label: string; value: number; dot?: string; tab: string }[] = [
    { label: 'Total',      value: n('all'), tab: 'all' },
    { label: 'Premium',    value: n('premium'),  dot: 'bg-warning',          tab: 'premium' },
    { label: 'Pending',    value: n('pending'),      dot: 'bg-muted-foreground', tab: 'pending' },
    { label: 'Processing', value: n('processing'),   dot: 'bg-chart-2',          tab: 'processing' },
    { label: 'Completed',  value: n('completed'),    dot: 'bg-success',          tab: 'completed' },
    { label: 'Failed',     value: n('failed'),       dot: 'bg-destructive',      tab: 'failed' },
    { label: 'Blocked',    value: n('blocked'),      dot: 'bg-orange-500',       tab: 'blocked' },
  ]
  const tabs: { value: string; label: string; count: number }[] = [
    { value: 'all', label: 'All', count: n('all') },
    { value: 'live', label: 'Live', count: liveCount },
    { value: 'premium', label: 'Premium', count: n('premium') },
    { value: 'pending', label: 'Pending', count: n('pending') },
    { value: 'processing', label: 'Processing', count: n('processing') },
    { value: 'completed', label: 'Completed', count: n('completed') },
    { value: 'failed', label: 'Failed', count: n('failed') },
    { value: 'awaiting_otp', label: 'OTP', count: n('awaiting_otp') },
    { value: 'awaiting_captcha', label: 'CAPTCHA', count: n('awaiting_captcha') },
    { value: 'blocked', label: 'Blocked', count: n('blocked') },
    { value: 'on_hold', label: 'On hold', count: n('on_hold') },
    { value: 'learning', label: 'Learning', count: n('learning') },
  ]
  const selectTab = (v: string) => { setActiveTab(v); setQueuePage(1); setSelectedCandidateFilter("") }

  return (
    <TooltipProvider delayDuration={200}>
    <div className="flex flex-col gap-8">

      <PageHeader
        eyebrow={
          realtimeConnected ? (
            <span className="inline-flex items-center gap-1.5 text-success">
              <span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" /></span>
              Live · streaming updates
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-warning"><span className="h-1.5 w-1.5 rounded-full bg-warning" />Reconnecting…</span>
          )
        }
        title="Live queue"
        description="Every application Iris is submitting, in real time."
        actions={
          <>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setPerformanceOpen(true)}>
              <BarChart3 className="h-3.5 w-3.5" /> Performance
            </Button>
            {freePending > 0 && (
              <Button variant="outline" size="sm" className="gap-1.5" disabled={completingFreePending} onClick={handleCompleteFreePending}>
                {completingFreePending ? <Loader className="h-3.5 w-3.5 animate-spin" /> : <Crown className="h-3.5 w-3.5 text-warning" />}
                Complete free pending · {freePending}
              </Button>
            )}
            {n('pending') > 0 && n('premium') > 0 && (
              <Button variant="outline" size="sm" className="gap-1.5" disabled={holdingPremiumPending} onClick={handleHoldAllPremiumPending}>
                {holdingPremiumPending ? <Loader className="h-3.5 w-3.5 animate-spin" /> : <PauseCircle className="h-3.5 w-3.5 text-warning" />}
                Hold premium pending
              </Button>
            )}
            {killKernelResult && <span className="self-center text-xs text-muted-foreground">{killKernelResult}</span>}
            <Button variant="outline" size="sm" className="gap-1.5 text-destructive" disabled={killingKernel} onClick={() => setConfirmKillKernel(true)}>
              {killingKernel ? <Loader className="h-3.5 w-3.5 animate-spin" /> : <PauseCircle className="h-3.5 w-3.5" />}
              Kill Kernel sessions
            </Button>

          </>
        }
      />

      <KernelCreditsStat />

      {/* Status counters double as filters */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {statFilters.map(s => (
          <MiniStat key={s.label} label={s.label} value={s.value} dot={s.dot} active={activeTab === s.tab} onClick={() => selectTab(s.tab)} />
        ))}
      </div>

      {/* Dispatch controls */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-2 px-1">
          <div>
            <h2 className="text-[17px] font-semibold tracking-[-0.01em]">Dispatch</h2>
            <p className="text-[13px] text-muted-foreground">How the background worker picks up pending applications</p>
          </div>
          {(autoStart || premiumOnly) ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-1 text-[11px] font-medium text-success">
              {autoStart && <span className="h-1.5 w-1.5 rounded-full bg-success" />}
              {autoStart && premiumOnly ? "Auto · premium only" : autoStart ? (autoStartAts === null ? "Auto-starting all" : `Auto · ${autoStartAts.length} ATS`) : "Premium filter on"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">Manual</span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {/* Capacity */}
          <Panel className="flex flex-col gap-4 p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="flex items-center gap-1.5 text-[13px] font-semibold text-muted-foreground">Capacity <InfoTip text="The maximum number of applications running at once, across the worker and manual starts. Kernel's own plan limit still applies on top of this." /></p>
                <p className="num mt-1 text-[30px] font-bold leading-none tracking-[-0.03em]">
                  {liveCount}<span className="text-lg font-semibold text-muted-foreground"> / {maxConcurrent}</span>
                </p>
                <p className={`mt-1.5 text-xs ${liveCount >= maxConcurrent ? "font-medium text-warning" : "text-muted-foreground"}`}>
                  {liveCount >= maxConcurrent ? "Every slot is busy — Start is locked until one frees up" : `${maxConcurrent - liveCount} ${maxConcurrent - liveCount === 1 ? "slot" : "slots"} free`}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <Button variant="outline" size="icon" className="h-8 w-8" disabled={maxConcurrent <= 1} onClick={() => setPrefs({ maxConcurrent: Math.max(1, maxConcurrent - 1) })} aria-label="Fewer slots">−</Button>
                <Button variant="outline" size="icon" className="h-8 w-8" disabled={maxConcurrent >= 50} onClick={() => setPrefs({ maxConcurrent: Math.min(50, maxConcurrent + 1) })} aria-label="More slots">+</Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5" aria-label={`${liveCount} of ${maxConcurrent} slots in use`}>
              {Array.from({ length: maxConcurrent }).map((_, i) => (
                <span key={i} className={`h-2.5 w-7 rounded-full transition-colors ${i < liveCount ? "bg-chart-2" : "bg-muted"}`} />
              ))}
            </div>
          </Panel>

          {/* Automation */}
          <Panel className="flex flex-col divide-y divide-border">
            <label className="flex cursor-pointer items-start justify-between gap-4 px-5 py-4">
              <div className="flex min-w-0 gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-success/10 text-success"><Play className="h-4 w-4" /></span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[13px] font-medium">Auto start <InfoTip text="When ON, the server-side worker starts every eligible pending application within seconds, up to the concurrency limit. The dashboard does not need to be open." /></p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {autoStart ? (waitingForSlot > 0 ? `${waitingForSlot} waiting for a free slot` : "Worker starts new applications automatically") : "Applications wait until started manually"}
                  </p>
                  {/* Not a click on the label: choosing ATSs must not flip the switch. */}
                  <div className="mt-2" onClick={(e) => e.preventDefault()}>
                    <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm" className="h-7 max-w-full gap-1 px-2 text-[11px] font-normal" title="Which ATSs auto start; the rest wait for a manual Start">
                      <span className="text-muted-foreground">ATS:</span>
                      <span className="truncate">{autoStartAtsLabel}</span>
                      <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-64 p-2">
                    <p className="px-1 pb-2 text-[11px] text-muted-foreground">Auto start only these ATSs. Unticked ones stay Pending until you start them.</p>
                    <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1.5 text-xs font-medium hover:bg-accent">
                      <Checkbox checked={autoStartAts === null} onCheckedChange={(v) => setAutoStartAts(v ? null : [])} />
                      All ATS
                    </label>
                    <div className="my-1 h-px bg-border" />
                    <div className="max-h-64 overflow-y-auto">
                      {[...QUEUE_ATS.map(a => ({ id: a.id, label: a.label })), { id: "other", label: "Other / unknown" }].map(a => {
                        const on = autoStartAts === null || autoStartAts.includes(a.id)
                        return (
                          <label key={a.id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-accent">
                            <Checkbox
                              checked={on}
                              onCheckedChange={(v) => {
                                const current = autoStartAts ?? [...QUEUE_ATS.map(x => x.id), "other"]
                                setAutoStartAts(v ? [...new Set([...current, a.id])] : current.filter(id => id !== a.id))
                              }}
                            />
                            {a.label}
                          </label>
                        )
                      })}
                    </div>
                    <div className="mt-1 flex gap-1 border-t border-border pt-2">
                      <Button variant="ghost" size="sm" className="h-6 flex-1 text-[11px]" onClick={() => setAutoStartAts(["ashby"])}>Only Ashby</Button>
                      <Button variant="ghost" size="sm" className="h-6 flex-1 text-[11px]" onClick={() => setAutoStartAts([])}>Clear</Button>
                    </div>
                  </PopoverContent>
                </Popover>
                  </div>
                </div>
              </div>
              <Switch checked={autoStart} onCheckedChange={setAutoStart} className="data-[state=checked]:bg-success" />
            </label>
            <label className="flex cursor-pointer items-start justify-between gap-4 px-5 py-4">
              <div className="flex min-w-0 gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-warning/10 text-warning"><Crown className="h-4 w-4" /></span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[13px] font-medium">Premium only <InfoTip text="When ON, Auto Start and Start All only process premium-flagged applications. Non-premium apps stay in the queue untouched." /></p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{premiumOnly ? "Only premium users are dispatched" : "All users are dispatched"}</p>
                </div>
              </div>
              <Switch checked={premiumOnly} onCheckedChange={setPremiumOnly} className="data-[state=checked]:bg-warning" />
            </label>
            <label className="flex cursor-pointer items-start justify-between gap-4 px-5 py-4">
              <div className="flex min-w-0 gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Timer className="h-4 w-4" /></span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[13px] font-medium">Auto-complete free <InfoTip text="When ON, a free user's application is marked Completed the moment it is added (database trigger), with a once-a-minute sweep for anything left Pending. Nothing is submitted for it." /></p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{autoCompleteFree ? "Free apps complete instantly" : "Free apps are processed normally"}</p>
                </div>
              </div>
              <Switch checked={autoCompleteFree} onCheckedChange={setAutoCompleteFree} className="data-[state=checked]:bg-success" />
            </label>
          </Panel>

          {/* Failures */}
          <Panel className="flex flex-col gap-4 p-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><RotateCcw className="h-4 w-4" /></span>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[13px] font-medium">Retries <InfoTip text="When ON, an application that fails for a retryable reason (timeouts, a portal hiccup) goes back to Pending and runs again, up to the number of attempts below. OFF: one attempt, then Failed. Applies to runs from now on." /></p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{retriesEnabled ? `Up to ${maxAttempts} attempts (1 try + ${maxAttempts - 1} ${maxAttempts - 1 === 1 ? "retry" : "retries"})` : "One attempt, then it goes to Failed — never back to Pending"}</p>
                </div>
              </div>
              <Switch checked={retriesEnabled} onCheckedChange={(v) => setPrefs({ retriesEnabled: v })} />
            </div>
            {retriesEnabled && (
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Attempts per application</p>
                <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Attempts per application">
                  {[2, 3, 4, 5, 6].map((k) => (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={maxAttempts === k}
                      onClick={() => setPrefs({ maxAttempts: k })}
                      className={`num h-9 min-w-10 flex-1 rounded-lg border px-2.5 text-sm font-semibold transition-colors ${maxAttempts === k ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted"}`}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Panel>
        </div>
      </div>

      <PortalHealthStrip />

      {/* Applications table */}
      <Panel>
        <div className="border-b border-border">
          <div className="-mb-px flex gap-1 overflow-x-auto px-3 scrollbar-hide">
            {tabs.map(t => (
              <button
                key={t.value}
                onClick={() => selectTab(t.value)}
                className={`flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-3 text-[13px] font-medium transition-colors ${activeTab === t.value ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
              >
                {t.value === 'live' && liveCount > 0 && <span className="h-1.5 w-1.5 rounded-full bg-chart-2" />}
                {t.value === 'premium' && <Crown className="h-3 w-3 text-warning" />}
                {t.label}
                <span className={`rounded-full px-1.5 text-[10.5px] tabular-nums ${activeTab === t.value ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'}`}>{t.count}</span>
              </button>
            ))}
          </div>
        </div>

        <Toolbar className="border-b border-border px-5 py-3">
          <SearchField value={searchQuery} onChange={(v) => { setSearchQuery(v); setQueuePage(1) }} placeholder="Search name, company or job…" className="sm:w-80" />
          <Select
            value={selectedCandidateFilter}
            onValueChange={(v) => { setSelectedCandidateFilter(v === "__all__" ? "" : v); setQueuePage(1) }}
          >
            <SelectTrigger size="sm" className="h-9 w-full text-xs sm:w-56">
              <SelectValue placeholder="All candidates" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__" className="text-xs">All candidates</SelectItem>
              {candidates.map(c => (
                <SelectItem key={c.user_id} value={c.user_id} className="text-xs">
                  {c.name || "Unnamed"} ({c.pending} pending)
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={atsFilter || "__all__"} onValueChange={(v) => { setAtsFilter(v === "__all__" ? "" : v); setQueuePage(1) }}>
            <SelectTrigger size="sm" className="h-9 w-full text-xs sm:w-44">
              <SelectValue placeholder="All ATS" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__" className="text-xs">All ATS</SelectItem>
              {QUEUE_ATS.map(a => <SelectItem key={a.id} value={a.id} className="text-xs">{a.label}</SelectItem>)}
              <SelectItem value="other" className="text-xs">Other</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">{totalFilteredApps.toLocaleString()} results</span>
        </Toolbar>

        <TableHead className="hidden lg:flex" columns={[
          { label: "Candidate", className: "w-52 shrink-0" },
          { label: "Company · Role", className: "flex-1 min-w-0" },
          { label: "Portal", className: "w-28 shrink-0" },
          { label: "Submitted", className: "w-32 shrink-0" },
          { label: "Cost", className: "w-14 shrink-0 text-right" },
          { label: "Status", className: "w-32 shrink-0 text-right" },
          { label: "", className: "w-14 shrink-0" },
        ]} />

        {queueLoading && !queueResp ? (
          <TableSkeleton rows={10} />
        ) : paginatedApps.length === 0 ? (
          <EmptyState icon={Search} title="No applications here" description="Nothing matches this filter right now." />
        ) : (
        <div className={`divide-y divide-border transition-opacity ${queueValidating && queueResp ? "opacity-60" : ""}`}>
        {paginatedApps.map((app) => {
          const fullName = `${app.first_name} ${app.last_name}`
          const createdDate = istString(app.created_at, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }, 'en-CA').replace(',', '')
          const atsName = app.portal_name ?? detectAts(app.job_url)
          const chip = "inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium"
          const signals: React.ReactNode[] = []
          if (app.knockout_blocked) signals.push(<span key="ko" className={`${chip} border-destructive/25 bg-destructive/10 text-destructive`} title={app.knockout_reason || app.last_error || ''}><CircleSlash className="h-2.5 w-2.5 shrink-0" /><span className="truncate">Won&apos;t apply{(app.knockout_reason || app.last_error) ? ` · ${app.knockout_reason || app.last_error}` : ''}</span></span>)
          if (!app.knockout_blocked && (app.coverage_blocking_missing?.length ?? 0) > 0) signals.push(<span key="miss" className={`${chip} border-orange-500/25 bg-orange-500/10 text-orange-500`}><TriangleAlert className="h-2.5 w-2.5 shrink-0" /><span className="truncate">Missing: {app.coverage_blocking_missing!.join(", ")}</span></span>)
          if (!app.knockout_blocked && app.coverage_percent != null && app.coverage_percent < 100 && !(app.coverage_blocking_missing?.length)) signals.push(<span key="cov" className={`${chip} border-border text-muted-foreground`}>{app.coverage_percent}% fillable</span>)
          if (app.confirmation_id) signals.push(<span key="conf" className={`${chip} border-success/25 bg-success/10 font-mono text-success`}><Receipt className="h-2.5 w-2.5 shrink-0" /><span className="truncate">{app.confirmation_id}</span></span>)
          if (app.failed_step && app.status === 'failed') signals.push(<span key="fs" className={`${chip} border-destructive/25 text-destructive`}><XCircle className="h-2.5 w-2.5 shrink-0" />Failed at {stepLabel(app.failed_step)}</span>)
          if (app.attempt_count > 0) signals.push(<span key="att" className={`${chip} ${app.status === 'failed' ? 'border-destructive/25 text-destructive' : 'border-orange-500/25 text-orange-500'}`}>Attempt {app.attempt_count}/{app.max_attempts || 2}{app.last_error && app.status === 'pending' ? ' · retrying' : ''}</span>)
          return (
            <div key={app.id} className="group cursor-pointer transition-colors hover:bg-muted/40" onClick={() => setSelectedApp(app)}>
              <div className="flex flex-col gap-2 px-5 py-3 lg:flex-row lg:items-center lg:gap-4">
                <div className="flex w-full min-w-0 items-center gap-2.5 lg:w-52 lg:shrink-0">
                  <Avatar name={fullName} />
                  <div className="min-w-0">
                    <p className="flex items-center gap-1 truncate text-[13px] font-medium">
                      <span className="truncate">{fullName}</span>
                      <GroupBadge group={groups[app.user_id]} className="ml-1" />
                      <PlatformBadge info={platforms[app.user_id]} className="ml-1" />
                      {app.is_premium && (
                        <Tooltip>
                          <TooltipTrigger asChild><Crown className="h-3 w-3 shrink-0 text-warning" /></TooltipTrigger>
                          <TooltipContent side="top" className="text-xs">Premium user</TooltipContent>
                        </Tooltip>
                      )}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">{app.phone}</p>
                  </div>
                  <div className="ml-auto lg:hidden"><StatusBadge status={app.status} /></div>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px]">{app.company_name}</p>
                  <p className="truncate text-xs text-muted-foreground">{app.job_title}</p>
                  {signals.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{signals}</div>}
                </div>
                <span className="truncate text-xs text-muted-foreground lg:w-28 lg:shrink-0">{atsName ?? '—'}</span>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground lg:w-32 lg:shrink-0">{createdDate}</span>
                <span
                  className="text-xs tabular-nums text-muted-foreground lg:w-14 lg:shrink-0 lg:text-right"
                  title={runCost(app) !== null ? `Kernel browser time: ${runSeconds(app)!.toFixed(1)}s at $${KERNEL_RATES.headful}/sec` : undefined}
                >
                  {runCost(app) !== null ? formatCost(runCost(app)) : '—'}
                </span>
                <div className="hidden w-32 shrink-0 justify-end lg:flex"><StatusBadge status={app.status} /></div>
                <div className="flex shrink-0 items-center justify-end gap-0.5 lg:w-14 lg:opacity-0 lg:transition-opacity lg:group-hover:opacity-100">
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={(e) => { e.stopPropagation(); setSelectedApp(app) }} aria-label="View">
                    <Eye className="h-3.5 w-3.5" />
                  </Button>
                  {/* Hold: the person sees Completed and it never runs. Release: back to Pending. */}
                  <Button
                    variant="ghost" size="sm" className="h-7 gap-1 px-2 text-[11px]"
                    title={app.on_hold ? "Release: back to Pending so it runs" : "Hold: the person sees Completed; it never runs"}
                    onClick={async (e) => {
                      e.stopPropagation()
                      await fetch('/api/live-queue', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: app.id, hold: !app.on_hold }) })
                      refreshQueue()
                    }}
                  >
                    {app.on_hold ? <><PlayCircle className="h-3.5 w-3.5" />Release</> : <><PauseCircle className="h-3.5 w-3.5" />Hold</>}
                  </Button>
                  {/* Learning: marked Completed in Supabase and kept in the Learning tab. */}
                  <Button
                    variant="ghost" size="sm" className={`h-7 gap-1 px-2 text-[11px] ${app.learning ? 'text-primary' : ''}`}
                    title={app.learning ? "Remove from Learning" : "Add to Learning (marks it Completed)"}
                    onClick={async (e) => {
                      e.stopPropagation()
                      await fetch('/api/live-queue', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: app.id, learning: !app.learning }) })
                      refreshQueue()
                    }}
                  >
                    <GraduationCap className="h-3.5 w-3.5" />{app.learning ? 'Unlearn' : 'Learn'}
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" onClick={(e) => { e.stopPropagation(); setDeleteId(app.id) }} aria-label="Delete">
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

                {/* OTP input */}
                {app.status === 'awaiting_otp' && (
                  <div className="mx-5 mb-3 rounded-lg bg-orange-500/10 p-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-2">
                      <Input placeholder="Enter OTP…" className="h-8 text-xs flex-1 min-w-0 sm:max-w-xs" value={otpInputs[app.id] || ''} onChange={(e) => setOtpInputs(prev => ({ ...prev, [app.id]: e.target.value }))} />
                      <Button size="sm" className="h-8 text-xs gap-1 shrink-0" disabled={!otpInputs[app.id] || savingOtp[app.id]} onClick={() => handleSaveOtp(app.id, otpInputs[app.id])}>
                        {savingOtp[app.id] ? <Loader className="h-3 w-3 animate-spin" /> : <KeyRound className="h-3 w-3" />}
                        {savingOtp[app.id] ? 'Saving…' : 'Submit OTP'}
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-1.5">The worker picks it up and resumes automatically.</p>
                  </div>
                )}

                {/* CAPTCHA */}
                {app.status === 'awaiting_captcha' && (
                  <div className="mx-5 mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-destructive/10 p-3" onClick={(e) => e.stopPropagation()}>
                    <p className="text-[11px] text-muted-foreground flex-1 min-w-48">Browser session is live. Solve the CAPTCHA, then mark it solved.</p>
                    {app.live_url && (
                      <Button size="sm" variant="outline" className="h-8 text-xs gap-1" onClick={() => window.open(app.live_url!, '_blank')}>
                        <ExternalLink className="h-3 w-3" /> Open browser
                      </Button>
                    )}
                    <Button size="sm" variant="destructive" className="h-8 text-xs gap-1" disabled={resolvingCaptcha[app.id]} onClick={() => handleResolveCaptcha(app.id)}>
                      {resolvingCaptcha[app.id] ? <Loader className="h-3 w-3 animate-spin" /> : <ShieldAlert className="h-3 w-3" />}
                      {resolvingCaptcha[app.id] ? 'Resuming…' : 'Mark as solved'}
                    </Button>
                  </div>
                )}
            </div>
          )
        })}
        </div>
        )}

        {totalQueuePages > 1 && (
          <Pagination
            page={safePage}
            totalPages={totalQueuePages}
            onPage={setQueuePage}
            summary={`${((safePage - 1) * QUEUE_PER_PAGE) + 1}–${Math.min(safePage * QUEUE_PER_PAGE, totalFilteredApps)} of ${totalFilteredApps.toLocaleString()}`}
          />
        )}
      </Panel>

      <PerformanceDialog open={performanceOpen} onOpenChange={setPerformanceOpen} />

      {/* Kill all Kernel sessions confirmation */}
      <AlertDialog open={confirmKillKernel} onOpenChange={setConfirmKillKernel}>
        <AlertDialogContent>
          <AlertDialogTitle>Kill all Kernel sessions</AlertDialogTitle>
          <AlertDialogDescription>This deletes every active browser session on Kernel right now. Applications that are mid-run will lose their browser and fail. Pending applications are not touched and may start new sessions.</AlertDialogDescription>
          <div className="flex gap-3 justify-end">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleKillKernelSessions} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Kill all</AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete all pending confirmation */}
      <AlertDialog open={confirmDeleteAllPending} onOpenChange={setConfirmDeleteAllPending}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete All Pending</AlertDialogTitle>
          <AlertDialogDescription>This will permanently delete all {n('pending')} pending applications. This action cannot be undone.</AlertDialogDescription>
          <div className="flex gap-3 justify-end">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteAllPending} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Delete All</AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete Application</AlertDialogTitle>
          <AlertDialogDescription>Are you sure you want to delete this application? This action cannot be undone.</AlertDialogDescription>
          <div className="flex gap-3 justify-end">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleteId && handleDelete(deleteId)} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Delete</AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      {/* Application detail modal — does NOT close on outside click when app is running */}
      <Dialog
        open={!!selectedApp}
        onOpenChange={(open) => { if (!open) setSelectedApp(null) }}
      >
        <DialogContent
          className="w-[95vw] max-w-4xl p-0 max-h-[90dvh] overflow-y-auto overflow-x-hidden grid-cols-[minmax(0,1fr)]"
          // Prevent accidental dismissal while streaming
          onInteractOutside={(e) => {
            if (selectedApp && streamingApps.has(selectedApp.id)) e.preventDefault()
          }}
        >
          <DialogTitle className="sr-only">Application Details</DialogTitle>
          {selectedApp && (
            <ApplicationDetails
              application={selectedApp}
              stats={stats}
              onStartApplication={() => {
                startApplication(selectedApp)
                setSelectedApp(null) // close modal — app moves to tray
              }}
              isStreaming={streamingApps.has(selectedApp.id)}
              recordingUrl={null}
              canStart={liveCount < maxConcurrent && !streamingApps.has(selectedApp.id)}
              slotsLabel={`${liveCount}/${maxConcurrent}`}
              onLearningChange={(id, learning) => {
                setSelectedApp(prev => prev?.id === id ? { ...prev, learning, status: learning ? 'completed' : prev.status } : prev)
                refreshQueue()
              }}
              onStatusChange={(id, status) => {
                setApplications(prev => prev.map(a => a.id === id ? { ...a, status } : a))
                setSelectedApp(prev => prev?.id === id ? { ...prev, status } : prev)
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      {/* ── Active Runs Tray ──
           Floating cards at the bottom of the screen, one per running application.
           Clicking outside the modal no longer kills the run — it moves here.
           Each card shows live status and can be minimized or dismissed once done. */}
      {activeTray.length > 0 && (
        <div className="fixed bottom-4 right-2 sm:right-4 z-50 flex flex-col-reverse gap-2 items-end" style={{ maxWidth: 'calc(100vw - 1rem)' }}>
          {activeTray.map(({ app, minimized }) => {
            const isRunning = streamingApps.has(app.id)
            const isDone = app.status === 'completed' || app.status === 'failed'
            return (
              <div
                key={app.id}
                className={`rounded-lg border shadow-lg bg-card transition-all duration-200 ${
                  app.status === 'completed' ? 'border-green-500/40' :
                  app.status === 'failed'    ? 'border-destructive/40' :
                  isRunning                  ? 'border-blue-500/40' :
                  'border-border'
                }`}
                style={{ width: minimized ? 'min(14rem, calc(100vw - 1rem))' : 'min(18rem, calc(100vw - 1rem))' }}
              >
                {/* Tray card header — always visible */}
                <div
                  className="flex items-center justify-between px-3 py-2 cursor-pointer select-none"
                  onClick={() => setActiveTray(prev => prev.map(t => t.app.id === app.id ? { ...t, minimized: !t.minimized } : t))}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isRunning && (
                      <span className="relative flex h-2 w-2 shrink-0">
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500" />
                      </span>
                    )}
                    {app.status === 'completed' && <span className="h-2 w-2 rounded-full bg-green-500 shrink-0" />}
                    {app.status === 'failed'    && <span className="h-2 w-2 rounded-full bg-destructive shrink-0" />}
                    {!isRunning && !isDone       && <span className="h-2 w-2 rounded-full bg-muted-foreground shrink-0" />}
                    <span className="text-xs font-medium truncate">{app.first_name} {app.last_name}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[10px] text-muted-foreground">{minimized ? '▲' : '▼'}</span>
                    {isDone && (
                      <button
                        className="ml-1 text-muted-foreground hover:text-foreground"
                        onClick={(e) => { e.stopPropagation(); setActiveTray(prev => prev.filter(t => t.app.id !== app.id)) }}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Expanded body */}
                {!minimized && (
                  <div className="px-3 pb-3 flex flex-col gap-1.5 border-t border-border pt-2">
                    <p className="text-[11px] text-muted-foreground truncate">{app.job_title} · {app.company_name}</p>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={app.status} />
                      {isRunning && <span className="text-[10px] text-blue-500">Running…</span>}
                      {app.status === 'completed' && <span className="text-[10px] text-green-500">Done ✓</span>}
                      {app.status === 'failed'    && <span className="text-[10px] text-destructive">Failed</span>}
                    </div>
                    {/* Fix #11: slot bar uses maxConcurrent state (not ref) so it re-renders on slider change */}
                    <div className="flex flex-wrap items-center gap-1 mt-0.5">
                      {Array.from({ length: maxConcurrent }).map((_, i) => (
                        <div
                          key={i}
                          className={`h-1.5 flex-1 rounded-full ${
                            i < streamingApps.size ? 'bg-blue-500' : 'bg-muted'
                          }`}
                        />
                      ))}
                      <span className="text-[10px] text-muted-foreground ml-1">{streamingApps.size}/{maxConcurrent}</span>
                    </div>
                    {waitingForSlot > streamingApps.size && (
                      <span className="text-[10px] text-blue-500">{waitingForSlot - streamingApps.size} more waiting…</span>
                    )}
                    {/* Open detail button */}
                    <button
                      className="text-[10px] text-primary hover:underline text-left mt-0.5"
                      onClick={() => {
                        setSelectedApp(applications.find(a => a.id === app.id) ?? app)
                      }}
                    >
                      View details →
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

    </div>
    </TooltipProvider>
  )
}
