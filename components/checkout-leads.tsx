"use client"

import { useMemo, useState } from "react"
import useSWR from "swr"
import { CreditCard, Mail, MessageCircle, Phone, RefreshCw, Check, Copy } from "lucide-react"
import { KpiGrid, StatCard, Segmented, Toolbar, SearchField, EmptyState } from "@/components/ui/dashboard"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { useToast } from "@/components/ui/use-toast"
import { istString } from "@/lib/ist"
import { abandonReasonLabel, planLabel, type CheckoutLead } from "@/lib/checkout-shared"

/**
 * Sales & Outreach → Checkout: people who tapped Get started after free swipes, plus everyone who reached the payment step
 * (Dodo page or the Iris checkout page for Razorpay), so the ones who didn't pay can be nudged over WhatsApp or email.
 * "Contacted" is shared with the Contacts tab.
 */
type Resp = { leads: CheckoutLead[]; trackingSince: string; error?: string }
type Filter = "unpaid" | "getstarted" | "paid" | "all"

const reachedUnpaid = (l: CheckoutLead) => l.reachedPayment && l.status !== "paid"
const getStartedOnly = (l: CheckoutLead) => l.clickedGetStarted && !l.reachedPayment

const fetcher = async (u: string): Promise<Resp> => {
  const r = await fetch(u, { cache: "no-store" })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || r.statusText)
  return j
}

function ago(iso: string): string {
  const m = Math.floor((Date.now() - Date.parse(iso)) / 60000)
  if (m < 60) return `${Math.max(1, m)}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return d === 1 ? "1 day ago" : `${d} days ago`
}

function Copier({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button type="button" title={`Copy ${label.toLowerCase()}`}
      onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1200) }}
      className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted">
      {done ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}{label}
    </button>
  )
}

const STATUS: Record<CheckoutLead["status"], { label: string; cls: string }> = {
  unpaid: { label: "Didn't pay", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  failed: { label: "Payment failed", cls: "bg-destructive/12 text-destructive" },
  paid: { label: "Paid", cls: "bg-success/12 text-success" },
}

function LeadCard({ l, onToggle }: { l: CheckoutLead; onToggle: (v: boolean) => void }) {
  const s = STATUS[l.status]
  const reason = abandonReasonLabel(l.abandonReason)
  const getStartedOnly = l.clickedGetStarted && !l.reachedPayment
  const planName = l.plans.length ? planLabel(l.plans[l.plans.length - 1]) : "a plan"
  const mailBody = getStartedOnly
    ? `Hi ${l.firstName},\n\nI saw you tapped Get started on Iris after your free swipes ran out. Did something stop you from picking a plan? Happy to help, or sort out a better price for you.\n\nAditya`
    : `Hi ${l.firstName},\n\nI saw you were about to start ${planName} on Iris but didn't finish the payment.${reason ? ` You mentioned: ${reason}.` : ""} Did something go wrong? Happy to help, or sort out a better price for you.\n\nAditya`
  return (
    <div className={`panel min-w-0 p-4 sm:p-5 ${l.contacted ? "opacity-70" : ""}`}>
      <div className="flex items-start gap-3">
        <Checkbox checked={l.contacted} onCheckedChange={(v) => onToggle(v === true)} className="mt-1" aria-label={l.contacted ? "Mark as not contacted" : "Mark as contacted"} />
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[15px] font-semibold tracking-tight">{l.name}</span>
            {getStartedOnly ? (
              <span className="rounded-full bg-violet-500/12 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:text-violet-400">Clicked Get started</span>
            ) : (
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${s.cls}`} title={l.lastAttemptStatus ? `Payment status: ${l.lastAttemptStatus}` : undefined}>{s.label}</span>
            )}
            {l.clickedGetStarted && l.reachedPayment && <span className="rounded-full bg-violet-500/12 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:text-violet-400">Clicked Get started</span>}
            {reason && <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">{reason}</span>}
            {l.paidBefore && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">paid before</span>}
            {l.international && <span className="rounded-full bg-sky-500/12 px-2 py-0.5 text-[11px] font-medium text-sky-600 dark:text-sky-400">🌍 International</span>}
            <span className="text-[11px] text-muted-foreground" title={istString(l.lastAt)}>
              {getStartedOnly ? `clicked Get started ${ago(l.lastAt)}` : `on the payment page ${ago(l.lastAt)}`}{l.visits > 1 ? ` · ${l.visits} times` : ""}
            </span>
            {l.returnedAfterContact && l.contactedAt && <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400" title={`Contacted ${istString(l.contactedAt)}, back ${istString(l.lastAt)}`}>↩ came back after you contacted them {ago(l.contactedAt)}</span>}
            {l.contacted && l.contactedAt && <span className="text-[11px] text-success" title={istString(l.contactedAt)}>✓ contacted {ago(l.contactedAt)}</span>}
          </div>
          {l.plans.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {l.plans.map((p) => <span key={p} className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{planLabel(p)}</span>)}
              {l.location && <span className="text-[12px] text-muted-foreground">{l.location}</span>}
            </div>
          )}
          <div className="flex flex-col gap-2 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              {l.phone ? (
                <>
                  <span className="font-mono tabular-nums">{l.phone.display}</span>
                  <Copier text={`${l.phone.countryCode}${l.phone.national}`} label="Full" />
                  {l.whatsappUrl && (
                    <a href={l.whatsappUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md bg-[#25d366] px-2 py-1 text-[12px] font-medium text-white hover:opacity-90">
                      <MessageCircle className="h-3.5 w-3.5" />WhatsApp
                    </a>
                  )}
                </>
              ) : <span className="text-xs text-muted-foreground">No phone on file</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              {l.email ? (
                <>
                  <a href={`mailto:${l.email}?subject=${encodeURIComponent("Your Iris plan")}&body=${encodeURIComponent(mailBody)}`}
                    className="break-all hover:underline">{l.email}</a>
                  <Copier text={l.email} label="Copy" />
                </>
              ) : <span className="text-xs text-muted-foreground">No email</span>}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function CheckoutLeads({ uncontactedOnly = false }: { uncontactedOnly?: boolean }) {
  const { data, error, isLoading, isValidating, mutate } = useSWR<Resp>("/api/outreach/checkout", fetcher, { keepPreviousData: true, revalidateOnFocus: false })
  const { toast } = useToast()
  const [filter, setFilter] = useState<Filter>("unpaid")
  const [query, setQuery] = useState("")
  // The page-wide "Not contacted only" switch applies to every number here, not just the list.
  const allLeads = data?.leads ?? []
  const leads = uncontactedOnly ? allLeads.filter((l) => !l.contacted) : allLeads
  const unpaid = leads.filter(reachedUnpaid)
  const started = leads.filter(getStartedOnly)
  const stats = {
    total: leads.length,
    unpaid: unpaid.length,
    paid: leads.filter((l) => l.status === "paid").length,
    toContact: [...unpaid, ...started].filter((l) => !l.contacted).length,
    failed: leads.filter((l) => l.status === "failed").length,
    getStarted: started.length,
    reached: leads.filter((l) => l.reachedPayment).length,
  }
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return leads
      .filter((l) => {
        if (filter === "all") return true
        if (filter === "paid") return l.status === "paid"
        if (filter === "getstarted") return getStartedOnly(l)
        return reachedUnpaid(l)
      })
      .filter((l) => !q || l.name.toLowerCase().includes(q) || (l.email ?? "").toLowerCase().includes(q) || (l.phone?.display ?? "").replace(/\s/g, "").includes(q.replace(/\s/g, "")))
  }, [leads, filter, query])

  const toggle = async (userId: string, contacted: boolean) => {
    void mutate((prev) => prev && { ...prev, leads: prev.leads.map((l) => l.userId === userId ? { ...l, contacted, contactedAt: contacted ? new Date().toISOString() : null, returnedAfterContact: false } : l) }, { revalidate: false })
    const res = await fetch("/api/outreach", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId, contacted }) }).catch(() => null)
    if (!res || !res.ok) {
      const msg = res ? ((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`) : "network error"
      toast({ title: "Couldn't save “contacted”", description: msg, variant: "destructive" })
    }
    window.dispatchEvent(new Event("outreach-badge-refresh"))
    void mutate()
  }

  return (
    <div className="flex flex-col gap-6">
      {isLoading && !data ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="panel h-32 shimmer" />)}</div>
      ) : (
        <KpiGrid>
          <StatCard label="Reached payment" value={stats.reached} icon={CreditCard} footnote={`${stats.getStarted} clicked Get started only`} />
          <StatCard label="Didn't pay" value={stats.unpaid} icon={MessageCircle} footnote={`${stats.failed} had a payment fail`} />
          <StatCard label="To contact" value={stats.toContact} icon={Phone} footnote="Get started or didn't pay, not marked contacted" />
          <StatCard label="Paid" value={stats.paid} icon={Check} footnote={`${stats.reached ? Math.round((stats.paid / stats.reached) * 100) : 0}% of people who reached payment`} />
        </KpiGrid>
      )}
      <Toolbar>
        <Segmented value={filter} onChange={setFilter} options={[
          { value: "unpaid", label: `Didn't pay · ${stats.unpaid}` },
          { value: "getstarted", label: `Get started · ${stats.getStarted}` },
          { value: "paid", label: `Paid · ${stats.paid}` },
          { value: "all", label: `All · ${stats.total}` },
        ]} />
        <SearchField value={query} onChange={setQuery} placeholder="Search name, phone, email…" />
        <Button size="sm" variant="outline" className="gap-2" onClick={() => mutate()} disabled={isValidating}>
          <RefreshCw className={`h-3.5 w-3.5 ${isValidating ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </Toolbar>
      <p className="-mt-3 text-xs text-muted-foreground">
        Didn&apos;t pay is people who reached the payment step (Dodo page, or the Iris checkout page that pays through Razorpay for buyers in India since 10 Dec 2026) and did not pay. Get started is people who tapped &quot;Get started for ₹4&quot; after free swipes and never opened payment. Get started clicks and checkout visits are tracked from 7 Dec 2026; payment attempts
        (paid, failed, left unfinished) go back to launch. If they left payment without paying, their survey answer shows on the card. &quot;Contacted&quot; is shared with the Contacts tab; if someone returns after you contacted them, the tick clears here.
      </p>
      {error && <div className="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">{(error as Error).message}</div>}
      {rows.length === 0 && !isLoading ? (
        <EmptyState icon={CreditCard} title={filter === "unpaid" ? "Nobody reached payment and left without paying" : filter === "getstarted" ? "Nobody clicked Get started without opening payment" : "Nobody here yet"} />
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {rows.map((l) => <LeadCard key={l.userId} l={l} onToggle={(v) => toggle(l.userId, v)} />)}
        </div>
      )}
    </div>
  )
}
