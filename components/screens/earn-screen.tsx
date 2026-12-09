"use client"

import { useMemo, useState } from "react"
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts"
import { Check, Eye, EyeOff, HandCoins, MousePointerClick, Send, UserPlus, Wallet, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useApi } from "@/lib/api-cache"
import { PageHeader, Panel, PanelHeader, StatCard, KpiGrid, Segmented, SearchField, EmptyState, chartTooltip, axisTick, gridStroke, SERIES } from "@/components/ui/dashboard"
import type { EarnPayload, EarnSharer, PayoutRequest } from "@/app/api/earn-program/route"

/**
 * Share & Earn: the website's "Earn money while applying" page. Funnel (sidebar click → page →
 * questions → shared → link clicks), how people share, colleges, and one row per sharer with their
 * clicks, joins, paying friends and the 20% owed, plus where to send it.
 */

const fmt = (minor: number, cur: string) => {
  try { return new Intl.NumberFormat(cur === "INR" ? "en-IN" : "en-US", { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(minor / 100) }
  catch { return `${(minor / 100).toFixed(2)} ${cur}` }
}
const money = (m: Record<string, number>) => {
  const p = Object.entries(m).filter(([, v]) => v > 0).map(([c, v]) => fmt(v, c))
  return p.length ? p.join(" + ") : "—"
}

const SOURCE: Record<string, string> = {
  sidebar: "Sidebar card (desktop)", "more-sheet": "More menu (phone)", topbar: "Top bar chip (phone)",
  "whatsapp-invite": "WhatsApp: invite message", "copy-message": "Copied the message", "copy-link": "Copied the link", "share-sheet": "Phone share sheet",
  laid_off: "Laid off", student: "In college", working: "Working, switching", other: "Something else",
  upi: "UPI", bank_in: "Indian bank", bank_us: "US bank", invite: "Invite link",
  usa: "USA sheet", bengaluru: "Bengaluru sheet", delhi: "Gurgaon & Delhi sheet", "mumbai-pune": "Mumbai & Pune sheet", hyderabad: "Hyderabad sheet",
}
const label = (s: string) => SOURCE[s] ?? (s.startsWith("whatsapp-sheet:") ? `WhatsApp: ${SOURCE[s.slice(15)] ?? s.slice(15)}` : s.startsWith("copy-sheet:") ? `Copied: ${SOURCE[s.slice(11)] ?? s.slice(11)}` : s)

function Funnel({ steps }: { steps: { name: string; people: number; total: number; note?: string }[] }) {
  const top = steps[0]?.people || 0
  return (
    <div className="grid grid-cols-1 divide-y divide-border md:grid-cols-5 md:divide-x md:divide-y-0">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].people : null
        const conv = prev ? Math.round((s.people / prev) * 100) : null
        return (
          <div key={s.name} className="flex flex-col gap-2 px-5 py-5">
            <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-foreground">{i + 1}</span>{s.name}
            </span>
            <div className="flex items-baseline gap-2"><span className="num text-2xl font-semibold">{s.people.toLocaleString()}</span><span className="text-xs text-muted-foreground">people</span></div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted/60">
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, top ? (s.people / top) * 100 : 0)}%`, opacity: 1 - i * 0.12 }} />
            </div>
            <span className="text-[11px] tabular-nums text-muted-foreground">{conv === null ? `${s.total.toLocaleString()} times in all` : `${conv}% of the step before · ${s.total.toLocaleString()} times`}</span>
            {s.note && <span className="text-[11px] text-muted-foreground">{s.note}</span>}
          </div>
        )
      })}
    </div>
  )
}

function Breakdown({ title, rows }: { title: string; rows: { source: string; total: number; people: number }[] }) {
  return (
    <div className="flex flex-col gap-2 px-5 py-4">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      {rows.length === 0 ? <span className="text-sm text-muted-foreground">Nothing yet</span> : (
        <table className="w-full text-sm"><tbody>
          {rows.map((r) => (
            <tr key={r.source} className="border-b border-border/60 last:border-0">
              <td className="py-1.5">{label(r.source)}</td>
              <td className="py-1.5 text-right tabular-nums">{r.people.toLocaleString()} <span className="text-xs text-muted-foreground">people</span></td>
              <td className="w-16 py-1.5 text-right tabular-nums text-muted-foreground">{r.total.toLocaleString()}×</td>
            </tr>
          ))}
        </tbody></table>
      )}
    </div>
  )
}

function PayoutCell({ p }: { p: EarnSharer["payout"] }) {
  const [show, setShow] = useState(false)
  if (!p) return <span className="text-muted-foreground">Not added</span>
  const hide = (v: string | null) => (v ? (show ? v : `•••• ${v.slice(-4)}`) : "")
  const line = p.method === "upi" ? `UPI ${p.upiId}`
    : p.method === "bank_in" ? `${p.bankName ? p.bankName + " · " : ""}IFSC ${p.ifsc} · A/c ${hide(p.accountNumber)}`
    : `${p.bankName ? p.bankName + " · " : ""}${p.accountType ?? "checking"} · routing ${hide(p.routingNumber)} · A/c ${hide(p.accountNumber)}`
  return (
    <div className="flex items-start gap-1.5">
      <div className="min-w-0">
        <div className="font-medium">{p.payeeName}</div>
        <div className="select-all break-all text-xs text-muted-foreground">{line}</div>
      </div>
      {p.method !== "upi" && (
        <button type="button" onClick={() => setShow((s) => !s)} className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground" title={show ? "Hide numbers" : "Show full numbers"}>
          {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      )}
    </div>
  )
}

function RequestPayTo({ p }: { p: PayoutRequest["payout"] }) {
  const [show, setShow] = useState(false)
  const hide = (v: string | null) => (v ? (show ? v : `•••• ${v.slice(-4)}`) : "")
  const line = p.method === "upi" ? `UPI ${p.upi_id}`
    : p.method === "bank_in" ? `${p.bank_name ? p.bank_name + " · " : ""}IFSC ${p.ifsc} · A/c ${hide(p.account_number)}`
    : `${p.bank_name ? p.bank_name + " · " : ""}US ${p.account_type ?? "checking"} · routing ${hide(p.routing_number)} · A/c ${hide(p.account_number)}`
  return (
    <div className="flex items-start gap-1.5">
      <div className="min-w-0">
        <div className="font-medium">{p.payee_name}</div>
        <div className="select-all break-all text-xs text-muted-foreground">{line}</div>
      </div>
      {p.method !== "upi" && (
        <button type="button" onClick={() => setShow((s) => !s)} className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground" title={show ? "Hide numbers" : "Show full numbers"}>
          {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      )}
    </div>
  )
}

function PayoutRequests({ rows, onChanged }: { rows: PayoutRequest[]; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [view, setView] = useState<"requested" | "all">("requested")
  const shown = view === "requested" ? rows.filter((r) => r.status === "requested") : rows
  const open = rows.filter((r) => r.status === "requested")
  const openTotal: Record<string, number> = {}
  for (const r of open) for (const [c, v] of Object.entries(r.amounts)) openTotal[c] = (openTotal[c] ?? 0) + v
  async function set(id: string, status: "paid" | "rejected" | "requested") {
    if (status === "rejected" && !window.confirm("Reject this payout request? The amount goes back to their balance.")) return
    setBusy(id)
    try {
      const r = await fetch("/api/earn-program", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) })
      if (!r.ok) alert((await r.json().catch(() => ({}))).error || "Couldn't update")
      onChanged()
    } finally { setBusy(null) }
  }
  return (
    <Panel>
      <PanelHeader
        title={`Payout requests${open.length ? ` · ${open.length} to pay` : ""}`}
        description={open.length ? `To send this week: ${money(openTotal)}. Pay them by UPI or bank, then mark paid.` : "Sharers ask for their balance from the Earn page. Payouts go out weekly."}
        actions={<Segmented value={view} onChange={setView} options={[{ value: "requested", label: "To pay" }, { value: "all", label: "All" }]} />}
      />
      {shown.length === 0 ? <EmptyState icon={Wallet} title={view === "requested" ? "Nothing to pay right now" : "No payout requests yet"} /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Person</th>
                <th className="px-3 py-2 text-right font-medium">Amount</th>
                <th className="px-4 py-2 font-medium">Pay to</th>
                <th className="px-4 py-2 font-medium">Requested</th>
                <th className="px-4 py-2 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-b border-border/60 align-top last:border-0">
                  <td className="px-4 py-3">
                    <div className="font-medium">{r.name}</div>
                    <div className="text-xs text-muted-foreground">{[r.email, r.phone].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums">{money(r.amounts)}</td>
                  <td className="max-w-[320px] px-4 py-3 text-xs"><RequestPayTo p={r.payout} /></td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{new Date(r.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</td>
                  <td className="px-4 py-3 text-right">
                    {r.status === "requested" ? (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => set(r.id, "rejected")}><X className="h-3.5 w-3.5" />Reject</Button>
                        <Button size="sm" disabled={busy === r.id} onClick={() => set(r.id, "paid")}><Check className="h-3.5 w-3.5" />Mark paid</Button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-end gap-1 text-xs">
                        <span className={r.status === "paid" ? "font-semibold text-success" : "text-muted-foreground"}>{r.status === "paid" ? `Paid ${r.paidAt ? new Date(r.paidAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : ""}` : "Rejected"}</span>
                        <button className="text-muted-foreground underline-offset-2 hover:underline" disabled={busy === r.id} onClick={() => set(r.id, "requested")}>Undo</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

type Sort = "paid" | "clicks" | "shares" | "recent"

export function EarnScreen() {
  const [range, setRange] = useState<"30d" | "all">("30d")
  const [sort, setSort] = useState<Sort>("paid")
  const [q, setQ] = useState("")
  const { data, error, isLoading, refresh } = useApi<EarnPayload>(`/api/earn-program?range=${range}`)
  const st = data?.steps ?? {}
  const get = (k: string) => st[k] ?? { total: 0, people: 0 }
  const src = data?.bySource ?? {}

  const sharers = useMemo(() => {
    const term = q.trim().toLowerCase()
    const rows = (data?.sharers ?? []).filter((s) => !term || [s.name, s.email, s.phone, s.code, s.college].some((v) => v?.toLowerCase().includes(term)))
    const by: Record<Sort, (a: EarnSharer, b: EarnSharer) => number> = {
      paid: (a, b) => b.paid - a.paid || b.joined - a.joined || b.clicks - a.clicks,
      clicks: (a, b) => b.clicks - a.clicks,
      shares: (a, b) => b.shares - a.shares,
      recent: (a, b) => (b.firstSeen ?? "").localeCompare(a.firstSeen ?? ""),
    }
    return [...rows].sort(by[sort])
  }, [data, q, sort])

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Growth"
        title="Share & Earn"
        description="irisjobs.live/app/earn: people earn 20% of what friends who join with their link pay on the website. Tracking started 9 Dec 2026."
        actions={<Segmented value={range} onChange={setRange} options={[{ value: "30d", label: "Last 30 days" }, { value: "all", label: "All time" }]} />}
      />
      {(error || data?.error) && <div className="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">Couldn&apos;t load: {data?.error || error?.message}</div>}

      <PayoutRequests rows={data?.payoutRequests ?? []} onChanged={() => void refresh()} />

      <KpiGrid cols={5}>
        <StatCard label="Opened Earn" value={isLoading ? "…" : get("earn_view").people.toLocaleString()} icon={HandCoins} footnote={`${get("earn_nav_click").people.toLocaleString()} clicked the sidebar/menu entry`} />
        <StatCard label="Shared" value={isLoading ? "…" : get("earn_share").people.toLocaleString()} icon={Send} footnote={`${get("earn_share").total.toLocaleString()} shares in all`} />
        <StatCard label="Link clicks" value={isLoading ? "…" : (get("ref_link_click").total + get("sheet_link_click").total).toLocaleString()} icon={MousePointerClick} footnote={`${get("ref_link_click").total} invite · ${get("sheet_link_click").total} sheet`} />
        <StatCard label="Joined via sharers" value={isLoading ? "…" : (data?.totals.joined ?? 0).toLocaleString()} icon={UserPlus} footnote={`${data?.totals.paid ?? 0} paid · ${money(data?.totals.revenue ?? {})}`} />
        <StatCard label="Owed to sharers (20%)" value={isLoading ? "…" : money(data?.totals.owed ?? {})} icon={Wallet} footnote="All-time, website payments" />
      </KpiGrid>

      <Panel>
        <PanelHeader title="Funnel" description="People (one browser or account = one person) in the selected range" />
        <Funnel steps={[
          { name: "Clicked the Earn entry", ...get("earn_nav_click"), note: "Sidebar card, phone top bar chip, More menu" },
          { name: "Opened the Earn page", ...get("earn_view"), note: "Any way in, including direct links" },
          { name: "Answered the questions", ...get("earn_onboarded") },
          { name: "Shared (WhatsApp / copy)", ...get("earn_share") },
          { name: "Saved payout details", ...get("earn_payout_saved") },
        ]} />
        <div className="grid grid-cols-1 divide-y divide-border border-t border-border md:grid-cols-3 md:divide-x md:divide-y-0">
          <Breakdown title="Where they clicked in from" rows={src.earn_nav_click ?? []} />
          <Breakdown title="How they shared" rows={src.earn_share ?? []} />
          <Breakdown title="Who they are" rows={src.earn_onboarded ?? []} />
        </div>
        <div className="grid grid-cols-1 divide-y divide-border border-t border-border md:grid-cols-3 md:divide-x md:divide-y-0">
          <Breakdown title="Clicks on shared sheet links" rows={src.sheet_link_click ?? []} />
          <Breakdown title="Payout method" rows={src.earn_payout_saved ?? []} />
          <Breakdown title="Colleges (all time)" rows={(data?.colleges ?? []).map((c) => ({ source: c.college, people: c.people, total: c.people }))} />
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="By day" />
        <div className="h-64 px-2 pb-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data?.daily ?? []}>
              <CartesianGrid vertical={false} stroke={gridStroke} />
              <XAxis dataKey="day" tick={axisTick} tickFormatter={(d: string) => d.slice(5)} />
              <YAxis tick={axisTick} allowDecimals={false} width={32} />
              <Tooltip contentStyle={chartTooltip} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="earn_view" name="Earn page views" fill={SERIES[0]} radius={[3, 3, 0, 0]} />
              <Bar dataKey="earn_share" name="Shares" fill={SERIES[1]} radius={[3, 3, 0, 0]} />
              <Bar dataKey="ref_link_click" name="Invite link clicks" fill={SERIES[2]} radius={[3, 3, 0, 0]} />
              <Bar dataKey="sheet_link_click" name="Sheet link clicks" fill={SERIES[3]} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="Sharers"
          description="Everyone who answered the Earn questions or shared. Clicks, joins and payments are all-time."
          actions={<div className="flex flex-wrap items-center gap-2">
            <SearchField value={q} onChange={setQ} placeholder="Name, email, code, college…" />
            <Segmented value={sort} onChange={setSort} options={[{ value: "paid", label: "Paid" }, { value: "clicks", label: "Clicks" }, { value: "shares", label: "Shares" }, { value: "recent", label: "Newest" }]} />
          </div>}
        />
        {sharers.length === 0 ? <EmptyState icon={HandCoins} title={isLoading ? "Loading…" : "No sharers yet"} /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Person</th>
                  <th className="px-4 py-2 font-medium">Who</th>
                  <th className="px-3 py-2 text-right font-medium">Shares</th>
                  <th className="px-3 py-2 text-right font-medium">Clicks</th>
                  <th className="px-3 py-2 text-right font-medium">Joined</th>
                  <th className="px-3 py-2 text-right font-medium">Paid</th>
                  <th className="px-3 py-2 text-right font-medium">Owed (20%)</th>
                  <th className="px-4 py-2 font-medium">Pay to</th>
                </tr>
              </thead>
              <tbody>
                {sharers.map((s) => (
                  <tr key={s.userId} className="border-b border-border/60 align-top last:border-0">
                    <td className="px-4 py-3">
                      <div className="font-medium">{s.name}</div>
                      <div className="text-xs text-muted-foreground">{[s.email, s.phone].filter(Boolean).join(" · ")}</div>
                      {s.code && <div className="font-mono text-xs text-muted-foreground">{s.code}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {s.segment ? label(s.segment) : "—"}
                      {s.college && <div className="text-muted-foreground">{s.college}{s.gradYear ? ` · ${s.gradYear}` : ""}</div>}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums" title={Object.entries(s.sharesBy).map(([k, v]) => `${label(k)}: ${v}`).join("\n")}>{s.shares}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{s.clicks}<div className="text-[11px] text-muted-foreground">{s.clickPeople} people</div></td>
                    <td className="px-3 py-3 text-right tabular-nums">{s.joined}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{s.paid}<div className="text-[11px] text-muted-foreground">{money(s.revenue)}</div></td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums">{money(s.owed)}</td>
                    <td className="max-w-[280px] px-4 py-3 text-xs"><PayoutCell p={s.payout} /></td>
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
