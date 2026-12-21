import { expect } from "bun:test"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { Global } from "@opencode/util/global"
import { Context, Effect } from "effect"
import { Bus } from "@opencode/core/bus"
import { SessionEvent } from "@opencode/core/session/event"
import { Session } from "@opencode/schema/session"
import { Money } from "@opencode/schema/money"
import { WorkspaceOutput } from "@opencode/protocol/groups/qcode"
import { git, initRepo } from "../../core/test/fixture/git"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { waitUntil } from "../../core/test/lib/eventually"
import { serveRoutes } from "./fixture/routes"

it.live(
  "Qcode workspace controls, recovery, library, handoff, search, verification and baseline share the server",
  () =>
    Effect.gen(function* () {
      const project = yield* tmpdirScoped("qcode-workspace-")
      const other = yield* tmpdirScoped("qcode-other-")
      yield* Effect.promise(async () => {
        await initRepo(project.path)
        await writeFile(path.join(project.path, "before.txt"), "already dirty")
        await writeFile(
          path.join(project.path, "package.json"),
          JSON.stringify({ scripts: { test: "node -e \"console.log('verified')\"" } }),
        )
      })
      const requests: { host: string; text: string; redirect?: RequestRedirect }[] = []
      const server = yield* serveRoutes(
        {
          database: { path: ":memory:" },
          models: { fetch: false },
          fs: { filewatcher: false },
          config: {
            content: JSON.stringify({
              model: "cloud/chat",
              providers: {
                cloud: {
                  name: "Cloud",
                  package: "@opencode/ai/providers/openai-compatible",
                  settings: { apiKey: "test", baseURL: "https://qcode-cloud.invalid/v1" },
                  models: {
                    chat: {
                      name: "Cloud chat",
                      capabilities: { tools: true },
                      limit: { context: 32768, output: 4096 },
                    },
                  },
                },
                local: {
                  name: "Local",
                  package: "@opencode/ai/providers/openai-compatible",
                  settings: { apiKey: "test", baseURL: "http://127.0.0.1:7777/v1" },
                  models: {
                    chat: {
                      name: "Local chat",
                      capabilities: { tools: true },
                      limit: { context: 32768, output: 4096 },
                    },
                  },
                },
              },
            }),
          },
          fetch: async (input, init) => {
            const req = new Request(input, init)
            const host = new URL(req.url).hostname
            if (host !== "127.0.0.1" && host !== "qcode-cloud.invalid") return Response.json({})
            if (!req.url.includes("/chat/completions")) return Response.json({})
            requests.push({ host, text: await req.text(), redirect: req.redirect })
            return new Response(
              `data: ${JSON.stringify({ id: "workspace-completion", object: "chat.completion.chunk", created: 1, model: "chat", choices: [{ index: 0, delta: { content: "Recovered response" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
              { headers: { "content-type": "text/event-stream" } },
            )
          },
        },
        [Global.node.replace(tempGlobalLayer)],
      )
      const call = <T = { data: { id: string; outcome?: string } }>(
        route: string,
        method = "GET",
        body?: unknown,
        directory = project.path,
      ) =>
        Effect.tryPromise(async () => {
          const url = new URL(route, "http://opencode.local")
          url.searchParams.set("location[directory]", directory)
          const response = await server.fetch(url, {
            method,
            headers: body === undefined ? undefined : { "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          })
          if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`)
          return response.status === 204 ? (undefined as T) : ((await response.json()) as T)
        })
      const workspace = (action: string, fields: object = {}, directory = project.path) =>
        call<typeof WorkspaceOutput.Type>("/api/experimental/qcode/workspace", "POST", { action, ...fields }, directory)
      yield* server.pluginsLoaded(project.path)
      yield* server.pluginsLoaded(other.path)
      const snippet = yield* workspace("save-prompt", { title: "Review", text: "Review {{path}}" })
      expect((yield* workspace("prompts")).items).toEqual([
        { id: snippet.id!, title: "Review", text: "Review {{path}}" },
      ])
      expect((yield* workspace("prompts", {}, other.path)).items).toEqual([])
      yield* workspace("save-prompt", { id: snippet.id, title: "Review file", text: "Check {{path}}" })
      expect((yield* workspace("prompts")).items![0]!.title).toBe("Review file")
      yield* workspace("delete-prompt", { id: snippet.id })
      expect((yield* workspace("prompts")).items).toEqual([])
      const profile = yield* workspace("save-profile", {
        title: "Local",
        agent: "build",
        model: { providerID: "local", id: "chat" },
      })
      expect((yield* workspace("profiles")).items![0]!.id).toBe(profile.id!)
      expect((yield* workspace("doctor")).items!.map((item) => item.id)).toContain("git")
      const bundle = yield* workspace("save-bundle", {
        title: "Review files",
        text: "package.json\nbefore.txt\npackage.json",
      })
      expect((yield* workspace("bundles")).items).toEqual([
        { id: bundle.id!, title: "Review files", text: "package.json\nbefore.txt" },
      ])
      expect((yield* workspace("bundles", {}, other.path)).items).toEqual([])
      expect(yield* workspace("save-bundle", { title: "Outside", text: "../outside" }).pipe(Effect.isFailure)).toBe(
        true,
      )
      yield* workspace("delete-bundle", { id: bundle.id })
      expect((yield* workspace("bundles")).items).toEqual([])
      yield* workspace("record-command", { id: "bundles" })
      expect((yield* workspace("history")).items?.[0]?.id).toBe("bundles")
      const fakeToken = "ghp_" + "a".repeat(36)
      yield* Effect.promise(() => writeFile(path.join(project.path, "credential-fixture.txt"), `token=${fakeToken}`))
      const draftCheck = yield* workspace("draft-check", { text: fakeToken, files: ["credential-fixture.txt"] })
      expect(draftCheck.items?.length).toBe(2)
      expect(JSON.stringify(draftCheck)).not.toContain(fakeToken)
      const context = yield* workspace("context", { text: "review", files: ["before.txt", "missing.txt"] })
      expect(context.text).toContain("Approximately")
      expect(context.items?.some((item) => item.title === "before.txt")).toBe(true)
      expect(context.items?.some((item) => item.description?.includes("Missing"))).toBe(true)
      expect((yield* workspace("worktrees")).items?.some((item) => item.directory === project.path)).toBe(true)
      yield* workspace("toggle-pin", { id: "doctor" })
      expect((yield* workspace("pins")).items?.[0]?.id).toBe("doctor")
      expect((yield* workspace("pins", {}, other.path)).items?.some((item) => item.text === "pinned")).toBe(false)
      yield* workspace("toggle-pin", { id: "doctor" })
      expect((yield* workspace("pins")).items?.some((item) => item.text === "pinned")).toBe(false)
      const task = yield* workspace("save-dev-task", { title: "Fixture", text: "echo qcode-dev-fixture", query: "." })
      expect((yield* workspace("dev-tasks")).items?.[0]?.id).toBe(task.id!)
      yield* workspace("start-dev-task", { id: task.id })
      yield* waitUntil(
        Effect.gen(function* () {
          return (yield* workspace("dev-task-output", { id: task.id })).status !== "running"
        }),
      )
      expect((yield* workspace("dev-task-output", { id: task.id })).text).toContain("qcode-dev-fixture")
      yield* workspace("delete-dev-task", { id: task.id })
      expect((yield* workspace("dev-tasks")).items).toEqual([])
      const scan = yield* workspace("secrets")
      expect(
        scan.items?.some(
          (item) => item.title === "credential-fixture.txt:1" && item.description?.includes("GitHub token"),
        ),
      ).toBe(true)
      expect(JSON.stringify(scan)).not.toContain(fakeToken)
      yield* Effect.promise(async () => {
        await git(project.path, "add", "credential-fixture.txt")
        await writeFile(
          path.join(project.path, "credential-fixture.txt"),
          `token=${fakeToken}\n-----BEGIN PRIVATE KEY-----\n`,
        )
      })
      const diffScan = yield* workspace("secrets")
      expect(diffScan.items?.some((item) => item.description?.includes("Staged"))).toBe(true)
      expect(
        diffScan.items?.some(
          (item) => item.title === "credential-fixture.txt:2" && item.description?.includes("Unstaged"),
        ),
      ).toBe(true)
      expect(JSON.stringify(diffScan)).not.toContain(fakeToken)

      yield* workspace("set-policy", { policy: { localOnly: true, spendLimit: 1 } })
      const sessionID = (yield* call("/api/session", "POST", {
        title: "Workspace session",
        location: { directory: project.path },
        model: { providerID: "cloud", id: "chat" },
      })).data.id
      expect((yield* workspace("policy", { sessionID })).policy).toEqual({ localOnly: true, spendLimit: 1 })
      yield* Effect.promise(() => writeFile(path.join(project.path, "after.txt"), "new change"))
      const baseline = yield* workspace("baseline", { sessionID })
      expect(baseline.items).toContainEqual({ id: "after.txt", title: "after.txt", description: "New change" })
      expect(baseline.items).toContainEqual({
        id: "before.txt",
        title: "before.txt",
        description: "Pre-existing unchanged",
      })
      const childID = (yield* call("/api/session", "POST", {
        parentID: sessionID,
        title: "Child",
        model: { providerID: "cloud", id: "chat" },
      })).data.id
      expect((yield* workspace("policy", { sessionID: childID })).policy!.localOnly).toBe(true)
      expect(
        yield* call(`/api/session/${sessionID}/generate`, "POST", {
          prompt: "This cloud generation must be blocked",
        }).pipe(Effect.isFailure),
      ).toBe(true)
      yield* call(`/api/session/${sessionID}/prompt`, "POST", { text: "Distinctive workspace recovery marker" })
      yield* call(`/api/experimental/session/${sessionID}/wait`, "POST", {})
      expect(requests.filter((request) => request.host === "qcode-cloud.invalid")).toEqual([])
      expect((yield* call(`/api/session/${sessionID}`)).data.outcome).toBe("failed")
      yield* workspace("recover", { sessionID, model: { providerID: "local", id: "chat" } })
      yield* waitUntil(
        Effect.gen(function* () {
          return (yield* call(`/api/session/${sessionID}`)).data.outcome === "succeeded"
        }),
      )
      expect(
        requests.some(
          (request) =>
            request.host === "127.0.0.1" &&
            request.text.includes("Distinctive workspace recovery marker") &&
            request.redirect === "error",
        ),
      ).toBe(true)
      expect((yield* workspace("activity", {}, other.path)).items?.some((item) => item.sessionID === sessionID)).toBe(
        true,
      )
      expect(
        (yield* workspace("compare-candidates", { sessionID })).items?.some((item) => item.sessionID === childID),
      ).toBe(true)
      const comparison = yield* workspace("compare", { sessionID, id: childID })
      expect(comparison.text).toContain("Workspace session")
      expect(comparison.text).toContain("Child")
      expect((yield* workspace("scrub-export", { sessionID })).text).toContain("Distinctive workspace recovery marker")
      expect((yield* workspace("permission-history", { sessionID })).items).toEqual([])
      const handoff = yield* workspace("handoff", { sessionID })
      expect(handoff.text).toContain("Distinctive workspace recovery marker")
      expect(handoff.text).toContain("Recovered response")
      const results = yield* workspace("search", { query: "Distinctive workspace recovery marker" })
      expect(results.items!.some((item) => item.sessionID === sessionID && item.messageID)).toBe(true)
      const candidates = yield* workspace("bookmark-candidates", { sessionID })
      const candidate = candidates.items!.find((item) => item.title.includes("Distinctive workspace recovery marker"))!
      expect(candidate).toBeDefined()
      const bookmark = yield* workspace("save-bookmark", { sessionID, id: candidate.id, title: "Original request" })
      expect((yield* workspace("bookmarks")).items).toContainEqual({
        id: bookmark.id!,
        title: "Original request",
        sessionID: Session.ID.make(sessionID),
        messageID: candidate.id,
        directory: project.path,
        description: "Workspace session",
      })
      expect((yield* workspace("bookmarks", {}, other.path)).items).toEqual([])
      yield* workspace("delete-bookmark", { id: bookmark.id })
      expect((yield* workspace("bookmarks")).items).toEqual([])
      yield* workspace("set-labels", { sessionID, text: "Bugfix, Release, Bugfix" })
      expect((yield* workspace("labels", { sessionID })).text).toBe("Bugfix, Release")
      expect((yield* workspace("label-sessions", { query: "Release" })).items?.[0]?.sessionID).toBe(
        Session.ID.make(sessionID),
      )
      expect((yield* workspace("label-sessions", { query: "Release" }, other.path)).items).toEqual([])
      yield* workspace("set-labels", { sessionID, text: "" })
      expect((yield* workspace("labels", { sessionID })).items).toEqual([])
      yield* waitUntil(
        Effect.gen(function* () {
          return (yield* workspace("progress", { sessionID })).text?.includes("Status: succeeded") === true
        }),
      )
      const bus = Context.get(server.context, Bus.Service)
      yield* bus.publish(SessionEvent.UsageRecorded, {
        sessionID: Session.ID.make(childID),
        source: "generate",
        cost: Money.USD.make(1.25),
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      })
      expect((yield* workspace("policy", { sessionID })).cost).toBeGreaterThanOrEqual(1.25)
      const previousRequests = requests.length
      yield* call(`/api/session/${sessionID}/prompt`, "POST", { text: "Budget must block this request" })
      yield* call(`/api/experimental/session/${sessionID}/wait`, "POST", {})
      expect(requests).toHaveLength(previousRequests)
      expect((yield* call(`/api/session/${sessionID}`)).data.outcome).toBe("failed")
      yield* workspace("set-policy", { sessionID, policy: { spendLimit: null } })
      expect((yield* workspace("policy", { sessionID })).policy).toEqual({ localOnly: true, spendLimit: null })
      yield* workspace("recover", { sessionID })
      yield* waitUntil(
        Effect.gen(function* () {
          return (yield* call(`/api/session/${sessionID}`)).data.outcome === "succeeded"
        }),
      )
      const checks = yield* workspace("checks")
      const test = checks.items!.find((item) => item.id === "package:test")
      expect(test).toBeDefined()
      const started = yield* workspace("run-check", { id: test!.id })
      yield* waitUntil(
        Effect.gen(function* () {
          return (yield* workspace("check-result", { id: started.id })).status !== "running"
        }),
      )
      const checked = yield* workspace("check-result", { id: started.id })
      expect(checked.status).toBe("passed")
      expect(checked.text).toContain("verified")
      yield* call(`/api/session/${childID}/prompt`, "POST", {
        text: `Synthetic fixture ${fakeToken} /Users/example/project/file.txt`,
      })
      yield* call(`/api/experimental/session/${childID}/wait`, "POST", {})
      const scrubbed = yield* workspace("scrub-export", { sessionID: childID })
      expect(scrubbed.text).toContain("REDACTED")
      expect(scrubbed.text).not.toContain(fakeToken)
      expect(scrubbed.text).not.toContain("/Users/example/project/file.txt")
      expect((yield* workspace("scrub-export", { sessionID: childID, redactPaths: false })).text).toContain(
        "/Users/example/project/file.txt",
      )
    }),
  45_000,
)
