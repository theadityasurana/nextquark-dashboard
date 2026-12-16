import { fillJobApplicationWithKernel } from "./kernel"
import type { AutomationResponse, StreamCallback } from "./automation-types"

export type { AutomationResponse, StreamCallback }

/** Every application runs on Kernel. */
export function fillJobApplication(
  portalUrl: string,
  userData: any,
  onStep?: StreamCallback,
  applicationId?: string,
  userId?: string
): Promise<AutomationResponse> {
  return fillJobApplicationWithKernel(portalUrl, userData, onStep, applicationId, userId)
}
