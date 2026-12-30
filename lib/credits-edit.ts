export function nextCreditBalance(current: number, change: { set?: number; delta?: number }): number {
  const base = Math.max(0, Math.floor(Number(current) || 0))
  if (change.set != null) return Math.max(0, Math.floor(Number(change.set) || 0))
  return Math.max(0, base + Math.floor(Number(change.delta) || 0))
}
