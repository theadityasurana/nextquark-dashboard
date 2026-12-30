import { describe, it, expect } from "vitest"
import { creditsLeft, dodoIsCancelled, monthlyRevenue, subscriptionState, withWebsiteStatus, type SubscriptionRow } from "@/lib/plans"

const paying: SubscriptionRow = {
  subscription_type: "premium",
  subscription_plan: "pro",
  subscription_status: "active",
  subscription_end_date: "2027-01-16T00:00:00Z",
  billing_period: "monthly",
  pricing_region: "IN",
}

describe("cancelled subscriptions and MRR", () => {
  it("drops a cancelled plan from monthly revenue while access is still open", () => {
    const cancelled = { ...paying, subscription_status: "cancelled" }
    expect(monthlyRevenue(cancelled)).toBe(0)
    expect(subscriptionState(cancelled)).toBe("cancelled")
  })

  it("keeps an active plan in monthly revenue", () => {
    expect(monthlyRevenue(paying)).toBe(999)
  })

  it("treats a cancelled website row as cancelled even if the profile still says active", () => {
    const row = withWebsiteStatus(paying, { status: "cancelled" })
    expect(row.subscription_status).toBe("cancelled")
    expect(monthlyRevenue(row)).toBe(0)
    expect(subscriptionState(row)).toBe("cancelled")
  })

  it("leaves an active website row alone", () => {
    expect(withWebsiteStatus(paying, { status: "active" })).toEqual(paying)
  })

  it("treats a Dodo period-end cancel as cancelled", () => {
    expect(dodoIsCancelled({ status: "active", cancel_at_next_billing_date: true })).toBe(true)
    expect(dodoIsCancelled({ status: "cancelled" })).toBe(true)
    expect(dodoIsCancelled({ status: "active", cancel_at_next_billing_date: false })).toBe(false)
  })
})

describe("credits left", () => {
  it("adds the shared wallet and any leftover website credits", () => {
    expect(creditsLeft(42, 8)).toBe(50)
  })
  it("treats missing balances as zero", () => {
    expect(creditsLeft(null, undefined)).toBe(0)
    expect(creditsLeft(-3, 5)).toBe(5)
  })
})
