export type SubscriberFilter = "all" | "upcoming" | "active" | "cancelled" | "expired" | "lifetime" | "grace"

export interface SubscriberFilterRow {
  plan?: string | null
  state: "active" | "cancelled" | "grace" | "lapsed" | "free"
  subscription_status?: string | null
  subscription_end_date?: string | null
}

export function matchesSubscriberFilter(row: SubscriberFilterRow, filter: SubscriberFilter): boolean {
  if (filter === "all") return true
  if (filter === "lifetime") return row.plan === "lifetime"
  if (filter === "cancelled") return row.state === "cancelled" || row.subscription_status === "cancelled"
  if (filter === "expired") return row.state === "lapsed" || row.state === "free"
  if (filter === "grace") return row.state === "grace"
  if (filter === "active") return row.state === "active"
  // Upcoming payment: still renewing, not cancelled, not lifetime, and a next charge date exists.
  return (row.state === "active" || row.state === "grace") && row.plan !== "lifetime" && !!row.subscription_end_date
}
