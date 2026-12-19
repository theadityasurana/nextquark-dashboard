import { describe, it, expect } from "vitest"
import { makeTextPdf } from "./simple-pdf"

describe("makeTextPdf", () => {
  it("makes a well-formed PDF with the text in it", () => {
    const pdf = makeTextPdf("Dear team,\nI (really) want this role.").toString("binary")
    expect(pdf.startsWith("%PDF-1.4")).toBe(true)
    expect(pdf).toContain("Dear team,")
    expect(pdf).toContain("\\(really\\)")
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true)
  })
  it("starts a new page for long text and survives empty input", () => {
    expect(makeTextPdf("word ".repeat(2000)).toString("binary")).toMatch(/\/Count [2-9]/)
    expect(makeTextPdf("").length).toBeGreaterThan(100)
  })
})
