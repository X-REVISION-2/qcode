import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

it.live("lists configured skills and reads their files", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-skill-endpoint-")))
    yield* Effect.promise(() => fs.mkdir(path.join(tmp.path, "skills", "demo"), { recursive: true }))
    yield* Effect.promise(() =>
      fs.writeFile(
        path.join(tmp.path, "skills", "demo", "SKILL.md"),
        "---\nname: demo\ndescription: Demo skill\n---\nbody\n",
      ),
    )
    yield* Effect.promise(() =>
      fs.writeFile(path.join(tmp.path, "opencode.json"), JSON.stringify({ skills: [path.join(tmp.path, "skills")] })),
    )
    const server = yield* serveRoutes({
      database: { path: ":memory:" },
      config: { directory: tmp.path },
      fs: { filewatcher: false },
      models: { fetch: false },
    })
    yield* server.pluginsLoaded(tmp.path)
    const url = new URL("/api/skill", "http://opencode.local")
    url.searchParams.set("location[directory]", tmp.path)
    const response = yield* Effect.promise(() => server.fetch(url))

    expect(response.status).toBe(200)
    const body: unknown = yield* Effect.promise(() => response.json())
    if (!isRecord(body) || !Array.isArray(body["data"])) throw new Error("Expected a skill list response")
    expect(body["data"].some((skill) => isRecord(skill) && skill["name"] === "demo")).toBeTrue()

    const editor = new URL("/api/experimental/skill/demo/editor", "http://opencode.local")
    editor.searchParams.set("location[directory]", tmp.path)
    // A configured external source can be discovered, but is not an approved editor root.
    expect((yield* Effect.promise(() => server.fetch(editor))).status).toBe(403)

    const file = (id: string, name: string) => {
      const url = new URL(`/api/experimental/skill/${id}/file/${name}`, "http://opencode.local")
      url.searchParams.set("location[directory]", tmp.path)
      return Effect.promise(() => server.fetch(url))
    }
    const found = yield* file("demo", "SKILL.md")
    expect(found.status).toBe(200)
    expect(yield* Effect.promise(() => found.text())).toBe("body\n")
    const missingFile = yield* file("demo", "other.md")
    expect(missingFile.status).toBe(404)
    expect(yield* Effect.promise(() => missingFile.json())).toMatchObject({ _tag: "FileNotFoundError" })
    const unsafe = yield* file("demo", "..%2Fsecret")
    expect(unsafe.status).toBe(404)
    expect(yield* Effect.promise(() => unsafe.json())).toMatchObject({ _tag: "FileNotFoundError" })
    // The router itself refuses a path that isn't valid percent-encoding.
    expect((yield* file("demo", "%ZZ")).status).toBe(404)
    const missingSkill = yield* file("missing", "SKILL.md")
    expect(missingSkill.status).toBe(404)
    expect(yield* Effect.promise(() => missingSkill.json())).toMatchObject({ _tag: "SkillNotFoundError" })
  }),
)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

it.live("creates and safely edits local skills without filesystem watchers", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-skill-editor-")))
    const server = yield* serveRoutes({ database: { path: ":memory:" }, config: { directory: tmp.path }, fs: { filewatcher: false }, models: { fetch: false } })
    yield* server.pluginsLoaded(tmp.path)
    const call = (route: string, method = "GET", body?: unknown) => {
      const url = new URL(route, "http://opencode.local")
      url.searchParams.set("location[directory]", tmp.path)
      return Effect.promise(() => server.fetch(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }))
    }
    const content = "---\nname: Demo\ndescription: Example\n---\nInitial\n"
    const created = yield* call("/api/experimental/skill/editor", "POST", { scope: "project", name: "demo", content })
    expect(created.status).toBe(200)
    const doc: unknown = yield* Effect.promise(() => created.json())
    if (!isRecord(doc) || typeof doc["revision"] !== "string") throw new Error("Missing revision")
    const listed = yield* call("/api/experimental/skill/editor")
    const catalog: unknown = yield* Effect.promise(() => listed.json())
    if (!isRecord(catalog) || !Array.isArray(catalog["data"])) throw new Error("Missing editor catalog")
    expect(catalog["data"]).toContainEqual({ id: "demo", name: "Demo", description: "Example", scope: "project" })
    expect((yield* call("/api/experimental/skill/demo/editor")).status).toBe(200)
    const changed = content.replace("Initial", "Updated")
    expect((yield* call("/api/experimental/skill/demo/editor", "PUT", { content: changed, revision: doc["revision"] })).status).toBe(200)
    expect((yield* call("/api/experimental/skill/demo/editor", "PUT", { content, revision: doc["revision"] })).status).toBe(409)
    expect((yield* call("/api/experimental/skill/editor", "POST", { scope: "project", name: "demo", content })).status).toBe(409)
    expect((yield* call("/api/experimental/skill/editor", "POST", { scope: "project", name: "../escape", content })).status).toBe(400)
    const read = yield* call("/api/experimental/skill/demo/editor")
    expect(yield* Effect.promise(() => read.json())).toMatchObject({ content: changed })
  }),
)
