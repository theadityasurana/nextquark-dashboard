import { describe, it, expect } from "vitest"
import { nextCreditBalance } from "@/lib/credits-edit"

describe("credit edits", () => {
  it("sets an exact balance", () => {
    expect(nextCreditBalance(12, { set: 40 })).toBe(40)
  })
  it("adds and removes credits without going below zero", () => {
    expect(nextCreditBalance(12, { delta: 5 })).toBe(17)
    expect(nextCreditBalance(3, { delta: -10 })).toBe(0)
  })
  it("rejects a negative typed balance", () => {
    expect(nextCreditBalance(8, { set: -2 })).toBe(0)
  })
})
