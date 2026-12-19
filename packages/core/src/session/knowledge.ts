export * as SessionKnowledge from "./knowledge.js"

import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Context, DateTime, Effect, Layer, Semaphore, Stream } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import { Bus } from "../bus.js"
import { Location } from "../location.js"
import { Project } from "../project.js"
import { Session } from "../session.js"
import { SessionEvent } from "./event.js"
import { referencePattern } from "./knowledge-reference.js"
import type { SessionMessage } from "./message.js"
import { SessionStore } from "./store.js"

export const attachmentLimit = 20 * 1024 * 1024
const sourcePrefix = "qcode-knowledge:"
const markdownLink = /\[[^\]\n]*\]\(([^)\n]+)\)|\[\[([^\]|#\n]+)(?:[|#][^\]\n]*)?\]\]/g
const safeLeaf = /^[A-Za-z0-9_-]+$/

type VaultNode = {
  id: string
  kind: "session" | "memory" | "instructions"
  title: string
  project: string
  external: boolean
  sessionID?: string
}
type Document = { node: VaultNode; markdown: string; revision?: string }

const sessionRef = (id: string) => `session~${id}`
const titleLine = (title: string) => title.replace(/\s+/g, " ").trim()
const label = (title: string) => titleLine(title).replace(/[\[\]\\]/g, "\\$&")
const digest = (text: string) => createHash("sha256").update(text).digest("hex")
const projectKey = (id: Project.ID, directory: string) => digest(id === Project.ID.global ? directory : id)
function links(document: Document, known: ReadonlyMap<string, string | undefined>) {
  const marker = document.markdown.lastIndexOf("\n\n## Links\n\n")
  const body =
    document.node.kind === "session" ? (marker < 0 ? "" : document.markdown.slice(marker)) : document.markdown
  return Array.from(body.matchAll(markdownLink)).flatMap(([, markdown, wiki]) => {
    const target = (markdown ?? wiki).trim()
    if (target.startsWith(sourcePrefix)) {
      const id = target.slice(sourcePrefix.length)
      return referencePattern.test(id) ? [id] : []
    }
    if (document.node.kind === "session" || /^([a-z]+:|#)/i.test(target)) return []
    const filename = path.posix.basename(target.split("#")[0]).replace(/\.md$/i, "").toLowerCase()
    const id = known.get(filename)
    return id ? [id] : []
  })
}

function attachmentRef(source: { type: string; uri?: string }) {
  if (source.type !== "uri" || !source.uri?.startsWith(sourcePrefix)) return
  const id = source.uri.slice(sourcePrefix.length)
  if (referencePattern.test(id)) return id
}

export function render(info: Session.Info, messages: readonly SessionMessage.MediaInfo[]) {
  const references = new Set<string>()
  if (info.parentID) references.add(sessionRef(info.parentID))
  const sections = messages.flatMap((message) => {
    if (message.type === "assistant") {
      const text = message.content.flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
      return text.length ? [`## Assistant\n\n${text.join("\n\n")}`] : []
    }
    if (message.type !== "user") return []
    const files = message.files?.map((file) => {
      const ref = attachmentRef(file.source)
      if (ref) references.add(ref)
      return `- ${label(file.name ?? "Attachment")}`
    })
    return [`## User\n\n${message.text}${files?.length ? `\n\nAttachments\n\n${files.join("\n")}` : ""}`]
  })
  const related = Array.from(references, (ref) => `- [${ref}](${sourcePrefix}${ref})`)
  return (
    [
      `# ${titleLine(info.title ?? "") || "New session"}`,
      `Session: ${info.id}\nCreated: ${DateTime.formatIso(info.time.created)}\nUpdated: ${DateTime.formatIso(info.time.updated)}`,
      ...sections,
      ...(related.length ? [`## Links\n\n${related.join("\n")}`] : []),
    ].join("\n\n") + "\n"
  )
}

const file = <T>(operation: () => Promise<T>) =>
  Effect.tryPromise({ try: operation, catch: (error) => (error instanceof Error ? error : new Error(String(error))) })

async function atomicWrite(filename: string, text: string) {
  await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 })
  const temporary = `${filename}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, text, { encoding: "utf8", mode: 0o600, flag: "wx" })
    await rename(temporary, filename)
  } finally {
    await rm(temporary, { force: true })
  }
}

const missing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT"
async function entries(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (missing(error)) return []
    throw error
  }
}

const scopeOf = (location: Location.Interface) => ({
  key: projectKey(location.project.id, location.project.canonical),
  projectID: location.project.id,
  directory: location.project.directory,
  name: path.basename(location.project.canonical) || location.project.canonical,
})

type Scope = ReturnType<typeof scopeOf>
type Save = { id?: string; revision?: string; title: string; markdown: string; sessionID?: string }

type Failure = Error | Session.NotFoundError | Session.MessageDecodeError
type Interface = {
  graph(
    location: Location.Interface,
  ): Effect.Effect<{ nodes: VaultNode[]; edges: { from: string; to: string }[] }, Failure>
  read(location: Location.Interface, id: string): Effect.Effect<Document, Failure>
  save(location: Location.Interface, input: Save): Effect.Effect<Document, Failure>
  instructions(
    location: Location.Interface,
    input: { markdown: string; revision?: string },
  ): Effect.Effect<Document, Failure>
  remove(location: Location.Interface, id: string): Effect.Effect<void, Failure>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionKnowledge") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service
    const projects = yield* Project.Service
    const bus = yield* Bus.Service
    const global = yield* Global.Service
    const gate = yield* Semaphore.make(1)
    const root = path.join(global.data, "qcode-knowledge")
    const refreshed = new Set<string>()
    const sessionFolders = new Map<string, string>()
    const directory = (key: string, kind: "sessions" | "memories") => path.join(root, key, kind)

    const scopeForSession = Effect.fnUntraced(function* (info: Session.Info, scope?: Scope) {
      if (scope?.projectID === info.projectID && info.projectID !== Project.ID.global) return scope

      const resolved = yield* projects.resolve(info.location.directory, { persist: false })
      return {
        key: projectKey(info.projectID, resolved.canonical),
        projectID: info.projectID,
        directory: info.location.directory,
        name: path.basename(resolved.canonical) || resolved.canonical,
      } satisfies Scope
    })

    const readSession = Effect.fnUntraced(function* (id: string, scope?: Scope, refresh = false) {
      if (!safeLeaf.test(id) || !id.startsWith("ses")) return yield* Effect.fail(new Error("Invalid session ID"))
      const sessionID = Session.ID.make(id)
      const info = yield* sessions.get(sessionID)
      if (!info) return yield* new Session.NotFoundError({ sessionID })
      const owner = yield* scopeForSession(info, scope)
      const filename = path.join(directory(owner.key, "sessions"), `${id}.md`)
      const old = sessionFolders.get(id)
      let markdown = refresh
        ? undefined
        : yield* file(() => readFile(filename, "utf8")).pipe(Effect.catchIf(missing, () => Effect.succeed(undefined)))
      if (markdown === undefined) {
        const messages = yield* sessions.messagesWithRefs({ sessionID: info.id, order: "asc" })
        markdown = render(info, messages)
        yield* file(() => atomicWrite(filename, markdown!))
      }
      if (old && old !== owner.key)
        yield* file(() => rm(path.join(directory(old, "sessions"), `${id}.md`), { force: true }))
      sessionFolders.set(id, owner.key)
      return {
        node: {
          id: sessionRef(id),
          kind: "session",
          title: info.title || "New session",
          project: owner.name,
          external: scope !== undefined && scope.key !== owner.key,
          sessionID: id,
        },
        markdown,
      } satisfies Document
    })

    const removeSession = (id: string) =>
      file(async () => {
        if (!safeLeaf.test(id)) return
        const key = sessionFolders.get(id)
        const keys = key
          ? [key]
          : (await entries(root)).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
        await Promise.all(keys.map((owner) => rm(path.join(directory(owner, "sessions"), `${id}.md`), { force: true })))
        sessionFolders.delete(id)
      })

    const events = [
      SessionEvent.Created,
      SessionEvent.Forked,
      SessionEvent.Moved,
      SessionEvent.Renamed,
      SessionEvent.Archived,
      SessionEvent.Unarchived,
      SessionEvent.MetadataUpdated,
      SessionEvent.Deleted,
      SessionEvent.Execution.Succeeded,
      SessionEvent.Execution.Failed,
      SessionEvent.Execution.Interrupted,
      SessionEvent.RevertEvent.Committed,
    ] as const
    yield* bus.subscribe(events).pipe(
      Stream.runForEach((event) =>
        gate
          .withPermit(
            event.type === SessionEvent.Deleted.type
              ? removeSession(event.data.sessionID)
              : readSession(event.data.sessionID, undefined, true).pipe(Effect.asVoid),
          )
          .pipe(
            Effect.catchIf((error) => error instanceof Session.NotFoundError, () => Effect.void),
            Effect.catch((error) =>
              Effect.logWarning("Could not update the session Markdown", { error, sessionID: event.data.sessionID }),
            ),
          ),
      ),
      Effect.forkScoped,
    )

    function memoryFile(scope: Scope, id: string) {
      const [kind, key, leaf] = id.split("~")
      if (!referencePattern.test(id) || kind !== "memory" || key !== scope.key)
        throw new Error("Memory does not belong to this project")
      return path.join(directory(key, "memories"), `${leaf}.md`)
    }

    const read = Effect.fnUntraced(function* (scope: Scope, id: string) {
      if (!referencePattern.test(id)) return yield* Effect.fail(new Error("Unknown knowledge document"))
      if (id.startsWith("session~")) return yield* readSession(id.slice("session~".length), scope, true)
      if (id === "instructions") {
        const markdown = yield* file(() => readFile(path.join(scope.directory, "AGENTS.md"), "utf8"))
        return {
          node: { id, kind: "instructions", title: "AGENTS.md", project: scope.name, external: false },
          markdown,
          revision: digest(markdown),
        } satisfies Document
      }
      const markdown = yield* file(() => readFile(memoryFile(scope, id), "utf8"))
      const title = /^#\s+(.+)$/m.exec(markdown)?.[1] ?? "Memory"
      return {
        node: { id, kind: "memory", title, project: scope.name, external: false },
        markdown,
        revision: digest(markdown),
      } satisfies Document
    })

    const graph = Effect.fnUntraced(function* (scope: Scope) {
      const documents: Document[] = []
      const reconcile = !refreshed.has(scope.key)
      const all = yield* sessions.list(
        scope.projectID === Project.ID.global ? { directory: scope.directory } : { project: scope.projectID },
      )
      for (const info of all) {
        const document = yield* readSession(info.id, scope, reconcile).pipe(
          Effect.catchIf((error) => error instanceof Session.NotFoundError, () => Effect.succeed(undefined)),
        )
        if (document && !document.node.external) documents.push(document)
      }
      if (reconcile) {
        const present = new Set(documents.map(({ node }) => `${node.sessionID}.md`))
        const folder = directory(scope.key, "sessions")
        yield* file(async () => {
          for (const entry of await entries(folder)) {
            if (entry.isFile() && /^ses[A-Za-z0-9_-]+\.md$/.test(entry.name) && !present.has(entry.name))
              await rm(path.join(folder, entry.name), { force: true })
          }
        })
        refreshed.add(scope.key)
      }

      const memories = yield* file(() => entries(directory(scope.key, "memories")))
      for (const entry of memories) {
        if (!entry.isFile() || !/^[a-f0-9-]{36}\.md$/.test(entry.name)) continue
        const document = yield* read(scope, `memory~${scope.key}~${entry.name.slice(0, -3)}`).pipe(
          Effect.catchIf(missing, () => Effect.succeed(undefined)),
        )
        if (document) documents.push(document)
      }
      const instructions = yield* read(scope, "instructions").pipe(
        Effect.catchIf(missing, () => Effect.succeed(undefined)),
      )
      if (instructions) documents.push(instructions)

      const nodes = new Map(documents.map(({ node }) => [node.id, node]))
      const aliases = new Map<string, string | undefined>()
      for (const { node } of documents) {
        const title = node.title.replace(/\.md$/i, "").toLowerCase()
        aliases.set(title, aliases.has(title) && aliases.get(title) !== node.id ? undefined : node.id)
      }
      for (const { node } of documents) {
        const key = node.id.split("~").at(-1)
        if (key) aliases.set(key.toLowerCase(), node.id)
      }
      const edges: { from: string; to: string }[] = []
      for (const document of documents) {
        const { node } = document
        for (const to of new Set(links(document, aliases))) {
          if (node.id === to) continue
          if (!nodes.has(to) && to.startsWith("session~")) {
            const external = yield* readSession(to.slice("session~".length), scope).pipe(
              Effect.catchIf((error) => error instanceof Session.NotFoundError, () => Effect.succeed(undefined)),
            )
            if (external) nodes.set(to, external.node)
          }
          if (nodes.has(to)) edges.push({ from: node.id, to })
        }
      }
      return { nodes: [...nodes.values()], edges }
    })

    return Service.of({
      graph: (location) => gate.withPermit(graph(scopeOf(location))),
      read: (location, id) => gate.withPermit(read(scopeOf(location), id)),
      save: (location, input) =>
        gate.withPermit(
          Effect.gen(function* () {
            const scope = scopeOf(location)
            const title = titleLine(input.title)
            if (!title) return yield* Effect.fail(new Error("Enter a memory title"))
            const id = input.id ?? `memory~${scope.key}~${randomUUID()}`
            const markdown =
              `# ${title}\n\n${input.markdown.trim()}` +
              (input.sessionID && safeLeaf.test(input.sessionID)
                ? `\n\n[Source session](${sourcePrefix}${sessionRef(input.sessionID)})`
                : "") +
              "\n"
            yield* file(async () => {
              const filename = memoryFile(scope, id)
              if (input.id && digest(await readFile(filename, "utf8")) !== input.revision)
                throw new Error("This memory changed on disk. Refresh the graph before editing it.")
              await atomicWrite(filename, markdown)
            })
            return {
              node: { id, kind: "memory", title, project: scope.name, external: false },
              markdown,
              revision: digest(markdown),
            }
          }),
        ),
      instructions: (location, input) =>
        gate.withPermit(
          Effect.gen(function* () {
            const scope = scopeOf(location)
            yield* file(async () => {
              const filename = path.join(scope.directory, "AGENTS.md")
              if (input.revision === undefined) {
                await writeFile(filename, input.markdown, { flag: "wx" })
                return
              }
              if (digest(await readFile(filename, "utf8")) !== input.revision)
                throw new Error("AGENTS.md changed on disk. Reopen it before editing.")
              await atomicWrite(filename, input.markdown)
            })
            return yield* read(scope, "instructions")
          }),
        ),
      remove: (location, id) => gate.withPermit(file(() => rm(memoryFile(scopeOf(location), id)))),
    })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Bus.node, Global.node, Project.node, SessionStore.node],
})
