/**
 * Automatic load shedding: when the database is under pressure, background work backs off,
 * then resumes by itself. The decisions live in SQL (scripts/110_load_shed.sql) so the
 * scheduler, the dashboard and edge functions all follow the same rule. This file is the
 * TypeScript side: types, the plain-language descriptions shown in Settings, and the
 * helpers the dispatcher and the API use.
 */
import type { SupabaseClient } from "@supabase/supabase-js"

export type Level = "normal" | "busy" | "critical"
export type GroupMode = "auto" | "run" | "pause"
export type FromLevel = "busy" | "critical"

export interface GroupConfig { mode?: GroupMode; from?: FromLevel }
export interface LoadShedConfig {
  enabled: boolean
  /** auto = follow the database; force_normal = pretend all is well; force_shed = hold everything back now. */
  mode: "auto" | "force_normal" | "force_shed"
  busyAt: number
  criticalAt: number
  resumeBelow: number
  resumeAfterMin: number
  dispatchBusyPercent?: number
  dispatchCriticalMax?: number
  groups: Record<string, GroupConfig>
}

export const DEFAULT_CONFIG: LoadShedConfig = {
  enabled: true, mode: "auto", busyAt: 75, criticalAt: 90, resumeBelow: 65, resumeAfterMin: 3,
  dispatchBusyPercent: 50, dispatchCriticalMax: 1, groups: {},
}

export interface LoadShedState {
  level: Level; since: string; below_since: string | null
  conns: number | null; max_conns: number | null; active: number | null; waiting: number | null
  longest_s: number | null; ratio: number | null; checked_at: string; reason: string | null
}
export interface LoadShedLogRow { at: string; kind: "level" | "skip"; level: Level | null; group_name: string | null; detail: string | null }
export interface LoadShedStatus {
  config: LoadShedConfig
  effective: Level
  state: LoadShedState
  skips24h: Record<string, number>
  lastSkip: Record<string, string>
  log: LoadShedLogRow[]
  gatedJobs: string[]
}

/** One scheduled job (or the application starter) that the protection can hold back. */
export interface ShedGroup {
  id: string
  label: string
  /** The scheduled job it controls, as named in the database scheduler. */
  job: string
  schedule: string
  /** What it does, in plain words. */
  what: string
  /** What users or you notice while it is held back. */
  whilePaused: string
  /** What happens when it is allowed to run. */
  whileRunning: string
  defaultFrom: FromLevel
  /** The starter of application runs is slowed down instead of stopped. */
  throttle?: boolean
}

export const SHED_GROUPS: ShedGroup[] = [
  {
    id: "dispatch", label: "Starting applications", job: "dispatch-applications", schedule: "every minute", throttle: true, defaultFrom: "busy",
    what: "Every minute the dashboard starts the next waiting applications, up to the number you set on the Queue page.",
    whilePaused: "Fewer applications start at once (see the two numbers below). Ones already running are never stopped. People wait a little longer; nothing is lost.",
    whileRunning: "Applications start at your normal number.",
  },
  {
    id: "company-sync", label: "Company job sync (database function)", job: "process-sync", schedule: "every 30 min", defaultFrom: "busy",
    what: "Pulls new and changed jobs from company career pages into your jobs list. It writes a lot to the database.",
    whilePaused: "New jobs show up later. Nobody loses anything; the sync catches up once the database is calm.",
    whileRunning: "The sync runs on its normal schedule.",
  },
  {
    id: "job-sync", label: "Company job sync (dashboard)", job: "process-job-sync", schedule: "every 10 min", defaultFrom: "busy",
    what: "The dashboard's own sync worker. It takes the companies that are due and updates their jobs, two at a time.",
    whilePaused: "Same as above: new jobs arrive later, nothing is lost.",
    whileRunning: "It picks up due companies every 10 minutes.",
  },
  {
    id: "feed-refresh", label: "Job feed refresh", job: "refresh-job-feeds-cron", schedule: "every 4 hours", defaultFrom: "busy",
    what: "Rebuilds the saved job lists that make the app's feed open fast. It runs many searches in a row, so it is heavy.",
    whilePaused: "The saved feeds get a little older; the app still builds feeds live when needed.",
    whileRunning: "Feeds are refreshed on schedule.",
  },
  {
    id: "user-platforms", label: "Where people use Iris", job: "user-platforms", schedule: "every 30 min", defaultFrom: "busy",
    what: "Works out who was last seen on the website or in the app, for the platform labels in the dashboard.",
    whilePaused: "The platform labels in the dashboard lag a little. Users see no change.",
    whileRunning: "Labels stay current.",
  },
  {
    id: "daily-reports", label: "Daily Iris reports", job: "generate-iris-reports-daily", schedule: "daily at 12:30 IST", defaultFrom: "busy",
    what: "Builds each person's daily Iris report.",
    whilePaused: "That day's reports can be skipped if the database stays busy at that time. Set this to Always run if reports matter more than speed.",
    whileRunning: "Reports are built at their usual time.",
  },
  {
    id: "admin-alerts", label: "Your alerts and desktop notifications", job: "admin-notify", schedule: "every 5 min", defaultFrom: "critical",
    what: "Checks for things that need you (outages, new payments, problems) and sends your push and desktop alerts.",
    whilePaused: "You may get alerts late, and in the worst moments you could miss that something is wrong. This is why it only pauses at Critical by default.",
    whileRunning: "Alerts arrive within about 5 minutes.",
  },
]

export const LEVEL_TEXT: Record<Level, { label: string; short: string; long: string }> = {
  normal: { label: "Normal", short: "All good", long: "The database has plenty of room. Everything runs as usual." },
  busy: { label: "Busy", short: "Protecting the database", long: "The database is getting full. Heavy background work is paused and fewer applications start, so people using the app keep getting through." },
  critical: { label: "Critical", short: "Emergency protection", long: "The database is almost out of connections. Nearly all background work is paused and only one application starts at a time." },
}

/** Merge a saved config over the defaults and keep only sane numbers. */
export function cleanConfig(input: Partial<LoadShedConfig> | null | undefined): LoadShedConfig {
  const c = { ...DEFAULT_CONFIG, ...(input ?? {}) }
  const num = (v: unknown, min: number, max: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d }
  const busyAt = num(c.busyAt, 30, 95, 75)
  const criticalAt = Math.max(busyAt + 5, num(c.criticalAt, 40, 99, 90))
  const groups: Record<string, GroupConfig> = {}
  for (const g of SHED_GROUPS) {
    const raw = (c.groups ?? {})[g.id]
    if (!raw) continue
    const mode: GroupMode = raw.mode === "run" || raw.mode === "pause" ? raw.mode : "auto"
    const from: FromLevel | undefined = raw.from === "busy" || raw.from === "critical" ? raw.from : undefined
    if (mode !== "auto" || from) groups[g.id] = { mode, ...(from ? { from } : {}) }
  }
  return {
    enabled: c.enabled !== false,
    mode: c.mode === "force_normal" || c.mode === "force_shed" ? c.mode : "auto",
    busyAt, criticalAt,
    resumeBelow: Math.min(busyAt - 5, num(c.resumeBelow, 10, 90, 65)),
    resumeAfterMin: num(c.resumeAfterMin, 1, 30, 3),
    dispatchBusyPercent: num(c.dispatchBusyPercent, 10, 100, 50),
    dispatchCriticalMax: num(c.dispatchCriticalMax, 0, 20, 1),
    groups,
  }
}

/**
 * How many applications the dispatcher may start now. Normal = the number it already had.
 * If the database cannot even answer, treat it as critical: start at most one.
 */
export async function loadShedCapacity(db: Pick<SupabaseClient, "rpc">, max: number | null): Promise<number | null> {
  try {
    const { data, error } = await db.rpc("load_shed_capacity", { p_max: max })
    if (error) throw new Error(error.message)
    return data === null || data === undefined ? max : Number(data)
  } catch {
    return max === null ? 1 : Math.min(1, max)
  }
}
