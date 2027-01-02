"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  isCompactSpotlight,
  shouldIgnoreSpotlightClick,
  shouldOpenSpotlightOnHold,
  SPOTLIGHT_HOLD_MS,
} from "@/lib/spotlight"

const SpotlightOpenContext = React.createContext(false)

export function SpotlightProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState<React.ReactNode>(null)
  const [compact, setCompact] = React.useState(false)
  const bodyRef = React.useRef<HTMLDivElement>(null)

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

  React.useLayoutEffect(() => {
    if (!open) {
      setCompact(false)
      return
    }
    const root = bodyRef.current
    if (!root) return
    setCompact(isCompactSpotlight(root))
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
          <div
            className={cn(
              "spotlight-pop relative z-[81] flex max-h-[88vh] max-w-[min(92vw,56rem)] flex-col overflow-auto rounded-[28px] border border-white/10 bg-card text-card-foreground shadow-[0_24px_80px_rgb(0_0_0/0.45),0_2px_8px_rgb(0_0_0/0.2)] ring-1 ring-black/10 dark:ring-white/10",
              compact
                ? "spotlight-compact min-h-[min(52vh,22rem)] w-[min(92vw,28rem)]"
                : "h-fit w-fit min-w-[min(92vw,22rem)]",
            )}
          >
            <button
              type="button"
              aria-label="Close"
              onClick={() => setOpen(null)}
              className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-muted text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
            <SpotlightOpenContext.Provider value={true}>
              <div
                ref={bodyRef}
                className={cn(
                  "flex min-h-full flex-1 flex-col p-6 pr-12 sm:p-8 sm:pr-14",
                  compact ? "justify-between gap-6" : "justify-center",
                )}
              >
                {open}
              </div>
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
  const hold = React.useRef<{
    timer: number
    startX: number
    startY: number
    startedAt: number
    movedPx: number
    opened: boolean
  } | null>(null)
  const [pressing, setPressing] = React.useState(false)

  const clearHold = React.useCallback((cancelled: boolean) => {
    const current = hold.current
    if (!current) return
    window.clearTimeout(current.timer)
    const heldMs = Date.now() - current.startedAt
    const shouldOpen = shouldOpenSpotlightOnHold({ heldMs, movedPx: current.movedPx, cancelled: cancelled || current.opened })
    hold.current = null
    setPressing(false)
    return shouldOpen
  }, [])

  React.useEffect(() => () => {
    if (hold.current) window.clearTimeout(hold.current.timer)
  }, [])

  if (inOverlay || disabled || !setOpen) {
    return <div className={className} {...props}>{children}</div>
  }

  const openCard = () => {
    setOpen(<div data-spotlight-card="" className={cn("flex min-h-full w-full flex-1 flex-col", className)}>{children}</div>)
  }

  return (
    <div
      {...props}
      className={cn(
        "cursor-pointer transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_28px_rgb(0_0_0/0.18)]",
        pressing && "scale-[0.99] select-none shadow-[0_10px_28px_rgb(0_0_0/0.18)]",
        className,
      )}
      onPointerDown={(e) => {
        props.onPointerDown?.(e)
        if (e.button !== 0) return
        if (shouldIgnoreSpotlightClick(e.target as Element)) return
        e.stopPropagation()
        e.currentTarget.setPointerCapture(e.pointerId)
        const startedAt = Date.now()
        const startX = e.clientX
        const startY = e.clientY
        setPressing(true)
        const timer = window.setTimeout(() => {
          const current = hold.current
          if (!current) return
          if (!shouldOpenSpotlightOnHold({ heldMs: Date.now() - current.startedAt, movedPx: current.movedPx })) return
          current.opened = true
          setPressing(false)
          openCard()
        }, SPOTLIGHT_HOLD_MS)
        hold.current = { timer, startX, startY, startedAt, movedPx: 0, opened: false }
      }}
      onPointerMove={(e) => {
        props.onPointerMove?.(e)
        const current = hold.current
        if (!current) return
        current.movedPx = Math.max(current.movedPx, Math.hypot(e.clientX - current.startX, e.clientY - current.startY))
        if (current.movedPx > 10) {
          window.clearTimeout(current.timer)
          hold.current = null
          setPressing(false)
        }
      }}
      onPointerUp={(e) => {
        props.onPointerUp?.(e)
        const opened = hold.current?.opened
        clearHold(true)
        if (opened) e.preventDefault()
      }}
      onPointerCancel={(e) => {
        props.onPointerCancel?.(e)
        clearHold(true)
      }}
      onPointerLeave={(e) => {
        props.onPointerLeave?.(e)
        if (hold.current && !hold.current.opened) clearHold(true)
      }}
      onContextMenu={(e) => {
        props.onContextMenu?.(e)
        if (pressing || hold.current?.opened) e.preventDefault()
      }}
      onClick={(e) => {
        props.onClick?.(e)
        if (hold.current?.opened) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
    >
      {children}
    </div>
  )
}
