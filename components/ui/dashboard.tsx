"use client"

// Shared building blocks for dashboard pages: one page header, one stat card,
// one panel, so every screen has the same hierarchy and rhythm.

import * as React from "react"
import { Area, AreaChart, ResponsiveContainer } from "recharts"
import { cn } from "@/lib/utils"
import { Spotlight } from "@/components/spotlight"
import { SortHeader } from "@/components/sort-header"
import type { SortState } from "@/lib/table-sort"

export function PageHeader({ title, description, actions, eyebrow }: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  eyebrow?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-[13px] font-semibold text-muted-foreground">{eyebrow}</div>}
        <h1 className="text-[34px] font-bold leading-[1.1] tracking-[-0.025em] text-foreground">{title}</h1>
        {description && <p className="mt-1.5 text-[15px] leading-snug text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Panel({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <Spotlight className={cn("panel overflow-hidden", className)} {...props}>
      {children}
    </Spotlight>
  )
}

export function PanelHeader({ title, description, actions, icon: Icon, className, dense }: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  icon?: React.ElementType
  className?: string
  /** Compact header for dense dashboards: smaller type, no filled icon tile. */
  dense?: boolean
}) {
  if (dense) {
    return (
      <div className={cn("flex shrink-0 items-center justify-between gap-3 border-b border-border/60 px-4 py-2.5", className)}>
        <div className="flex min-w-0 items-center gap-2">
          {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
          <h3 className="truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">{title}</h3>
          {description && <span className="hidden truncate text-[11.5px] text-muted-foreground xl:inline">{description}</span>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </div>
    )
  }
  return (
    <div className={cn("flex items-start justify-between gap-3 px-4 pt-4 pb-3", className)}>
      <div className="flex min-w-0 items-start gap-3">
        {Icon && (
          <div className="flex h-[29px] w-[29px] shrink-0 items-center justify-center rounded-[7px] bg-primary">
            <Icon className="h-4 w-4 text-white" />
          </div>
        )}
        <div className="min-w-0">
          <h3 className="text-[17px] font-semibold leading-tight tracking-[-0.022em] text-foreground">{title}</h3>
          {description && <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}

/** A fixed-height panel whose body scrolls, so a long list never stretches the page. */
export function ScrollCard({ title, description, icon, actions, className, bodyClassName, children }: {
  title: React.ReactNode
  description?: React.ReactNode
  icon?: React.ElementType
  actions?: React.ReactNode
  className?: string
  bodyClassName?: string
  children: React.ReactNode
}) {
  return (
    <Panel className={cn("flex min-h-0 flex-col", className)}>
      <PanelHeader dense title={title} description={description} icon={icon} actions={actions} />
      <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", bodyClassName)}>{children}</div>
    </Panel>
  )
}

export function Sparkline({ data, dataKey = "count", color = "var(--chart-1)", id }: {
  data: any[]
  dataKey?: string
  color?: string
  id: string
}) {
  if (!data?.length) return null
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={2} fill={`url(#spark-${id})`} dot={false} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  )
}

type Tone = "positive" | "negative" | "neutral"

export function Delta({ children, tone = "neutral" }: { children: React.ReactNode; tone?: Tone }) {
  return (
    <span className={cn(
      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-semibold tabular-nums",
      tone === "positive" && "bg-success/12 text-success",
      tone === "negative" && "bg-destructive/12 text-destructive",
      tone === "neutral" && "bg-muted text-muted-foreground",
    )}>
      {children}
    </span>
  )
}

export function StatCard({ label, value, icon: Icon, delta, deltaTone, footnote, children, live }: {
  label: string
  value: React.ReactNode
  icon?: React.ElementType
  delta?: React.ReactNode
  deltaTone?: Tone
  footnote?: React.ReactNode
  children?: React.ReactNode
  live?: boolean
}) {
  return (
    <Spotlight className="panel relative flex flex-col overflow-hidden p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-[13px] font-semibold text-muted-foreground">
          {live && (
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
            </span>
          )}
          {label}
        </span>
        {Icon && <Icon className="h-[18px] w-[18px] text-primary" />}
      </div>
      <div className="mt-2.5 flex items-baseline gap-2">
        <span className="num text-[30px] font-bold leading-none tracking-[-0.03em] text-foreground">
          {typeof value === "number" ? value.toLocaleString() : value}
        </span>
        {delta && <Delta tone={deltaTone}>{delta}</Delta>}
      </div>
      {footnote && <p className="mt-2 text-[13px] text-muted-foreground">{footnote}</p>}
      {children && <div className="mt-4">{children}</div>}
    </Spotlight>
  )
}

export function Meter({ value, max = 100, tone = "primary", className }: {
  value: number
  max?: number
  tone?: "primary" | "success" | "warning" | "destructive"
  className?: string
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0
  const color = { primary: "bg-primary", success: "bg-success", warning: "bg-warning", destructive: "bg-destructive" }[tone]
  return (
    <div className={cn("h-1 w-full overflow-hidden rounded-full bg-muted", className)}>
      <div className={cn("h-full rounded-full transition-[width] duration-500", color)} style={{ width: `${pct}%` }} />
    </div>
  )
}

export function TableHead({ columns, className, sort, onSort }: {
  columns: { label: string; className?: string; key?: string }[]
  className?: string
  sort?: SortState
  onSort?: (key: string) => void
}) {
  return (
    <div className={cn("flex items-center gap-4 border-b border-border px-4 py-2", className)}>
      {columns.map((c) => (
        c.key && onSort
          ? <SortHeader key={c.key} label={c.label} column={c.key} sort={sort ?? null} onSort={onSort} className={c.className} align={c.className?.includes("text-right") ? "right" : "left"} />
          : <span key={c.label} className={cn("eyebrow", c.className)}>{c.label}</span>
      ))}
    </div>
  )
}

export function EmptyState({ icon: Icon, title, description }: { icon?: React.ElementType; title: string; description?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {Icon && (
        <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
          <Icon className="h-6 w-6 text-muted-foreground" />
        </div>
      )}
      <p className="text-[17px] font-semibold tracking-[-0.022em] text-foreground">{title}</p>
      {description && <p className="max-w-xs text-[13px] text-muted-foreground">{description}</p>}
    </div>
  )
}

export function Segmented<T extends string>({ value, onChange, options }: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
}) {
  return (
    <div className="inline-flex h-8 items-center rounded-[9px] bg-muted p-[2px]">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-full rounded-[7px] px-3 text-[13px] transition-all duration-200",
            value === o.value
              ? "bg-white font-semibold text-foreground shadow-[0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] dark:bg-[#636366]"
              : "font-medium text-foreground hover:opacity-70",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Avatar({ name, className }: { name?: string | null; className?: string }) {
  const initials = (name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?"
  // Stable hue per name so the same person always gets the same colour.
  let h = 0
  for (const ch of name || "") h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const palettes = [
    ["#5ac8fa", "#007aff"], ["#ffcc00", "#ff9500"], ["#4cd964", "#34c759"], ["#ff5e3a", "#ff2a68"],
    ["#c86dd7", "#af52de"], ["#87fc70", "#0bd318"], ["#1ad6fd", "#1d62f0"], ["#a5adb8", "#8e8e93"],
  ]
  const [from, to] = palettes[h % palettes.length]
  return (
    <div
      className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold text-white", className)}
      style={{ background: `linear-gradient(180deg, ${from}, ${to})` }}
    >
      {initials}
    </div>
  )
}

// ── Section, toolbar and chart helpers ─────────────────────────────────────

export function Section({ title, description, actions, children, className }: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[22px] font-bold leading-tight tracking-[-0.022em] text-foreground">{title}</h2>
          {description && <p className="mt-0.5 text-[15px] text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

export function Toolbar({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center", className)}>{children}</div>
}

export function SearchField({ value, onChange, placeholder = "Search…", className }: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  className?: string
}) {
  return (
    <div className={cn("relative w-full sm:w-72", className)}>
      <svg className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-9 w-full rounded-[10px] border-0 bg-input pl-8 pr-3 text-[15px] md:text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
      />
    </div>
  )
}

export function KpiGrid({ children, cols = 4 }: { children: React.ReactNode; cols?: 3 | 4 | 5 | 6 }) {
  const c = { 3: "lg:grid-cols-3", 4: "lg:grid-cols-4", 5: "lg:grid-cols-5", 6: "lg:grid-cols-6" }[cols]
  return <div className={cn("grid grid-cols-2 gap-3 sm:gap-4", c)}>{children}</div>
}

/** Compact KPI tile for dense strips (6+ metrics). */
export function MiniStat({ label, value, dot, hint, active, onClick }: {
  label: string
  value: React.ReactNode
  dot?: string
  hint?: React.ReactNode
  active?: boolean
  onClick?: () => void
}) {
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-[13px] font-semibold text-muted-foreground">
        {dot && <span className={cn("h-2 w-2 rounded-full", dot)} />}
        {label}
      </span>
      <span className="num text-[26px] font-bold leading-none tracking-[-0.03em] text-foreground">
        {typeof value === "number" ? value.toLocaleString() : value}
      </span>
      {hint && <span className="text-[11px] text-muted-foreground">{hint}</span>}
    </>
  )
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "panel flex flex-col gap-2 px-4 py-3.5 text-left ios-press hover:bg-[color-mix(in_srgb,var(--card)_94%,var(--foreground))]",
          active && "ring-2 ring-primary",
        )}
      >
        {body}
      </button>
    )
  }
  return (
    <Spotlight className={cn("panel flex flex-col gap-2 px-4 py-3.5 text-left", active && "ring-2 ring-primary")}>
      {body}
    </Spotlight>
  )
}

export const chartTooltip = {
  backgroundColor: "var(--popover)",
  border: "none",
  borderRadius: "12px",
  backdropFilter: "blur(20px)",
  fontSize: 12,
  color: "var(--popover-foreground)",
  padding: "8px 12px",
  boxShadow: "var(--shadow-pop)",
}
export const axisTick = { fontSize: 11, fill: "var(--muted-foreground)" }
export const gridStroke = "var(--border)"
/** Ordered palette for categorical series; one hue family, then supporting hues. */
export const SERIES = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-5)", "var(--chart-4)"]

export function Pagination({ page, totalPages, onPage, summary }: {
  page: number
  totalPages: number
  onPage: (p: number) => void
  summary?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
      <span className="text-xs text-muted-foreground tabular-nums">{summary}</span>
      <div className="flex items-center gap-1.5">
        <button
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          className="h-8 rounded-full bg-secondary px-3.5 text-[13px] font-semibold text-primary transition-opacity active:opacity-60 disabled:pointer-events-none disabled:text-muted-foreground disabled:opacity-60"
        >
          Previous
        </button>
        <span className="px-2 text-xs tabular-nums text-muted-foreground">{page} / {Math.max(1, totalPages)}</span>
        <button
          disabled={page >= totalPages}
          onClick={() => onPage(page + 1)}
          className="h-8 rounded-full bg-secondary px-3.5 text-[13px] font-semibold text-primary transition-opacity active:opacity-60 disabled:pointer-events-none disabled:text-muted-foreground disabled:opacity-60"
        >
          Next
        </button>
      </div>
    </div>
  )
}

/** Placeholder rows shown while a table page loads. */
export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="divide-y divide-border" aria-busy="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3.5">
          <div className="h-8 w-8 shrink-0 rounded-full bg-muted shimmer" />
          <div className="flex flex-1 flex-col gap-1.5">
            <div className="h-3 w-1/3 rounded bg-muted shimmer" />
            <div className="h-2.5 w-1/5 rounded bg-muted/70 shimmer" />
          </div>
          <div className="hidden h-3 w-16 rounded bg-muted shimmer sm:block" />
          <div className="hidden h-5 w-20 rounded-full bg-muted shimmer md:block" />
        </div>
      ))}
    </div>
  )
}

/** Block placeholder for a chart or card body. */
export function ChartSkeleton({ className }: { className?: string }) {
  return <div className={cn("h-full min-h-40 w-full rounded-[var(--radius)] bg-muted shimmer", className)} aria-busy="true" />
}

/** Class names for Radix Tabs rendered as an underline tab bar (secondary navigation inside a page). */
export const underlineTabsList = "h-8 w-fit max-w-full justify-start gap-0 rounded-[9px] border-0 bg-muted p-[2px] overflow-x-auto scrollbar-hide"
export const underlineTabsTrigger = "flex-none h-full rounded-[7px] border-0 bg-transparent px-3 py-0 text-[13px] font-medium text-foreground shadow-none data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-[0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] dark:data-[state=active]:bg-[#636366]"
