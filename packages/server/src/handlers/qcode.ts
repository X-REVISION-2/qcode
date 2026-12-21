import { createHash, randomUUID } from "node:crypto"
import { lstat } from "node:fs/promises"
import path from "node:path"
import { DateTime, Effect, Schema, Scope } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { WorkspaceInput, WorkspaceOutput } from "@opencode/protocol/groups/qcode"
import { Location } from "@opencode/core/location"
import { KV } from "@opencode/core/kv"
import { Model } from "@opencode/core/model"
import { ModelResolver } from "@opencode/core/model-resolver"
import { Session } from "@opencode/core/session"
import { SessionStore } from "@opencode/core/session/store"
import { SessionSearch } from "@opencode/core/session/search"
import { SessionExecution } from "@opencode/core/session/execution"
import { Project } from "@opencode/schema/project"
import { Agent } from "@opencode/schema/agent"
import { SessionMessage } from "@opencode/schema/session-message"
import { QcodePolicy } from "@opencode/core/qcode/policy"
import { QcodeWorkspace } from "@opencode/core/qcode/workspace"
import { scanSecrets } from "@opencode/core/qcode/secrets"
import { inspectDraft, worktreeOverview } from "@opencode/core/qcode/insights"
import {
  start as startDevTask,
  stop as stopDevTask,
  remove as removeDevTask,
  output as devTaskOutput,
  status as devTaskStatus,
  stopAll as stopDevTasks,
  validateTask,
} from "@opencode/core/qcode/dev-tasks"
import { scrubSecrets, scrubPaths } from "@opencode/schema/qcode-secrets"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { Skill } from "@opencode/core/skill"
import { Api } from "../api"

type Input = typeof WorkspaceInput.Type
type Output = typeof WorkspaceOutput.Type
type Item = NonNullable<Output["items"]>[number]
const Entry = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  text: Schema.optional(Schema.String),
  model: Schema.optional(Model.Ref),
  agent: Schema.optional(Agent.ID),
  sessionID: Schema.optional(Session.ID),
  messageID: Schema.optional(Schema.String),
  directory: Schema.optional(Schema.String),
})
const decodeEntry = Schema.decodeUnknownOption(Entry)
const error = (message: string) => new InvalidRequestError({ message })
const attempt = <T>(operation: () => Promise<T>) =>
  Effect.tryPromise({ try: operation, catch: (err) => error(err instanceof Error ? err.message : String(err)) })
const short = (text: string, max = 4000) => (text.length > max ? `${text.slice(0, max)}\n[Excerpt truncated]` : text)
const projectKey = (location: Location.Interface) =>
  createHash("sha256")
    .update(location.project.id === Project.ID.global ? location.directory : location.project.id)
    .digest("hex")
const matchesProject = (location: Location.Interface, session: Session.Info) =>
  location.project.id === session.projectID &&
  (session.projectID !== Project.ID.global || session.location.directory === location.directory)
const present = (filename: string) =>
  lstat(filename).then(
    () => true,
    () => false,
  )

type Check = { project: string; controller: AbortController; state: Output; created: number }
const checks = new Map<string, Check>()
const PermissionEntry = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  text: Schema.String,
  time: Schema.Finite,
})
const decodePermission = Schema.decodeUnknownOption(PermissionEntry)
const readPermissions = Effect.fnUntraced(function* (kv: KV.Interface, sessionID: Session.Info["id"]) {
  const { entries } = yield* kv.scan({ prefix: `qcode:permission:${sessionID}:`, limit: 1000 })
  return entries
    .flatMap(({ value }) => {
      const entry = decodePermission(value)
      return entry._tag === "Some" ? [entry.value] : []
    })
    .sort((a, b) => b.time - a.time)
})
const historyCommands = [
  "local-only",
  "doctor",
  "budget",
  "prompts",
  "handoff",
  "verify",
  "search-sessions",
  "baseline",
  "profiles",
  "recover",
  "secrets",
  "bookmarks",
  "bundles",
  "progress",
  "labels",
  "focus",
  "draft-check",
  "context",
  "worktrees",
  "activity",
  "scrub-export",
  "pins",
  "permission-history",
  "compare",
  "dev-tasks",
]

export const QcodeHandler = HttpApiBuilder.group(Api, "server.qcode", (handlers) =>
  Effect.gen(function* () {
    const kv = yield* KV.Service
    const store = yield* SessionStore.Service
    const sessionService = yield* Session.Service
    const search = yield* SessionSearch.Service
    const execution = yield* SessionExecution.Service
    const scope = yield* Scope.Scope
    yield* Effect.addFinalizer(() => Effect.sync(stopDevTasks))

    const handle = Effect.fn("Qcode.workspace")(function* (input: Input) {
      const location = yield* Location.Service
      const project = projectKey(location)
      const directory = location.directory
      const requireSession = Effect.gen(function* () {
        if (!input.sessionID) return yield* error("Open a session first.")
        const session = yield* store.get(input.sessionID)
        if (!session || !matchesProject(location, session))
          return yield* error("Session is no longer available in this project.")
        return session
      })
      const localDirectory = Effect.gen(function* () {
        if (location.workspaceID !== undefined)
          return yield* error("This feature requires a workspace on the Qcode server's filesystem.")
        return directory
      })
      const catalog = () => Model.Service.use((models) => models.available())
      const idle = (session: Session.Info) =>
        Effect.gen(function* () {
          for (const item of yield* QcodePolicy.family(store, session)) {
            if (yield* execution.isActive(item.id))
              return yield* error("Wait for the session and its subagents to finish before changing these controls.")
          }
        })

      switch (input.action) {
        case "draft-check":
        case "context": {
          const dir = yield* localDirectory
          const draft = yield* attempt(() => inspectDraft(dir, input.text ?? "", input.files ?? []))
          if (input.action === "draft-check")
            return {
              items: draft.findings.map((title, index) => ({ id: String(index), title })),
              text: [`${draft.findings.length} potential credential findings. Values hidden.`, ...draft.notices].join(
                "\n",
              ),
            }
          const discovery = yield* InstructionDiscovery.Service.use((service) => service.list())
          const instructions = Array.isArray(discovery) ? discovery : []
          const skills = yield* Skill.Service.use((service) => service.list())
          const selected = skills.filter(
            (skill) => input.skills?.includes(skill.id) || input.skills?.includes(skill.name),
          )
          const chars =
            draft.chars +
            instructions.reduce((sum, file) => sum + file.content.length, 0) +
            selected.reduce((sum, skill) => sum + skill.content.length, 0)
          const items: Item[] = [
            ...instructions.map((file, index) => ({
              id: `instruction:${index}`,
              title: file.path,
              description: `Project instruction · ${Math.ceil(file.content.length / 4)} estimated tokens`,
            })),
            ...selected.map((skill) => ({
              id: `skill:${skill.id}`,
              title: skill.name,
              description: `Selected skill · ${Math.ceil(skill.content.length / 4)} estimated tokens`,
            })),
            ...draft.items.map((item) => ({ ...item, id: `file:${item.id}` })),
          ]
          return {
            items,
            text: [
              `Approximately ${Math.ceil(chars / 4)} tokens from draft, inspected attachments and discovered instructions/selected skills. Conversation history, runtime instructions, and tool definitions are excluded from this estimate.`,
              ...draft.notices,
            ].join("\n"),
          }
        }
        case "worktrees":
          return { items: yield* attempt(() => worktreeOverview(directory)) }
        case "pins": {
          const { entries } = yield* kv.scan({ prefix: `qcode:pin:${project}:`, limit: 1000 })
          const pinned = new Set(entries.flatMap(({ value }) => (typeof value === "string" ? [value] : [])))
          return {
            items: historyCommands
              .filter((command) => command !== "pins")
              .map((command) => ({
                id: command,
                title: `/${command}`,
                description: pinned.has(command) ? "★ Pinned" : "Pin command",
                text: pinned.has(command) ? "pinned" : "",
              }))
              .sort(
                (a, b) => Number(b.text === "pinned") - Number(a.text === "pinned") || a.title.localeCompare(b.title),
              ),
          }
        }
        case "toggle-pin": {
          if (!input.id || !historyCommands.includes(input.id)) return yield* error("Unknown Qcode command.")
          const key = `qcode:pin:${project}:${input.id}`
          if (yield* kv.get(key)) yield* kv.remove(key)
          else yield* kv.set(key, input.id)
          return {}
        }
        case "permission-history": {
          const session = yield* requireSession
          const records = yield* readPermissions(kv, session.id)
          return {
            items: records.map((record) => ({
              id: `${record.id}:${record.text}`,
              title: record.title,
              description: `${record.text} · ${new Date(record.time).toLocaleString()}`,
              text: record.id,
            })),
            text: "Permission requests and decisions recorded by this Qcode version.",
          }
        }
        case "activity": {
          const sessions = yield* store.list({ limit: 500, archived: false, parentID: null })
          const rows: Item[] = []
          for (const session of sessions) {
            const active = yield* execution.isActive(session.id)
            const updated = DateTime.toEpochMillis(session.time.updated)
            if (!active && (Date.now() - updated > 7 * 86400_000 || !session.outcome)) continue
            const records = active ? yield* readPermissions(kv, session.id) : []
            const pending = records.some(
              (record) =>
                record.text === "asked" && !records.some((reply) => reply.id === record.id && reply.text !== "asked"),
            )
            const status = active
              ? pending
                ? "Permission requested"
                : "Running"
              : session.outcome === "failed"
                ? "Failed"
                : session.outcome === "succeeded"
                  ? "Completed"
                  : "Interrupted"
            rows.push({
              id: session.id,
              title: session.title ?? "Untitled session",
              directory: session.location.directory,
              sessionID: session.id,
              description: `${status} · ${session.location.directory} · ${new Date(updated).toLocaleString()}`,
              text: status,
            })
          }
          const priority = ["Permission requested", "Running", "Failed", "Completed", "Interrupted"]
          return {
            items: rows.sort((a, b) => priority.indexOf(a.text ?? "") - priority.indexOf(b.text ?? "")),
            text: "Active and recently completed root sessions across projects on this server.",
          }
        }
        case "compare-candidates":
        case "compare": {
          if (input.action === "compare-candidates") {
            const sessions = yield* store.list({
              limit: 100,
              ...(location.project.id === Project.ID.global
                ? { directory: location.directory }
                : { project: location.project.id }),
            })
            return {
              items: sessions
                .filter((session) => session.id !== input.sessionID)
                .map((session) => ({
                  id: session.id,
                  title: session.title ?? "Untitled session",
                  directory: session.location.directory,
                  sessionID: session.id,
                  description: new Date(DateTime.toEpochMillis(session.time.updated)).toLocaleString(),
                })),
            }
          }
          const first = yield* requireSession
          const id = Schema.decodeUnknownOption(Session.ID)(input.id)
          if (id._tag !== "Some") return yield* error("Choose a valid session to compare.")
          const second = yield* store.get(id.value)
          if (!second || !matchesProject(location, second) || first.id === second.id)
            return yield* error("Choose another session in this project.")
          const summarize = Effect.fnUntraced(function* (session: Session.Info) {
            const messages = yield* store
              .messagesWithRefs({ sessionID: session.id, order: "asc" })
              .pipe(Effect.mapError((err) => error(err.message)))
            const assistants = messages.filter((message) => message.type === "assistant")
            const models = [...new Set(assistants.map((message) => `${message.model.providerID}/${message.model.id}`))]
            const files = [...new Set(assistants.flatMap((message) => message.snapshot?.files ?? []))]
            const tools = assistants.flatMap((message) => message.content.filter((part) => part.type === "tool"))
            const seconds = Math.max(
              0,
              (DateTime.toEpochMillis(session.time.updated) - DateTime.toEpochMillis(session.time.created)) / 1000,
            )
            return [
              `## ${session.title ?? "Untitled session"}`,
              `Models: ${models.join(", ") || "None recorded"}`,
              `Recorded cost: $${Number(session.cost).toFixed(4)}`,
              `Session span: ${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`,
              `Tools: ${tools.length} calls · ${tools.filter((tool) => tool.state.status === "error").length} failed`,
              `Changed files (${files.length}):`,
              ...files.map((file) => `- ${file}`),
            ].join("\n")
          })
          return { text: `${yield* summarize(first)}\n\n${yield* summarize(second)}` }
        }
        case "scrub-export": {
          const session = yield* requireSession
          const messages = yield* store
            .messagesWithRefs({ sessionID: session.id, order: "asc" })
            .pipe(Effect.mapError((err) => error(err.message)))
          const text = [
            `# ${session.title ?? "QCode session"}`,
            ...messages.flatMap((message) => {
              if (message.type === "user") return [`## User\n${message.text}`]
              if (message.type !== "assistant") return []
              const parts = message.content.flatMap((part) => {
                if (part.type === "text") return [part.text]
                if (
                  part.type === "tool" &&
                  input.includeTools &&
                  (part.state.status === "completed" || part.state.status === "error")
                )
                  return [
                    `### Tool: ${part.name} (${part.state.status})\n${(part.state.content ?? []).flatMap((content) => (content.type === "text" ? [content.text] : [])).join("\n")}`,
                  ]
                return []
              })
              return parts.length ? [`## Assistant\n${parts.join("\n\n")}`] : []
            }),
          ].join("\n\n")
          const scrubbed = scrubSecrets(text)
          return { text: input.redactPaths === false ? scrubbed : scrubPaths(scrubbed) }
        }
        case "dev-tasks":
        case "save-dev-task":
        case "delete-dev-task":
        case "start-dev-task":
        case "stop-dev-task":
        case "dev-task-output": {
          const dir = yield* localDirectory
          const prefix = `qcode:dev-task:${project}:${createHash("sha256").update(dir).digest("hex")}:`
          if (input.action === "dev-tasks") {
            const { entries } = yield* kv.scan({ prefix, limit: 1000 })
            return {
              items: entries.flatMap(({ value }) => {
                const entry = decodeEntry(value)
                return entry._tag === "Some"
                  ? [
                      {
                        ...entry.value,
                        description: `${devTaskStatus(prefix + entry.value.id) ?? "Ready"} · ${entry.value.directory ?? "."} · ${entry.value.text ?? ""}`,
                      },
                    ]
                  : []
              }),
            }
          }
          const id = input.id ?? randomUUID()
          if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return yield* error("Invalid task ID.")
          const key = prefix + id
          if (input.action === "save-dev-task") {
            if (devTaskStatus(key) === "running") return yield* error("Stop the task before editing it.")
            const entry = yield* attempt(() =>
              validateTask(dir, {
                id,
                title: input.title ?? "",
                text: input.text ?? "",
                directory: input.query ?? ".",
              }),
            )
            yield* kv.set(key, entry)
            return { id }
          }
          const entry = decodeEntry(yield* kv.get(key))
          if (entry._tag !== "Some" || !entry.value.text) return yield* error("Task no longer exists.")
          if (input.action === "delete-dev-task") {
            if (devTaskStatus(key) === "running") return yield* error("Stop the task before deleting it.")
            removeDevTask(key)
            yield* kv.remove(key)
            return {}
          }
          if (input.action === "start-dev-task") {
            yield* attempt(() =>
              startDevTask(key, dir, {
                id,
                title: entry.value.title,
                text: entry.value.text!,
                directory: entry.value.directory ?? ".",
              }),
            )
          }
          if (input.action === "stop-dev-task") stopDevTask(key)
          return { id, ...devTaskOutput(key) }
        }
        case "secrets": {
          const dir = yield* localDirectory
          return yield* attempt(() => scanSecrets(dir))
        }
        case "bundles":
        case "bookmarks": {
          const kind = input.action === "bundles" ? "bundle" : "bookmark"
          const { entries } = yield* kv.scan({ prefix: `qcode:${kind}:${project}:`, limit: 1000 })
          const items: Item[] = []
          for (const { value } of entries) {
            const entry = decodeEntry(value)
            if (entry._tag !== "Some") continue
            if (kind === "bookmark") {
              if (!entry.value.sessionID) continue
              const session = yield* store.get(entry.value.sessionID)
              if (!session || !matchesProject(location, session)) continue
              items.push({
                ...entry.value,
                directory: session.location.directory,
                description: session.title ?? "Untitled session",
              })
            } else items.push(entry.value)
          }
          return { items: items.sort((a, b) => a.title.localeCompare(b.title)) }
        }
        case "save-bundle": {
          const title = input.title?.trim()
          if (!title || title.length > 100) return yield* error("Enter a name of 1–100 characters.")
          const files = [
            ...new Set(
              (input.text ?? "")
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean),
            ),
          ]
          if (
            !files.length ||
            files.length > 100 ||
            files.some(
              (file) =>
                file.length > 500 ||
                /[\x00-\x1f]/.test(file) ||
                path.isAbsolute(file) ||
                /^[A-Za-z]:/.test(file) ||
                file.startsWith("\\") ||
                file.split(/[/\\]/).includes(".."),
            )
          )
            return yield* error("Enter 1–100 project-relative file paths, one per line.")
          const id = input.id ?? randomUUID()
          if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return yield* error("Invalid bundle ID.")
          const key = `qcode:bundle:${project}:${id}`
          if (input.id && !(yield* kv.get(key))) return yield* error("This bundle was removed.")
          yield* kv.set(key, { id, title, text: files.join("\n") })
          return { id }
        }
        case "bookmark-candidates": {
          const session = yield* requireSession
          const messages = yield* store
            .messagesWithRefs({ sessionID: session.id, order: "desc", limit: 200 })
            .pipe(Effect.mapError((err) => error(err.message)))
          return {
            items: messages.flatMap((message) => {
              const text =
                message.type === "user"
                  ? message.text
                  : message.type === "assistant"
                    ? message.content
                        .filter((part) => part.type === "text")
                        .map((part) => part.text)
                        .join("\n")
                    : ""
              return text.trim()
                ? [
                    {
                      id: message.id,
                      title: `${message.type === "user" ? "You" : "Assistant"}: ${short(text.replace(/\s+/g, " "), 100)}`,
                      description: new Date(DateTime.toEpochMillis(message.time.created)).toLocaleString(),
                    },
                  ]
                : []
            }),
          }
        }
        case "save-bookmark": {
          const session = yield* requireSession
          const title = input.title?.trim()
          const messageID = Schema.decodeUnknownOption(SessionMessage.ID)(input.id)
          if (!title || title.length > 100 || messageID._tag !== "Some")
            return yield* error("Choose a message and enter a label of 1–100 characters.")
          const message = yield* store.messageWithRefs(messageID.value)
          if (!message || message.sessionID !== session.id) return yield* error("Message is no longer in this session.")
          const id = randomUUID()
          yield* kv.set(`qcode:bookmark:${project}:${id}`, {
            id,
            title,
            sessionID: session.id,
            messageID: messageID.value,
          })
          return { id }
        }
        case "delete-bundle":
        case "delete-bookmark": {
          if (!input.id || !/^[a-zA-Z0-9_-]{1,64}$/.test(input.id)) return yield* error("Invalid entry ID.")
          yield* kv.remove(`qcode:${input.action === "delete-bundle" ? "bundle" : "bookmark"}:${project}:${input.id}`)
          return {}
        }
        case "set-labels": {
          const session = yield* requireSession
          const labels = [
            ...new Set(
              (input.text ?? "")
                .split(",")
                .map((label) => label.trim())
                .filter(Boolean),
            ),
          ]
          if (labels.length > 12 || labels.some((label) => label.length > 40 || /[\x00-\x1f]/.test(label)))
            return yield* error("Use up to 12 comma-separated labels of at most 40 characters.")
          const key = `qcode:labels:${project}:${session.id}`
          if (labels.length)
            yield* kv.set(key, {
              id: session.id,
              title: session.title ?? "Untitled session",
              text: labels.join(", "),
              sessionID: session.id,
            })
          else yield* kv.remove(key)
          return {}
        }
        case "labels":
        case "label-sessions": {
          const { entries } = yield* kv.scan({ prefix: `qcode:labels:${project}:`, limit: 1000 })
          const groups = new Map<string, Set<string>>()
          const items: Item[] = []
          let current = ""
          for (const { value } of entries) {
            const entry = decodeEntry(value)
            if (entry._tag !== "Some" || !entry.value.sessionID) continue
            const session = yield* store.get(entry.value.sessionID)
            if (!session || !matchesProject(location, session)) continue
            const labels = (entry.value.text ?? "").split(", ").filter(Boolean)
            if (session.id === input.sessionID) current = labels.join(", ")
            for (const label of labels) {
              const group = groups.get(label) ?? new Set<string>()
              group.add(session.id)
              groups.set(label, group)
            }
            if (labels.includes(input.query ?? ""))
              items.push({
                id: session.id,
                title: session.title ?? "Untitled session",
                description: labels.join(", "),
                sessionID: session.id,
                directory: session.location.directory,
              })
          }
          return input.action === "label-sessions"
            ? { items }
            : {
                text: current,
                items: [...groups]
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([label, sessions]) => ({
                    id: label,
                    title: label,
                    description: `${sessions.size} session(s)`,
                  })),
              }
        }
        case "progress": {
          const session = yield* requireSession
          const active = yield* execution.isActive(session.id)
          const messages = yield* store
            .messagesWithRefs({ sessionID: session.id, order: "asc" })
            .pipe(Effect.mapError((err) => error(err.message)))
          const start = session.time.busy ? DateTime.toEpochMillis(session.time.busy) : undefined
          const end = active ? Date.now() : session.time.idle ? DateTime.toEpochMillis(session.time.idle) : undefined
          const allTools = messages
            .filter((message) => message.type === "assistant")
            .flatMap((message) => message.content.filter((part) => part.type === "tool"))
          const tools = allTools.filter(
            (tool) => start === undefined || DateTime.toEpochMillis(tool.time.created) >= start,
          )
          const running = tools.filter((tool) => tool.state.status === "running" || tool.state.status === "streaming")
          const completed = tools.filter((tool) => tool.state.status === "completed").length
          const failed = tools.filter((tool) => tool.state.status === "error").length
          const lastTodo = allTools
            .filter((tool) => tool.name === "todowrite" && tool.state.status === "completed")
            .at(-1)
          const todoState = lastTodo?.state.status === "completed" ? lastTodo.state : undefined
          const todos = Array.isArray(todoState?.input.todos)
            ? todoState.input.todos
            : Array.isArray(todoState?.metadata?.todos)
              ? todoState.metadata.todos
              : []
          const pending = todos.flatMap((item) =>
            item &&
            typeof item === "object" &&
            !Array.isArray(item) &&
            (item.status === "pending" || item.status === "in_progress") &&
            typeof item.content === "string"
              ? [item.content]
              : [],
          )
          const seconds =
            start !== undefined && end !== undefined ? Math.max(0, Math.floor((end - start) / 1000)) : undefined
          return {
            text: [
              `Status: ${active ? "Working" : (session.outcome ?? "Idle")}`,
              `Elapsed: ${seconds === undefined ? "—" : `${Math.floor(seconds / 60)}m ${seconds % 60}s`}`,
              `Tool calls: ${completed} completed · ${failed} failed`,
              `Current activity: ${running.length ? running.map((tool) => tool.name).join(", ") : active ? "Waiting for the next model or tool step" : "Idle"}`,
              `Remaining to-dos (${pending.length}):`,
              ...pending.map((todo) => `- ${todo}`),
            ].join("\n"),
          }
        }
        case "record-command": {
          if (!input.id || !historyCommands.includes(input.id)) return yield* error("Unknown Qcode command.")
          yield* kv.set(`qcode:history:${project}:${input.id}`, {
            id: input.id,
            title: `/${input.id}`,
            text: String(Date.now()),
          })
          return {}
        }
        case "history": {
          const { entries } = yield* kv.scan({ prefix: `qcode:history:${project}:`, limit: 1000 })
          return {
            items: entries
              .flatMap(({ value }) => {
                const item = decodeEntry(value)
                return item._tag === "Some" && historyCommands.includes(item.value.id)
                  ? [{ ...item.value, description: new Date(Number(item.value.text)).toLocaleString() }]
                  : []
              })
              .sort((a, b) => Number(b.text) - Number(a.text)),
          }
        }
        case "policy": {
          if (!input.sessionID)
            return {
              policy: yield* QcodePolicy.read(kv, QcodePolicy.projectDefaultsID(location.project.id, directory)),
              cost: 0,
            }
          const session = yield* requireSession
          const { policy, cost } = yield* QcodePolicy.inspect(kv, store, session)
          return { policy, cost }
        }
        case "set-policy": {
          if (!input.policy) return yield* error("Choose session controls first.")
          if (!input.sessionID) {
            const policy = yield* QcodePolicy.patch(
              kv,
              QcodePolicy.projectDefaultsID(location.project.id, directory),
              input.policy,
            )
            return { policy, cost: 0 }
          }
          const session = yield* requireSession
          const owner = yield* QcodePolicy.root(store, session)
          if (input.policy.localOnly !== undefined) yield* idle(owner)
          yield* QcodePolicy.patch(kv, owner.id, input.policy)
          const { policy, cost } = yield* QcodePolicy.inspect(kv, store, session)
          return { policy, cost }
        }
        case "prompts":
        case "profiles": {
          const kind = input.action === "prompts" ? "prompt" : "profile"
          const { entries } = yield* kv.scan({ prefix: `qcode:${kind}:${project}:`, limit: 1000 })
          return {
            items: entries
              .flatMap(({ value }) => {
                const entry = decodeEntry(value)
                return entry._tag === "Some" ? [entry.value] : []
              })
              .sort((a, b) => a.title.localeCompare(b.title)),
          }
        }
        case "save-prompt":
        case "save-profile": {
          const kind = input.action === "save-prompt" ? "prompt" : "profile"
          const title = input.title?.trim()
          if (!title || title.length > 100) return yield* error("Enter a name of 1–100 characters.")
          const id = input.id ?? randomUUID()
          if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return yield* error("Invalid entry ID.")
          const key = `qcode:${kind}:${project}:${id}`
          if (input.id && !(yield* kv.get(key))) return yield* error("This entry was removed. Refresh the list.")
          if (kind === "prompt") {
            if (!input.text?.trim() || input.text.length > 30_000)
              return yield* error("Enter prompt text of 1–30,000 characters.")
            yield* kv.set(key, { id, title, text: input.text })
          } else {
            if (!input.model || !input.agent) return yield* error("Choose an agent and model first.")
            const selected = (yield* catalog()).find(
              (model) => model.providerID === input.model?.providerID && model.id === input.model.id,
            )
            if (
              !selected ||
              (input.model.variant &&
                input.model.variant !== "default" &&
                !selected.variants.some((variant) => variant.id === input.model?.variant))
            )
              return yield* error("The selected model or effort is unavailable.")
            yield* kv.set(key, { id, title, model: input.model, agent: input.agent })
          }
          return { id }
        }
        case "delete-prompt":
        case "delete-profile": {
          if (!input.id || !/^[a-zA-Z0-9_-]{1,64}$/.test(input.id)) return yield* error("Invalid entry ID.")
          const kind = input.action === "delete-prompt" ? "prompt" : "profile"
          yield* kv.remove(`qcode:${kind}:${project}:${input.id}`)
          return {}
        }
        case "doctor": {
          const items: Item[] = [
            { id: "workspace-directory", title: "Workspace directory", description: directory },
            { id: "service", title: "Qcode server", description: "Ready — API and project location resolved" },
          ]
          const models = yield* catalog()
          const providers = [...new Set(models.map((model) => model.providerID))]
          items.push({
            id: "providers",
            title: "Model providers",
            description: providers.length
              ? `${providers.length}: ${providers.join(", ")}`
              : "No available models. Open /connect to configure one.",
          })
          const locals = models.filter((model) =>
            ["ollama", "mlx", "exo", "lmstudio", "llamacpp"].includes(model.providerID),
          )
          items.push({
            id: "local",
            title: "Local model catalog",
            description: locals.length
              ? `${locals.length} available models from ${[...new Set(locals.map((model) => model.providerID))].join(", ")}`
              : "No discovered local models. Start Ollama, MLX, or Exo and refresh.",
          })
          if (location.workspaceID !== undefined) {
            items.push({
              id: "workspace",
              title: "Workspace filesystem",
              description: "Remote workspace — filesystem checks unavailable on this server.",
            })
            return { items }
          }
          const git = yield* attempt(() => QcodeWorkspace.execute(directory, "git", ["status", "--short", "--branch"]))
          items.push({
            id: "git",
            title: "Git",
            description:
              git.code === 0
                ? short(git.output, 2000)
                : "Git is unavailable here or this folder is not a repository. Install Git or open a repository.",
          })
          const configs = (yield* attempt(() =>
            Promise.all(
              ["opencode.json", "opencode.jsonc", ".opencode", "AGENTS.md"].map(
                async (name) => [name, await present(path.join(directory, name))] as const,
              ),
            ),
          ))
            .filter((entry) => entry[1])
            .map((entry) => entry[0])
          items.push({
            id: "config",
            title: "Project configuration",
            description: configs.length
              ? configs.join(", ")
              : "No project configuration or AGENTS.md found in this folder.",
          })
          const commands = yield* attempt(() => QcodeWorkspace.discover(directory))
          items.push({
            id: "checks",
            title: "Verification commands",
            description: commands.length
              ? commands.map((command) => command.title).join(", ")
              : "No supported test, lint, or build commands found in project manifests.",
          })
          return { items }
        }
        case "handoff": {
          const session = yield* requireSession
          const messages = yield* store
            .messagesWithRefs({ sessionID: session.id, order: "asc" })
            .pipe(Effect.mapError((err) => error(err.message)))
          const goals = messages
            .filter((message) => message.type === "user")
            .slice(-5)
            .map((message) => `- ${short(message.text, 1800)}`)
          const assistants = messages.filter((message) => message.type === "assistant")
          const files = [...new Set(assistants.flatMap((message) => message.snapshot?.files ?? []))]
          const todo = assistants
            .flatMap((message) => message.content)
            .filter((part) => part.type === "tool" && part.name === "todowrite" && part.state.status === "completed")
            .at(-1)
          const todos =
            todo?.type === "tool" && todo.state.status === "completed" && Array.isArray(todo.state.metadata?.todos)
              ? todo.state.metadata.todos
              : []
          const pending = todos.flatMap((item) =>
            item &&
            typeof item === "object" &&
            !Array.isArray(item) &&
            (item.status === "pending" || item.status === "in_progress") &&
            typeof item.content === "string"
              ? [`- ${item.content}`]
              : [],
          )
          const latest = assistants
            .flatMap((message) => message.content.filter((part) => part.type === "text").map((part) => part.text))
            .filter(Boolean)
            .at(-1)
          const failed = assistants.at(-1)?.error
          return {
            text: [
              `# Handoff: ${session.title || "Untitled session"}`,
              `Workspace: ${session.location.directory}\nSession ID: ${session.id}\nModel: ${session.model ? `${session.model.providerID}/${session.model.id}` : "Default"}`,
              `## Recent goals\n${goals.join("\n") || "No user prompts recorded."}`,
              `## Files changed in session snapshots\n${files.map((file) => `- ${file}`).join("\n") || "No files recorded."}`,
              `## Unfinished tasks\n${pending.join("\n") || "No unfinished tasks recorded."}`,
              `## Latest assistant update\n${latest ? short(latest, 6000) : "No assistant update recorded."}${failed ? `\nLast error: ${failed.message}` : ""}`,
              `## Resume\nOpen the original session by ID to preserve its conversation and tool results, or attach this brief in a new session. Review the current working tree and continue the unfinished tasks.`,
            ].join("\n\n"),
          }
        }
        case "checks": {
          const dir = yield* localDirectory
          const commands = yield* attempt(() => QcodeWorkspace.discover(dir))
          return {
            items: [
              ...[...checks.entries()]
                .filter(([, check]) => check.project === project)
                .reverse()
                .slice(0, 12)
                .map(([id, check]) => ({
                  id: `run:${id}`,
                  title: check.state.text?.split("\n")[0] ?? "Verification result",
                  description: check.state.status ?? "unknown",
                })),
              ...commands.map(({ id, title }) => ({ id, title })),
            ],
          }
        }
        case "run-check": {
          const dir = yield* localDirectory
          const command = (yield* attempt(() => QcodeWorkspace.discover(dir))).find((item) => item.id === input.id)
          if (!command) return yield* error("This check is no longer in the project manifest.")
          for (const [id, check] of checks)
            if (check.state.status !== "running" && Date.now() - check.created > 60 * 60_000) checks.delete(id)
          if ([...checks.values()].some((check) => check.project === project && check.state.status === "running"))
            return yield* error("A verification command is already running in this project.")
          const id = randomUUID()
          const controller = new AbortController()
          const check: Check = {
            project,
            controller,
            created: Date.now(),
            state: { status: "running", id, text: command.title },
          }
          checks.set(id, check)
          void QcodeWorkspace.execute(dir, command.executable, command.args, 5 * 60_000, controller.signal).then(
            (result) => {
              check.state = {
                id,
                status: controller.signal.aborted ? "cancelled" : result.code === 0 ? "passed" : "failed",
                text: `Verification: ${command.title}\nExit: ${result.code ?? "none"} · ${(result.duration / 1000).toFixed(1)}s\n\n${result.output}`,
              }
            },
            (err) => {
              check.state = { id, status: "failed", text: String(err) }
            },
          )
          return check.state
        }
        case "check-result":
        case "cancel-check": {
          const check = input.id && checks.get(input.id)
          if (!check || check.project !== project) return yield* error("Verification result expired or is unavailable.")
          if (input.action === "cancel-check" && check.state.status === "running") check.controller.abort()
          return check.state
        }
        case "search": {
          const query = input.query?.trim()
          if (!query) return { items: [] }
          const options = {
            query,
            projectID: location.project.id,
            ...(location.project.id === Project.ID.global ? { directory } : {}),
            limit: 50,
          }
          const indexed = yield* search.search(options).pipe(Effect.orElseSucceed(() => undefined))
          const results = indexed?.results?.length ? indexed.results : yield* SessionSearch.literal(store, options)
          return {
            items: results.flatMap((result) =>
              result.matches.map((match, i) => ({
                id: `${result.sessionID}:${match.messageID ?? i}`,
                title: result.title || "Untitled session",
                description: match.snippet,
                sessionID: result.sessionID,
                messageID: match.messageID,
                directory: result.directory,
              })),
            ),
          }
        }
        case "baseline":
        case "capture-baseline": {
          const session = yield* requireSession
          const dir = yield* localDirectory
          if (session.location.directory !== dir)
            return yield* error("Open the session's workspace to inspect its baseline.")
          const saved = yield* QcodeWorkspace.loadBaseline(kv, session.id)
          if (input.action === "capture-baseline") {
            if (saved) return yield* error("This session already has a baseline.")
            yield* idle(session)
            yield* QcodeWorkspace.captureBaseline(kv, session.id, dir).pipe(
              Effect.mapError((err) => error(err.message)),
            )
            return { text: "Baseline captured now. Future changes will be compared against it." }
          }
          if (!saved)
            return {
              text: "No baseline was captured for this session. Capture the current workspace to track future changes.",
            }
          const current = yield* attempt(() => QcodeWorkspace.snapshot(dir))
          if (current.directory !== saved.directory) return yield* error("The workspace's Git repository has changed.")
          return {
            items: yield* attempt(() => QcodeWorkspace.compare(saved, current)),
            text: `Baseline ${new Date(saved.captured).toLocaleString()} · ${Object.keys(saved.files).length} pre-existing dirty files.${saved.head !== current.head ? " HEAD has changed since capture." : ""}${saved.truncated || current.truncated ? " Large working tree: only the first 500 dirty paths are included." : ""}`,
          }
        }
        case "recover": {
          const session = yield* requireSession
          if (session.outcome !== "failed") return yield* error("Recovery is available after a failed response.")
          yield* idle(session)
          const selected = input.model ?? session.model
          if (!selected) return yield* error("Choose a replacement model.")
          const model = (yield* catalog()).find(
            (item) => item.providerID === selected.providerID && item.id === selected.id,
          )
          if (!model?.capabilities.tools) return yield* error("Choose an available tool-capable model.")
          if (
            selected.variant &&
            selected.variant !== "default" &&
            !model.variants.some((variant) => variant.id === selected.variant)
          )
            return yield* error("The requested model effort is unavailable.")
          const resolver = yield* ModelResolver.Service
          const resolved = yield* resolver.resolve(selected).pipe(Effect.mapError((err) => error(err.message)))
          if (!resolved) return yield* error("The model could not be resolved.")
          const blocked = yield* QcodePolicy.blocked(kv, store, session, resolved.model.route.endpoint.baseURL)
          if (blocked) return yield* error(blocked)
          yield* sessionService
            .switchModel({ sessionID: session.id, model: selected })
            .pipe(Effect.mapError((err) => error(err.message)))
          yield* sessionService.resume(session.id).pipe(Effect.ignoreCause, Effect.forkIn(scope))
          return { text: "Recovery started with the selected model." }
        }
      }
    })
    return handlers.handle("experimental.qcode.workspace", ({ payload }) => handle(payload))
  }),
)
