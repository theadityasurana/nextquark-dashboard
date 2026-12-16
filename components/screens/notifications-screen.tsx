"use client"

import { useState, useEffect, useRef } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Bell, Users, CheckCircle, Loader2, Calendar, Smartphone, ChevronDown, ChevronUp, Search, X } from "lucide-react"
import { toast } from "sonner"
import { istString, istTimeString } from "@/lib/ist"
import { PricePreview } from "@/components/price-preview"
import { fillPrices } from "@/lib/regional-prices"

const TEMPLATES: { category: string; items: { title: string; body: string; screen?: string }[] }[] = [
  {
    category: "Job Alerts",
    items: [
      { title: "New Jobs Just Dropped", body: "50+ new roles added today. Swipe now before they're gone!", screen: "/(tabs)" },
      { title: "Jobs Matched for You", body: "We found 12 new roles that match your profile. Check them out now!", screen: "/(tabs)" },
      { title: "Urgent Hiring Alert", body: "3 companies are hiring urgently in your field. Apply before slots fill up!", screen: "/(tabs)" },
      { title: "Top Companies Are Hiring", body: "Google, Microsoft & more just posted new openings. Don't miss out!", screen: "/(tabs)" },
      { title: "Jobs Near You", body: "New local opportunities just posted in your area. Tap to explore.", screen: "/(tabs)" },
      { title: "Remote Jobs Available", body: "Work from anywhere — 20+ remote roles added this week. Swipe to explore.", screen: "/(tabs)" },
      { title: "Internship Alert", body: "Fresh internship openings from top startups. Apply now before they close!", screen: "/(tabs)" },
    ],
  },
  {
    category: "Engagement",
    items: [
      { title: "We Miss You", body: "You haven't swiped in a while. New jobs are waiting — come back and explore!", screen: "/(tabs)" },
      { title: "Don't Let Opportunities Slip", body: "You have saved jobs expiring soon. Review them before they're gone.", screen: "/saved-jobs" },
      { title: "Your Profile is 80% Complete", body: "Complete your profile to get better job matches and stand out to recruiters.", screen: "/(tabs)" },
      { title: "Your Weekly Job Report", body: "You swiped 24 jobs this week. Here's how you're doing — tap to see your stats.", screen: "/(tabs)" },
      { title: "You're on a Streak", body: "3 days in a row! Keep swiping to maintain your job hunt momentum.", screen: "/(tabs)" },
      { title: "Tip of the Day", body: "Profiles with a photo get 3x more recruiter views. Add yours today!", screen: "/(tabs)" },
      { title: "New Activity on Your Application", body: "A recruiter viewed your application. Stay ready — an interview could be next!", screen: "/(tabs)" },
    ],
  },
  {
    category: "Premium & Promotions",
    items: [
      // Plans and prices as on the Iris website (the Trial, Lifetime and top-ups are website-only, so they are not here).
      { title: "75 applications a month for {{starter}}", body: "Starter: Iris fills and submits the forms for you. Pick a plan and get your evenings back.", screen: "/premium" },
      { title: "200 applications a month for {{pro}}", body: "Pro, our most popular plan: 200 auto-applications and 10 interview practice sessions every month.", screen: "/premium" },
      { title: "500 applications a month for {{ultra}}", body: "Ultra is built for a serious job hunt: 500 applications sent for you every month.", screen: "/premium" },
      { title: "Pay for 3 months, pay less per application", body: "Quarterly plans: Starter {{starter_q}}, Pro {{pro_q}}, Ultra {{ultra_q}} for three months of credits at once.", screen: "/premium" },
      { title: "Applications from about {{per_app}} each", body: "On a 3-month plan, Iris applies to jobs for you from roughly {{per_app}} per application.", screen: "/premium" },
      { title: "Out of free applications?", body: "Free accounts get 10 applications a month. Upgrade and Iris keeps applying for you every day.", screen: "/premium" },
      { title: "Let Iris do the applying", body: "Plans start at {{starter}} a month. Iris sends your applications while you focus on interviews.", screen: "/premium" },
    ],
  },
  {
    category: "Announcements",
    items: [
      { title: "Big Update Just Dropped", body: "We've launched new features to make your job hunt faster. Tap to explore what's new.", screen: "/(tabs)" },
      { title: "Scheduled Maintenance Tonight", body: "The app will be briefly unavailable from 2–3 AM IST for upgrades. Plan accordingly.", screen: "/(tabs)" },
      { title: "NextQuark Turns 1", body: "We're celebrating our first anniversary with special offers. Thank you for being with us!", screen: "/(tabs)" },
      { title: "New Feature: Auto-Apply is Live", body: "Let NextQuark apply to jobs for you automatically. Set it up in 2 minutes!", screen: "/(tabs)" },
      { title: "We've Partnered with 50+ Companies", body: "Exclusive job listings from our new partners are now live. Check them out!", screen: "/(tabs)" },
      { title: "App Update Available", body: "Version 2.0 is here with a faster UI and smarter job matching. Update now!", screen: "/(tabs)" },
    ],
  },
  {
    category: "Reminders",
    items: [
      { title: "Complete Your Pending Applications", body: "You started 3 applications but didn't finish. Complete them now before they expire.", screen: "/(tabs)" },
      { title: "Update Your Resume", body: "Your resume hasn't been updated in 30 days. Keep it fresh to attract recruiters.", screen: "/(tabs)" },
      { title: "Interview Prep Reminder", body: "You have a potential interview coming up. Check our prep resources to get ready.", screen: "/(tabs)" },
      { title: "Weekly Goal Check-In", body: "How's your job hunt going? You set a goal of 10 applications this week. Keep pushing!", screen: "/(tabs)" },
      { title: "Respond to Recruiter Messages", body: "You have unread messages from recruiters. Don't leave them waiting!", screen: "/(tabs)" },
      { title: "Review Your Saved Jobs", body: "You have 8 saved jobs you haven't applied to yet. Now's a good time to review them.", screen: "/saved-jobs" },
    ],
  },
]

const NOTIFICATION_TYPES = [
  {
    id: "announcement",
    label: "Announcement",
    title: "Important Announcement",
    body: "We have an important update for you. Tap to read more.",
  },
  {
    id: "job_alert",
    label: "Job Alert",
    title: "New Jobs Just Dropped",
    body: "50+ new roles added today. Swipe now before they're gone!",
  },
  {
    id: "promotion",
    label: "Promotion",
    title: "Let Iris apply for you",
    body: "Plans start at {{starter}} a month: 75 applications sent for you. Pick yours.",
  },
  {
    id: "reminder",
    label: "Reminder",
    title: "Don't Forget",
    body: "You have pending applications waiting. Complete them now.",
  },
]

const DEEP_LINK_OPTIONS = [
  { label: "Home", value: "/(tabs)" },
  { label: "Premium", value: "/premium" },
  { label: "Discover", value: "/discover" },
  { label: "Saved Jobs", value: "/saved-jobs" },
  { label: "Custom", value: "__custom__" },
]

interface RecentNotification {
  id: string
  title: string
  body: string
  type: string
  target_user_id: string | null
  sent_at: string | null
  created_at: string
  audience?: string | null
  data: { tokenCount?: number; delivery?: { tokens: number; ok: number; failed: number; errors: Record<string, number>; removedTokens: number } } | null
  stats?: { targeted: number; accepted: number; failed: number; delivered: number; undelivered: number; pending_receipts: number; opened: number; errors: Record<string, number> } | null
}

type Audience = "all" | "free" | "premium" | "specific"
const AUDIENCE_OPTIONS: { value: Audience; label: string; hint: string }[] = [
  { value: "all", label: "All users", hint: "Every registered device" },
  { value: "free", label: "Free users", hint: "Everyone without an active paid plan: use this for upgrade nudges" },
  { value: "premium", label: "Premium users", hint: "Only people on an active paid plan" },
  { value: "specific", label: "Specific user", hint: "Search and target a single user by name" },
]
const AUDIENCE_LABEL: Record<string, string> = { all: "All users", free: "Free users", premium: "Premium", user: "Specific", broadcast: "All users" }
const pctOf = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—")

function CharCount({ value, max }: { value: string; max: number }) {
  const remaining = max - value.length
  const isWarning = remaining < 20
  return (
    <span className={`text-[11px] tabular-nums ${isWarning ? "text-destructive font-medium" : "text-muted-foreground"}`}>
      {value.length}/{max}
    </span>
  )
}

function IOSPreview({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-lg bg-white/10 backdrop-blur-sm border border-white/20 p-3 shadow-lg">
      <div className="flex items-start gap-2.5">
        <div className="h-9 w-9 rounded-lg bg-primary flex items-center justify-center shrink-0">
          <Bell className="h-4 w-4 text-primary-foreground" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-0.5">
            <span className="text-xs font-semibold text-white/70">NextQuark</span>
            <span className="text-[10px] text-white/50">now</span>
          </div>
          <p className="text-xs font-semibold text-white leading-tight truncate">
            {title || "Notification title"}
          </p>
          <p className="text-[11px] text-white/70 leading-snug mt-0.5 line-clamp-2">
            {body || "Your message will appear here..."}
          </p>
        </div>
      </div>
    </div>
  )
}

function AndroidPreview({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-lg bg-[#1e1e1e] border border-white/10 p-3 shadow-lg">
      <div className="flex items-start gap-2.5">
        <div className="h-8 w-8 rounded-full bg-primary flex items-center justify-center shrink-0">
          <Bell className="h-3.5 w-3.5 text-primary-foreground" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white/60">NextQuark</span>
            <span className="text-[10px] text-white/40">Just now</span>
          </div>
          <p className="text-xs font-semibold text-white leading-tight mt-0.5 truncate">
            {title || "Notification title"}
          </p>
          <p className="text-[11px] text-white/60 leading-snug mt-0.5 line-clamp-2">
            {body || "Your message will appear here..."}
          </p>
        </div>
      </div>
    </div>
  )
}

const ERROR_LABELS: Record<string, string> = {
  InvalidCredentials: "Old app version (can't be pushed to)",
  DeviceNotRegistered: "App uninstalled",
  MessageTooBig: "Message too big",
  MessageRateExceeded: "Sent too fast",
  MismatchSenderId: "Wrong app key",
}
const errLabel = (k: string) => ERROR_LABELS[k] ?? k

export function NotificationsScreen() {
  const [tokenCount, setTokenCount] = useState<number | null>(null)
  const [recentNotifs, setRecentNotifs] = useState<RecentNotification[]>([])
  const [recentLoading, setRecentLoading] = useState(true)

  // Form state
  const [notifType, setNotifType] = useState("announcement")
  const [title, setTitle] = useState(NOTIFICATION_TYPES[0].title)
  const [body, setBody] = useState(NOTIFICATION_TYPES[0].body)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [audience, setAudience] = useState<Audience>("all")
  const [audienceCounts, setAudienceCounts] = useState<{ all: number; free: number; premium: number } | null>(null)
  const [targetUserId, setTargetUserId] = useState("")
  const [targetUserInfo, setTargetUserInfo] = useState<{ id: string; full_name: string; email: string } | null>(null)
  const [userSearchQuery, setUserSearchQuery] = useState("")
  const [userSearchResults, setUserSearchResults] = useState<{ id: string; full_name: string; email: string }[]>([])
  const [targetUserLoading, setTargetUserLoading] = useState(false)
  const [userDropdownOpen, setUserDropdownOpen] = useState(false)
  const [deepLinkOption, setDeepLinkOption] = useState("/(tabs)")
  const [customScreen, setCustomScreen] = useState("")
  const [scheduleMode, setScheduleMode] = useState<"now" | "later">("now")
  const [scheduleDate, setScheduleDate] = useState("")
  const [scheduleTime, setScheduleTime] = useState("")

  // Send state
  const [sending, setSending] = useState(false)
  const [successBanner, setSuccessBanner] = useState<{ devices: number } | null>(null)
  const [debugLog, setDebugLog] = useState<{ ts: string; type: "info" | "error" | "warn"; msg: string }[]>([])
  const [debugOpen, setDebugOpen] = useState(false)

  function log(type: "info" | "error" | "warn", msg: string) {
    setDebugLog((prev) => [...prev, { ts: istTimeString(new Date(), { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3 }), type, msg }])
    setDebugOpen(true)
  }

  const userLookupTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    fetchRecentNotifs()
  }, [])

  async function fetchRecentNotifs() {
    setRecentLoading(true)
    try {
      const res = await fetch("/api/app-push", { cache: "no-store" })
      const data = await res.json()
      setRecentNotifs(Array.isArray(data?.recent) ? data.recent : [])
      if (typeof data?.tokenCount === "number") setTokenCount(data.tokenCount)
      if (data?.audiences) setAudienceCounts(data.audiences)
    } catch {
      setRecentNotifs([])
    }
    setRecentLoading(false)
  }

  function handleTemplateSelect(tpl: { title: string; body: string; screen?: string }) {
    setTitle(tpl.title.slice(0, 100))
    setBody(tpl.body.slice(0, 300))
    if (tpl.screen) {
      const match = DEEP_LINK_OPTIONS.find((o) => o.value === tpl.screen)
      setDeepLinkOption(match ? tpl.screen : "__custom__")
      if (!match) setCustomScreen(tpl.screen)
    }
    setTemplatesOpen(false)
  }

  function handleTypeSelect(typeId: string) {
    setNotifType(typeId)
    const preset = NOTIFICATION_TYPES.find((t) => t.id === typeId)
    if (preset) {
      setTitle(preset.title)
      setBody(preset.body)
    }
  }

  function handleUserSearchChange(val: string) {
    setUserSearchQuery(val)
    setUserDropdownOpen(true)
    if (userLookupTimer.current) clearTimeout(userLookupTimer.current)
    if (!val.trim() || val.length < 2) { setUserSearchResults([]); return }
    userLookupTimer.current = setTimeout(async () => {
      setTargetUserLoading(true)
      try {
        const res = await fetch(`/api/app-push?q=${encodeURIComponent(val.trim())}`)
        const data = await res.json()
        setUserSearchResults(Array.isArray(data) ? data : [])
      } catch {
        setUserSearchResults([])
      }
      setTargetUserLoading(false)
    }, 350)
  }

  function handleUserSelect(user: { id: string; full_name: string; email: string }) {
    setTargetUserId(user.id)
    setTargetUserInfo(user)
    setUserSearchQuery(user.full_name || user.email)
    setUserSearchResults([])
    setUserDropdownOpen(false)
  }

  function handleClearUser() {
    setTargetUserId("")
    setTargetUserInfo(null)
    setUserSearchQuery("")
    setUserSearchResults([])
  }

  const resolvedScreen = deepLinkOption === "__custom__" ? customScreen : deepLinkOption

  async function handleSend() {
    if (!title.trim() || !body.trim()) { toast.error("Title and body are required"); return }
    setSending(true)
    setSuccessBanner(null)
    setDebugLog([])
    setDebugOpen(true)

    const payload = {
      title: title.trim(),
      body: body.trim(),
      targetUserId: audience === "specific" && targetUserId.trim() ? targetUserId.trim() : null,
      audience: audience === "specific" ? undefined : audience,
      data: resolvedScreen ? { screen: resolvedScreen } : undefined,
    }
    log("info", `Sending via /api/app-push → send-notification`)
    log("info", `Payload: ${JSON.stringify(payload)}`)
    log("info", `Audience: ${audience === "specific" ? `specific user — ${targetUserId}` : AUDIENCE_LABEL[audience]}`)

    try {
      const res = await fetch("/api/app-push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      log("info", `HTTP status: ${res.status} ${res.statusText}`)

      const raw = await res.text()
      log("info", `Raw response: ${raw}`)

      if (!res.ok) throw new Error(raw)

      const result = JSON.parse(raw)

      log("info", `Token count: ${result?.tokenCount ?? 0}`)

      if (result?.results) {
        result.results.forEach((chunk: any, ci: number) => {
          const tickets = chunk?.data ?? []
          tickets.forEach((ticket: any, ti: number) => {
            if (ticket.status === "ok") {
              log("info", `Token [chunk ${ci}, #${ti}] — OK, receipt id: ${ticket.id}`)
            } else {
              log("error", `Token [chunk ${ci}, #${ti}] — ${ticket.status}: ${ticket.message ?? ""} (${ticket.details?.error ?? ""})`)
            }
          })
          if (tickets.length === 0) log("warn", `Chunk ${ci}: no ticket data returned — ${JSON.stringify(chunk)}`)
        })
      }

      if (result?.message) log("warn", `Edge fn message: ${result.message}`)

      const devices = result?.tokenCount ?? tokenCount ?? 0
      setSuccessBanner({ devices })
      const d = result?.delivery
      toast.success(audience === "specific" ? "Notification sent to user!" : `Sent to ${devices} devices${d ? `: ${d.ok} accepted, ${d.failed} failed` : ""}`)
      fetchRecentNotifs()
    } catch (e: any) {
      log("error", `Failed: ${e.message}`)
      toast.error(e.message || "Failed to send notification")
    }
    setSending(false)
  }

  const canSend = title.trim().length > 0 && body.trim().length > 0 && !sending

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold leading-tight tracking-tight">App push</h1>
          <p className="text-[12px] text-muted-foreground">Compose and broadcast notifications to the Iris mobile app. Prices like {"{{pro}}"} show rupees in India and dollars elsewhere.</p>
        </div>
        <span className="inline-flex h-8 items-center gap-2 rounded-full border border-border bg-card px-3 text-xs text-muted-foreground">
          <Users className="h-3.5 w-3.5" />
          {tokenCount === null ? <span className="h-3 w-16 rounded bg-muted shimmer" /> : <><span className="num font-semibold text-foreground">{tokenCount.toLocaleString()}</span> registered devices</>}
        </span>
      </div>

      {/* Success Banner */}
      {successBanner && (
        <div className="flex items-center gap-3 rounded-lg bg-success/10 px-4 py-3">
          <CheckCircle className="h-4 w-4 text-success shrink-0" />
          <span className="text-sm font-medium text-success">
            ✓ Sent to {successBanner.devices} devices
          </span>
          <button className="ml-auto text-xs text-muted-foreground hover:text-foreground" onClick={() => setSuccessBanner(null)}>Dismiss</button>
        </div>
      )}

      {/* Main two-column layout */}
      <div className="grid gap-3 lg:grid-cols-[1fr_340px]">
        {/* LEFT — Compose */}
        <div className="flex flex-col gap-3">
          {/* Templates */}
          <Card className="gap-3 py-4">
            <CardHeader className="px-4 pb-0">
              <button
                className="flex items-center justify-between w-full text-left"
                onClick={() => setTemplatesOpen((v) => !v)}
              >
                <CardTitle className="text-sm font-semibold">Templates</CardTitle>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted-foreground">{TEMPLATES.reduce((n, c) => n + c.items.length, 0)} templates across {TEMPLATES.length} categories</span>
                  {templatesOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                </div>
              </button>
            </CardHeader>
            {templatesOpen && (
              <CardContent className="max-h-80 space-y-4 overflow-y-auto overscroll-contain px-4 pt-0">
                {TEMPLATES.map((cat) => (
                  <div key={cat.category}>
                    <p className="eyebrow mb-2">{cat.category}</p>
                    <div className="flex flex-col gap-1.5">
                      {cat.items.map((tpl) => (
                        <button
                          key={tpl.title}
                          onClick={() => handleTemplateSelect(tpl)}
                          className="group flex flex-col gap-0.5 rounded-lg border border-border px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
                        >
                          <span className="text-xs font-medium text-foreground group-hover:text-primary transition-colors">{tpl.title}</span>
                          <span className="text-[11px] text-muted-foreground line-clamp-1">{tpl.body}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            )}
          </Card>

          {/* Notification Type */}
          <Card className="gap-3 py-4">
            <CardHeader className="px-4 pb-0">
              <CardTitle className="text-sm font-semibold">Notification Type</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {NOTIFICATION_TYPES.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => handleTypeSelect(t.id)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors text-left ${
                      notifType === t.id
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-card text-muted-foreground hover:border-border hover:text-foreground"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Compose */}
          <Card className="gap-3 py-4">
            <CardHeader className="px-4 pb-0">
              <CardTitle className="text-sm font-semibold">Compose</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Title</Label>
                  <CharCount value={title} max={100} />
                </div>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value.slice(0, 100))}
                  placeholder="e.g. New jobs just dropped! 🔥"
                  className="bg-card"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Message</Label>
                  <CharCount value={body} max={300} />
                </div>
                <Textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value.slice(0, 300))}
                  placeholder="Your message here..."
                  rows={3}
                  className="bg-card resize-none"
                />
              </div>
            </CardContent>
          </Card>

          {/* Target Audience */}
          <Card className="gap-3 py-4">
            <CardHeader className="px-4 pb-0">
              <CardTitle className="text-sm font-semibold">Target Audience</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-col gap-2">
                {AUDIENCE_OPTIONS.map((o) => {
                  const n = o.value === "specific" ? null : audienceCounts?.[o.value] ?? (o.value === "all" ? tokenCount : null)
                  return (
                    <label key={o.value} className={`flex items-center gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${audience === o.value ? "border-primary bg-primary/5" : "border-border hover:border-border"}`}>
                      <input type="radio" className="accent-primary" checked={audience === o.value} onChange={() => setAudience(o.value)} />
                      <div className="flex-1">
                        <p className="text-sm font-medium">{o.label}</p>
                        <p className="text-xs text-muted-foreground">{o.hint}</p>
                      </div>
                      {o.value !== "specific" && (
                        <span className="text-xs tabular-nums text-muted-foreground"><span className="font-semibold text-foreground">{n ?? "—"}</span> devices</span>
                      )}
                    </label>
                  )
                })}
              </div>

              {audience === "specific" && (
                <div className="space-y-2 pt-1">
                  {targetUserInfo ? (
                    <div className="flex items-center gap-2 rounded-md bg-emerald-500/10 border border-emerald-500/20 px-3 py-2">
                      <CheckCircle className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                      <div className="flex-1 text-xs">
                        <span className="font-medium text-foreground">{targetUserInfo.full_name || "Unknown"}</span>
                        <span className="text-muted-foreground ml-1.5">{targetUserInfo.email}</span>
                      </div>
                      <button onClick={handleClearUser} className="text-muted-foreground hover:text-foreground transition-colors">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="relative">
                      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                      <Input
                        value={userSearchQuery}
                        onChange={(e) => handleUserSearchChange(e.target.value)}
                        onFocus={() => userSearchQuery.length >= 2 && setUserDropdownOpen(true)}
                        onBlur={() => setTimeout(() => setUserDropdownOpen(false), 150)}
                        placeholder="Search by name..."
                        className="bg-card pl-8 pr-8 text-sm"
                      />
                      {targetUserLoading && (
                        <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 animate-spin text-muted-foreground" />
                      )}
                      {userDropdownOpen && userSearchResults.length > 0 && (
                        <div className="absolute z-50 top-full mt-1 w-full panel shadow-lg overflow-hidden">
                          {userSearchResults.map((u) => (
                            <button
                              key={u.id}
                              onMouseDown={() => handleUserSelect(u)}
                              className="flex items-center gap-3 w-full px-3 py-2.5 text-left hover:bg-accent transition-colors"
                            >
                              <div className="h-7 w-7 rounded-full bg-primary/10 flex items-center justify-center text-[11px] font-semibold text-primary shrink-0">
                                {(u.full_name || u.email).charAt(0).toUpperCase()}
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-medium truncate">{u.full_name || "—"}</p>
                                <p className="text-[11px] text-muted-foreground truncate">{u.email}</p>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                      {userDropdownOpen && !targetUserLoading && userSearchQuery.length >= 2 && userSearchResults.length === 0 && (
                        <div className="absolute z-50 top-full mt-1 w-full panel shadow-lg px-3 py-3">
                          <p className="text-xs text-muted-foreground">No users found for "{userSearchQuery}"</p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Deep Link + Schedule */}
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="gap-3 py-4">
              <CardHeader className="px-4 pb-0">
                <CardTitle className="text-sm font-semibold">Deep Link</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Select value={deepLinkOption} onValueChange={setDeepLinkOption}>
                  <SelectTrigger className="bg-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DEEP_LINK_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {deepLinkOption === "__custom__" && (
                  <Input
                    value={customScreen}
                    onChange={(e) => setCustomScreen(e.target.value)}
                    placeholder="e.g. /profile"
                    className="bg-card font-mono text-xs"
                  />
                )}
                {deepLinkOption !== "__custom__" && (
                  <p className="text-[11px] text-muted-foreground font-mono">{deepLinkOption}</p>
                )}
              </CardContent>
            </Card>

            <Card className="gap-3 py-4">
              <CardHeader className="px-4 pb-0">
                <CardTitle className="text-sm font-semibold">Schedule</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex rounded-lg border border-border overflow-hidden">
                  <button
                    className={`flex-1 py-2 text-xs font-medium transition-colors ${scheduleMode === "now" ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-accent"}`}
                    onClick={() => setScheduleMode("now")}
                  >
                    Send Now
                  </button>
                  <button
                    className={`flex-1 py-2 text-xs font-medium transition-colors ${scheduleMode === "later" ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-accent"}`}
                    onClick={() => setScheduleMode("later")}
                  >
                    Schedule
                  </button>
                </div>
                {scheduleMode === "later" && (
                  <div className="space-y-2">
                    <Input type="date" value={scheduleDate} onChange={(e) => setScheduleDate(e.target.value)} className="bg-card text-xs" />
                    <Input type="time" value={scheduleTime} onChange={(e) => setScheduleTime(e.target.value)} className="bg-card text-xs" />
                    <p className="text-[11px] text-amber-500 flex items-center gap-1">
                      <Calendar className="h-3 w-3" /> Scheduling is informational only — send manually at the right time
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Send Button */}
          <Button onClick={handleSend} disabled={!canSend} size="lg" className="w-full gap-2">
            {sending ? (
              <><Loader2 className="h-4 w-4 animate-spin" /> Sending...</>
            ) : (
              <><Bell className="h-4 w-4" /> {scheduleMode === "later" ? "Schedule Notification" : audience === "specific" ? "Send to User" : `Send to ${AUDIENCE_LABEL[audience]}`}</>
            )}
          </Button>

          {/* Debug Log */}
          {debugLog.length > 0 && (
            <Card className="gap-3 border-border py-4">
              <CardHeader className="px-4 pb-0">
                <button
                  className="flex items-center justify-between w-full text-left"
                  onClick={() => setDebugOpen((v) => !v)}
                >
                  <CardTitle className="text-sm font-semibold font-mono">Debug Log</CardTitle>
                  <div className="flex items-center gap-2">
                    {debugLog.some((l) => l.type === "error") && (
                      <Badge variant="destructive" className="text-[10px]">errors</Badge>
                    )}
                    {debugLog.some((l) => l.type === "warn") && !debugLog.some((l) => l.type === "error") && (
                      <Badge className="text-[10px] bg-amber-500/20 text-amber-400 border-amber-500/30">warnings</Badge>
                    )}
                    {debugOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                  </div>
                </button>
              </CardHeader>
              {debugOpen && (
                <CardContent className="pt-0">
                  <div className="rounded-lg bg-black/40 border border-border p-3 font-mono text-[11px] space-y-1 max-h-64 overflow-y-auto">
                    {debugLog.map((entry, i) => (
                      <div key={i} className="flex gap-2">
                        <span className="text-muted-foreground shrink-0">{entry.ts}</span>
                        <span className={entry.type === "error" ? "text-red-400" : entry.type === "warn" ? "text-amber-400" : "text-emerald-400"}>
                          [{entry.type.toUpperCase()}]
                        </span>
                        <span className="text-foreground/80 break-all">{entry.msg}</span>
                      </div>
                    ))}
                  </div>
                  <button
                    className="mt-2 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                    onClick={() => setDebugLog([])}
                  >
                    Clear log
                  </button>
                </CardContent>
              )}
            </Card>
          )}
        </div>

        {/* RIGHT — Live Preview */}
        <div className="flex flex-col gap-4">
          <Card className="sticky top-4 gap-3 py-4">
            <CardHeader className="px-4 pb-0">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <Smartphone className="h-4 w-4 text-primary" />
                Live Preview
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* iOS */}
              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-2">iOS</p>
                <div className="rounded-lg bg-gradient-to-br from-slate-700 to-slate-900 p-4">
                  <IOSPreview title={fillPrices(title, "IN") ?? title} body={fillPrices(body, "IN") ?? body} />
                </div>
              </div>

              {/* Android */}
              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-2">Android</p>
                <div className="rounded-lg bg-gradient-to-br from-slate-800 to-slate-950 p-4">
                  <AndroidPreview title={fillPrices(title, "IN") ?? title} body={fillPrices(body, "IN") ?? body} />
                </div>
              </div>

              <PricePreview title={title} body={body} />

              {/* Meta */}
              <div className="rounded-lg bg-accent/40 p-3 space-y-1.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">Audience</span>
                  <span className="font-medium">{audience === "specific" ? "Specific User" : `${AUDIENCE_LABEL[audience]} (${(audienceCounts?.[audience] ?? tokenCount) ?? "…"} devices)`}</span>
                </div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">Deep Link</span>
                  <span className="font-mono font-medium">{resolvedScreen || "none"}</span>
                </div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">Send</span>
                  <span className="font-medium">{scheduleMode === "now" ? "Immediately" : scheduleDate && scheduleTime ? `${scheduleDate} ${scheduleTime}` : "Scheduled"}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Recent Notifications Table */}
      <Card className="gap-3 py-4">
        <CardHeader className="px-4 pb-0">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-semibold">Recent Notifications</CardTitle>
            <Button variant="ghost" size="sm" className="text-xs h-7" onClick={fetchRecentNotifs}>
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent className="max-h-[420px] overflow-y-auto overscroll-contain p-0">
          <div className="sticky top-0 z-10 hidden bg-card/95 backdrop-blur md:grid grid-cols-[2fr_0.9fr_1fr_repeat(5,0.7fr)] gap-3 px-4 py-2.5 border-b border-border text-xs text-muted-foreground font-medium">
            <span>Title</span>
            <span>Audience</span>
            <span>Sent at</span>
            <span className="text-right" title="Devices the send went to">Targeted</span>
            <span className="text-right" title="Expo accepted the message for delivery">Accepted</span>
            <span className="text-right" title="Apple / Google confirmed they took it (Expo receipt)">Delivered</span>
            <span className="text-right" title="People who tapped it (app 1.7.8+)">Opened</span>
            <span className="text-right">Failed</span>
          </div>
          <div className="divide-y divide-border">
            {recentLoading ? (
              <div className="flex items-center justify-center py-10">
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              </div>
            ) : recentNotifs.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 gap-2">
                <Bell className="h-6 w-6 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">No notifications sent yet</p>
              </div>
            ) : (
              recentNotifs.map((n) => {
                const st = n.stats && n.stats.targeted > 0 ? n.stats : null
                const legacy = !st ? n.data?.delivery : null
                const targeted = st?.targeted ?? legacy?.tokens ?? n.data?.tokenCount ?? null
                const accepted = st?.accepted ?? legacy?.ok ?? null
                const failed = st ? st.failed + st.undelivered : legacy?.failed ?? null
                const errors = st?.errors ?? legacy?.errors ?? {}
                const errorText = Object.entries(errors).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${errLabel(k)} (${k}): ${v}`).join("\n")
                const aud = n.target_user_id ? "user" : (n.audience || "all")
                return (
                  <div key={n.id} className="grid grid-cols-2 md:grid-cols-[2fr_0.9fr_1fr_repeat(5,0.7fr)] gap-1 md:gap-3 px-4 py-3 items-center hover:bg-accent/30 transition-colors">
                    <div className="col-span-2 md:col-span-1 min-w-0">
                      <p className="text-sm font-medium truncate" title={n.body}>{n.title}</p>
                      <p className="text-xs text-muted-foreground truncate">{n.body}</p>
                    </div>
                    <div>
                      <Badge variant={aud === "user" ? "outline" : "secondary"} className="text-[10px]">{AUDIENCE_LABEL[aud] ?? aud}</Badge>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {n.sent_at
                        ? istString(n.sent_at, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }, "en-US")
                        : <span className="text-amber-500">Pending</span>}
                    </span>
                    <span className="text-xs tabular-nums md:text-right">{targeted ?? "—"}<span className="md:hidden text-muted-foreground"> targeted</span></span>
                    <span className="text-xs tabular-nums md:text-right text-success">{accepted ?? "—"}<span className="md:hidden text-muted-foreground"> accepted</span></span>
                    <span className="text-xs tabular-nums md:text-right" title={st?.pending_receipts ? `${st.pending_receipts} receipts not read yet` : undefined}>
                      {st ? <>{st.delivered}{st.pending_receipts > 0 && <span className="text-muted-foreground"> (+{st.pending_receipts}…)</span>}</> : "—"}
                      <span className="md:hidden text-muted-foreground"> delivered</span>
                    </span>
                    <span className="text-xs tabular-nums md:text-right">
                      {st ? <>{st.opened} <span className="text-muted-foreground">({pctOf(st.opened, st.delivered || st.accepted)})</span></> : "—"}
                      <span className="md:hidden text-muted-foreground"> opened</span>
                    </span>
                    <span className="text-xs tabular-nums md:text-right" title={errorText || "No errors"}>
                      {failed != null ? <span className={failed > 0 ? "text-destructive" : "text-muted-foreground"}>{failed}</span> : "—"}
                      {failed ? <span className="block text-[10px] text-muted-foreground truncate">{errLabel(Object.entries(errors).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "")}</span> : null}
                    </span>
                  </div>
                )
              })
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
