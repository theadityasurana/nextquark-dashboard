"use client"

import * as React from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { cn } from "@/lib/utils"

export type PageTab = { value: string; label: string; icon?: React.ElementType; render: () => React.ReactNode }

/**
 * Several former pages under one route, switched by ?tab= so each section keeps
 * a shareable URL and old links can redirect straight to the right tab.
 */
export function PageTabs({ tabs }: { tabs: PageTab[] }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const current = tabs.find((t) => t.value === params.get("tab")) ?? tabs[0]

  return (
    <div className="flex flex-col gap-6">
      <div className="max-w-full overflow-x-auto scrollbar-hide">
        <div className="inline-flex h-9 items-center rounded-[9px] bg-muted p-[2px]">
          {tabs.map((t) => (
            <button
              key={t.value}
              onClick={() => router.replace(t.value === tabs[0].value ? pathname : `${pathname}?tab=${t.value}`, { scroll: false })}
              className={cn(
                "flex h-full shrink-0 items-center gap-1.5 rounded-[7px] px-3.5 text-[13px] text-foreground transition-all duration-200",
                current.value === t.value
                  ? "bg-white font-semibold shadow-[0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)] dark:bg-[#636366]"
                  : "font-medium hover:opacity-70",
              )}
            >
              {t.icon && <t.icon className="h-3.5 w-3.5" />}
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div key={current.value}>{current.render()}</div>
    </div>
  )
}
