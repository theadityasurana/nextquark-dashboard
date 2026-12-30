"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"
import { shouldIgnoreSpotlightClick } from "@/lib/spotlight"

const SpotlightOpenContext = React.createContext(false)

export function SpotlightProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState<React.ReactNode>(null)

  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null) }
    const prev = document.body.style.overflow
    document.body.style.overflow = "hidden"
    window.addEventListener("keydown", onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener("keydown", onKey)
    }
  }, [open])

  return (
    <SpotlightActionsContext.Provider value={setOpen}>
      {children}
      {open && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 sm:p-8" role="dialog" aria-modal="true">
          <button
            type="button"
            aria-label="Close spotlight"
            className="absolute inset-0 bg-black/45 backdrop-blur-md"
            onClick={() => setOpen(null)}
          />
          <div className="spotlight-pop relative z-[81] flex aspect-square h-[min(88vw,88vh,32rem)] w-[min(88vw,88vh,32rem)] max-h-[88vh] max-w-[88vw] flex-col overflow-auto rounded-[28px] border border-white/10 bg-card text-card-foreground shadow-[0_24px_80px_rgb(0_0_0/0.45),0_2px_8px_rgb(0_0_0/0.2)] ring-1 ring-black/10 dark:ring-white/10">
            <button
              type="button"
              aria-label="Close"
              onClick={() => setOpen(null)}
              className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-muted text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
            <SpotlightOpenContext.Provider value={true}>
              <div className="flex min-h-full flex-1 flex-col justify-center p-6 pr-12 sm:p-8 sm:pr-14">{open}</div>
            </SpotlightOpenContext.Provider>
          </div>
        </div>,
        document.body,
      )}
    </SpotlightActionsContext.Provider>
  )
}

const SpotlightActionsContext = React.createContext<React.Dispatch<React.SetStateAction<React.ReactNode>> | null>(null)

export function Spotlight({
  children,
  className,
  disabled,
  ...props
}: React.ComponentProps<"div"> & { disabled?: boolean }) {
  const inOverlay = React.useContext(SpotlightOpenContext)
  const setOpen = React.useContext(SpotlightActionsContext)

  if (inOverlay || disabled || !setOpen) {
    return <div className={className} {...props}>{children}</div>
  }

  return (
    <div
      {...props}
      className={cn("cursor-pointer transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_28px_rgb(0_0_0/0.18)]", className)}
      onClick={(e) => {
        props.onClick?.(e)
        if (e.defaultPrevented) return
        if (shouldIgnoreSpotlightClick(e.target as Element)) return
        e.stopPropagation()
        setOpen(<div className={className}>{children}</div>)
      }}
    >
      {children}
    </div>
  )
}
