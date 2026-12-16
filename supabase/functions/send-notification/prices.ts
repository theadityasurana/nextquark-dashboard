/**
 * Prices inside notification text. Write {{pro}} instead of ₹999 and each person
 * sees their own currency: rupees in India, dollars everywhere else.
 * Source: iris-web shared/lib/billing.ts (PLAN_CONFIGS, TRIAL_PLAN, LIFETIME_PRICE).
 * The edge function supabase/functions/send-notification/prices.ts is a copy: keep the two in step.
 */
export type PriceRegion = "IN" | "INTL" | "AF"

const TABLE: Record<PriceRegion, Record<string, string | null>> = {
  IN: {
    starter: "₹499", pro: "₹999", ultra: "₹2,199",
    starter_q: "₹1,199", pro_q: "₹2,399", ultra_q: "₹5,999",
    trial: "₹199", lifetime: "₹15,000", topup: "₹7.50", per_app: "₹4",
  },
  INTL: {
    starter: "$19.99", pro: "$39.99", ultra: "$59.99",
    starter_q: "$47.99", pro_q: "$95.99", ultra_q: "$143.99",
    trial: "$9.99", lifetime: "$299", topup: null /* top-ups are India only */, per_app: "$0.10",
  },
  AF: {
    starter: "$4.99", pro: "$9.99", ultra: "$22.99",
    starter_q: "$12.99", pro_q: "$24.99", ultra_q: "$62.99",
    trial: "$1.99", lifetime: "$299", topup: null, per_app: "$0.04",
  },
}

export const PRICE_TOKENS = Object.keys(TABLE.IN)

/** The region a person is priced in. Anyone not known to be in India sees dollars. */
export function regionOf(pricingRegion: string | null | undefined): PriceRegion {
  return pricingRegion === "IN" ? "IN" : pricingRegion === "AF" ? "AF" : "INTL"
}

/**
 * Fills the price tokens for one region. Returns null when the text uses something
 * that does not exist there (a top-up outside India): that person is skipped.
 */
export function fillPrices(text: string, region: PriceRegion): string | null {
  let missing = false
  const out = text.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, key: string) => {
    if (!(key in TABLE.IN)) return whole
    const v = TABLE[region][key]
    if (v == null) { missing = true; return "" }
    return v
  })
  return missing ? null : out
}

export const usesPrices = (text: string) => /\{\{\s*\w+\s*\}\}/.test(text)
