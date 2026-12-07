/** Types and labels for Sales & Outreach → Checkout, safe to use in the browser. */
import type { FormattedPhone } from "@/lib/outreach"

export type CheckoutStatus = "paid" | "failed" | "unpaid"

export interface CheckoutLead {
  userId: string
  name: string
  firstName: string
  email: string | null
  phone: FormattedPhone | null
  whatsappUrl: string | null
  location: string | null
  international: boolean
  /** Latest time they were sent to (or paid on) the Dodo page. */
  lastAt: string
  firstAt: string
  visits: number
  plans: string[]
  status: CheckoutStatus
  /** Last failed / unfinished payment reason we know of, e.g. "failed", "requires_payment_method". */
  lastAttemptStatus: string | null
  paidBefore: boolean
  contacted: boolean
  contactedAt: string | null
}

const PLAN_LABEL: Record<string, string> = { lifetime: "Lifetime" }
export function planLabel(p: string): string {
  if (PLAN_LABEL[p]) return PLAN_LABEL[p]
  if (p.startsWith("topup")) return p.includes(":") ? `Top-up · ${p.split(":")[1]} credits` : "Top-up"
  const [plan, period] = p.split("/")
  return `${plan.charAt(0).toUpperCase()}${plan.slice(1)}${period ? ` · ${period}` : ""}`
}

export type Touch = { at: string; plan: string | null; status: string | null }
