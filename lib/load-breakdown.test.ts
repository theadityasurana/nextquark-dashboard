import { describe, it, expect } from "vitest"
import { summarizeBreakdown, type RawRow } from "./load-breakdown"

const rows: RawRow[] = [
  { bucket: "2026-12-17T10:00:00Z", category: "feed", who: "people", requests: 100, db_ms: 300_000, failed: 10 },
  { bucket: "2026-12-17T10:00:00Z", category: "queue", who: "dashboard", requests: 400, db_ms: 100_000, failed: 0 },
  { bucket: "2026-12-17T11:00:00Z", category: "feed", who: "people", requests: 50, db_ms: 100_000, failed: 5 },
  { bucket: "2026-12-17T11:00:00Z", category: "feed", who: "dashboard", requests: 5, db_ms: 0, failed: 0 },
]

describe("summarizeBreakdown", () => {
  const b = summarizeBreakdown(rows)
  it("totals database time and requests", () => {
    expect(b.totalDbSeconds).toBe(500)
    expect(b.totalRequests).toBe(555)
    expect(b.totalFailed).toBe(15)
  })
  it("ranks kinds of request by share of database time", () => {
    expect(b.byCategory.map((c) => [c.id, c.sharePct])).toEqual([["feed", 80], ["queue", 20]])
    expect(b.byCategory[0].label).toBe("Job feed searches")
  })
  it("splits by who asked", () => {
    expect(b.bySource.find((s) => s.id === "people")?.sharePct).toBe(80)
    expect(b.bySource.find((s) => s.id === "dashboard")?.sharePct).toBe(20)
  })
  it("builds a timeline in time order, in seconds", () => {
    expect(b.timeline.map((t) => [t.bucket, t.total])).toEqual([["2026-12-17T10:00:00Z", 400], ["2026-12-17T11:00:00Z", 100]])
    expect(b.timeline[0].feed).toBe(300)
  })
  it("says how much of each kind comes from the dashboard side", () => {
    expect(b.dashboardShareByCategory).toMatchObject({ queue: 100, feed: 0 })
  })
  it("copes with no data", () => {
    const e = summarizeBreakdown([])
    expect(e.totalDbSeconds).toBe(0)
    expect(e.byCategory).toEqual([])
  })
})

import { categoryLabel } from "./load-breakdown"
describe("categoryLabel", () => {
  it("names fixed kinds and individual tables", () => {
    expect(categoryLabel("feed")).toBe("Job feed searches")
    expect(categoryLabel("t:site_switches")).toBe("Table: site switches")
  })
})
