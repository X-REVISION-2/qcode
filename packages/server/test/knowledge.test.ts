import { $ } from "bun"
import { expect } from "bun:test"
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Global } from "@opencode/util/global"
import { Context, Effect } from "effect"
import { initRepo } from "../../core/test/fixture/git"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { waitUntil } from "../../core/test/lib/eventually"
import { serveRoutes } from "./fixture/routes"

it.live(
  "mirrors sessions and sends a cross-project Markdown snapshot through the model request",
  () =>
    Effect.gen(function* () {
      const source = yield* tmpdirScoped("qcode-source-")
      const destination = yield* tmpdirScoped("qcode-destination-")
      const captured: string[] = []
      const server = yield* serveRoutes(
        {
          database: { path: ":memory:" },
          models: { fetch: false },
          fs: { filewatcher: false },
          fetch: async (input, init) => {
            const request = new Request(input, init)
            if (new URL(request.url).hostname !== "knowledge-provider.invalid") return Response.json({})
            captured.push(await request.text())
            return new Response(
              `data: ${JSON.stringify({
                id: "knowledge-completion",
                object: "chat.completion.chunk",
                created: 1,
                model: "chat",
                choices: [{ index: 0, delta: { content: "Captured response" }, finish_reason: "stop" }],
              })}\n\ndata: [DONE]\n\n`,
              { headers: { "content-type": "text/event-stream" } },
            )
          },
          config: {
            content: JSON.stringify({
              model: "knowledge/chat",
              providers: {
                knowledge: {
                  name: "Knowledge test",
                  package: "@opencode/ai/providers/openai-compatible",
                  settings: { apiKey: "test", baseURL: "https://knowledge-provider.invalid/v1" },
                  models: { chat: { limit: { context: 32768, output: 4096 } } },
                },
              },
            }),
          },
        },
        [Global.node.replace(tempGlobalLayer)],
      )
      const call = <T>(directory: string, route: string, method = "GET", body?: unknown) =>
        Effect.tryPromise(async () => {
          const url = new URL(route, "http://opencode.local")
          url.searchParams.set("location[directory]", directory)
          const response = await server.fetch(url, {
            method,
            headers: body === undefined ? undefined : { "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          })
          if (!response.ok) throw new Error(`${method} ${route} returned ${response.status}: ${await response.text()}`)
          return response.status === 204 ? (undefined as T) : ((await response.json()) as T)
        })
      const create = (directory: string, title: string) =>
        call<{ data: { id: string } }>(directory, "/api/session", "POST", { title, location: { directory } })
      const graph = (directory: string) =>
        call<{ nodes: { id: string }[]; edges: { from: string; to: string }[] }>(directory, "/api/knowledge")
      yield* Effect.promise(() =>
        writeFile(path.join(destination.path, "AGENTS.md"), "# Rules\n\nDestination instruction marker.\n"),
      )
      yield* server.pluginsLoaded(source.path)
      yield* server.pluginsLoaded(destination.path)

      const original = (yield* create(source.path, "Earlier project session")).data.id
      const target = (yield* create(destination.path, "New project session")).data.id
      const send = (directory: string, id: string, text: string, files: { uri: string; name: string }[] = []) =>
        call(directory, `/api/session/${id}/prompt`, "POST", { text, files })
      const wait = (directory: string, id: string) =>
        call(directory, `/api/experimental/session/${id}/wait`, "POST", {})
      yield* send(source.path, original, "Source transcript marker.")
      yield* wait(source.path, original)
      const vaultRoot = path.join(Context.get(server.context, Global.Service).data, "qcode-knowledge")
      yield* waitUntil(
        Effect.promise(async () => {
          const keys = await readdir(vaultRoot).catch(() => [])
          const files = await Promise.all(
            keys.map((key) =>
              readFile(path.join(vaultRoot, key, "sessions", `${original}.md`), "utf8").catch(() => ""),
            ),
          )
          return files.some((text) => text.includes("Source transcript marker."))
        }),
      )

      const sourceID = `session~${original}`
      expect((yield* graph(destination.path)).nodes.map((node) => node.id)).not.toContain(sourceID)
      const snapshot = yield* call<{ name: string; uri: string }>(
        destination.path,
        `/api/knowledge/attachment/${sourceID}`,
      )
      expect(snapshot.name).toEndWith(".md")
      expect(snapshot.name).toContain("Earlier project session")
      yield* send(destination.path, target, "Read the earlier project.", [snapshot])
      yield* wait(destination.path, target)
      expect(
        captured.some(
          (request) =>
            request.includes(`Attached file: ${snapshot.name}`) &&
            request.includes("Source transcript marker.") &&
            request.includes("Destination instruction marker."),
        ),
      ).toBe(true)
      expect((yield* graph(destination.path)).edges).toContainEqual({ from: `session~${target}`, to: sourceID })

      const memory = yield* call<{ node: { id: string }; markdown: string; revision: string }>(
        source.path,
        "/api/knowledge/memory",
        "POST",
        {
          title: "Saved decision",
          markdown: "Use the native client.",
          sessionID: original,
        },
      )
      expect(memory.markdown).toContain("Use the native client.")
      expect((yield* graph(source.path)).edges).toContainEqual({ from: memory.node.id, to: sourceID })
      const [, key, leaf] = memory.node.id.split("~")
      const filename = path.join(vaultRoot, key, "memories", `${leaf}.md`)
      yield* Effect.promise(() => writeFile(filename, "# Updated memory\n\n[[Earlier project session]]\n"))
      const edited = yield* call<{ markdown: string }>(source.path, `/api/knowledge/document/${memory.node.id}`)
      expect(edited.markdown).toContain("Updated memory")
      expect((yield* graph(source.path)).edges).toContainEqual({ from: memory.node.id, to: sourceID })
      expect(
        yield* call(source.path, "/api/knowledge/memory", "POST", {
          id: memory.node.id,
          revision: memory.revision,
          title: "Stale overwrite",
          markdown: "Old draft",
        }).pipe(Effect.isFailure),
      ).toBe(true)
      yield* call(source.path, `/api/knowledge/memory/${memory.node.id}`, "DELETE")
      expect((yield* graph(source.path)).nodes.map((node) => node.id)).not.toContain(memory.node.id)
      const transcript = path.join(vaultRoot, key, "sessions", `${original}.md`)
      yield* call(source.path, `/api/session/${original}`, "PATCH", {
        title: "Renamed project session",
        archived: true,
      })
      yield* waitUntil(
        Effect.promise(async () => (await readFile(transcript, "utf8")).includes("Renamed project session")),
      )
      yield* call(source.path, `/api/session/${original}`, "DELETE")
      yield* waitUntil(Effect.promise(async () => !(await Bun.file(transcript).exists())))
      expect(yield* call(destination.path, `/api/knowledge/attachment/${sourceID}`).pipe(Effect.isFailure)).toBe(true)
      expect((yield* graph(destination.path)).edges).toEqual([])
    }),
  20_000,
)

it.live("backfills missing Markdown and shares the vault across linked Git worktrees", () =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped("qcode-linked-vault-")
    const main = path.join(tmp.path, "main")
    const linked = path.join(tmp.path, "linked")
    yield* Effect.promise(async () => {
      await mkdir(main)
      await initRepo(main)
      await $`git worktree add --detach ${linked} HEAD`.cwd(main).quiet()
    })
    const server = yield* serveRoutes(
      {
        database: { path: ":memory:" },
        models: { fetch: false },
        fs: { filewatcher: false },
      },
      [Global.node.replace(tempGlobalLayer)],
    )
    const vault = path.join(Context.get(server.context, Global.Service).data, "qcode-knowledge")
    const data = yield* Effect.promise(async () => {
      const response = await server.fetch("http://opencode.local/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Linked worktree session", location: { directory: linked } }),
      })
      expect(response.status).toBe(200)
      return (await response.json()) as { data: { id: string } }
    })
    const files = async () =>
      Promise.all(
        (await readdir(vault).catch(() => [])).map((key) =>
          Bun.file(path.join(vault, key, "sessions", `${data.data.id}.md`)),
        ),
      )
    yield* waitUntil(
      Effect.promise(async () => (await Promise.all((await files()).map((file) => file.exists()))).some(Boolean)),
    )
    yield* Effect.promise(async () => {
      for (const file of await files()) if (file.name) await rm(file.name, { force: true })
      const graph = new URL("http://opencode.local/api/knowledge")
      graph.searchParams.set("location[directory]", main)
      const response = await server.fetch(graph)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        nodes: expect.arrayContaining([expect.objectContaining({ sessionID: data.data.id, external: false })]),
      })
      const restored = await files()
      expect(restored).toHaveLength(1)
      expect(await restored[0].text()).toContain("Linked worktree session")
    })
  }),
)
