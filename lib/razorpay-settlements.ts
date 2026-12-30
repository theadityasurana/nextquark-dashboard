const BASE = "https://api.razorpay.com/v1"

export function razorpayConfigured() {
  return !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
}

/** Settled amount in INR major units, or null if Razorpay keys are not on this dashboard. */
export async function loadRazorpaySettledINR(): Promise<number | null> {
  if (!razorpayConfigured()) return null
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64")
  let settled = 0
  for (let skip = 0; skip < 10_000; skip += 100) {
    const res = await fetch(`${BASE}/settlements?count=100&skip=${skip}`, {
      headers: { Authorization: `Basic ${auth}` },
      cache: "no-store",
    })
    if (!res.ok) throw new Error(`Razorpay settlements ${res.status}`)
    const body = await res.json() as { items?: { amount?: number; status?: string }[] }
    const items = body.items ?? []
    for (const s of items) if (!s.status || s.status === "processed") settled += (s.amount ?? 0) / 100
    if (items.length < 100) break
  }
  return settled
}
