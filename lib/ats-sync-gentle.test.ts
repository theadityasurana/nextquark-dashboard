import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }))

import { cleanText, hasChanges } from "@/lib/ats-sync"

const stored = { title: "Engineer", location: "Pune", type: "Full-time", salary_range: "$1 - $2", description: "Build things" }

describe("hasChanges", () => {
  it("is false when the posting matches the stored row", () => {
    expect(hasChanges({ ...stored, job_url: "https://x/1?src=new" }, stored)).toBe(false)
  })
  it("is true when a visible field differs", () => {
    expect(hasChanges({ ...stored, location: "Remote" }, stored)).toBe(true)
  })
  it("ignores fields the feed left out of the patch", () => {
    expect(hasChanges({ title: "Engineer" }, stored)).toBe(false)
  })
})

describe("cleanText", () => {
  it("drops characters Postgres JSON rejects", () => {
    expect(cleanText("a\u0000b\uD83D")).toBe("ab")
  })
  it("keeps whole emoji", () => {
    expect(cleanText("hi 🚀")).toBe("hi 🚀")
  })
})
