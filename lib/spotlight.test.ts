import { describe, it, expect } from "vitest"
import { isCompactSpotlight, shouldIgnoreSpotlightClick, shouldOpenSpotlightOnHold } from "@/lib/spotlight"

function fakeTarget(matches: string[]) {
  return {
    closest(selector: string) {
      return matches.some((m) => selector.includes(m)) ? {} : null
    },
  }
}

describe("spotlight click targeting", () => {
  it("allows a hold on a plain card", () => {
    expect(shouldIgnoreSpotlightClick(fakeTarget([]) as unknown as Element)).toBe(false)
  })

  it("ignores clicks on buttons, links, and form fields", () => {
    expect(shouldIgnoreSpotlightClick(fakeTarget(["button"]) as unknown as Element)).toBe(true)
    expect(shouldIgnoreSpotlightClick(fakeTarget(["a"]) as unknown as Element)).toBe(true)
    expect(shouldIgnoreSpotlightClick(fakeTarget(["input"]) as unknown as Element)).toBe(true)
  })

  it("ignores table row clicks so lists stay usable", () => {
    expect(shouldIgnoreSpotlightClick(fakeTarget(["tr"]) as unknown as Element)).toBe(true)
  })
})

function fakeRoot(opts: { dense?: boolean; text: string }) {
  return {
    querySelector(selector: string) {
      return opts.dense && /table|canvas|svg|img|video|iframe|pre|textarea/.test(selector) ? {} : null
    },
    innerText: opts.text,
    textContent: opts.text,
  }
}

describe("compact spotlight cards", () => {
  it("treats a label, number, and footnote as a single-stat popup", () => {
    expect(isCompactSpotlight(fakeRoot({
      text: "Monthly recurring revenue\n$1,240\nWebsite $800 · App $440",
    }))).toBe(true)
  })

  it("treats tables, charts, and long copy as full panels", () => {
    expect(isCompactSpotlight(fakeRoot({ dense: true, text: "Recent visits" }))).toBe(false)
    expect(isCompactSpotlight(fakeRoot({
      text: Array.from({ length: 12 }, (_, i) => `Row ${i} with extra detail`).join("\n"),
    }))).toBe(false)
  })
})

describe("spotlight long press", () => {
  it("opens only after a still hold of at least 500ms", () => {
    expect(shouldOpenSpotlightOnHold({ heldMs: 200, movedPx: 0 })).toBe(false)
    expect(shouldOpenSpotlightOnHold({ heldMs: 499, movedPx: 0 })).toBe(false)
    expect(shouldOpenSpotlightOnHold({ heldMs: 500, movedPx: 0 })).toBe(true)
  })

  it("cancels when the pointer moves or the press is released early", () => {
    expect(shouldOpenSpotlightOnHold({ heldMs: 700, movedPx: 12 })).toBe(false)
    expect(shouldOpenSpotlightOnHold({ heldMs: 700, movedPx: 0, cancelled: true })).toBe(false)
  })
})
