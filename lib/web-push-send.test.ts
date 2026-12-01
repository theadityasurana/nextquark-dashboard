import { beforeEach, describe, expect, it, vi } from "vitest"

const sent: string[] = []
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (sub: { endpoint: string }) => {
      sent.push(sub.endpoint)
      if (sub.endpoint.includes("gone")) throw Object.assign(new Error("gone"), { statusCode: 410 })
      if (sub.endpoint.includes("down")) throw Object.assign(new Error("down"), { statusCode: 500 })
      return { statusCode: 201 }
    },
  },
}))

/** Minimal chainable stand-in for the Supabase client, recording writes. */
function fakeDb(subs: { id: number; endpoint: string }[]) {
  const writes: { table: string; op: string; values: unknown; filter?: unknown }[] = []
  const chain = (table: string, rows: unknown[] = []) => {
    const q: any = {
      _rows: rows,
      select: () => q, is: () => q, order: () => q, ilike: () => q, limit: () => q, in: (_c: string, v: unknown) => { q._in = v; return q },
      range: () => Promise.resolve({ data: q._rows, error: null }),
      single: () => Promise.resolve({ data: { id: "camp-1" }, error: null }),
      eq: (_c: string, v: unknown) => { writes.push({ table, op: q._op, values: q._values, filter: v }); return Promise.resolve({ error: null }) },
      then: (res: (v: unknown) => unknown) => { if (q._op === "update" && q._in) writes.push({ table, op: "update", values: q._values, filter: q._in }); return Promise.resolve({ data: q._rows, error: null }).then(res) },
      insert: (v: unknown) => { writes.push({ table, op: "insert", values: v }); return q },
      update: (v: unknown) => { q._op = "update"; q._values = v; return q },
    }
    return q
  }
  const db: any = { from: (t: string) => chain(t, t === "web_push_subscriptions" ? subs.map((s) => ({ ...s, p256dh: "k", auth: "a" })) : []) }
  return { db, writes }
}

describe("sendWebPushCampaign", () => {
  beforeEach(() => {
    sent.length = 0
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "pub"
    process.env.VAPID_PRIVATE_KEY = "priv"
  })

  it("sends to every active subscription and records delivered / failed / expired", async () => {
    const { sendWebPushCampaign } = await import("./web-push-send")
    const { db, writes } = fakeDb([
      { id: 1, endpoint: "https://push/ok-1" }, { id: 2, endpoint: "https://push/ok-2" },
      { id: 3, endpoint: "https://push/gone" }, { id: 4, endpoint: "https://push/down" },
    ])
    const r = await sendWebPushCampaign(db, { title: "500+ new jobs", body: "Fresh roles", url: "/app/jobs" })
    expect(r).toEqual({ id: "camp-1", targeted: 4, delivered: 2, failed: 1, expired: 1 })
    expect(sent).toHaveLength(4)
    const campaignUpdate = writes.find((w) => w.table === "web_push_campaigns" && w.op === "update")
    expect(campaignUpdate?.values).toMatchObject({ delivered: 2, failed: 1, expired: 1 })
    const revoked = writes.find((w) => w.table === "web_push_subscriptions" && (w.values as any)?.revoked_at)
    expect(revoked?.filter).toEqual([3])
  })

  it("refuses an empty title or message", async () => {
    const { sendWebPushCampaign } = await import("./web-push-send")
    const { db } = fakeDb([])
    await expect(sendWebPushCampaign(db, { title: " ", body: "x" })).rejects.toThrow(/required/)
  })
})
