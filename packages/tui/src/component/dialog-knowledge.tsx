import { createResource, createSignal, For, Show } from "solid-js"
import type { OpenCodeClient } from "@opencode/client"
import { useClient } from "../context/client"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import type { PromptRef } from "./prompt"

type API = OpenCodeClient["server.knowledge"]
type Graph = Awaited<ReturnType<API["graph"]>>
type Document = Awaited<ReturnType<API["read"]>>

export function DialogKnowledge(props: {
  prompt: () => PromptRef | undefined
  selection?: { text: string; sessionID: string }
  openSession: (id: string) => void
}) {
  const client = useClient()
  const location = useLocation().ref
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme()
  const api = () => client.api["server.knowledge"]

  const show = () => dialog.replace(list)
  function list() {
    const [graph, { refetch }] = createResource(() => api().graph({ location }))
    const [busy, setBusy] = createSignal(false)
    const options = () => [
      { value: "new", title: props.selection ? "Save selected text as a memory" : "New memory" },
      ...(graph()?.nodes.filter((node) => node.kind === "instructions").length
        ? []
        : [{ value: "instructions", title: "Open project instructions" }]),
      ...(graph()?.nodes.map((node) => ({
        value: node.id,
        title: node.title,
        description: node.external ? `${node.kind} · ${node.project}` : node.kind,
      })) ?? []),
    ]
    return (
      <DialogSelect
        title="Project knowledge"
        placeholder="Search sessions and memories"
        description={
          graph.error
            ? "Could not load project knowledge. A qcode server with vault support is required."
            : graph.loading
              ? "Loading project knowledge…"
              : undefined
        }
        options={graph.error ? [] : options()}
        locked={busy()}
        onSelect={async ({ value }) => {
          setBusy(true)
          try {
            if (value === "new") return edit()
            if (value === "instructions" && !graph()?.nodes.some((node) => node.id === value))
              return createInstructions()
            const current = graph()
            if (current) await open(value, current)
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

  function createInstructions(document?: Document) {
    dialog.replace(() => (
      <DialogPrompt
        title={document ? "Edit AGENTS.md" : "Create AGENTS.md"}
        placeholder="Project instructions"
        value={document?.markdown}
        onCancel={show}
        onConfirm={async (markdown) => {
          try {
            await api().instructions({ location, revision: document?.revision, markdown: markdown.trim() + "\n" })
            show()
          } catch (error) {
            toast.error(error)
          }
        }}
      />
    ))
  }

  function edit(document?: Document) {
    dialog.replace(() => (
      <DialogPrompt
        title={document ? "Edit memory title" : "New memory title"}
        value={document?.node.title}
        onCancel={show}
        onConfirm={(title) =>
          dialog.replace(() => (
            <DialogPrompt
              title="Memory Markdown"
              value={document ? document.markdown.replace(/^# [^\n]*\n+/, "") : props.selection?.text}
              onCancel={show}
              onConfirm={async (markdown) => {
                try {
                  await api().save({
                    location,
                    id: document?.node.id,
                    revision: document?.revision,
                    title,
                    markdown,
                    sessionID: document ? undefined : props.selection?.sessionID,
                  })
                  show()
                } catch (error) {
                  toast.error(error)
                }
              }}
            />
          ))
        }
      />
    ))
  }

  async function open(id: string, graph: Graph) {
    const document = await api().read({ id, location })
    const node = document.node
    const neighbours = new Set(graph.edges.flatMap(({ from, to }) => (from === id ? [to] : to === id ? [from] : [])))
    const actions = [
      { value: "back", title: "Back to project knowledge" },
      ...(node.kind === "instructions" ? [] : [{ value: "attach", title: "Attach Markdown to the draft" }]),
      ...(node.kind === "instructions" ? [{ value: "instructions-edit", title: "Edit AGENTS.md" }] : []),
      ...(node.sessionID ? [{ value: "open", title: "Open session" }] : []),
      ...(node.kind === "memory"
        ? [
            { value: "edit", title: "Edit memory" },
            { value: "delete", title: "Delete memory" },
          ]
        : []),
      ...graph.nodes
        .filter((item) => neighbours.has(item.id))
        .map((item) => ({ value: item.id, title: item.title, description: item.kind })),
    ]
    dialog.replace(() => (
      <DialogLayout header={<DialogHeader title={node.title} />}>
        <scrollbox height={10} marginBottom={1}>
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
          options={actions}
          onCancel={show}
          onSelect={async ({ value }) => {
            try {
              if (value === "back") return show()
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
              await open(value, graph)
            } catch (error) {
              toast.error(error)
            }
          }}
        />
      </DialogLayout>
    ))
  }

  if (props.selection) {
    return (
      <Show when={props.selection}>
        <DialogPrompt
          title="Save selected text as a memory"
          placeholder="Memory title"
          onCancel={show}
          onConfirm={async (title) => {
            try {
              await api().save({
                location,
                title,
                markdown: props.selection!.text,
                sessionID: props.selection!.sessionID,
              })
              show()
            } catch (error) {
              toast.error(error)
            }
          }}
        />
      </Show>
    )
  }
  return list()
}
