"use client"

import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { useApi } from "@/lib/api-cache"
import { ChartSkeleton, chartTooltip, axisTick, gridStroke } from "@/components/ui/dashboard"

type Analytics = {
  daily: { date: string; completed: number; failed: number; other: number }[]
  hours: { hour: number; count: number }[]
}
export type AnalyticsRange = "7d" | "30d" | "90d"

const hourLabel = (h: number) => (h === 0 ? "12am" : h < 12 ? `${h}am` : h === 12 ? "12pm" : `${h - 12}pm`)
const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })

/** The two charts that used to live in a separate Analytics section: results per day, and busiest hours. */
export function AnalyticsView({ view, range }: { view: "outcome" | "hours"; range: AnalyticsRange }) {
  const { data, isLoading, isSwitching } = useApi<Analytics>(`/api/analytics?range=${range}`)
  if (isLoading || isSwitching || !data) return <ChartSkeleton />
  if (view === "hours") {
    const peak = Math.max(0, ...data.hours.map((h) => h.count))
    return (
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data.hours} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={gridStroke} vertical={false} />
          <XAxis dataKey="hour" tickFormatter={hourLabel} tick={axisTick} axisLine={false} tickLine={false} interval={2} tickMargin={6} />
          <YAxis tick={axisTick} axisLine={false} tickLine={false} width={36} allowDecimals={false} />
          <Tooltip contentStyle={chartTooltip} labelFormatter={(h) => `${hourLabel(Number(h))} IST`} cursor={{ fill: "color-mix(in oklch, var(--foreground) 4%, transparent)" }} />
          <Bar dataKey="count" name="Applications" radius={[3, 3, 0, 0]}>
            {data.hours.map((h) => <Cell key={h.hour} fill={h.count === peak && peak > 0 ? "var(--chart-1)" : "color-mix(in oklch, var(--chart-1) 35%, transparent)"} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    )
  }
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data.daily} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={gridStroke} vertical={false} />
        <XAxis dataKey="date" tickFormatter={dayLabel} tick={axisTick} axisLine={false} tickLine={false} tickMargin={6} minTickGap={24} />
        <YAxis tick={axisTick} axisLine={false} tickLine={false} width={36} allowDecimals={false} />
        <Tooltip contentStyle={chartTooltip} labelFormatter={(d) => dayLabel(String(d))} cursor={{ fill: "color-mix(in oklch, var(--foreground) 4%, transparent)" }} />
        <Bar dataKey="completed" name="Completed" stackId="a" fill="var(--success)" maxBarSize={28} />
        <Bar dataKey="failed" name="Failed" stackId="a" fill="var(--destructive)" maxBarSize={28} />
        <Bar dataKey="other" name="Other" stackId="a" fill="color-mix(in oklch, var(--chart-1) 45%, transparent)" radius={[4, 4, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ResponsiveContainer>
  )
}
