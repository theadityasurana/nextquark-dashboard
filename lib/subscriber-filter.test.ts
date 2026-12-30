import { describe, it, expect } from "vitest"
import { matchesSubscriberFilter, type SubscriberFilterRow } from "@/lib/subscriber-filter"

const active: SubscriberFilterRow = {
  plan: "pro",
  state: "active",
  subscription_end_date: "2027-01-16T00:00:00Z",
}
const cancelled: SubscriberFilterRow = { ...active, state: "cancelled", subscription_status: "cancelled" }
const expired: SubscriberFilterRow = { ...active, state: "lapsed", subscription_status: "expired" }
const endedCancel: SubscriberFilterRow = { ...active, state: "free", subscription_status: "cancelled" }
const grace: SubscriberFilterRow = { ...active, state: "grace" }
const lifetime: SubscriberFilterRow = { plan: "lifetime", state: "active", subscription_end_date: null }

describe("subscriber status filters", () => {
  it("keeps every listed subscriber on All", () => {
    expect(matchesSubscriberFilter(cancelled, "all")).toBe(true)
    expect(matchesSubscriberFilter(expired, "all")).toBe(true)
  })

  it("shows cancelled subscribers, including those whose paid term already ended", () => {
    expect(matchesSubscriberFilter(cancelled, "cancelled")).toBe(true)
    expect(matchesSubscriberFilter(endedCancel, "cancelled")).toBe(true)
    expect(matchesSubscriberFilter(active, "cancelled")).toBe(false)
  })

  it("shows active recurring subscribers as upcoming payments", () => {
    expect(matchesSubscriberFilter(active, "upcoming")).toBe(true)
    expect(matchesSubscriberFilter(grace, "upcoming")).toBe(true)
    expect(matchesSubscriberFilter(cancelled, "upcoming")).toBe(false)
    expect(matchesSubscriberFilter(lifetime, "upcoming")).toBe(false)
    expect(matchesSubscriberFilter(expired, "upcoming")).toBe(false)
  })

  it("treats lifetime members as active, with no upcoming payment", () => {
    expect(matchesSubscriberFilter(lifetime, "active")).toBe(true)
    expect(matchesSubscriberFilter(lifetime, "lifetime")).toBe(true)
    expect(matchesSubscriberFilter(active, "lifetime")).toBe(false)
  })

  it("shows expired and ended rows together, and grace on its own filter", () => {
    expect(matchesSubscriberFilter(expired, "expired")).toBe(true)
    expect(matchesSubscriberFilter(endedCancel, "expired")).toBe(true)
    expect(matchesSubscriberFilter(grace, "grace")).toBe(true)
    expect(matchesSubscriberFilter(active, "expired")).toBe(false)
  })
})
