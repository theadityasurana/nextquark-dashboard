import type { SupabaseClient, User } from "@supabase/supabase-js"
import { cachedValue } from "@/lib/server-cache"

const PER_PAGE = 1000
const PARALLEL_PAGES = 4

/**
 * Every Auth user. Supabase returns them 1,000 per page; reading only page 1
 * (as some routes did) silently dropped everyone after the first 1,000.
 *
 * Pages are fetched in parallel waves and the list is shared by every route
 * for 2 minutes; after that the last list is served while a fresh one loads.
 */
export function listAllAuthUsers(supabase: SupabaseClient): Promise<User[]> {
  return cachedValue("auth-users:all", 2 * 60_000, () => fetchAllAuthUsers(supabase), { staleWhileRevalidate: true })
}

export async function fetchAllAuthUsers(supabase: SupabaseClient): Promise<User[]> {
  const page = async (n: number) => {
    const { data, error } = await supabase.auth.admin.listUsers({ page: n, perPage: PER_PAGE })
    if (error) throw new Error(error.message)
    return data.users
  }
  const users = await page(1)
  if (users.length < PER_PAGE) return users
  for (let next = 2; ; next += PARALLEL_PAGES) {
    const wave = await Promise.all(Array.from({ length: PARALLEL_PAGES }, (_, i) => page(next + i)))
    for (const p of wave) users.push(...p)
    if (wave.some((p) => p.length < PER_PAGE)) return users
  }
}
