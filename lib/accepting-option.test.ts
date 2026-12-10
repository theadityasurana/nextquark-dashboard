import { describe, it, expect } from "vitest"
import { acceptingOption, routeField } from "@/lib/answer-policy"

describe("acceptingOption", () => {
  it("accepts Vendavo's NDA rather than refusing it", () => {
    const label = "As part of our recruitment process, we require all candidates to review and acknowledge our Non-Disclosure Agreement (NDA)."
    const options = ["Yes, I have read and acknowledge the NDA.", "No, I have not read or do not acknowledge the NDA."]
    expect(acceptingOption(label, options)).toBe(options[0])
    expect(routeField({ label, kind: "radio", options, required: true, key: "k" } as any, {})).toMatchObject({ route: "choice", value: options[0] })
  })
  it("agrees to Zeta's privacy policy", () => {
    const label = "If you agree with our Privacy Policy, please check the box below."
    expect(acceptingOption(label, ["Select...", "I Agree", "I Disagree"])).toBe("I Agree")
  })
  it("still answers 'No' to having a non-compete", () => {
    const label = "Do you have a Non-Compete agreement with your current or former employer(s) that would prevent you from working here?"
    expect(acceptingOption(label, ["Yes", "No", "Unsure"])).toBeNull()
    expect(routeField({ label, kind: "radio", options: ["Yes", "No", "Unsure"], required: true, key: "k" } as any, {})).toMatchObject({ value: "No" })
  })
  it("ignores questions that do not ask to accept anything", () => {
    expect(acceptingOption("Do you have experience with GDPR?", ["Yes", "No"])).toBeNull()
  })
})
