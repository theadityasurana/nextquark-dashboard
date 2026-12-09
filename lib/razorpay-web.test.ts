import { describe, it, expect } from "vitest"
import { razorpayCharges, razorpayTotals, INR_PER_USD } from "@/lib/revenue"
import { razorpayAttempts, type RazorpayPaymentRow } from "@/lib/razorpay-web"

const row = (o: Partial<RazorpayPaymentRow>): RazorpayPaymentRow => ({
  payment_id: "pay_1", user_id: "u1", status: "captured", kind: "subscription", plan: "pro", period: "monthly",
  charge_type: "new", subscription_id: "sub_1", amount: 89900, currency: "INR", fee: 2122, amount_refunded: 0,
  promo_code: "IRIS10", discount_percent: 10, email: "a@b.c", created_at: "2026-12-10T10:00:00Z", ...o,
})

describe("razorpay revenue", () => {
  it("turns a captured payment into a net USD charge after Razorpay's fee", () => {
    const [c] = razorpayCharges([row({})])
    expect(c.source).toBe("razorpay")
    expect(c.plan).toBe("pro")
    expect(c.kind).toBe("new")
    expect(c.grossUSD).toBeCloseTo(899 / INR_PER_USD, 6)
    expect(c.feeUSD).toBeCloseTo(21.22 / INR_PER_USD, 6)
    expect(c.usd).toBeCloseTo((899 - 21.22) / INR_PER_USD, 6)
    expect(c.discountUSD).toBeCloseTo((899 / 0.9 - 899) / INR_PER_USD, 6)
    expect(c.exact).toBe(true)
  })

  it("skips failed and fully refunded payments, and subtracts partial refunds", () => {
    const cs = razorpayCharges([
      row({ payment_id: "a", status: "failed" }),
      row({ payment_id: "b", status: "refunded", amount_refunded: 89900 }),
      row({ payment_id: "c", status: "partially_refunded", amount_refunded: 9900 }),
    ])
    expect(cs.map((c) => c.id)).toEqual(["c"])
    expect(cs[0].amount).toBe(800)
  })

  it("labels Trial, renewals and one-time purchases", () => {
    const [t, r, l] = razorpayCharges([
      row({ payment_id: "t", plan: "trial", period: "biweekly" }),
      row({ payment_id: "r", charge_type: "renewal" }),
      row({ payment_id: "l", kind: "lifetime", plan: "lifetime", period: "once", subscription_id: null }),
    ])
    expect(t.plan).toBe("trial")
    expect(r.kind).toBe("renewal")
    expect(l.plan).toBeNull()
  })

  it("totals include refunds", () => {
    const rows = [row({}), row({ payment_id: "x", status: "refunded", amount_refunded: 89900 })]
    const t = razorpayTotals(rows, razorpayCharges(rows))
    expect(t.payments).toBe(1)
    expect(t.refundedUSD).toBeCloseTo(899 / INR_PER_USD, 6)
  })

  it("maps attempts for the checkout list", () => {
    const [a, b] = razorpayAttempts([row({ status: "failed", created_at: "2026-12-09T00:00:00Z" }), row({ payment_id: "p2" })])
    expect(a.status).toBe("succeeded")
    expect(a.plan).toBe("pro/monthly")
    expect(b.status).toBe("failed")
  })
})
