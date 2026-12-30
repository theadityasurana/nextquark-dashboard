export type SortDir = "asc" | "desc"
export type SortState = { key: string; dir: SortDir } | null

export function nextSort(current: SortState, key: string): SortState {
  if (!current || current.key !== key) return { key, dir: "asc" }
  if (current.dir === "asc") return { key, dir: "desc" }
  return null
}

function rank(value: unknown): { empty: boolean; n?: number; s: string } {
  if (value == null || value === "") return { empty: true, s: "" }
  if (typeof value === "number" && Number.isFinite(value)) return { empty: false, n: value, s: String(value) }
  if (typeof value === "boolean") return { empty: false, n: value ? 1 : 0, s: value ? "1" : "0" }
  const s = String(value)
  const asNum = Number(s)
  if (s.trim() !== "" && Number.isFinite(asNum) && /^-?\d+(\.\d+)?$/.test(s.trim())) return { empty: false, n: asNum, s }
  const t = Date.parse(s)
  if (!Number.isNaN(t) && /\d{4}-\d{2}-\d{2}/.test(s)) return { empty: false, n: t, s }
  return { empty: false, s: s.toLowerCase() }
}

export function sortRows<T>(rows: T[], sort: SortState, valueOf: (row: T, key: string) => unknown): T[] {
  if (!sort) return rows
  const dir = sort.dir === "asc" ? 1 : -1
  return [...rows].sort((a, b) => {
    const av = rank(valueOf(a, sort.key))
    const bv = rank(valueOf(b, sort.key))
    if (av.empty && bv.empty) return 0
    if (av.empty) return 1
    if (bv.empty) return -1
    if (av.n != null && bv.n != null) return (av.n - bv.n) * dir
    return av.s.localeCompare(bv.s) * dir
  })
}
