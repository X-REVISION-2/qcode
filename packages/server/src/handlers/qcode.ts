import { createHash, randomUUID } from "node:crypto"
import { lstat } from "node:fs/promises"
import path from "node:path"
import { Effect, Schema, Scope } from "effect"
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
import { QcodePolicy } from "@opencode/core/qcode/policy"
import { QcodeWorkspace } from "@opencode/core/qcode/workspace"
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

export const QcodeHandler = HttpApiBuilder.group(Api, "server.qcode", (handlers) =>
  Effect.gen(function* () {
    const kv = yield* KV.Service
    const store = yield* SessionStore.Service
    const sessionService = yield* Session.Service
    const search = yield* SessionSearch.Service
    const execution = yield* SessionExecution.Service
    const scope = yield* Scope.Scope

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
