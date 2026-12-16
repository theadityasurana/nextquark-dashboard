"use client"

import { BellRing, Globe } from "lucide-react"
import { PageTabs } from "@/components/page-tabs"
import { NotificationsScreen } from "@/components/screens/notifications-screen"
import { WebNotificationsScreen } from "@/components/screens/web-notifications-screen"

/** App (Expo) push and website (browser) push notifications. Email has its own page. */
export function NotificationsHub() {
  return (
    <PageTabs
      tabs={[
        { value: "app", label: "App push", icon: BellRing, render: () => <NotificationsScreen /> },
        { value: "web-notifications", label: "Website", icon: Globe, render: () => <WebNotificationsScreen /> },
      ]}
    />
  )
}
