import { describe, it, expect } from "vitest"
import { payoutBoard, storePending } from "@/lib/payouts"

describe("payout board", () => {
  it("uses Dodo live balance and paid-out totals", () => {
    const board = payoutBoard({
      now: new Date("2026-12-30T00:00:00Z"),
      charges: [],
      dodo: { paidOutUSD: 120, balanceUSD: 45, payouts: [{ at: "2026-12-01", amountUSD: 120, status: "success" }] },
      razorpay: { netUSD: 80, settledUSD: 50 },
    })
    const dodo = board.sources.find((s) => s.id === "web")!
    expect(dodo.receivedUSD).toBe(120)
    expect(dodo.pendingUSD).toBe(45)
    const rzp = board.sources.find((s) => s.id === "razorpay")!
    expect(rzp.receivedUSD).toBe(50)
    expect(rzp.pendingUSD).toBe(30)
  })

  it("treats Play charges from the current month as still unpaid", () => {
    const pending = storePending("play", [
      { at: "2026-12-10T00:00:00Z", usd: 20 },
      { at: "2026-10-10T00:00:00Z", usd: 15 },
    ], new Date("2026-12-30T00:00:00Z"))
    expect(pending).toBe(20)
  })

  it("keeps Apple charges from the last two fiscal months unpaid", () => {
    const pending = storePending("apple", [
      { at: "2026-12-10T00:00:00Z", usd: 9 },
      { at: "2026-11-10T00:00:00Z", usd: 7 },
      { at: "2026-09-10T00:00:00Z", usd: 4 },
    ], new Date("2026-12-30T00:00:00Z"))
    expect(pending).toBe(16)
  })
})
