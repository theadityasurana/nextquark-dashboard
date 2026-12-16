"use client"

import { Info } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

/**
 * A small "i" that opens a plain-language explanation. Click or tap to open, click away to close.
 * Used wherever a number or chart needs saying in simple words.
 */
export function InfoTip({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`What is this? ${title}`}
          onClick={(e) => e.stopPropagation()}
          className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 text-xs leading-relaxed">
        <p className="mb-1 text-sm font-semibold text-foreground">{title}</p>
        <div className="flex flex-col gap-1.5 text-muted-foreground">{children}</div>
      </PopoverContent>
    </Popover>
  )
}
