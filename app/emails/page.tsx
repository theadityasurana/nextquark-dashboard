import { redirect } from "next/navigation"
import { EmailsScreen } from "@/components/screens/emails-screen"

/** Email campaigns. Old links like /emails?tab=notifications go to the Notifications page. */
export default async function EmailsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams
  if (tab === "notifications") redirect("/notifications")
  if (tab === "web-notifications") redirect("/notifications?tab=web-notifications")
  return <EmailsScreen />
}
