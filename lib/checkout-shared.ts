/** Types and labels for Sales & Outreach → Checkout, safe to use in the browser. */
import type { FormattedPhone } from "@/lib/outreach"

export type CheckoutStatus = "paid" | "failed" | "unpaid"
export type AbandonReason = "too_expensive" | "not_sure" | "just_looking"

export interface CheckoutLead {
  userId: string
  name: string
  firstName: string
  email: string | null
  phone: FormattedPhone | null
  whatsappUrl: string | null
  location: string | null
  international: boolean
  /** Latest time they clicked Get started, were sent to payment, or paid. */
  lastAt: string
  firstAt: string
  visits: number
  plans: string[]
  status: CheckoutStatus
  /** Last failed / unfinished payment reason we know of, e.g. "failed", "requires_payment_method". */
  lastAttemptStatus: string | null
  paidBefore: boolean
  /** Tapped "Get started for ₹4" on the out-of-swipes page. */
  clickedGetStarted: boolean
  /** Reached Dodo or the Iris Razorpay checkout page, or has a payment attempt. */
  reachedPayment: boolean
  /** Latest unpaid-checkout survey answer, if they picked one. */
  abandonReason: AbandonReason | null
  /** Marked contacted AND they haven't been back to the payment page since. A return visit after that switches this off. */
  contacted: boolean
  contactedAt: string | null
  /** Was contacted earlier, but came back to the payment page afterwards, so it counts as not contacted again. */
  returnedAfterContact: boolean
}

const PLAN_LABEL: Record<string, string> = { lifetime: "Lifetime" }
export function planLabel(p: string): string {
  if (PLAN_LABEL[p]) return PLAN_LABEL[p]
  if (p.startsWith("topup")) return p.includes(":") ? `Top-up · ${p.split(":")[1]} credits` : "Top-up"
  const [plan, period] = p.split("/")
  return `${plan.charAt(0).toUpperCase()}${plan.slice(1)}${period ? ` · ${period}` : ""}`
}

const REASON_LABEL: Record<AbandonReason, string> = {
  too_expensive: "Too expensive",
  not_sure: "Not sure yet",
  just_looking: "Just looking",
}

export function abandonReasonLabel(reason: string | null | undefined): string | null {
  if (reason === "too_expensive" || reason === "not_sure" || reason === "just_looking") return REASON_LABEL[reason]
  return null
}

export function parseAbandonReason(source: string | null | undefined): AbandonReason | null {
  if (source === "too_expensive" || source === "not_sure" || source === "just_looking") return source
  return null
}

export type Touch = { at: string; plan: string | null; status: string | null }
