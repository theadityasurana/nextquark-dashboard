import { describe, expect, it } from "vitest"
import { regionOf } from "./international"

describe("regionOf", () => {
  it("uses the phone country code first", () => {
    expect(regionOf("+1", false, "Bengaluru, India").international).toBe(true)
    expect(regionOf("+234", false, null).reason).toBe("Phone +234")
    expect(regionOf("+91", false, null).international).toBe(false)
    expect(regionOf("+919", false, null).international).toBe(false) // broken Indian code
    expect(regionOf("91", true, null).international).toBe(false)
  })
  it("counts locations that name a place abroad", () => {
    for (const l of ["Lagos, Nigeria", "Seattle, WA, USA", "Toronto, ON", "Dubai, UAE", "London, United Kingdom", "Huntsville, AL"])
      expect(regionOf("+91", false, l).international).toBe(true)
  })
  it("keeps Indian places, typos and free text as India", () => {
    for (const l of ["Bangalore, India", "Banglore", "Virudhachalam, TN", "Tiruvannamalai, Tamil", "Remote", "Indianapolis-born dev in Pune, India", "Hyderabad, IN", ""])
      expect(regionOf(null, false, l).international).toBe(false)
  })
})
