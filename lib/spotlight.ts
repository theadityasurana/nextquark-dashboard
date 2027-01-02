const IGNORE = "button, a, input, select, textarea, label, summary, canvas, [role='button'], [role='tab'], [role='menuitem'], [data-no-spotlight], tr, td, th"

/** True when the click landed on a control or table cell, so the card should stay put. */
export function shouldIgnoreSpotlightClick(target: Element | null): boolean {
  return !!target?.closest(IGNORE)
}

export const SPOTLIGHT_HOLD_MS = 500
const SPOTLIGHT_MOVE_PX = 10

/** Open only after a still press of at least 500ms. A short click or drag stays closed. */
export function shouldOpenSpotlightOnHold(opts: { heldMs: number; movedPx: number; cancelled?: boolean }): boolean {
  if (opts.cancelled) return false
  if (opts.movedPx > SPOTLIGHT_MOVE_PX) return false
  return opts.heldMs >= SPOTLIGHT_HOLD_MS
}

const DENSE = "table, canvas, svg, img, video, iframe, pre, textarea"

type SpotlightRoot = {
  querySelector: (selector: string) => unknown
  innerText?: string
  textContent?: string | null
}

/** Label + number + a short footnote, with no table or chart inside. */
export function isCompactSpotlight(root: SpotlightRoot): boolean {
  if (root.querySelector(DENSE)) return false
  const text = String(root.innerText ?? root.textContent ?? "").trim()
  if (!text) return false
  const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean)
  return lines.length <= 8 && text.length <= 400
}
