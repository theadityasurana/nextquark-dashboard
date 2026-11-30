import { describe, expect, it } from "vitest"
import { fetchAllAuthUsers } from "./auth-users"

function fakeClient(total: number) {
  const calls: number[] = []
  const client = {
    auth: {
      admin: {
        listUsers: async ({ page, perPage }: { page: number; perPage: number }) => {
          calls.push(page)
          const start = (page - 1) * perPage
          const n = Math.max(0, Math.min(perPage, total - start))
          return { data: { users: Array.from({ length: n }, (_, i) => ({ id: `u${start + i}` })) }, error: null }
        },
      },
    },
  }
  return { client: client as never, calls }
}

describe("fetchAllAuthUsers", () => {
  it("returns every user past the first 1,000", async () => {
    const { client } = fakeClient(3286)
    const users = await fetchAllAuthUsers(client)
    expect(users).toHaveLength(3286)
    expect(new Set(users.map((u) => u.id)).size).toBe(3286)
  })

  it("stops after one call when everyone fits on page 1", async () => {
    const { client, calls } = fakeClient(420)
    expect(await fetchAllAuthUsers(client)).toHaveLength(420)
    expect(calls).toEqual([1])
  })

  it("handles an exact multiple of the page size", async () => {
    const { client } = fakeClient(2000)
    expect(await fetchAllAuthUsers(client)).toHaveLength(2000)
  })

  it("throws when Supabase errors, instead of returning a partial list", async () => {
    const client = { auth: { admin: { listUsers: async () => ({ data: { users: [] }, error: { message: "boom" } }) } } }
    await expect(fetchAllAuthUsers(client as never)).rejects.toThrow("boom")
  })
})
