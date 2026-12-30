export type PayoutSourceId = "web" | "razorpay" | "play" | "apple"

export interface PayoutCharge {
  at: string
  usd: number
  source?: PayoutSourceId
}

export interface PayoutSource {
  id: PayoutSourceId
  label: string
  collectedUSD: number
  receivedUSD: number
  pendingUSD: number
  note: string
  live: boolean
}

export interface PayoutBoard {
  sources: PayoutSource[]
  receivedUSD: number
  pendingUSD: number
  collectedUSD: number
}

const LABELS: Record<PayoutSourceId, string> = {
  web: "Dodo Payments",
  razorpay: "Razorpay",
  play: "Google Play",
  apple: "App Store",
}

function monthKey(d: Date) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

function addMonths(d: Date, n: number) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1))
}

/** Store money still sitting with Google or Apple, from their usual payout calendars. */
export function storePending(source: "play" | "apple", charges: PayoutCharge[], now: Date): number {
  const current = monthKey(now)
  const prev = monthKey(addMonths(now, -1))
  const prev2 = monthKey(addMonths(now, -2))
  return charges.reduce((sum, c) => {
    const key = monthKey(new Date(c.at))
    if (source === "play") {
      // Play pays last month around the 15th. Before that, last month is still unpaid.
      if (key === current) return sum + c.usd
      if (key === prev && now.getUTCDate() < 16) return sum + c.usd
      return sum
    }
    // Apple pays about a month after the fiscal month ends, so the last two months stay open.
    if (key === current || key === prev || (key === prev2 && now.getUTCDate() < 8)) return sum + c.usd
    return sum
  }, 0)
}

export function payoutBoard(input: {
  now: Date
  charges: PayoutCharge[]
  dodo?: { paidOutUSD: number; balanceUSD: number; payouts?: { at: string; amountUSD: number; status: string }[] } | null
  razorpay?: { netUSD: number; settledUSD?: number | null } | null
}): PayoutBoard {
  const by = (id: PayoutSourceId) => input.charges.filter((c) => c.source === id)
  const collected = (id: PayoutSourceId) => by(id).reduce((a, c) => a + c.usd, 0)

  const dodoCollected = collected("web")
  const dodoPending = input.dodo ? Math.max(0, input.dodo.balanceUSD) : dodoCollected
  const dodoReceived = input.dodo ? Math.max(0, input.dodo.paidOutUSD) : 0

  const rzpCollected = input.razorpay?.netUSD ?? collected("razorpay")
  const rzpSettled = input.razorpay?.settledUSD
  const rzpPending = rzpSettled == null
    ? by("razorpay").filter((c) => Date.parse(c.at) >= input.now.getTime() - 3 * 86400_000).reduce((a, c) => a + c.usd, 0)
    : Math.max(0, rzpCollected - rzpSettled)
  const rzpReceived = Math.max(0, rzpCollected - rzpPending)

  const playCollected = collected("play")
  const playPending = storePending("play", by("play"), input.now)
  const appleCollected = collected("apple")
  const applePending = storePending("apple", by("apple"), input.now)

  const sources: PayoutSource[] = [
    { id: "web", label: LABELS.web, collectedUSD: dodoCollected, receivedUSD: dodoReceived, pendingUSD: dodoPending, live: !!input.dodo, note: input.dodo ? "Live Dodo balance and payouts" : "Dodo key missing, showing collected charges" },
    { id: "razorpay", label: LABELS.razorpay, collectedUSD: rzpCollected, receivedUSD: rzpReceived, pendingUSD: rzpPending, live: rzpSettled != null, note: rzpSettled != null ? "From Razorpay settlements" : "Estimated: Razorpay usually settles in about 3 days" },
    { id: "play", label: LABELS.play, collectedUSD: playCollected, receivedUSD: Math.max(0, playCollected - playPending), pendingUSD: playPending, live: false, note: "Estimated from Play's monthly payout around the 15th" },
    { id: "apple", label: LABELS.apple, collectedUSD: appleCollected, receivedUSD: Math.max(0, appleCollected - applePending), pendingUSD: applePending, live: false, note: "Estimated from Apple's monthly payout lag" },
  ]

  return {
    sources,
    receivedUSD: sources.reduce((a, s) => a + s.receivedUSD, 0),
    pendingUSD: sources.reduce((a, s) => a + s.pendingUSD, 0),
    collectedUSD: sources.reduce((a, s) => a + s.collectedUSD, 0),
  }
}
