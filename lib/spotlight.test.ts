import { describe, it, expect } from "vitest"
import { shouldIgnoreSpotlightClick } from "@/lib/spotlight"

function fakeTarget(matches: string[]) {
  return {
    closest(selector: string) {
      return matches.some((m) => selector.includes(m)) ? {} : null
    },
  }
}

describe("spotlight click targeting", () => {
  it("opens from a plain card click", () => {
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
