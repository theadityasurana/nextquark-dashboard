/** Ready-made website notifications (Messaging → Web notifications). Plans and prices match the Iris website. Write prices as {{pro}} etc. (see lib/regional-prices.ts): rupees in India, dollars elsewhere. */
export interface WebPushTemplate {
  id: string
  name: string
  title: string
  body: string
  url: string
}

export const WEB_PUSH_TEMPLATES: WebPushTemplate[] = [
  { id: "trial", name: "Upgrade: Trial", title: "Let Iris apply for you, from {{trial}}",
    body: "Try Iris for 14 days: 30 applications sent for you while you sleep. Cancel anytime.", url: "/app/plans" },
  { id: "starter", name: "Upgrade: Starter", title: "75 applications a month for {{starter}}",
    body: "Starter: Iris fills and submits the forms for you. Pick a plan and get your evenings back.", url: "/app/plans" },
  { id: "pro", name: "Upgrade: Pro", title: "200 applications a month for {{pro}}",
    body: "Pro, our most popular plan: 200 auto-applications and 10 interview practice sessions every month.", url: "/app/plans" },
  { id: "ultra", name: "Upgrade: Ultra", title: "500 applications a month for {{ultra}}",
    body: "Ultra is built for a serious job hunt: 500 applications sent for you every month.", url: "/app/plans" },
  { id: "quarterly", name: "Quarterly saves more", title: "Pay for 3 months, pay less per application",
    body: "Quarterly plans: Starter {{starter_q}}, Pro {{pro_q}}, Ultra {{ultra_q}} for three months of credits at once.", url: "/app/plans" },
  { id: "per-application", name: "Low price per application", title: "Applications from about {{per_app}} each",
    body: "On a 3-month plan, Iris applies to jobs for you from roughly {{per_app}} per application.", url: "/app/plans" },
  { id: "topup", name: "Credit top-up (India only)", title: "Need a few more applications?",
    body: "Top up 10 to 75 credits at {{topup}} each, on top of your plan. No new subscription needed.", url: "/app/plans" },
  { id: "lifetime", name: "Lifetime", title: "Pay once, apply for life",
    body: "Lifetime access to Iris for a one-time {{lifetime}}. No renewals.", url: "/app/plans" },
  { id: "new-jobs", name: "500+ new jobs", title: "500+ new jobs added for you",
    body: "Fresh roles that match your profile just landed. Swipe through them before everyone else.", url: "/app/jobs" },
  { id: "job-update", name: "Job updates", title: "Your feed just got fresher",
    body: "New roles at companies you like were added today. Take a look.", url: "/app/jobs" },
  { id: "applications", name: "Check applications", title: "See where Iris applied for you",
    body: "Your applications and their progress are waiting. Check what's moving.", url: "/app/applications" },
  { id: "comeback", name: "Come back", title: "Your matches are waiting",
    body: "You have new jobs to review. It takes 2 minutes to find your next one.", url: "/app/jobs" },
]
