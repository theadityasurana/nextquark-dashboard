"use client"

import useSWR from "swr"
import Link from "next/link"
import { ShieldAlert } from "lucide-react"
import { LEVEL_TEXT, type Level } from "@/lib/load-shed"

/** A thin bar across the dashboard while protection is holding things back. Invisible when all is normal. */
export function LoadShedBanner() {
  const { data } = useSWR<{ effective?: Level; enabled?: boolean; mode?: string; unreachable?: boolean }>(
    "/api/load-shed?brief=1", (u: string) => fetch(u).then((r) => r.json()),
    { refreshInterval: 60_000, revalidateOnFocus: false },
  )
  const level = data?.unreachable ? "critical" : data?.effective
  if (!data || !level || level === "normal") return null
  const critical = level === "critical"
  return (
    <Link href="/settings?tab=database" className={`flex items-center gap-2 px-4 py-1.5 text-xs font-medium text-white ${critical ? "bg-destructive" : "bg-warning"}`}>
      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">
        {data.unreachable ? "The database is not answering. Scheduled background jobs are being held back." : `Database ${LEVEL_TEXT[level].label.toLowerCase()}: ${LEVEL_TEXT[level].short.toLowerCase()}. Background jobs are paused or slowed${data.mode === "force_shed" ? " (you turned this on)" : ""}.`}
      </span>
      <span className="ml-auto shrink-0 underline">Details</span>
    </Link>
  )
}
