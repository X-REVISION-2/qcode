import { createEffect, createSignal, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { useTheme } from "../context/theme"
import { DIALOG_LIST_INSET } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { downloadMLXModel, listMLXModels } from "./mlx-library"

export function createMLXDownloads() {
  const toast = useToast()
  const [states, setState] = createStore<Record<string, "Downloading" | "Downloaded" | "Failed" | undefined>>({})
  const active = new Map<string, AbortController>()

  onCleanup(() => active.forEach((controller) => controller.abort()))

  return {
    states,
    cancel(id: string) {
      active.get(id)?.abort()
    },
    async start(id: string) {
      if (active.has(id) || states[id] === "Downloaded") return
      if (active.size > 0) {
        toast.show({ variant: "info", message: "Finish or cancel the current MLX download first." })
        return
      }
      const controller = new AbortController()
      active.set(id, controller)
      setState(id, "Downloading")
      try {
        await downloadMLXModel(id, controller.signal)
        setState(id, "Downloaded")
        toast.show({ variant: "success", message: `Saved ${id} to the local Hugging Face cache.` })
      } catch (error) {
        setState(id, controller.signal.aborted ? undefined : "Failed")
        if (!controller.signal.aborted) {
          toast.show({ variant: "error", message: error instanceof Error ? error.message : "Download failed." })
        }
      } finally {
        active.delete(id)
      }
    },
  }
}

export function DialogMLXLibrary(props: { downloads: ReturnType<typeof createMLXDownloads> }) {
  const theme = useTheme().surface("dialog")
  const [models, setModels] = createSignal<string[]>([])
  const [query, setQuery] = createSignal("")
  const [retry, setRetry] = createSignal(0)
  const [status, setStatus] = createSignal("Loading Hugging Face models…")

  createEffect(() => {
    const term = query()
    const delay = term ? 250 : 0
    retry()
    const controller = new AbortController()
    setModels([])
    setStatus(term ? "Searching Hugging Face…" : "Loading Hugging Face models…")

    const timer = setTimeout(() => {
      listMLXModels(term, AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]))
        .then((ids) => {
          if (controller.signal.aborted) return
          setModels(ids)
          setStatus("No matching mlx-community models.")
        })
        .catch(() => {
          if (!controller.signal.aborted) setStatus("Hugging Face is unavailable. Press Ctrl+R to retry.")
        })
    }, delay)
    onCleanup(() => {
      clearTimeout(timer)
      controller.abort()
    })
  })

  const empty = () => (
    <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
      <text fg={theme.text.muted} wrapMode="word">
        {status()}
      </text>
    </box>
  )

  return (
    <DialogSelect
      title="MLX model library"
      description="Hugging Face · mlx-community"
      placeholder="Search mlx-community models"
      flat
      skipFilter
      renderFilter
      emptyView={empty()}
      noMatchView={empty()}
      onFilter={(value) => setQuery(value.trim())}
      options={models().map((id) => ({
        value: id,
        title: id.slice("mlx-community/".length),
        footer: props.downloads.states[id],
        searchFooter: props.downloads.states[id],
        truncateTitle: true,
      }))}
      onSelect={(option) => void props.downloads.start(option.value)}
      footerHints={[{ title: "Download", label: "enter", group: "primary" }]}
      actions={[
        {
          command: "mlx-library.cancel",
          title: "Cancel",
          bind: "ctrl+x",
          disabled: (option) => !option || props.downloads.states[option.value] !== "Downloading",
          onTrigger: (option) => props.downloads.cancel(option.value),
        },
        {
          command: "mlx-library.refresh",
          title: "Retry",
          bind: "ctrl+r",
          selection: "none",
          onTrigger: () => setRetry((value) => value + 1),
        },
      ]}
    />
  )
}
