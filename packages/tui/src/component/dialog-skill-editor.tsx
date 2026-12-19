import { createResource, createSignal, For, onCleanup } from "solid-js"
import { useRenderer } from "@opentui/solid"
import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { LocationRef } from "@opencode/client"
import { useClient } from "../context/client"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { errorMessage } from "../util/error"

function editorArgs(command: string) {
  const args: string[] = []
  let value = ""
  let quote: "'" | '"' | undefined
  let started = false
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!
    if (char === "\\" && command[index + 1] === quote && quote !== undefined) {
      value += command[++index]
      started = true
      continue
    }
    if (char === "'" || char === '"') {
      if (!quote) { quote = char; started = true; continue }
      if (quote === char) { quote = undefined; continue }
    }
    if (!quote && /\s/.test(char)) {
      if (started) args.push(value)
      value = ""
      started = false
      continue
    }
    value += char
    started = true
  }
  if (quote) throw new Error("Unclosed quote in $VISUAL or $EDITOR")
  if (started) args.push(value)
  if (!args[0]) throw new Error("Set $VISUAL or $EDITOR to an editor executable")
  return args
}

export function DialogSkillEditor(props: { location?: LocationRef }) {
  const client = useClient()
  const dialog = useDialog()
  const renderer = useRenderer()
  const toast = useToast()
  const api = () => client.api.experimental.skill.editor
  let query = ""
  let scope: "all" | "project" | "user" = "all"
  const show = () => dialog.replace(list)

  function list() {
    const [loadError, setLoadError] = createSignal<unknown>()
    const [selectedScope, setSelectedScope] = createSignal(scope)
    const [filter, setFilter] = createSignal(query)
    let cached: Awaited<ReturnType<ReturnType<typeof api>["list"]>> = []
    let request = 0
    const [skills, { refetch }] = createResource(async () => {
      const current = ++request
      try {
        const result = await api().list({ location: props.location })
        if (current === request) {
          setLoadError(undefined)
          cached = result
        }
        return cached
      } catch (error) {
        if (current === request) setLoadError(error)
        return cached
      }
    })
    const unsubscribe = client.event.on("skill.updated", () => void refetch())
    onCleanup(() => { request++; unsubscribe() })
    const [busy, setBusy] = createSignal(false)
    const options = () => [
      { title: "Create project skill", value: "new:project" },
      { title: "Create user skill", value: "new:user" },
      ...(skills()?.filter((skill) => selectedScope() === "all" || skill.scope === selectedScope()).map((skill) => ({
        title: skill.name,
        description: `${skill.scope === "user" ? "Personal" : "Project"} · ${skill.id}${skill.description ? ` · ${skill.description}` : ""}`,
        value: `skill:${skill.id}`,
        searchText: `${skill.id} ${skill.description ?? ""}`,
      })) ?? []),
    ]
    return (
      <DialogSelect
        title="Manage skills"
        description={loadError() ? `Could not load skills: ${errorMessage(loadError())} · Ctrl+R to retry` : `Scope: ${selectedScope() === "all" ? "All" : selectedScope() === "project" ? "Project" : "Personal"} · All ${skills()?.length ?? 0} · Project ${skills()?.filter((s) => s.scope === "project").length ?? 0} · Personal ${skills()?.filter((s) => s.scope === "user").length ?? 0}`}
        placeholder="Search skills"
        ref={(ref) => { if (query) ref.setFilter(query) }}
        onFilter={(value) => { query = value; setFilter(value) }}
        locked={busy()}
        noMatchView={<text>No matching skills</text>}
        emptyView={<text>{loadError() ? "Could not load skills. Retry to continue." : "No editable skills yet."}</text>}
        footer={<text>{loadError() ? `Could not load skills: ${errorMessage(loadError())}` : `Scope: ${selectedScope() === "all" ? "All" : selectedScope() === "project" ? "Project" : "Personal"} · All ${skills()?.length ?? 0} · Project ${skills()?.filter((s) => s.scope === "project").length ?? 0} · Personal ${skills()?.filter((s) => s.scope === "user").length ?? 0}${!skills.loading && skills() && !skills()!.some((s) => (selectedScope() === "all" || s.scope === selectedScope()) && `${s.id} ${s.name} ${s.description ?? ""}`.toLowerCase().includes(filter().trim().toLowerCase())) ? (skills()!.length ? " · No matching skills" : " · No editable skills yet") : ""}`}</text>}
        actions={[
          { command: "skill.scope", title: "Cycle scope", bind: "ctrl+s", selection: "none", onTrigger: () => { scope = scope === "all" ? "project" : scope === "project" ? "user" : "all"; setSelectedScope(scope) } },
          { command: "skill.refresh", title: "Refresh", bind: "ctrl+r", selection: "none", onTrigger: () => { setLoadError(undefined); void refetch() } },
        ]}
        options={options()}
        search={(value) => {
          const needle = value.trim().toLowerCase()
          return needle ? options().filter((item) => item.value.startsWith("skill:") && `${item.title} ${"searchText" in item ? item.searchText : ""}`.toLowerCase().includes(needle)) : options()
        }}
        onSelect={async ({ value }) => {
          if (value === "new:project" || value === "new:user") {
            const scope = value === "new:project" ? "project" : "user"
            return dialog.replace(() => (
              <DialogPrompt
                title={`New ${scope} skill`}
                subtitle="Use lowercase letters, numbers, and hyphens"
                placeholder="skill-name"
                onCancel={show}
                onConfirm={(name) => {
                  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) {
                    toast.show({ message: "Enter a lowercase skill name with letters, numbers, and hyphens", variant: "error" })
                    return
                  }
                  const content = `---\nname: ${name}\ndescription: Describe when to use this skill.\n---\n\n# ${name}\n\nAdd instructions here.\n`
                  void edit(content, (markdown) => api().create({ location: props.location, scope, name, content: markdown }), true).catch(toast.error)
                }}
              />
            ))
          }
          setBusy(true)
          try {
            const skillID = value.slice("skill:".length)
            const document = await api().get({ location: props.location, skillID })
            preview(skillID, document)
          } catch (error) {
            toast.show({ title: "Cannot edit skill", message: errorMessage(error), variant: "error", duration: 10000 })
          } finally {
            setBusy(false)
          }
        }}
      />
    )
  }

  function preview(skillID: string, document: { content: string; revision: string }) {
    dialog.replace(() => (
      <DialogLayout header={<DialogHeader title={`Skill preview · ${skillID}`} />}>
        <scrollbox height={6} marginBottom={1}>
          <For each={document.content.split("\n")}>{(line) => <text wrapMode="word">{line || " "}</text>}</For>
        </scrollbox>
        <DialogSelect title="Actions" renderFilter={false} options={[{ title: "Edit SKILL.md", value: "edit" }, { title: "Back to skills", value: "back" }]} onCancel={show} onSelect={({ value }) => {
          if (value === "back") return show()
          void edit(document.content, (content) => api().save({ location: props.location, skillID, content, revision: document.revision })).catch(toast.error)
        }} />
      </DialogLayout>
    ))
  }

  async function edit(initial: string, save: (content: string) => Promise<unknown>, create = false) {
    const editor = process.env.VISUAL || process.env.EDITOR
    if (!editor) {
      toast.show({ message: "Set $VISUAL or $EDITOR to edit skills", variant: "error" })
      return
    }
    const directory = await mkdtemp(path.join(os.tmpdir(), "qcode-skill-"))
    const file = path.join(directory, "SKILL.md")
    await writeFile(file, initial, { mode: 0o600 })
    let complete = false
    try {
      await renderer.suspend()
      try {
        await new Promise<void>((resolve, reject) => {
          const parts = editorArgs(editor)
          const child = spawn(parts[0]!, [...parts.slice(1), file], { stdio: "inherit" })
          child.on("error", reject)
          child.on("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`Editor exited with ${signal ? `signal ${signal}` : `code ${code}`}`)))
        })
      } finally {
        await renderer.resume()
      }
      const content = await readFile(file, "utf8")
      if (!create && content === initial) {
        complete = true
        show()
        return
      }
      await save(content)
      complete = true
      toast.show({ message: "Skill saved", variant: "success" })
      show()
    } catch (error) {
      dialog.replace(() => (
        <DialogPrompt
          title="Skill was not saved"
          subtitle={`Your draft is preserved at ${file}`}
          description={() => <text>{errorMessage(error)}</text>}
          value={file}
          onConfirm={show}
          onCancel={show}
        />
      ))
    } finally {
      if (complete) await rm(directory, { recursive: true, force: true })
    }
  }

  return list()
}
