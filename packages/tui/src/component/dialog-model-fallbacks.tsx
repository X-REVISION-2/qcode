import type { ConfigEntry } from "@opencode/client"
import { createMemo, createSignal } from "solid-js"
import { useClient } from "../context/client"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"

export function readFallbackOrder(entries: readonly ConfigEntry[]) {
  const entry = entries.findLast(
    (item) => item.type === "document" && item.info.experimental?.model_fallbacks !== undefined,
  )
  return entry?.type === "document" ? (entry.info.experimental?.model_fallbacks ?? []) : []
}

export function DialogModelFallbacks(props: { order: readonly string[] }) {
  const client = useClient()
  const data = useData()
  const location = useLocation()
  const dialog = useDialog()
  const toast = useToast()
  const initial = [...new Set(props.order)]
  const [order, setOrder] = createSignal(initial)
  const [busy, setBusy] = createSignal(false)
  const catalog = createMemo(
    () =>
      new Map(
        (data.location.model.list(location.ref) ?? []).map((model) => [`${model.providerID}/${model.id}`, model.name]),
      ),
  )
  const changed = () => order().length !== initial.length || order().some((ref, index) => ref !== initial[index])
  const options = createMemo(() => {
    const enabled = new Set(order())
    return [
      ...order().map((ref, index) => ({
        title: `${index + 1}. ${catalog().get(ref) ?? ref}`,
        value: ref,
        description: catalog().has(ref) ? ref : "Currently unavailable",
        category: "Enabled",
      })),
      ...Array.from(catalog())
        .filter(([ref]) => !enabled.has(ref))
        .sort(([, left], [, right]) => left.localeCompare(right))
        .map(([ref, title]) => ({ title, value: ref, description: ref, category: "Available" })),
    ]
  })

  function move(ref: string, delta: number) {
    const index = order().indexOf(ref)
    const target = index + delta
    if (index === -1 || target < 0 || target >= order().length) return
    const next = [...order()]
    next[index] = next[target]
    next[target] = ref
    setOrder(next)
  }

  async function save() {
    if (busy() || !changed()) return
    setBusy(true)
    try {
      const refs = order()
      await client.api.experimental.config.update({ experimental: { model_fallbacks: refs } })
      const saved = readFallbackOrder(await client.api.config.get())
      if (saved.length !== refs.length || saved.some((ref, index) => ref !== refs[index])) {
        throw new Error("Could not verify the fallback order. Your edits are still open.")
      }
      dialog.clear()
      toast.show({ message: "Model fallback order saved", variant: "info" })
    } catch (error) {
      toast.error(error)
      setBusy(false)
    }
  }

  return (
    <DialogSelect
      title="Model fallback order"
      description="Enabled models are tried from top to bottom."
      footerHints={[{ title: "Toggle fallback", label: "Enter", group: "primary" }]}
      placeholder="Search models"
      options={options()}
      preserveSelection
      locked={busy()}
      onSelect={({ value }) => {
        setOrder((refs) => (refs.includes(value) ? refs.filter((ref) => ref !== value) : [...refs, value]))
      }}
      actions={[
        {
          command: "model.fallback.move-up",
          title: "Move up",
          bind: "ctrl+up",
          disabled: (option) => !option || order().indexOf(option.value) <= 0,
          onTrigger: ({ value }) => move(value, -1),
        },
        {
          command: "model.fallback.move-down",
          title: "Move down",
          bind: "ctrl+down",
          disabled: (option) => {
            const index = option ? order().indexOf(option.value) : -1
            return index < 0 || index === order().length - 1
          },
          onTrigger: ({ value }) => move(value, 1),
        },
        {
          command: "model.fallback.save",
          title: "Save",
          bind: "ctrl+s",
          selection: "none",
          disabled: !changed(),
          onTrigger: () => void save(),
        },
      ]}
    />
  )
}
