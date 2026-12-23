import { expect, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import { Global } from "@opencode/util/global"
import { Effect, FileSystem } from "effect"
import { createEventStream, createFetch, json } from "./fixture/tui-client"
import { tmpdir } from "./fixture/fixture"
import { takeDraft } from "../src/component/prompt/draft-stash"
import { createAppFixture } from "./fixture/app"
import { directory } from "./fixture/tui-client"
import { thinkingVerb } from "../src/routes/session/thinking-verb"

test("stats shows only this year and returns after errors or success", async () => {
  // Other app tests can leave a home draft in the process-wide stash.
  takeDraft(undefined)
  await using state = await tmpdir()
  const setup = await createTestRenderer({ width: 100, height: 34, kittyKeyboard: true, targetFps: 60 })
  await setup.renderer.setupTerminal()
  setup.renderer.start()
  const requests: URL[] = []
  const calls = createFetch((url) => {
    if (url.pathname !== "/api/experimental/session/stats") return undefined
    requests.push(url)
    if (requests.length === 1) return json({ message: "offline" }, { status: 503 })
    return json({
      data: {
        range: { from: new Date(new Date().getFullYear(), 0, 1).getTime(), to: Date.now() },
        sessions: 123,
        subagents: 0,
        prompts: 1,
        steps: 1,
        tokens: { input: 10, output: 5, reasoning: 2, cache: { read: 20, write: 0 } },
        cost: 0,
        estimatedCost: 1.25,
        unpricedTokens: 0,
        tools: { mode: "none" },
        activeDays: 1,
        streak: 1,
        activity: [{ date: `${new Date().getFullYear()}-01-01`, steps: 1 }],
        models: [],
      },
    })
  }, createEventStream())
  const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: (request) => calls.fetch(request) })
  const { run } = await import("../src/app")
  const ready = Promise.withResolvers<void>()
  const task = Effect.runPromise(
    run({
      app: { name: "test", version: "test", channel: "test" },
      server: { endpoint: { url: server.url.toString() } },
      config: {
        get: async () => ({ animations: false, tabs: { mode: "off" } }),
        update: async () => ({}),
      },
      packages: { prepare: async () => ({ directory: "" }) },
      terminalHandoff: async () => ({ renderer: setup.renderer, mode: "dark", complete: ready.resolve }),
      args: {},
      log: () => {},
    }).pipe(Effect.provide(Global.layerWith({ state: state.path })), Effect.provide(FileSystem.layerNoop({}))),
  )
  try {
    await Promise.race([ready.promise, task])
    await setup.waitForFrame((frame) => frame.includes("commands"))
    await setup.mockInput.typeText("/stats")
    await setup.waitForFrame((frame) => frame.includes("Usage statistics"))
    setup.mockInput.pressKey("RETURN")
    await setup.waitForFrame((frame) => frame.includes("Could not load stats"))
    setup.mockInput.pressKey("ESCAPE")
    await setup.waitForFrame((frame) => frame.includes("commands") && !frame.includes("Could not load stats"))
    await setup.mockInput.typeText("/stats")
    await setup.waitForFrame((frame) => frame.includes("Usage statistics"))
    setup.mockInput.pressKey("RETURN")
    await setup.waitForFrame((frame) => frame.includes("TOKENS") && frame.includes("123"))
    expect(setup.captureCharFrame()).toContain("Estimated API cost $1.25")
    expect(requests[1].searchParams.get("tools")).toBe("none")
    expect(Number(requests[1].searchParams.get("from"))).toBe(new Date(new Date().getFullYear(), 0, 1).getTime())
    expect(requests[1].searchParams.has("to")).toBe(false)
    expect(setup.captureCharFrame()).not.toContain("all time")
    expect(setup.captureCharFrame()).not.toContain("All projects")
    expect(setup.captureCharFrame()).not.toContain("show this year")
    expect(setup.captureCharFrame()).not.toContain("esc")
    expect(
      setup
        .captureCharFrame()
        .split("\n")
        .find((line) => line.includes("opencode / stats")),
    ).not.toContain("tab")
    setup.mockInput.pressKey("RETURN")
    setup.mockInput.pressKey("SPACE")
    await setup.mockInput.typeText("rhp")
    setup.mockInput.pressKey("TAB")
    setup.mockInput.pressKey("RIGHT")
    await setup.waitForVisualIdle()
    expect(requests).toHaveLength(2)
    expect(setup.captureCharFrame()).toContain("TOKENS")
    expect(setup.captureCharFrame()).not.toContain("headline")
    setup.mockInput.pressKey("ESCAPE")
    await setup.waitForFrame((frame) => frame.includes("commands") && !frame.includes("opencode / stats"))
  } finally {
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    await task.finally(() => server.stop(true))
  }
})

test("demo session displays a Claudionary verb and refreshes API estimates at zero spend", async () => {
  const model = { providerID: "openai", id: "gpt-demo" }
  const other = { providerID: "openai", id: "gpt-other" }
  const tokens = { input: 100_000, output: 10_000, reasoning: 5_000, cache: { read: 10_000, write: 5_000 } }
  const session = {
    id: "ses_demo_estimate",
    title: "Demo subscription",
    projectID: "project",
    location: { directory },
    agent: "build",
    model,
    cost: 0,
    tokens,
    time: { created: 1, updated: 2 },
  }
  const reasoningID = Array.from({ length: 10_000 }, (_, index) => `msg_demo_${index}`).find(
    (id) => thinkingVerb(id) === "Bunning",
  )!
  let estimate = 1.25
  const requests: URL[] = []
  await using setup = await createAppFixture({
    width: 140,
    height: 40,
    demo: true,
    config: { animations: false, tabs: { mode: "off" }, session: { sidebar: "hide", thinking: "show" } },
    args: { sessionID: session.id },
    fetch: (url) => {
      if (url.pathname === "/api/experimental/session/stats") {
        requests.push(url)
        return json({
          data: {
            estimatedCost: estimate + 3,
            unpricedTokens: 0,
            cost: 0,
            models: [
              { model, tokens, steps: 1, cost: 0, estimatedCost: estimate, unpricedTokens: 0 },
              { model: other, tokens, steps: 1, cost: 0, estimatedCost: 3, unpricedTokens: 0 },
            ],
          },
        })
      }
      if (url.pathname === "/api/session/active") return json({ data: { [session.id]: "running" } })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`)
        return json({
          data: [
            {
              id: reasoningID,
              type: "assistant",
              agent: "build",
              model,
              time: { created: 4 },
              content: [{ type: "reasoning", text: "Planning a demo", time: { created: 4 } }],
            },
            { id: "msg_demo_user", type: "user", text: "Demo prompt", time: { created: 3 } },
            {
              id: "msg_demo_done",
              type: "assistant",
              agent: "build",
              model,
              tokens,
              cost: 0,
              time: { created: 1, completed: 2 },
              content: [{ type: "text", text: "Demo reply" }],
              finish: "stop",
            },
          ],
          cursor: {},
        })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [] })
      if (url.pathname === `/api/session/${session.id}/message/msg_demo_model`)
        return json({
          data: { id: "msg_demo_model", type: "model-switched", model: other, previous: model, time: { created: 6 } },
        })
      return undefined
    },
  })
  await setup.waitForFrame((frame) => frame.includes("Bunning") && frame.includes("est. API $1.25"))
  expect(requests[0].searchParams.get("session")).toBe(session.id)
  estimate = 2.5
  setup.events.emit({
    id: "evt_demo_usage",
    created: 5,
    type: "session.usage.updated",
    data: { sessionID: session.id, cost: 0, tokens: { ...tokens, output: 20_000 } },
  })
  await setup.waitForFrame((frame) => frame.includes("est. API $2.50"))
  setup.events.emit({
    id: "evt_demo_model",
    created: 6,
    type: "session.model.selected",
    durable: { aggregateID: session.id, seq: 1, version: 1 },
    data: { sessionID: session.id, model: other },
  })
  await setup.waitForFrame((frame) => frame.includes("est. API $3.00"))
})
