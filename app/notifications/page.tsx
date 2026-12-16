import { Suspense } from "react"
import { NotificationsHub } from "@/components/screens/notifications-hub"

export default function NotificationsPage() {
  return (
    <Suspense>
      <NotificationsHub />
    </Suspense>
  )
}
