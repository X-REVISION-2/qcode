import { createResource, createSignal, For, onCleanup, onMount } from "solid-js"
import type { OpenCodeClient } from "@opencode/client"
import { useClient } from "../context/client"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect, type DialogSelectRef } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { useClipboard } from "../context/clipboard"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import type { PromptRef } from "./prompt"

type API = OpenCodeClient["server.knowledge"]
type Graph = Awaited<ReturnType<API["graph"]>>
type Document = Awaited<ReturnType<API["read"]>>

export function DialogKnowledge(props: {
  prompt: () => PromptRef | undefined
  sessionID?: string
  selection?: { text: string; sessionID: string }
  openSession: (id: string) => void
}) {
  const client = useClient()
  const location = useLocation().ref
  const dialog = useDialog()
  const toast = useToast()
  const clipboard = useClipboard()
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  const api = () => client.api["server.knowledge"]
  const [query, setQuery] = createSignal("")
  const [filter, setFilter] = createSignal<"all" | "session" | "memory" | "instructions">("all")
  const [selected, setSelected] = createSignal<string>()
  const filters = ["all", "session", "memory", "instructions"] as const

  const show = () => dialog.replace(list)
  function list() {
    const [graph, { refetch }] = createResource(() => api().graph({ location }))
    const [busy, setBusy] = createSignal(false)
    const counts = () => {
      const nodes = graph.error ? [] : graph()?.nodes ?? []
      return `All ${nodes.length} · Sessions ${nodes.filter((node) => node.kind === "session").length} · Memories ${nodes.filter((node) => node.kind === "memory").length} · Instructions ${nodes.filter((node) => node.kind === "instructions").length}`
    }
    const options = () => [
      { value: "new", title: props.selection ? "Save selected text as a memory" : "New memory" },
      ...(props.sessionID ? [{ value: "new-linked", title: "New memory for this session" }] : []),
      ...(graph()?.nodes.filter((node) => node.kind === "instructions").length || (filter() !== "all" && filter() !== "instructions")
        ? []
        : [{ value: "instructions", title: "Open project instructions" }]),
      ...(graph()?.nodes.filter((node) => filter() === "all" || node.kind === filter()).map((node) => ({
        value: node.id,
        title: node.title,
        description: node.external ? `${node.kind} · ${node.project}` : node.kind,
      })) ?? []),
    ]
    return (
      <DialogSelect
        title="Project knowledge"
        ref={(value: DialogSelectRef<string>) => value.setFilter(query())}
        onFilter={setQuery}
        focusTarget={selected()}
        onMove={(option) => {
          if (graph()?.nodes.some((node) => node.id === option.value)) setSelected(option.value)
        }}
        placeholder="Search sessions and memories"
        description={
          graph.error
            ? "Could not load project knowledge. A qcode server with vault support is required."
            : graph.loading
              ? "Loading project knowledge…"
              : `${counts()} · Showing ${filter()}`
        }
        bindings={[{ bind: "ctrl+t", title: "Cycle knowledge kind", group: "Dialog", run: () => { setFilter(filters[(filters.indexOf(filter()) + 1) % filters.length]!) } }]}
        footerHints={[{ title: "cycle kind", label: "ctrl+t" }]}
        options={graph.error ? [] : options()}
        locked={busy()}
        onSelect={async ({ value }) => {
          setBusy(true)
          try {
            if (value === "new") return edit()
            if (value === "new-linked") return edit(undefined, props.sessionID)
            if (value === "instructions" && !graph()?.nodes.some((node) => node.id === value))
              return createInstructions()
            const current = graph()
            if (current) { setSelected(value); await open(value, current) }
          } catch (error) {
            toast.error(error)
            void refetch()
          } finally {
            setBusy(false)
          }
        }}
      />
    )
  }

  function confirmDiscard(dirty: boolean, keep: () => void, discard: () => void) {
    if (!dirty) return discard()
    dialog.replace(() => {
      onCleanup(dialog.guardDismiss(keep))
      return <DialogSelect
        title="Discard changes?"
        options={[
          { value: false, title: "Keep editing" },
          { value: true, title: "Discard changes" },
        ]}
        onCancel={keep}
        onSelect={(choice) => choice.value ? discard() : keep()}
      />
    })
  }

  const [saving, setSaving] = createSignal(false)
  async function saveDraft(save: () => Promise<unknown>) {
    if (saving()) return
    setSaving(true)
    try {
      await save()
      show()
    } catch (error) {
      toast.error(error)
    } finally {
      setSaving(false)
    }
  }

  function createInstructions(document?: Document, draft = document?.markdown ?? "") {
    const initial = document?.markdown ?? ""
    dialog.replace(() => (
      <DialogPrompt
        guardDismiss
        title={document ? "Edit AGENTS.md" : "Create AGENTS.md"}
        placeholder="Project instructions"
        value={draft}
        onCancel={(markdown) => confirmDiscard(markdown !== initial, () => createInstructions(document, markdown), show)}
        busy={saving()}
        onConfirm={(markdown) => void saveDraft(() => api().instructions({ location, revision: document?.revision, markdown }))}
      />
    ))
  }

  function edit(document?: Document, sessionID?: string, draftTitle = document?.node.title ?? "", draftBody = document?.markdown.replace(/^# [^\n]*\n+/, "") ?? props.selection?.text ?? "") {
    const initialTitle = document?.node.title ?? ""
    const initialBody = document?.markdown.replace(/^# [^\n]*\n+/, "") ?? props.selection?.text ?? ""
    const title = (value = draftTitle) => dialog.replace(() => (
      <DialogPrompt
        guardDismiss
        title={document ? "Edit memory title" : "New memory title"}
        value={value}
        onCancel={(current) => confirmDiscard(current !== initialTitle || draftBody !== initialBody, () => title(current), show)}
        onConfirm={(current) => body(current, draftBody)}
      />
    ))
    const body = (currentTitle: string, value: string) => dialog.replace(() => (
      <DialogPrompt
        guardDismiss
        title="Memory Markdown"
        value={value}
        onCancel={(markdown) => confirmDiscard(currentTitle !== initialTitle || markdown !== initialBody, () => body(currentTitle, markdown), show)}
        busy={saving()}
        onConfirm={(markdown) => void saveDraft(() => api().save({ location, id: document?.node.id, revision: document?.revision, title: currentTitle, markdown, sessionID: document ? undefined : sessionID ?? props.selection?.sessionID }))}
      />
    ))
    title()
  }

  async function open(id: string, graph: Graph) {
    const document = await api().read({ id, location })
    setSelected(id)
    const node = document.node
    const neighbours = new Set(graph.edges.flatMap(({ from, to }) => (from === id ? [to] : to === id ? [from] : [])))
    neighbours.delete(id)
    const linked = [...new Map(graph.nodes.filter((item) => neighbours.has(item.id)).map((item) => [item.id, item])).values()]
    const actions = [
      { value: "back", title: "Back to project knowledge" },
      { value: "copy", title: "Copy Markdown" },
      ...(node.kind === "instructions" ? [] : [{ value: "attach", title: "Attach Markdown to the draft" }]),
      ...(node.kind === "instructions" ? [{ value: "instructions-edit", title: "Edit AGENTS.md" }] : []),
      ...(node.sessionID ? [{ value: "open", title: "Open session" }] : []),
      ...(node.kind === "memory"
        ? [
            { value: "edit", title: "Edit memory" },
            { value: "delete", title: "Delete memory" },
          ]
        : []),
      ...linked.map((item) => ({ value: `linked:${item.id}`, title: item.title, description: item.kind, category: "Linked documents" })),
    ]
    dialog.replace(() => (
      <DialogLayout header={<DialogHeader title={node.title} />}>
        <scrollbox height={Math.max(2, Math.min(10, dimensions().height - 23))} marginBottom={1}>
          <For each={document.markdown.split("\n")}>
            {(line) => (
              <text fg={theme.text.base} wrapMode="word">
                {line || " "}
              </text>
            )}
          </For>
        </scrollbox>
        <DialogSelect
          title="Actions and linked documents"
          description={linked.length ? `Linked documents (${linked.length})` : "No linked documents"}
          options={actions}
          onCancel={show}
          onSelect={async ({ value }) => {
            try {
              if (value === "back") return show()
              if (value === "copy") {
                await clipboard.write(document.markdown)
                toast.show({ message: "Markdown copied to clipboard!", variant: "success" })
                return
              }
              if (value === "instructions-edit") return createInstructions(document)
              if (value === "edit") return edit(document)
              if (value === "delete")
                return dialog.replace(() => (
                  <DialogSelect
                    title={`Delete ${node.title}?`}
                    options={[
                      { value: false, title: "Keep memory" },
                      { value: true, title: "Delete memory" },
                    ]}
                    onCancel={show}
                    onSelect={async (choice) => {
                      try {
                        if (choice.value) await api().remove({ location, id })
                        show()
                      } catch (error) {
                        toast.error(error)
                      }
                    }}
                  />
                ))
              if (value === "open" && node.sessionID) {
                dialog.clear()
                return props.openSession(node.sessionID)
              }
              if (value === "attach") {
                const prompt = props.prompt()
                if (!prompt) throw new Error("Open a session draft to attach Markdown.")
                const snapshot = await api().snapshot({ id, location })
                if (props.prompt() !== prompt) return
                prompt.attachMarkdown({ filename: snapshot.name, uri: snapshot.uri })
                dialog.clear()
                prompt.focus()
                return
              }
              if (value.startsWith("linked:")) await open(value.slice("linked:".length), graph)
            } catch (error) {
              toast.error(error)
            }
          }}
        />
      </DialogLayout>
    ))
  }

  if (props.selection) {
    const selection = props.selection
    const selectionForm = (value = "") => dialog.replace(() => (
      <DialogPrompt
        guardDismiss
        title="Save selected text as a memory"
        placeholder="Memory title"
        value={value}
        onCancel={(title) => confirmDiscard(title !== "", () => selectionForm(title), show)}
        busy={saving()}
        onConfirm={(title) => void saveDraft(() => api().save({ location, title, markdown: selection.text, sessionID: selection.sessionID }))}
      />
    ))
    onMount(() => selectionForm())
    return <></>
  }
  return list()
}
