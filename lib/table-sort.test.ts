import { describe, it, expect } from "vitest"
import { nextSort, sortRows } from "@/lib/table-sort"

describe("table sort", () => {
  it("starts a new column ascending, then flips, then clears", () => {
    expect(nextSort(null, "plan")).toEqual({ key: "plan", dir: "asc" })
    expect(nextSort({ key: "plan", dir: "asc" }, "plan")).toEqual({ key: "plan", dir: "desc" })
    expect(nextSort({ key: "plan", dir: "desc" }, "plan")).toBe(null)
    expect(nextSort({ key: "plan", dir: "desc" }, "credits")).toEqual({ key: "credits", dir: "asc" })
  })

  it("sorts text A to Z and numbers low to high", () => {
    const rows = [{ plan: "ultra", credits: 3 }, { plan: "pro", credits: 10 }, { plan: "starter", credits: 1 }]
    expect(sortRows(rows, { key: "plan", dir: "asc" }, (r) => r.plan).map((r) => r.plan)).toEqual(["pro", "starter", "ultra"])
    expect(sortRows(rows, { key: "credits", dir: "desc" }, (r) => r.credits).map((r) => r.credits)).toEqual([10, 3, 1])
  })

  it("puts missing next-payment dates last when sorting upcoming first", () => {
    const rows = [{ end: "2027-02-01" }, { end: null }, { end: "2027-01-05" }]
    expect(sortRows(rows, { key: "next", dir: "asc" }, (r) => r.end).map((r) => r.end)).toEqual(["2027-01-05", "2027-02-01", null])
  })
})
