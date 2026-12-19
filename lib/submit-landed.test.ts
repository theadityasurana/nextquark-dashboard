import { describe, it, expect } from "vitest"
import { submitMayHaveLanded } from "./submit-landed"

describe("submitMayHaveLanded", () => {
  it("is false when Submit was never really clicked", () => {
    expect(submitMayHaveLanded(["[Kernel] slow script 11s"])).toBe(false)
  })
  it("is false when the only Submit was answered 428 (code needed)", () => {
    expect(submitMayHaveLanded(["[Kernel] [Submission] Submit click: clicked=true | HTTP status=428 | page: https://x"])).toBe(false)
  })
  it("is false when the code was refused again with another 428", () => {
    expect(submitMayHaveLanded([
      "Submit click: clicked=true | HTTP status=428 | page: x",
      "Resubmitted after entering the code (status 428) — the portal refused it",
    ])).toBe(false)
  })
  it("is true once a resubmit with the code got any other answer", () => {
    expect(submitMayHaveLanded([
      "Submit click: clicked=true | HTTP status=428 | page: x",
      "Resubmitted after entering the code (status 200)",
    ])).toBe(true)
    expect(submitMayHaveLanded(["Submit click: clicked=true | HTTP status=none | page: x"])).toBe(true)
  })
})
