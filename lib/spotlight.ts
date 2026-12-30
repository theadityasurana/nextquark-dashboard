const IGNORE = "button, a, input, select, textarea, label, summary, canvas, [role='button'], [role='tab'], [role='menuitem'], [data-no-spotlight], tr, td, th"

/** True when the click landed on a control or table cell, so the card should stay put. */
export function shouldIgnoreSpotlightClick(target: Element | null): boolean {
  return !!target?.closest(IGNORE)
}
