"use client"

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react"
import { cn } from "@/lib/utils"
import type { SortState } from "@/lib/table-sort"

export function SortHeader({
  label, column, sort, onSort, className, align = "left",
}: {
  label: string
  column: string
  sort: SortState
  onSort: (key: string) => void
  className?: string
  align?: "left" | "right"
}) {
  const active = sort?.key === column
  const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown
  return (
    <button
      type="button"
      data-no-spotlight
      onClick={() => onSort(column)}
      className={cn("inline-flex items-center gap-1 eyebrow hover:text-foreground", align === "right" && "ml-auto", className)}
    >
      {label}
      <Icon className={cn("h-3 w-3", active ? "text-foreground" : "text-muted-foreground/70")} />
    </button>
  )
}
