import { fillPrices, PRICE_TOKENS, usesPrices } from "@/lib/regional-prices"

/** Shows what people in India and everywhere else will read when the text has {{price}} tokens. */
export function PricePreview({ title, body }: { title: string; body: string }) {
  const used = usesPrices(title) || usesPrices(body)
  const row = (label: string, region: "IN" | "INTL") => {
    const t = fillPrices(title, region), b = fillPrices(body, region)
    return (
      <div key={label} className="rounded-lg bg-muted/50 px-3 py-2">
        <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
        {t === null || b === null
          ? <p className="text-[12.5px] text-muted-foreground">Not sent to them (this text is India only).</p>
          : <><p className="text-[13px] font-semibold">{t}</p><p className="text-[12.5px] leading-snug text-muted-foreground">{b}</p></>}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="eyebrow">Currency</p>
      {used ? <>{row("People in India (₹)", "IN")}{row("Everyone else ($)", "INTL")}</>
        : <p className="text-[12.5px] leading-snug text-muted-foreground">
            Write prices as tokens and each person sees their own currency: rupees in India, dollars elsewhere.
            Available: {PRICE_TOKENS.map((t) => `{{${t}}}`).join(" ")}. Prices typed directly (like ₹999) are sent as written.
          </p>}
    </div>
  )
}
