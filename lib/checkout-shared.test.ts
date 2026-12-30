import { describe, expect, it } from "vitest"
import { abandonReasonLabel, parseAbandonReason } from "@/lib/checkout-shared"

describe("checkout abandon reasons", () => {
  it("accepts the three survey answers", () => {
    expect(parseAbandonReason("too_expensive")).toBe("too_expensive")
    expect(parseAbandonReason("not_sure")).toBe("not_sure")
    expect(parseAbandonReason("just_looking")).toBe("just_looking")
  })

  it("ignores unknown sources", () => {
    expect(parseAbandonReason("upgrade")).toBeNull()
    expect(parseAbandonReason(null)).toBeNull()
  })

  it("labels reasons for the Checkout cards", () => {
    expect(abandonReasonLabel("too_expensive")).toBe("Too expensive")
    expect(abandonReasonLabel("not_sure")).toBe("Not sure yet")
    expect(abandonReasonLabel("just_looking")).toBe("Just looking")
    expect(abandonReasonLabel(null)).toBeNull()
  })
})
