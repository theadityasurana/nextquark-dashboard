import { NextResponse } from "next/server"

export const dynamic = "force-dynamic"

/**
 * Promo codes. Dodo is the single source of truth: the website's Razorpay
 * checkout looks a code up in Dodo and mirrors it (iris-web
 * functions/_lib/razorpay.js mirrorPercent). So one code created here works on
 * both, provided it is a percentage code with no product restriction and, for
 * subscriptions, no cycle limit. A product-restricted code is Dodo-only.
 */
const BASE = process.env.DODO_ENV === "test" ? "https://test.dodopayments.com" : "https://live.dodopayments.com"
const call = (path: string, init: RequestInit = {}) =>
  fetch(BASE + path, { ...init, headers: { Authorization: `Bearer ${process.env.DODO_PAYMENTS_API_KEY}`, "Content-Type": "application/json", ...(init.headers || {}) } })

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function GET() {
  if (!process.env.DODO_PAYMENTS_API_KEY) return bad("DODO_PAYMENTS_API_KEY is not set", 500)
  const [d, p] = await Promise.all([call("/discounts?page_size=100"), call("/products?page_size=100")])
  if (!d.ok) return bad(`Dodo: ${(await d.text()).slice(0, 200)}`, 502)
  const discounts = (await d.json())?.items ?? []
  const products = p.ok ? ((await p.json())?.items ?? []) : []
  return NextResponse.json({
    env: BASE.includes("test") ? "test" : "live",
    codes: discounts.map((x: any) => ({
      id: x.discount_id, code: x.code, name: x.name, percent: Number(x.amount) / 100, type: x.type,
      expiresAt: x.expires_at ?? null, usageLimit: x.usage_limit ?? null, timesUsed: x.times_used ?? 0,
      restrictedTo: x.restricted_to ?? [], cycles: x.subscription_cycles ?? null,
      razorpay: x.type === "percentage" && !x.restricted_to?.length,
    })),
    products: products.map((x: any) => ({ id: x.product_id, name: x.name })),
  }, { headers: { "Cache-Control": "no-store" } })
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}))
  const code = String(b.code ?? "").trim().toUpperCase()
  const percent = Number(b.percent)
  if (!/^[A-Z0-9_-]{3,16}$/.test(code)) return bad("Code must be 3 to 16 letters, numbers, - or _")
  if (!(percent >= 1 && percent <= 99)) return bad("Percent must be between 1 and 99")
  const restricted: string[] = Array.isArray(b.productIds) ? b.productIds.filter((x: unknown) => typeof x === "string") : []
  const usage = b.usageLimit ? Math.floor(Number(b.usageLimit)) : null
  const expires = b.expiresAt ? new Date(b.expiresAt) : null
  if (expires && isNaN(+expires)) return bad("Invalid expiry date")
  const res = await call("/discounts", {
    method: "POST",
    body: JSON.stringify({
      type: "percentage", code, amount: Math.round(percent * 100), name: b.name || code,
      ...(restricted.length ? { restricted_to: restricted } : {}),
      ...(usage ? { usage_limit: usage } : {}),
      ...(expires ? { expires_at: expires.toISOString() } : {}),
    }),
  })
  if (!res.ok) return bad(`Dodo: ${(await res.text()).slice(0, 200)}`, 502)
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id")
  if (!id) return bad("Missing id")
  const res = await call(`/discounts/${encodeURIComponent(id)}`, { method: "DELETE" })
  if (!res.ok) return bad(`Dodo: ${(await res.text()).slice(0, 200)}`, 502)
  return NextResponse.json({ ok: true })
}
