"use client"

import { useEffect, useState } from "react"
import { GroupBadge, PlatformBadge, useExperimentGroups, usePlatforms, type Group } from "@/components/iris-user-tools"
import { Check, Copy, MessageCircle, RefreshCw, Sparkles, Phone, Users, Mail, Linkedin, ExternalLink, Repeat } from "lucide-react"
import useSWR from "swr"
import { PageHeader, StatCard, KpiGrid, Meter, Segmented, Toolbar, SearchField, EmptyState, Pagination } from "@/components/ui/dashboard"
import { Spotlight } from "@/components/spotlight"
import { CheckoutLeads } from "@/components/checkout-leads"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { countWords, MAX_WORDS } from "@/lib/outreach"
import type { OutreachRow } from "@/lib/outreach-data"
import { istString } from "@/lib/ist"

type Filter = "todo" | "done" | "all" | "returning" | "international"
const RANGES = [7, 14, 30, 0] as const

function daysAgo(iso: string): string {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  return d <= 0 ? "today" : d === 1 ? "1 day ago" : `${d} days ago`
}

function CopyButton({ text, label, title }: { text: string; label?: string; title?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      title={title ?? `Copy ${label ?? ""}`.trim()}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
          setTimeout(() => setDone(false), 1200)
        } catch {}
      }}
      className="inline-flex items-center gap-1 rounded border border-border px-1.5 h-6 text-[11px] text-muted-foreground hover:text-foreground hover:border-border transition-colors"
    >
      {done ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
      {label}
    </button>
  )
}

function OutreachCard({ row, group, platform, onToggle, onSave, onRegenerate, busy }: {
  row: OutreachRow
  group?: Group
  platform?: Parameters<typeof PlatformBadge>[0]["info"]
  onToggle: (contacted: boolean) => void
  onSave: (message: string) => void
  onRegenerate: () => void
  busy: boolean
}) {
  const [draft, setDraft] = useState(row.message ?? "")
  useEffect(() => setDraft(row.message ?? ""), [row.message])
  const words = countWords(draft)
  const waUrl = row.phone?.countryCode ? `https://wa.me/${row.phone.waDigits}?text=${encodeURIComponent(draft)}` : null

  return (
    <div className={`panel min-w-0 p-3 sm:p-4 transition-colors ${row.contacted ? "opacity-70" : ""}`}>
      <div className="flex items-start gap-3">
        <Checkbox
          checked={row.contacted}
          onCheckedChange={(v) => onToggle(v === true)}
          className="mt-1"
          aria-label={row.contacted ? "Mark as not contacted" : "Mark as contacted"}
        />
        <div className="flex-1 min-w-0 space-y-2.5">
          {/* Who */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 break-words text-[15px] font-semibold tracking-tight">{row.name}</span>
            <GroupBadge group={group} />
            <PlatformBadge info={platform} />
            <span className="rounded-full bg-primary/10 text-primary px-2 py-0.5 text-[11px] font-medium tabular-nums">
              {row.jobsApplied} applied
            </span>
            {row.jobsSwiped > 0 && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground tabular-nums">{row.jobsSwiped} swiped</span>
            )}
            {row.international && (
              <span className="rounded-full bg-sky-500/12 px-2 py-0.5 text-[11px] font-medium text-sky-600 dark:text-sky-400" title="Outside India">🌍 {row.intlReason}</span>
            )}
            {row.isPremium && <span className="rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 px-2 py-0.5 text-[11px]">Premium</span>}
            <span className="text-[11px] text-muted-foreground">joined {daysAgo(row.signedUpAt)}</span>
            {row.returnedAfterDays >= 1 && (
              <span className="rounded-full bg-success/12 px-2 py-0.5 text-[11px] font-medium text-success" title={row.lastSignInAt ? `Last sign-in ${istString(row.lastSignInAt)}` : undefined}>
                Came back after {row.returnedAfterDays}d · last seen {daysAgo(row.lastSignInAt ?? row.lastActive ?? row.signedUpAt)}
              </span>
            )}
            {row.contacted && row.contactedAt && (
              <span className="text-[11px] text-success" title={istString(row.contactedAt)}>✓ marked contacted {daysAgo(row.contactedAt)}</span>
            )}
          </div>
          {(row.headline || row.roles.length > 0 || row.location || row.companies.length > 0) && (
            <p className="text-xs text-muted-foreground truncate">
              {[row.headline, row.roles.slice(0, 2).join(", "), row.location, row.companies.length ? `applied: ${row.companies.slice(0, 3).join(", ")}` : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}

          {/* Contact channels */}
          <div className="grid gap-x-4 gap-y-1.5 rounded-lg bg-muted px-3 py-2 text-sm lg:grid-cols-3">
            <div className="flex flex-wrap items-center gap-2">
              <Phone className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              {row.phone ? (
                <>
                  <span className="font-mono tabular-nums">{row.phone.display}</span>
                  {row.phone.assumedCountryCode && <span className="text-[11px] text-warning">(+91 assumed)</span>}
                  <CopyButton text={`${row.phone.countryCode}${row.phone.national}`} label="Full" title="Copy number with country code" />
                  {row.phone.countryCode && <CopyButton text={row.phone.countryCode} label={row.phone.countryCode} title="Copy country code" />}
                  <CopyButton text={row.phone.national} label="Number" title="Copy number without country code" />
                </>
              ) : (
                <span className="text-xs text-muted-foreground">No phone on file</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Mail className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              {row.email ? (
                <>
                  <a href={`mailto:${row.email}`} className="break-all text-[13px] hover:underline">{row.email}</a>
                  <CopyButton text={row.email} label="Copy" title="Copy email address" />
                </>
              ) : (
                <span className="text-xs text-muted-foreground">No email</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Linkedin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              {row.linkedinUrl ? (
                <>
                  <a href={row.linkedinUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all text-[13px] text-primary hover:underline">
                    {row.linkedinUrl.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")}
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                  <CopyButton text={row.linkedinUrl} label="Copy" title="Copy LinkedIn URL" />
                </>
              ) : (
                <span className="text-xs text-muted-foreground">No LinkedIn on profile</span>
              )}
            </div>
          </div>

          {/* Message */}
          {row.message === null && !draft ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              No message drafted yet.
              <Button size="sm" variant="outline" className="h-6 text-[11px] gap-1" onClick={onRegenerate} disabled={busy}>
                <Sparkles className={`h-3 w-3 ${busy ? "animate-pulse" : ""}`} /> Draft
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => draft !== (row.message ?? "") && onSave(draft)}
                rows={3}
                className="text-[13px] leading-relaxed resize-y"
              />
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-[11px] tabular-nums ${words > MAX_WORDS ? "text-destructive" : "text-muted-foreground"}`}>
                  {words}/{MAX_WORDS} words
                </span>
                <div className="flex-1" />
                <CopyButton text={draft} label="Copy message" />
                <Button size="sm" variant="outline" className="h-6 text-[11px] gap-1" onClick={onRegenerate} disabled={busy}>
                  <Sparkles className={`h-3 w-3 ${busy ? "animate-pulse" : ""}`} /> Regenerate
                </Button>
                {waUrl && (
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white px-2 h-6 text-[11px] font-medium"
                  >
                    <MessageCircle className="h-3 w-3" /> Open WhatsApp
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

type OutreachStats = { total: number; done: number; withPhone: number; withLinkedin: number; applied: number; missing: number; returning: number; returningUncontacted: number; international?: number; internationalUncontacted?: number }
type OutreachResp = { rows: OutreachRow[]; total: number; stats: OutreachStats }
const PER_PAGE = 20
const outreachFetcher = async (url: string) => {
  const res = await fetch(url, { cache: "no-store" })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error || res.statusText)
  return json
}

export function OutreachScreen() {
  const [days, setDays] = useState<number>(7)
  const [filter, setFilter] = useState<Filter>("todo")
  const [query, setQuery] = useState("")
  const [debouncedQuery, setDebouncedQuery] = useState("")
  const [page, setPage] = useState(1)
  const [actionError, setActionError] = useState<string | null>(null)
  const [drafting, setDrafting] = useState<Set<string>>(new Set())
  const [draftingAll, setDraftingAll] = useState(false)
  const [view, setView] = useState<"contacts" | "checkout">("contacts")
  // One switch for the whole page (Contacts and Checkout); remembered in this browser.
  const [uncontacted, setUncontactedState] = useState(false)
  useEffect(() => { try { setUncontactedState(localStorage.getItem("outreach-uncontacted") === "1") } catch {} }, [])
  const setUncontacted = (v: boolean) => { setUncontactedState(v); try { localStorage.setItem("outreach-uncontacted", v ? "1" : "0") } catch {}; if (v && filter === "done") setFilter("todo") }

  useEffect(() => { const t = setTimeout(() => setDebouncedQuery(query.trim()), 300); return () => clearTimeout(t) }, [query])
  useEffect(() => { setPage(1) }, [days, filter, debouncedQuery, uncontacted])

  const key = `/api/outreach?days=${days || 99999}&filter=${filter}&page=${page}&limit=${PER_PAGE}${uncontacted ? "&uncontacted=1" : ""}${debouncedQuery ? `&q=${encodeURIComponent(debouncedQuery)}` : ""}`
  const { data, error: loadError, isLoading, isValidating, mutate } = useSWR<OutreachResp>(key, outreachFetcher, { keepPreviousData: true, revalidateOnFocus: false })
  const rows = data?.rows ?? []
  const groups = useExperimentGroups(rows.map((r) => r.userId))
  const platforms = usePlatforms(rows.map((r) => r.userId))
  const stats: OutreachStats = data?.stats ?? { total: 0, done: 0, withPhone: 0, withLinkedin: 0, applied: 0, missing: 0, returning: 0, returningUncontacted: 0 }
  const error = actionError ?? (loadError ? (loadError as Error).message : null)
  const load = () => mutate()

  const patch = async (userId: string, fields: { contacted?: boolean; message?: string }) => {
    // Optimistic: update this page now, then let the server confirm.
    void mutate((prev) => prev ? {
      ...prev,
      rows: prev.rows.map((r) => r.userId === userId
        ? { ...r, ...fields, contactedAt: fields.contacted === undefined ? r.contactedAt : fields.contacted ? new Date().toISOString() : null }
        : r),
    } : prev, { revalidate: false })
    const res = await fetch("/api/outreach", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId, ...fields }) })
    if (!res.ok) setActionError("Couldn't save that change — refreshed from the server.")
    window.dispatchEvent(new Event("outreach-badge-refresh")) // sidebar number
    void mutate()
  }

  const draft = async (userIds?: string[]) => {
    if (userIds) setDrafting((s) => new Set([...s, ...userIds]))
    else setDraftingAll(true)
    try {
      const res = await fetch("/api/outreach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days: days || 99999, userIds, regenerate: !!userIds }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || res.statusText)
      await mutate()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Drafting failed")
    } finally {
      if (userIds) setDrafting((s) => { const n = new Set(s); userIds.forEach((id) => n.delete(id)); return n })
      else setDraftingAll(false)
    }
  }

  const total = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PER_PAGE))

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="mr-2 min-w-0">
          <h1 className="text-[22px] font-semibold leading-tight tracking-tight">Sales &amp; outreach</h1>
          <p className="text-[12px] text-muted-foreground">Personal notes to recent signups, plus returning users worth a direct pitch.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <button
            type="button"
            onClick={() => setUncontacted(!uncontacted)}
            aria-pressed={uncontacted}
            className={`h-8 rounded-full px-3.5 text-[13px] font-semibold transition-colors ${uncontacted ? "bg-primary text-white" : "bg-secondary text-primary"}`}
          >
            Not contacted only
          </button>
          <Segmented value={view} onChange={setView} options={[{ value: "contacts", label: "Contacts" }, { value: "checkout", label: "Checkout" }]} />
          {view === "contacts" && <Segmented value={String(days)} onChange={(v) => setDays(Number(v))} options={RANGES.map((d) => ({ value: String(d), label: d === 0 ? "All" : `${d}d` }))} />}
          {view === "contacts" && stats.missing > 0 && (
            <Button size="sm" className="h-8 gap-1.5" onClick={() => draft()} disabled={draftingAll}>
              <Sparkles className={`h-3.5 w-3.5 ${draftingAll ? "animate-pulse" : ""}`} />
              {draftingAll ? "Drafting…" : `Draft ${stats.missing} missing`}
            </Button>
          )}
          <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => load()} disabled={isValidating}>
            <RefreshCw className={`h-3.5 w-3.5 ${isValidating ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>
      </div>

      {view === "checkout" ? (
        <CheckoutLeads uncontactedOnly={uncontacted} />
      ) : (
      <>
      <Spotlight className="panel">
        <div className="grid grid-cols-2 divide-border lg:grid-cols-4 lg:divide-x">
          {[
            { l: "Signups", v: stats.total, s: `${stats.applied} applied to a job` },
            { l: "To contact", v: stats.total - stats.done, s: `${stats.withPhone} phone · ${stats.withLinkedin} LinkedIn` },
            { l: "Contacted", v: stats.done, s: `${stats.total ? Math.round((stats.done / stats.total) * 100) : 0}% of signups in range` },
            { l: "Returning", v: stats.returning, s: stats.returningUncontacted > 0 ? `${stats.returningUncontacted} not contacted` : "signed in again after a day+" },
          ].map((k) => (
            <Spotlight key={k.l} className="flex flex-col gap-0.5 px-4 py-3">
              <span className="text-[11.5px] font-medium text-muted-foreground">{k.l}</span>
              <span className="num text-[22px] font-semibold leading-tight">{isLoading && !data ? "–" : k.v.toLocaleString()}</span>
              <span className="truncate text-[11px] text-muted-foreground">{k.s}</span>
            </Spotlight>
          ))}
        </div>
      </Spotlight>

      <Toolbar>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: "todo", label: `To contact · ${stats.total - stats.done}` },
            { value: "returning", label: `Returning · ${stats.returning}` },
            { value: "international", label: `International · ${stats.international ?? 0}` },
            { value: "done", label: `Contacted · ${stats.done}` },
            { value: "all", label: `All · ${stats.total}` },
          ]}
        />
        <SearchField value={query} onChange={setQuery} placeholder="Search name, phone, email…" />
      </Toolbar>

      {filter === "international" && (
        <p className="text-xs text-muted-foreground">
          People outside India: a phone country code other than +91, or a profile location that names a place abroad.
          {stats.internationalUncontacted ? ` ${stats.internationalUncontacted} not contacted yet.` : ""}
        </p>
      )}

      {filter === "returning" && (
        <p className="text-xs text-muted-foreground">
          Ranked by interest: applications, swipes, how long after signup they came back, and how recently they were active.
          Supabase doesn&apos;t record a sign-in count, so &quot;returning&quot; means their latest sign-in or activity was at least a day after they joined.
        </p>
      )}

      {error && (
        <div className="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>
      )}

      {isLoading && !data ? (
        <div className="flex flex-col gap-3">
          {Array.from({ length: 4 }).map((_, i) => <div key={i} className="panel h-48 shimmer" />)}
        </div>
      ) : rows.length === 0 ? (
        <Spotlight className="panel">
          <EmptyState icon={MessageCircle}
            title={filter === "todo" && stats.total > 0 ? "Everyone in this range is marked contacted" : filter === "returning" ? "No returning users in this range" : filter === "international" ? "No international signups in this range" : "No signups in this range"} />
        </Spotlight>
      ) : (
        <div className={`flex max-h-[calc(100vh-17rem)] min-h-[320px] flex-col gap-2 overflow-y-auto overscroll-contain pr-1 transition-opacity ${isValidating ? "opacity-60" : ""}`}>
          {rows.map((row) => (
            <OutreachCard
              key={row.userId}
              row={row}
              group={groups[row.userId]}
              platform={platforms[row.userId]}
              busy={draftingAll || drafting.has(row.userId)}
              onToggle={(contacted) => patch(row.userId, { contacted })}
              onSave={(message) => patch(row.userId, { message })}
              onRegenerate={() => draft([row.userId])}
            />
          ))}
        </div>
      )}

      {total > PER_PAGE && (
        <div className="panel">
          <Pagination page={page} totalPages={totalPages} onPage={(p) => { setPage(p); window.scrollTo({ top: 0, behavior: "smooth" }) }}
            summary={`${(page - 1) * PER_PAGE + 1}–${Math.min(page * PER_PAGE, total)} of ${total.toLocaleString()}`} />
        </div>
      )}
      </>
      )}
    </div>
  )
}
