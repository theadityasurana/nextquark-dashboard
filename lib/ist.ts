export const IST = "Asia/Kolkata"

// IST is a fixed UTC+05:30 with no daylight saving, so plain offset math is exact.
// Building an Intl.DateTimeFormat per call was ~70x slower and timed out routes
// that bucket tens of thousands of rows (download analytics).
const IST_OFFSET_MS = 330 * 60_000
const toIstShifted = (iso: string | Date) => new Date((typeof iso === "string" ? Date.parse(iso) : iso.getTime()) + IST_OFFSET_MS)
const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n))

/** YYYY-MM-DD in IST. */
export function dateInIst(iso: string | Date): string {
  const d = toIstShifted(iso)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

/** 0–23 in IST. */
export function hourInIst(iso: string | Date): number {
  return toIstShifted(iso).getUTCHours()
}

export function startOfTodayIst(now = new Date()): Date {
  return new Date(`${dateInIst(now)}T00:00:00+05:30`)
}

export function formatIst(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    timeZone: IST,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  })
}

type DateLike = string | number | Date
const toDate = (d: DateLike) => (d instanceof Date ? d : new Date(d))

/**
 * Every time the dashboard shows is in IST, whatever machine renders it.
 * API routes run in UTC on Vercel and browsers use their own zone, so never
 * call toLocale*String / getHours / getDay without going through these.
 */
export function istString(d: DateLike, opts: Intl.DateTimeFormatOptions = {}, locale = "en-IN"): string {
  return toDate(d).toLocaleString(locale, { timeZone: IST, ...opts })
}

export function istDateString(d: DateLike, opts: Intl.DateTimeFormatOptions = {}, locale = "en-IN"): string {
  return toDate(d).toLocaleDateString(locale, { timeZone: IST, ...opts })
}

export function istTimeString(d: DateLike, opts: Intl.DateTimeFormatOptions = {}, locale = "en-IN"): string {
  return toDate(d).toLocaleTimeString(locale, { timeZone: IST, ...opts })
}

/** 0 = Sunday … 6 = Saturday, in IST. */
export function weekdayInIst(d: DateLike): number {
  return toIstShifted(toDate(d)).getUTCDay()
}
