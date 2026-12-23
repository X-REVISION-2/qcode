import { createResource, createSignal, For, onCleanup, onMount } from "solid-js"
import path from "node:path"
import { writeFile } from "node:fs/promises"
import { useTuiPaths } from "../context/runtime"
import { pathToFileURL } from "node:url"
import type { OpenCodeClient } from "@opencode/client"
import type { ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { useClient } from "../context/client"
import { useClipboard } from "../context/clipboard"
import { useLocation } from "../context/location"
import { useLocal } from "../context/local"
import { useData } from "../context/data"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import type { PromptRef } from "./prompt"

export const qcodeCommands = [
  { mode: "policy", slash: "local-only", title: "Local-only sessions" },
  { mode: "doctor", slash: "doctor", title: "Workspace Doctor" },
  { mode: "budget", slash: "budget", title: "Session spending limit" },
  { mode: "prompts", slash: "prompts", title: "Prompt library" },
  { mode: "handoff", slash: "handoff", title: "Session handoff" },
  { mode: "checks", slash: "verify", title: "Verification dashboard" },
  { mode: "search", slash: "search-sessions", title: "Search conversations" },
  { mode: "baseline", slash: "baseline", title: "Workspace change baseline" },
  { mode: "profiles", slash: "profiles", title: "Task profiles" },
  { mode: "recover", slash: "recover", title: "Recover with another model" },
  { mode: "secrets", slash: "secrets", title: "Scan pending changes for credentials" },
  { mode: "bookmarks", slash: "bookmarks", title: "Session bookmarks" },
  { mode: "bundles", slash: "bundles", title: "Context bundles" },
  { mode: "progress", slash: "progress", title: "Session progress" },
  { mode: "labels", slash: "labels", title: "Project session labels" },
  { mode: "history", slash: "command-history", title: "Qcode command history" },
  { mode: "draft-check", slash: "draft-check", title: "Draft credential check" },
  { mode: "context", slash: "context", title: "Context inspector" },
  { mode: "worktrees", slash: "worktrees", title: "Git worktree overview" },
  { mode: "activity", slash: "activity", title: "Session activity center" },
  { mode: "scrub-export", slash: "scrub-export", title: "Scrubbed transcript export" },
  { mode: "pins", slash: "pins", title: "Pinned Qcode commands" },
  { mode: "permission-history", slash: "permission-history", title: "Permission history" },
  { mode: "compare", slash: "compare", title: "Compare sessions" },
  { mode: "dev-tasks", slash: "dev-tasks", title: "Project dev tasks" },
] as const

type Mode = (typeof qcodeCommands)[number]["mode"]
type API = OpenCodeClient["experimental"]["qcode"]["workspace"]
type Input = Parameters<API>[0]
type Output = Awaited<ReturnType<API>>
type Item = NonNullable<Output["items"]>[number]
type Option = { value: string; title: string; description?: string; searchText?: string }

function ReportView(props: {
  title: string
  text: string
  back: () => void
  copy?: () => void
  save?: () => void
  attach?: () => void
}) {
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  const height = () => Math.max(1, Math.floor(dimensions().height * 0.6) - 6)
  let scroll: ScrollBoxRenderable | undefined
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "escape,return", title: "Back", group: "Dialog", run: props.back },
      { bind: "up", title: "Scroll up", group: "Dialog", run: () => scroll?.scrollBy(-1) },
      { bind: "down", title: "Scroll down", group: "Dialog", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: "Previous page", group: "Dialog", run: () => scroll?.scrollBy(-height()) },
      { bind: "pagedown", title: "Next page", group: "Dialog", run: () => scroll?.scrollBy(height()) },
      ...(props.copy ? [{ bind: "ctrl+c", title: "Copy", group: "Dialog", run: props.copy }] : []),
      ...(props.save ? [{ bind: "ctrl+s", title: "Save Markdown", group: "Dialog", run: props.save }] : []),
      ...(props.attach ? [{ bind: "ctrl+enter", title: "Insert", group: "Dialog", run: props.attach }] : []),
    ],
  }))
  return (
    <DialogLayout
      header={<DialogHeader title={props.title} onClose={props.back} />}
      footer={{
        actions: {
          secondary: [
            ...(props.copy ? [{ title: "Copy", key: "ctrl+c", onTrigger: props.copy }] : []),
            ...(props.save ? [{ title: "Save Markdown", key: "ctrl+s", onTrigger: props.save }] : []),
            ...(props.attach ? [{ title: "Insert", key: "ctrl+enter", onTrigger: props.attach }] : []),
          ],
          primary: [{ title: "Back", key: "enter", onTrigger: props.back }],
        },
      }}
    >
      <scrollbox ref={(value) => (scroll = value)} height={height()}>
        <For each={props.text.split("\n")}>
          {(line) => (
            <text fg={theme.text.base} wrapMode="word">
              {line || " "}
            </text>
          )}
        </For>
      </scrollbox>
    </DialogLayout>
  )
}

export function DialogQcode(props: {
  mode: Mode
  sessionID?: string
  prompt: () => PromptRef | undefined
  openSession: (id: string, messageID?: string) => void
  toggleFocus?: () => void
}) {
  const client = useClient()
  const paths = useTuiPaths()
  const location = useLocation().ref
  const local = useLocal()
  const data = useData()
  const dialog = useDialog()
  const clipboard = useClipboard()
  const toast = useToast()
  const title = qcodeCommands.find((item) => item.mode === props.mode)!.title
  let recorded = false
  const call = async (input: Omit<Input, "location" | "sessionID">) => {
    const value = await client.api.experimental.qcode.workspace({ ...input, location, sessionID: props.sessionID })
    if (!recorded && props.mode !== "history") {
      recorded = true
      const command = qcodeCommands.find((item) => item.mode === props.mode)
      if (command)
        void client.api.experimental.qcode
          .workspace({ action: "record-command", id: command.slash, location })
          .catch(() => undefined)
    }
    return value
  }
  const show = () => dialog.replace(list)
  const fail = (error: unknown) => toast.error(error)

  function insert(text: string) {
    const prompt = props.prompt()
    if (!prompt) throw new Error("Open a session composer first.")
    prompt.setMode("normal")
    const draft = prompt.current
    prompt.set({ ...draft, text: draft.text ? `${draft.text}\n\n${text}` : text })
    dialog.clear()
    prompt.focus()
  }

  function ask(
    heading: string,
    value: string,
    confirm: (text: string) => void | Promise<void>,
    back = show,
    description?: string,
  ) {
    dialog.replace(() => {
      const [busy, setBusy] = createSignal(false)
      return (
        <DialogPrompt
          title={heading}
          value={value}
          subtitle={description}
          onCancel={back}
          busy={busy()}
          onConfirm={async (text) => {
            if (busy()) return
            setBusy(true)
            try {
              await confirm(text)
            } catch (error) {
              fail(error)
            } finally {
              setBusy(false)
            }
          }}
        />
      )
    })
  }

  function choose(
    heading: string,
    options: Option[],
    select: (value: string) => void | Promise<void>,
    back = show,
    description?: string,
  ) {
    dialog.replace(() => (
      <DialogSelect
        title={heading}
        description={description}
        options={options}
        onCancel={back}
        onSelect={async ({ value }) => {
          try {
            await select(value)
          } catch (error) {
            fail(error)
          }
        }}
      />
    ))
  }

  function report(heading: string, text: string, attach = false, back = show) {
    dialog.replace(() => (
      <ReportView
        title={heading}
        text={text}
        back={back}
        copy={() => {
          void clipboard
            .write(text)
            .then(() => toast.show({ message: "Copied", variant: "success" }))
            .catch(fail)
        }}
        save={
          props.mode === "scrub-export"
            ? () => {
                const file = path.join(paths.cwd, `qcode-session-${crypto.randomUUID()}.md`)
                void writeFile(file, text, { flag: "wx" })
                  .then(() => toast.show({ message: `Saved ${file}`, variant: "success" }))
                  .catch(fail)
              }
            : undefined
        }
        attach={
          attach
            ? () => {
                try {
                  insert(text)
                } catch (error) {
                  fail(error)
                }
              }
            : undefined
        }
      />
    ))
  }

  function editPrompt(item?: Item) {
    ask(item ? "Edit prompt name" : "New prompt name", item?.title ?? "", (name) => {
      ask(
        "Prompt text — use {{placeholder}} for variables",
        item?.text ?? "",
        async (text) => {
          try {
            await call({ action: "save-prompt", id: item?.id, title: name, text })
            show()
          } catch (error) {
            fail(error)
          }
        },
        show,
      )
    })
  }

  function expandPrompt(item: Item) {
    const template = item.text ?? ""
    const names = [...new Set([...template.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((match) => match[1]!))]
    const values = new Map<string, string>()
    const next = (index: number) => {
      const name = names[index]
      if (!name) return insert(template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, key) => values.get(key) ?? ""))
      ask(
        `Value for ${name}`,
        "",
        (value) => {
          values.set(name, value)
          next(index + 1)
        },
        show,
      )
    }
    next(0)
  }

  function saveProfile(item?: Item) {
    const selection = local.model.selection()
    const agent = local.agent.current()?.id
    if (!selection || !agent) return fail(new Error("Choose a model and agent first."))
    ask("Save current model, effort and agent", item?.title ?? "", async (name) => {
      try {
        await call({
          action: "save-profile",
          id: item?.id,
          title: name,
          agent,
          model: { id: selection.modelID, providerID: selection.providerID, variant: selection.variant },
        })
        show()
      } catch (error) {
        fail(error)
      }
    })
  }

  function applyProfile(item: Item) {
    if (!item.model || !item.agent) throw new Error("Profile is incomplete.")
    const model = { providerID: item.model.providerID, modelID: item.model.id }
    if (!local.model.available(model) || !local.agent.list().some((agent) => agent.id === item.agent))
      throw new Error("The saved model or agent is unavailable in this project.")
    const info = data.location.model
      .list(location)
      ?.find((entry) => entry.providerID === model.providerID && entry.id === model.modelID)
    if (
      item.model.variant &&
      item.model.variant !== "default" &&
      !info?.variants.some((variant) => variant.id === item.model?.variant)
    )
      throw new Error("The saved effort is unavailable for this model.")
    local.agent.set(item.agent)
    local.model.set(model, { recent: true })
    local.model.variant.set(item.model.variant)
    dialog.clear()
    props.prompt()?.focus()
  }

  function libraryItem(item: Item) {
    const prompt = props.mode === "prompts"
    choose(
      item.title,
      [
        { value: "use", title: prompt ? "Insert prompt" : "Apply profile" },
        { value: "edit", title: prompt ? "Edit prompt" : "Replace with current selections / rename" },
        { value: "delete", title: "Delete" },
      ],
      async (action) => {
        if (action === "use") return prompt ? expandPrompt(item) : applyProfile(item)
        if (action === "edit") return prompt ? editPrompt(item) : saveProfile(item)
        choose(
          `Delete ${item.title}?`,
          [
            { value: "keep", title: "Keep" },
            { value: "delete", title: "Delete" },
          ],
          async (value) => {
            if (value === "delete") await call({ action: prompt ? "delete-prompt" : "delete-profile", id: item.id })
            show()
          },
        )
      },
    )
  }

  function editBundle(item?: Item) {
    ask("Context bundle name", item?.title ?? "", (name) => {
      ask("Project-relative files, one per line", item?.text ?? "", async (text) => {
        await call({ action: "save-bundle", id: item?.id, title: name, text })
        show()
      })
    })
  }

  function insertBundle(item: Item) {
    const prompt = props.prompt()
    if (!prompt) throw new Error("Open a session composer first.")
    const directory = location?.directory ?? data.location.default().directory
    const windows = /^[A-Za-z]:[\\/]|^\\\\/.test(directory)
    const resolver = windows ? path.win32 : path.posix
    prompt.setMode("normal")
    dialog.clear()
    for (const file of (item.text ?? "").split("\n").filter(Boolean)) {
      prompt.attachMarkdown({ filename: file, uri: pathToFileURL(resolver.resolve(directory, file), { windows }).href })
    }
    prompt.focus()
  }

  function openItem(item: Item) {
    if (!item.sessionID) return
    dialog.clear()
    props.openSession(item.sessionID, item.messageID ?? undefined)
  }

  function removeItem(item: Item, action: "delete-bundle" | "delete-bookmark") {
    choose(
      `Delete ${item.title}?`,
      [
        { value: "keep", title: "Keep" },
        { value: "delete", title: "Delete" },
      ],
      async (value) => {
        if (value === "delete") await call({ action, id: item.id })
        show()
      },
    )
  }

  async function addBookmark() {
    const result = await call({ action: "bookmark-candidates" })
    choose(
      "Choose a recent message",
      (result.items ?? []).map((item) => ({
        value: item.id,
        title: item.title,
        description: item.description ?? undefined,
      })),
      (id) => {
        ask("Bookmark label", "", async (title) => {
          await call({ action: "save-bookmark", id, title })
          show()
        })
      },
    )
  }

  function progress() {
    const [result, { refetch }] = createResource(() =>
      call({ action: "progress" })
        .then((value) => ({ value, error: undefined }))
        .catch((error) => ({ value: undefined, error: String(error) })),
    )
    const timer = setInterval(() => {
      if (!result.loading) void refetch()
    }, 2000)
    onCleanup(() => clearInterval(timer))
    return (
      <ReportView
        title="Session progress"
        text={result()?.value?.text ?? result()?.error ?? "Loading…"}
        back={() => dialog.clear()}
      />
    )
  }

  function policyView(result: Output) {
    const policy = result.policy!
    const name = props.sessionID ? "Session and subagents" : "Defaults for new sessions in this project"
    const save = async (next: NonNullable<Input["policy"]>) => {
      try {
        await call({ action: "set-policy", policy: next })
        show()
      } catch (error) {
        fail(error)
      }
    }
    if (props.mode === "budget") {
      ask(
        `${name} — spending limit (USD)`,
        policy.spendLimit?.toString() ?? "",
        (value) => {
          const amount = value.trim() ? Number(value) : null
          if (amount !== null && (!Number.isFinite(amount) || amount <= 0))
            return fail(new Error("Enter a positive dollar amount or leave blank to clear."))
          return save({ spendLimit: amount })
        },
        () => dialog.clear(),
        `Recorded: $${Number(result.cost ?? 0).toFixed(4)}. A blank limit disables it. In-flight calls can exceed the threshold.`,
      )
      return
    }
    choose(
      title,
      [
        { value: "on", title: `Enable local-only${policy.localOnly ? " · Current" : ""}` },
        { value: "off", title: `Allow configured providers${!policy.localOnly ? " · Current" : ""}` },
      ],
      (value) => save({ localOnly: value === "on" }),
      () => dialog.clear(),
      `${name}. Inference is restricted to loopback model endpoints on the server; other tools may still use the network.`,
    )
  }

  function searchConversations(query: string) {
    dialog.replace(() => {
      const [result] = createResource(() =>
        call({ action: "search", query }).catch((error) => {
          fail(error)
          return {} as Output
        }),
      )
      const items = () => result()?.items ?? []
      return (
        <DialogSelect
          title={`Conversations matching ${query}`}
          description={result.loading ? "Searching…" : `${items().length} matches`}
          options={items().map((item) => ({
            value: item.id,
            title: item.title,
            description: item.description ?? undefined,
          }))}
          onCancel={show}
          onSelect={({ value }) => {
            const item = items().find((entry) => entry.id === value)
            if (!item?.sessionID) return
            dialog.clear()
            props.openSession(item.sessionID, item.messageID ?? undefined)
          }}
        />
      )
    })
  }

  function checkRun(id: string) {
    dialog.replace(() => {
      const [result, { refetch }] = createResource(() =>
        call({ action: "check-result", id }).catch((error) => {
          fail(error)
          return {} as Output
        }),
      )
      const timer = setInterval(() => {
        if (result()?.status === "running" || result.loading) void refetch()
      }, 1000)
      onCleanup(() => clearInterval(timer))
      return (
        <DialogSelect
          title="Verification result"
          description={result()?.status ?? "Loading…"}
          options={
            result()?.status === "running"
              ? [{ value: "cancel", title: "Cancel check" }]
              : [{ value: "report", title: "View output / attach to session" }]
          }
          onCancel={show}
          onSelect={async ({ value }) => {
            try {
              if (value === "cancel") {
                await call({ action: "cancel-check", id })
                void refetch()
              }
              if (value === "report")
                report(`Verification: ${result()?.status ?? "unknown"}`, result()?.text ?? "No output available.", true)
            } catch (error) {
              fail(error)
            }
          }}
        />
      )
    })
  }

  function recovery() {
    if (!props.sessionID) return fail(new Error("Open a failed session first."))
    const models = (data.location.model.list(location) ?? []).filter((model) => model.capabilities.tools)
    const options = models.map((model, index) => ({
      value: String(index),
      title: model.name,
      description: `${model.providerID}/${model.id}`,
    }))
    choose(
      "Recover with another model",
      options,
      async (value) => {
        const model = models[Number(value)]
        if (!model) return
        const ref = { providerID: model.providerID, id: model.id }
        const start = async (variant?: string) => {
          await call({ action: "recover", model: { ...ref, variant } })
          local.model.set({ providerID: ref.providerID, modelID: ref.id }, { recent: true })
          local.model.variant.set(variant)
          dialog.clear()
          toast.show({ message: "Recovery started", variant: "success" })
        }
        if (model.variants.length)
          choose(
            "Reasoning effort",
            [
              { value: "", title: "Default" },
              ...model.variants.map((variant) => ({ value: variant.id, title: variant.id })),
            ],
            (variant) => start(variant || undefined),
            recovery,
          )
        else await start()
      },
      () => dialog.clear(),
      "Continue the failed session using its existing messages and completed tool results.",
    )
  }

  function editDevTask(item?: Item) {
    ask(item ? "Edit task name" : "New dev task name", item?.title ?? "", (title) => {
      ask("Working directory (project-relative)", item?.directory ?? ".", (directory) => {
        ask("Command to run manually", item?.text ?? "", async (text) => {
          await call({ action: "save-dev-task", id: item?.id, title, query: directory, text })
          show()
        })
      })
    })
  }

  function devOutput(item: Item) {
    dialog.replace(() => {
      const [result, { refetch }] = createResource(() => call({ action: "dev-task-output", id: item.id }))
      const timer = setInterval(() => {
        if (result()?.status === "running") void refetch()
      }, 1000)
      onCleanup(() => clearInterval(timer))
      return (
        <ReportView
          title={`${item.title} · ${result()?.status ?? "Ready"}`}
          text={result()?.text ?? "Loading…"}
          back={show}
          copy={() => void clipboard.write(result()?.text ?? "")}
        />
      )
    })
  }

  function runPinned(id: string) {
    if (id === "focus") {
      dialog.clear()
      return props.toggleFocus?.()
    }
    const command = qcodeCommands.find((command) => command.slash === id && command.mode !== "pins")
    if (command) dialog.replace(() => <DialogQcode {...props} mode={command.mode} />)
  }

  function exportTranscript() {
    if (!props.sessionID) return fail(new Error("Open a session first."))
    choose(
      "Scrubbed transcript export",
      [
        { value: "safe", title: "Mask credentials & paths; omit tool output" },
        { value: "paths", title: "Mask credentials; retain paths; omit tool output" },
        { value: "tools", title: "Mask credentials & paths; include tool output" },
      ],
      async (choice) => {
        const result = await call({
          action: "scrub-export",
          redactPaths: choice !== "paths",
          includeTools: choice === "tools",
        })
        report("Preview scrubbed Markdown — review before sharing", result.text ?? "", false, exportTranscript)
      },
      () => dialog.clear(),
      "Pattern matching masks recognized credentials. Review the preview for other sensitive information.",
    )
  }

  function list() {
    if (props.mode === "progress") return progress()
    if (props.mode === "scrub-export") {
      onMount(exportTranscript)
      return null
    }
    if ((props.mode === "compare" || props.mode === "permission-history") && !props.sessionID) {
      onMount(() => {
        fail(new Error("Open a session first."))
        dialog.clear()
      })
      return null
    }
    if (props.mode === "search") {
      onMount(() => ask("Search project conversations", "", searchConversations, () => dialog.clear()))
      return null
    }
    if (props.mode === "recover") {
      onMount(recovery)
      return null
    }
    const action = props.mode === "budget" ? "policy" : props.mode === "compare" ? "compare-candidates" : props.mode
    const [loaded] = createResource(() =>
      call({
        action,
        ...(action === "context" || action === "draft-check"
          ? {
              text: props.prompt()?.current.text ?? "",
              files: props.prompt()?.current.files?.map((file) => file.uri),
              skills: props.prompt()?.current.skills?.map((skill) => skill.id),
            }
          : {}),
      })
        .then((value) => ({ value, error: undefined }))
        .catch((error) => ({ value: undefined, error: String(error) })),
    )
    const value = () => loaded()?.value
    const [opened, setOpened] = createSignal(false)
    const items = () => value()?.items ?? []
    const options = () => {
      const rows: Option[] = []
      if (props.mode === "prompts" || props.mode === "profiles")
        rows.push({ value: "new", title: props.mode === "prompts" ? "New prompt" : "Save current task profile" })
      if (props.mode === "dev-tasks") rows.push({ value: "new", title: "Save a development command" })
      if (props.mode === "activity" || props.mode === "worktrees") rows.push({ value: "refresh", title: "Refresh" })
      if ((props.mode === "context" || props.mode === "draft-check") && value())
        rows.push({ value: "full-report", title: "View full report" })
      if (props.mode === "bundles") rows.push({ value: "new", title: "New context bundle" })
      if (props.mode === "bookmarks" && props.sessionID) rows.push({ value: "new", title: "Bookmark a message" })
      if (props.mode === "labels" && props.sessionID)
        rows.push({
          value: "edit-labels",
          title: "Edit this session's labels",
          description: value()?.text || "No labels",
        })
      if (props.mode === "secrets" && value()) rows.push({ value: "scan-report", title: "View scan summary" })
      if (props.mode === "baseline" && value() && !value()?.items)
        rows.push({ value: "capture", title: "Capture baseline now" })
      if (props.mode === "handoff" && value()?.text) rows.push({ value: "report", title: "View / copy handoff brief" })
      if ((props.mode === "policy" || props.mode === "budget") && value()?.policy) {
        const policy = value()!.policy!
        rows.push({
          value: "policy",
          title: "Edit session controls",
          description:
            props.mode === "budget"
              ? `$${Number(value()?.cost ?? 0).toFixed(4)} recorded · ${policy.spendLimit === null ? "No limit" : `$${policy.spendLimit} limit`}`
              : policy.localOnly
                ? "Local-only enabled"
                : "Configured providers allowed",
        })
        if (props.mode === "budget" && props.sessionID && data.session.get(props.sessionID)?.outcome === "failed")
          rows.push({ value: "resume", title: "Resume failed session with current model" })
      }
      if (props.mode === "doctor" && items().length)
        rows.push({ value: "report", title: "View / copy full diagnostic" })
      return [
        ...rows,
        ...items().map((item) => ({
          value: `item:${item.id}`,
          title: item.title,
          searchText: item.text ?? undefined,
          description:
            item.description ??
            item.text?.replace(/\s+/g, " ").slice(0, 120) ??
            (item.model
              ? `${item.agent} · ${item.model.providerID}/${item.model.id}${item.model.variant ? ` · ${item.model.variant}` : ""}`
              : undefined),
        })),
      ]
    }
    return (
      <DialogSelect
        title={title}
        description={
          loaded()?.error ??
          (props.mode === "labels" ? undefined : value()?.text) ??
          (loaded.loading ? "Loading…" : undefined)
        }
        options={options()}
        onSelect={async ({ value: selected }) => {
          try {
            if (selected === "refresh") return show()
            if (selected === "full-report")
              return report(
                title,
                [value()?.text ?? "", ...items().map((item) => `${item.title}\n${item.description ?? ""}`)].join(
                  "\n\n",
                ),
              )
            if (selected === "new") {
              if (props.mode === "dev-tasks") return editDevTask()
              if (props.mode === "bundles") return editBundle()
              if (props.mode === "bookmarks") return await addBookmark()
              return props.mode === "prompts" ? editPrompt() : saveProfile()
            }
            if (selected === "edit-labels")
              return ask("Session labels (comma separated)", value()?.text ?? "", async (text) => {
                await call({ action: "set-labels", text })
                show()
              })
            if (selected === "scan-report")
              return report(
                title,
                [value()?.text, ...items().map((item) => `${item.title}\n${item.description}`)].join("\n\n"),
              )
            if (selected === "policy" && value()) return policyView(value()!)
            if (selected === "resume") {
              await call({ action: "recover" })
              dialog.clear()
              toast.show({ message: "Session resumed", variant: "success" })
              return
            }
            if (selected === "capture") {
              await call({ action: "capture-baseline" })
              show()
              return
            }
            if (selected === "report")
              return report(
                title,
                value()?.text ??
                  items()
                    .map((item) => `${item.title}\n${item.description}`)
                    .join("\n\n"),
                props.mode === "handoff",
              )
            const item = items().find((entry) => `item:${entry.id}` === selected)
            if (!item) return
            if (props.mode === "activity") return openItem(item)
            if (props.mode === "compare") {
              const result = await call({ action: "compare", id: item.id })
              return report("Session comparison", result.text ?? "")
            }
            if (props.mode === "pins")
              return choose(
                item.title,
                [
                  ...(item.text === "pinned" ? [{ value: "run", title: "Open command" }] : []),
                  { value: "toggle", title: item.text === "pinned" ? "Unpin" : "Pin command" },
                ],
                async (choice) => {
                  if (choice === "run") return runPinned(item.id)
                  await call({ action: "toggle-pin", id: item.id })
                  show()
                },
              )
            if (props.mode === "dev-tasks")
              return choose(
                item.title,
                [
                  { value: "start", title: "Start task", description: item.text ?? undefined },
                  { value: "output", title: "View live output" },
                  { value: "stop", title: "Stop task" },
                  { value: "edit", title: "Edit task" },
                  { value: "delete", title: "Delete task" },
                ],
                async (choice) => {
                  if (choice === "edit") return editDevTask(item)
                  if (choice === "output") return devOutput(item)
                  if (choice === "start")
                    return choose(
                      `Run ${item.title}?`,
                      [
                        { value: "cancel", title: "Cancel" },
                        {
                          value: "start",
                          title: "Run on Qcode server",
                          description: `${item.directory ?? "."} · ${item.text ?? ""}`,
                        },
                      ],
                      async (confirm) => {
                        if (confirm !== "start") return show()
                        await call({ action: "start-dev-task", id: item.id })
                        devOutput(item)
                      },
                    )
                  if (choice === "stop") {
                    await call({ action: "stop-dev-task", id: item.id })
                    return show()
                  }
                  if (choice === "delete")
                    return choose(
                      `Delete ${item.title}?`,
                      [
                        { value: "keep", title: "Keep" },
                        { value: "delete", title: "Delete" },
                      ],
                      async (confirm) => {
                        if (confirm === "delete") await call({ action: "delete-dev-task", id: item.id })
                        show()
                      },
                    )
                },
              )
            if (props.mode === "bundles")
              return choose(
                item.title,
                [
                  { value: "use", title: "Insert file references" },
                  { value: "edit", title: "Edit bundle" },
                  { value: "delete", title: "Delete bundle" },
                ],
                (action) => {
                  if (action === "use") return insertBundle(item)
                  if (action === "edit") return editBundle(item)
                  return removeItem(item, "delete-bundle")
                },
              )
            if (props.mode === "bookmarks")
              return choose(
                item.title,
                [
                  { value: "open", title: "Jump to message" },
                  { value: "delete", title: "Delete bookmark" },
                ],
                (action) => (action === "open" ? openItem(item) : removeItem(item, "delete-bookmark")),
              )
            if (props.mode === "labels") {
              const result = await call({ action: "label-sessions", query: item.id })
              return choose(
                `Sessions labeled ${item.title}`,
                (result.items ?? []).map((entry) => ({
                  value: entry.id,
                  title: entry.title,
                  description: entry.description ?? undefined,
                })),
                (id) => {
                  const session = result.items?.find((entry) => entry.id === id)
                  if (session) openItem(session)
                },
              )
            }
            if (props.mode === "history") {
              if (item.id === "focus") {
                dialog.clear()
                return props.toggleFocus?.()
              }
              const command = qcodeCommands.find((command) => command.slash === item.id && command.mode !== "history")
              if (command) dialog.replace(() => <DialogQcode {...props} mode={command.mode} />)
              return
            }
            if (props.mode === "prompts" || props.mode === "profiles") return libraryItem(item)
            if (props.mode === "checks") {
              if (item.id.startsWith("run:")) return checkRun(item.id.slice(4))
              if (opened()) return
              setOpened(true)
              try {
                const started = await call({ action: "run-check", id: item.id })
                if (started.id) checkRun(started.id)
              } finally {
                setOpened(false)
              }
              return
            }
            report(item.title, item.description ?? item.text ?? item.title)
          } catch (error) {
            fail(error)
          }
        }}
      />
    )
  }
  return list()
}
