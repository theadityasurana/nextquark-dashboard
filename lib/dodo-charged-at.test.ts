import { describe, it, expect } from "vitest"
import { chargedAt } from "@/lib/revenue"

describe("chargedAt", () => {
  it("uses the success time for a UPI autopay renewal initiated a day earlier", () => {
    expect(chargedAt("2026-12-16T14:44:15.737785Z", "2026-12-17T20:09:00.200398Z")).toBe("2026-12-17T20:09:00.200Z")
  })
  it("keeps Dodo's time when there is no success event", () => {
    expect(chargedAt("2026-12-16T14:44:15.737785Z", undefined)).toBe("2026-12-16T14:44:15.737785Z")
  })
  it("never moves a charge earlier or accepts an unreadable time", () => {
    expect(chargedAt("2026-12-16T14:44:15Z", "2026-12-16T10:00:00Z")).toBe("2026-12-16T14:44:15Z")
    expect(chargedAt("2026-12-16T14:44:15Z", "garbage")).toBe("2026-12-16T14:44:15Z")
  })
})
