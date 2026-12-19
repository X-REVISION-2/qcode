import { expect } from "bun:test"
import { OpenCode, type SessionMessageInfo } from "@opencode/client"
import { Session } from "@opencode/schema/session"
import { Effect } from "effect"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

it.live("returns public API estimates for demo subscription data through the generated client", () =>
  Effect.gen(function* () {
    const handler = yield* ServerFetch.make({
      database: { path: ":memory:" },
      config: { project: false },
      models: { fetch: false },
      fs: { filewatcher: false },
    })
    const api = OpenCode.make({
      baseUrl: "http://opencode.local",
      fetch: Object.assign((input: string | URL | Request, init?: RequestInit) => handler(new Request(input, init)), {
        preconnect: fetch.preconnect,
      }),
    })
    yield* Effect.promise(async () => {
      const template = await api.session.create({ title: "Subscription demo" })
      const at = Date.now() - 5_000
      const model = { providerID: "openai", id: "gpt-5.4" }
      const demo: SessionMessageInfo = {
        id: "msg_stats_demo",
        type: "assistant",
        agent: "build",
        model,
        content: [{ type: "text", text: "A demo reply" }],
        finish: "stop",
        cost: 0,
        tokens: { input: 100_000, output: 10_000, reasoning: 5_000, cache: { read: 10_000, write: 0 } },
        time: { created: at, completed: at + 1_000 },
      }
      const session = await api.experimental.session.import({
        info: { ...template, id: Session.ID.create() },
        messages: [demo],
      })
      await api.experimental.session.import({
        info: { ...template, id: Session.ID.create() },
        messages: [{ ...demo, id: "msg_stats_demo_other" }],
      })
      const current = await api.experimental.session.stats({ session: session.id, tools: "none" })
      expect(current.cost).toBe(0)
      expect(current.estimatedCost).toBeGreaterThan(0)
      expect(current.unpricedTokens).toBe(0)
      expect(current.models).toHaveLength(1)
      expect(current.models[0].estimatedCost).toBe(current.estimatedCost)
      const total = await api.experimental.session.stats({ tools: "none" })
      expect(total.estimatedCost).toBeCloseTo(current.estimatedCost! * 2)
    })
  }),
)
