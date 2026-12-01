import { describe, expect, it } from "vitest"
import { attemptsAllowed, parseRetryPolicy } from "./retry-policy"

describe("retry policy", () => {
  it("defaults to retries on with 3 attempts (the old fixed behaviour)", () => {
    expect(attemptsAllowed(parseRetryPolicy(undefined))).toBe(3)
    expect(attemptsAllowed(parseRetryPolicy({}))).toBe(3)
  })
  it("off means a single attempt", () => {
    expect(attemptsAllowed(parseRetryPolicy({ retriesEnabled: false, maxAttempts: 5 }))).toBe(1)
  })
  it("uses the chosen count, capped at 6", () => {
    expect(attemptsAllowed(parseRetryPolicy({ maxAttempts: 5 }))).toBe(5)
    expect(attemptsAllowed(parseRetryPolicy({ maxAttempts: 40 }))).toBe(6)
    expect(attemptsAllowed(parseRetryPolicy({ maxAttempts: "x" }))).toBe(3)
  })
})
