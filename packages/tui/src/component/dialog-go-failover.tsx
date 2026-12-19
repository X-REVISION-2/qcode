import { createResource, createSignal } from "solid-js"
import { useClient } from "../context/client"
import { useLocation } from "../context/location"
import { useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"

export function DialogGoFailover() {
  const client = useClient()
  const location = useLocation()
  const dialog = useDialog()
  const toast = useToast()
  const [busy, setBusy] = createSignal(false)
  const [settings] = createResource(async () => {
    const options = { signal: AbortSignal.timeout(15_000) }
    const [entries, integrations] = await Promise.all([
      client.api.config.get(undefined, options),
      client.api.integration.list({ location: location.ref }, options),
    ])
    const entry = entries.findLast(
      (item) => item.type === "document" && item.info.experimental?.go_failover !== undefined,
    )
    const backup = entry?.type === "document" ? entry.info.experimental?.go_failover : undefined
    const connections = integrations.data.find((item) => item.id === "opencode-go")?.connections ?? []
    return {
      backup,
      keys: connections.flatMap((item, index) =>
        item.type === "credential" && item.method === "key" && (index !== 0 || item.id === backup)
          ? [{ id: item.id, label: item.label, active: index === 0 }]
          : [],
      ),
    }
  })

  return (
    <DialogSelect
      title="OpenCode Go failover"
      description={
        settings.error
          ? "Could not load saved Go keys. Reopen this command to retry."
          : settings.loading
            ? "Loading saved Go keys…"
            : "Try a backup key with the same model after a Go quota limit. Add keys with /connect."
      }
      options={
        settings.loading || settings.error
          ? []
          : [
              { value: "", title: "Off", description: !settings.latest?.backup ? "Current" : undefined },
              ...(settings.latest?.keys ?? []).map((key) => ({
                value: key.id,
                title: key.label,
                description: key.active
                  ? "Active key"
                  : key.id === settings.latest?.backup
                    ? "Current backup"
                    : undefined,
              })),
            ]
      }
      locked={busy()}
      onSelect={async ({ value }) => {
        if (busy()) return
        setBusy(true)
        try {
          await client.api.experimental.config.update(
            { experimental: { go_failover: value || null } },
            { signal: AbortSignal.timeout(15_000) },
          )
          dialog.clear()
          toast.show({ message: value ? "OpenCode Go backup saved" : "OpenCode Go failover disabled", variant: "info" })
        } catch (error) {
          toast.error(error)
          setBusy(false)
        }
      }}
    />
  )
}
