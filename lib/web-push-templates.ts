/** Ready-made website notifications (Messaging → Web notifications). Plans and prices match the Iris website (Dodo / Razorpay). */
export interface WebPushTemplate {
  id: string
  name: string
  title: string
  body: string
  url: string
}

export const WEB_PUSH_TEMPLATES: WebPushTemplate[] = [
  { id: "trial", name: "Upgrade: Trial ₹199", title: "Let Iris apply for you, from ₹199",
    body: "Try Iris for 14 days: 30 applications sent for you while you sleep. Cancel anytime.", url: "/app/plans" },
  { id: "starter", name: "Upgrade: Starter ₹499", title: "75 applications a month for ₹499",
    body: "Starter: Iris fills and submits the forms for you. Pick a plan and get your evenings back.", url: "/app/plans" },
  { id: "pro", name: "Upgrade: Pro ₹999", title: "200 applications a month for ₹999",
    body: "Pro, our most popular plan: 200 auto-applications and 10 interview practice sessions every month.", url: "/app/plans" },
  { id: "ultra", name: "Upgrade: Ultra ₹2,199", title: "500 applications a month for ₹2,199",
    body: "Ultra is built for a serious job hunt: 500 applications sent for you every month.", url: "/app/plans" },
  { id: "quarterly", name: "Quarterly saves more", title: "Pay for 3 months, pay less per application",
    body: "Quarterly plans: Starter ₹1,199, Pro ₹2,399, Ultra ₹5,999 for three months of credits at once.", url: "/app/plans" },
  { id: "per-application", name: "From ₹4 per application", title: "Applications from about ₹4 each",
    body: "On a 3-month plan, Iris applies to jobs for you from roughly ₹4 per application.", url: "/app/plans" },
  { id: "topup", name: "Credit top-up ₹7.50", title: "Need a few more applications?",
    body: "Top up 10 to 75 credits at ₹7.50 each, on top of your plan. No new subscription needed.", url: "/app/plans" },
  { id: "lifetime", name: "Lifetime ₹15,000", title: "Pay once, apply for life",
    body: "Lifetime access to Iris for a one-time ₹15,000. No renewals.", url: "/app/plans" },
  { id: "new-jobs", name: "500+ new jobs", title: "500+ new jobs added for you",
    body: "Fresh roles that match your profile just landed. Swipe through them before everyone else.", url: "/app/jobs" },
  { id: "job-update", name: "Job updates", title: "Your feed just got fresher",
    body: "New roles at companies you like were added today. Take a look.", url: "/app/jobs" },
  { id: "applications", name: "Check applications", title: "See where Iris applied for you",
    body: "Your applications and their progress are waiting. Check what's moving.", url: "/app/applications" },
  { id: "comeback", name: "Come back", title: "Your matches are waiting",
    body: "You have new jobs to review. It takes 2 minutes to find your next one.", url: "/app/jobs" },
]
