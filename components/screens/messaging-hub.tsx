"use client"

import { Mail, BellRing, Globe } from "lucide-react"
import { PageTabs } from "@/components/page-tabs"
import { EmailsScreen } from "@/components/screens/emails-screen"
import { NotificationsScreen } from "@/components/screens/notifications-screen"
import { WebNotificationsScreen } from "@/components/screens/web-notifications-screen"

/** Email campaigns, app (Expo) push, and website (browser) push notifications. */
export function MessagingHub() {
  return (
    <PageTabs
      tabs={[
        { value: "email", label: "Email", icon: Mail, render: () => <EmailsScreen /> },
        { value: "notifications", label: "App push notifications", icon: BellRing, render: () => <NotificationsScreen /> },
        { value: "web-notifications", label: "Web notifications", icon: Globe, render: () => <WebNotificationsScreen /> },
      ]}
    />
  )
}
