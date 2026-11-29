import { describe, it, expect } from "vitest"
import { placeholderAnswer } from "./placeholder-answer"

const now = new Date("2026-11-30T00:00:00Z")

describe("placeholderAnswer", () => {
  it("never returns empty", () => {
    for (const [label, kind] of [["", ""], ["Anything else?", "text"], ["Why us?", "textarea"], ["x", "unknown"]]) {
      expect(placeholderAnswer(label, kind).trim().length).toBeGreaterThan(0)
    }
  })
  it("gives link fields a URL", () => {
    expect(placeholderAnswer("Video (link via Loom)", "url", { link: "https://github.com/a" })).toBe("https://github.com/a")
    expect(placeholderAnswer("Portfolio", "text")).toMatch(/^https:\/\//)
  })
  it("gives numeric questions a number", () => {
    expect(placeholderAnswer("How many months of experience?", "text")).toBe("1")
    expect(placeholderAnswer("CGPA", "number")).toBe("1")
    expect(placeholderAnswer("Expected salary", "number")).toBe("0")
  })
  it("gives dates two weeks out", () => {
    expect(placeholderAnswer("Earliest start date", "date", { now })).toBe("2026-12-14")
  })
  it("uses contact details", () => {
    expect(placeholderAnswer("Email", "email", { email: "a@b.co" })).toBe("a@b.co")
    expect(placeholderAnswer("Mobile number", "text", { phone: "+911" })).toBe("+911")
  })
  it("writes a sentence for long questions", () => {
    const a = placeholderAnswer("Tell us why you want to join and what you'd bring to the team here", "textarea", { jobTitle: "Backend Engineer", companyName: "Acme" })
    expect(a).toContain("Backend Engineer")
    expect(a).toContain("Acme")
  })
})
