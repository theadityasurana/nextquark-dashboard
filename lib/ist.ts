export const IST = "Asia/Kolkata"

export function dateInIst(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: IST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(typeof iso === "string" ? new Date(iso) : iso)
}

export function hourInIst(iso: string | Date): number {
  const h = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST,
    hour: "2-digit",
    hourCycle: "h23",
  }).format(typeof iso === "string" ? new Date(iso) : iso)
  return Number.parseInt(h, 10)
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
  const name = new Intl.DateTimeFormat("en-US", { timeZone: IST, weekday: "short" }).format(toDate(d))
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(name)
}
