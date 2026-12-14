"use client"

import { useEffect, useRef } from "react"
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts"
import { useApi } from "@/lib/api-cache"
import { Panel, PanelHeader, chartTooltip, axisTick, gridStroke, SERIES } from "@/components/ui/dashboard"
import type { PwaPayload } from "@/app/api/pwa-installs/route"

/** Installed web app (irisjobs.live on the home screen): all time, not tied to the range picker. */
export function PwaInstalls({ refreshKey }: { refreshKey: number }) {
  const { data, error, isLoading, refresh } = useApi<PwaPayload>("/api/pwa-installs")
  const last = useRef(refreshKey)
  useEffect(() => { if (refreshKey !== last.current) { last.current = refreshKey; void refresh() } }, [refreshKey, refresh])

  if (isLoading) return <Panel><div className="px-5 py-8 text-sm text-muted-foreground">Loading…</div></Panel>
  const stats: [string, number, string?][] = [
    ["Installed, all time", data?.total ?? 0],
    ["iPhone / iPad", data?.byPlatform.ios ?? 0],
    ["Android", data?.byPlatform.android ?? 0],
    ["Desktop", data?.byPlatform.desktop ?? 0],
    ["New in last 7 days", data?.new7 ?? 0, `${data?.newToday ?? 0} today`],
    ["Opened it, last 30 days", data?.active30 ?? 0],
    ["Shown the install sheet", data?.promptPeople ?? 0],
  ]
  return (
    <Panel>
      <PanelHeader title="Web app installs (home screen)" description="People who added irisjobs.live to their home screen or desktop. Tracking began 14 Dec 2026" />
      {(error || data?.error) && <div className="px-5 pb-3 text-sm text-destructive">Couldn&apos;t load: {data?.error || error?.message}</div>}
      <div className="grid grid-cols-2 gap-px bg-border md:grid-cols-4">
        {stats.map(([name, n, note]) => (
          <div key={name} className="flex flex-col gap-1 bg-card px-5 py-4">
            <span className="text-xs font-medium text-muted-foreground">{name}</span>
            <span className="num text-2xl font-semibold">{n.toLocaleString()}</span>
            {note && <span className="text-[11px] text-muted-foreground">{note}</span>}
          </div>
        ))}
        <div className="bg-card" />
      </div>
      <p className="px-5 py-3 text-[11px] text-muted-foreground">
        Earlier installs weren&apos;t recorded. People who installed before and still open the app are counted on their next open
        {data?.fromPushOnly ? `; ${data.fromPushOnly} iPhone user(s) are included from their notification sign-up` : ""}.
      </p>
      <div className="h-52 px-2 pb-4">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data?.daily ?? []}>
            <CartesianGrid vertical={false} stroke={gridStroke} />
            <XAxis dataKey="day" tick={axisTick} tickFormatter={(d: string) => d.slice(5)} />
            <YAxis tick={axisTick} allowDecimals={false} width={32} />
            <Tooltip contentStyle={chartTooltip} />
            <Bar dataKey="installs" name="New people with the app" fill={SERIES[0]} radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  )
}
