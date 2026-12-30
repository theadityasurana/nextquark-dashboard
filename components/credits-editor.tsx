"use client"

import { useEffect, useState } from "react"
import { Minus, Plus } from "lucide-react"

export function CreditsEditor({ userId, value, onSaved }: { userId: string; value: number; onSaved: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  const [busy, setBusy] = useState(false)
  useEffect(() => { setDraft(String(value)) }, [value])

  const save = async (body: { set?: number; delta?: number }) => {
    setBusy(true)
    try {
      const res = await fetch("/api/pricing/credits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, ...body }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Could not update credits")
      setDraft(String(json.credits_left))
      onSaved(json.credits_left)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center justify-end gap-1" data-no-spotlight onClick={(e) => e.stopPropagation()}>
      <button type="button" disabled={busy} aria-label="Remove one credit" onClick={() => save({ delta: -1 })}
        className="flex h-6 w-6 items-center justify-center rounded-md bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50">
        <Minus className="h-3 w-3" />
      </button>
      <input
        value={draft}
        disabled={busy}
        inputMode="numeric"
        aria-label="Credits left"
        onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ""))}
        onBlur={() => { const n = Number(draft); if (Number.isFinite(n) && n !== value) void save({ set: n }) }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur() }}
        className="h-6 w-12 rounded-md bg-muted px-1 text-right text-[13px] font-medium tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <button type="button" disabled={busy} aria-label="Add one credit" onClick={() => save({ delta: 1 })}
        className="flex h-6 w-6 items-center justify-center rounded-md bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50">
        <Plus className="h-3 w-3" />
      </button>
    </div>
  )
}
