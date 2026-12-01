/** Ready-made website notifications (Messaging → Web notifications). Prices match the website's Dodo plans. */
export interface WebPushTemplate {
  id: string
  name: string
  title: string
  body: string
  url: string
}

export const WEB_PUSH_TEMPLATES: WebPushTemplate[] = [
  { id: "trial", name: "Upgrade: Trial ₹199", title: "Let Iris apply for you, from ₹199",
    body: "Try Premium for 14 days: 30 applications sent for you while you sleep. Cancel anytime.", url: "/app/plans" },
  { id: "starter", name: "Upgrade: Starter ₹499", title: "75 applications a month for ₹499",
    body: "Iris fills and submits the forms for you. Pick a plan and get your evenings back.", url: "/app/plans" },
  { id: "new-jobs", name: "500+ new jobs", title: "500+ new jobs added for you",
    body: "Fresh roles that match your profile just landed. Swipe through them before everyone else.", url: "/app/jobs" },
  { id: "job-update", name: "Job updates", title: "Your feed just got fresher",
    body: "New roles at companies you like were added today. Take a look.", url: "/app/jobs" },
  { id: "applications", name: "Check applications", title: "See where Iris applied for you",
    body: "Your applications and their progress are waiting. Check what's moving.", url: "/app/applications" },
  { id: "comeback", name: "Come back", title: "Your matches are waiting",
    body: "You have new jobs to review. It takes 2 minutes to find your next one.", url: "/app/jobs" },
]
