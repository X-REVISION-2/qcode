import { expect, test } from "bun:test"
import type { SessionInfo, SessionMessageInfo } from "@opencode/client/promise"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

test("session sidebar follows agent activity and opens a subagent's own sources", async () => {
  const root: SessionInfo = {
    id: "ses_sidebar",
    title: "Parent session",
    agent: "build",
    projectID: "proj_test",
    model: { providerID: "fixture", id: "main-model" },
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const child: SessionInfo = {
    ...root,
    id: "ses_sidebar_child",
    parentID: root.id,
    title: "Inspect cache",
    agent: "explore",
    model: { providerID: "fixture", id: "child-model" },
    outcome: "succeeded",
  }
  const messages: SessionMessageInfo[] = [
    {
      id: "msg_assistant",
      type: "assistant",
      agent: "build",
      model: root.model!,
      time: { created: 1, completed: 2 },
      content: [
        {
          type: "tool",
          id: "call_search",
          name: "websearch",
          time: { created: 1, completed: 2 },
          state: {
            status: "completed",
            input: { query: "runtime docs" },
            content: [{ type: "text", text: "## [Runtime guide](https://example.com/runtime)" }],
          },
        },
        {
          type: "tool",
          id: "call_script",
          name: "execute",
          time: { created: 1, completed: 2 },
          state: {
            status: "completed",
            input: {},
            content: [{ type: "text", text: "Cache loaded." }],
            metadata: { toolCalls: [{ tool: "read", input: { path: "src/cache.ts" } }] },
          },
        },
      ],
    },
  ]
  const childMessages: SessionMessageInfo[] = [
    {
      id: "msg_child",
      type: "assistant",
      agent: "explore",
      model: child.model!,
      time: { created: 1, completed: 2 },
      content: [
        {
          type: "tool",
          id: "call_child_shell",
          name: "shell",
          time: { created: 1, completed: 2 },
          state: {
            status: "completed",
            input: { command: "git status --short" },
            content: [{ type: "text", text: "Clean worktree." }],
          },
        },
      ],
    },
  ]
  const width = 150
  const sidebar = (frame: string) =>
    frame
      .split("\n")
      .map((line) => line.slice(width - 42))
      .join("\n")
  await using app = await createAppFixture({
    width,
    height: 40,
    config: { animations: false, tabs: { mode: "off" }, session: { sidebar: "auto" } },
    args: { sessionID: root.id },
    fetch: (url) => {
      if (url.pathname === "/api/session")
        return json({ data: url.searchParams.get("parentID") === root.id ? [child] : [], cursor: {} })
      if (url.pathname === `/api/session/${root.id}`) return json({ data: root })
      if (url.pathname === `/api/session/${child.id}`) return json({ data: child })
      if (url.pathname === `/api/session/${root.id}/message`) return json({ data: messages, cursor: {} })
      if (url.pathname === `/api/session/${child.id}/message`) return json({ data: childMessages, cursor: {} })
      if (/^\/api\/session\/[^/]+\/inbox$/.test(url.pathname)) return json({ data: [] })
    },
  })
  await app.ready
  const parentFrame = await app.waitForFrame((frame) =>
    [
      "Models",
      "main-model",
      "child-model",
      "Subagents",
      "Inspect cache",
      "Sources",
      "src/cache.ts",
      "Runtime guide",
    ].every((label) => sidebar(frame).includes(label)),
  )
  expect(sidebar(parentFrame)).toContain("explore · Done")

  app.events.emit({
    id: "evt_sidebar_question",
    created: 3,
    type: "form.created",
    location: { directory },
    data: {
      form: {
        id: "frm_sidebar",
        sessionID: child.id,
        title: "Choose a cache",
        fields: [{ key: "cache", type: "string", title: "Cache" }],
      },
    },
  })
  await app.waitForFrame((frame) => sidebar(frame).includes("Waiting for input"))
  app.events.emit({
    id: "evt_sidebar_cancelled",
    created: 4,
    type: "form.cancelled",
    location: { directory },
    data: { id: "frm_sidebar", sessionID: child.id },
  })
  const done = await app.waitForFrame((frame) => sidebar(frame).includes("explore · Done"))
  const row = done.split("\n").findIndex((line) => line.slice(width - 42).includes("Inspect cache"))
  await app.mockMouse.click(done.split("\n")[row].lastIndexOf("Inspect cache"), row)
  const childFrame = await app.waitForFrame((frame) => sidebar(frame).includes("git status --short"))
  expect(sidebar(childFrame)).toContain("child-model")
  expect(sidebar(childFrame)).not.toContain("Runtime guide")
  expect(sidebar(childFrame)).not.toContain("main-model")
})
