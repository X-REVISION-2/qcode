import { Select } from "@opencode/ui/select"
import { createMemo, createResource, createSignal, onCleanup, Show } from "solid-js"
import { useServerSDK } from "@/runtime/server/client"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { transitionFallbackSave, type FallbackSaveEvent, type FallbackSaveState } from "./fallbacks-machine"

export function GoFailover() {
  const server = useServerSDK()
  const lifetime = new AbortController()
  const requestOptions = () => ({ signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)]) })
  const [state, setState] = createSignal<FallbackSaveState>({ status: "idle" })
  const dispatch = (event: FallbackSaveEvent) => setState((current) => transitionFallbackSave(current, event))
  const [settings, { mutate, refetch }] = createResource(async () => {
    const options = requestOptions()
    const [entries, integrations] = await Promise.all([
      server.api.config.get(undefined, options),
      server.api.integration.list(undefined, options),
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

  onCleanup(server.event.on("config.updated", () => void refetch()))
  onCleanup(server.event.on("integration.updated", () => void refetch()))
  onCleanup(() => {
    dispatch({ type: "disposed" })
    lifetime.abort()
  })

  const saved = () => (settings.error || settings.loading ? undefined : settings.latest)
  const options = createMemo(() => {
    const current = saved()
    const keys =
      current?.keys.map((key) => ({
        value: String(key.id),
        label: key.active ? `${key.label} (active)` : key.label,
      })) ?? []
    return [
      { value: "", label: "Off" },
      ...keys,
      ...(current?.backup && !keys.some((key) => key.value === current.backup)
        ? [{ value: current.backup, label: "Saved key unavailable" }]
        : []),
    ]
  })
  const saveError = () => {
    const current = state()
    return current.status === "error" ? current.message : undefined
  }

  async function save(value: string) {
    const current = saved()
    if (!current || state().status === "saving" || value === (current.backup ?? "")) return
    dispatch({ type: "submit" })
    try {
      await server.api.experimental.config.update({ experimental: { go_failover: value || null } }, requestOptions())
      if (dispatch({ type: "saved" }).status !== "idle") return
      mutate({ ...current, backup: value || null })
    } catch {
      dispatch({ type: "failed", message: "Could not save the Go backup. Try again." })
    }
  }

  return (
    <SettingsList>
      <SettingsRow
        title="OpenCode Go failover"
        description="Try a backup key with the same model after a Go quota limit. Add Go keys in Providers."
      >
        <Select
          aria-label="OpenCode Go backup key"
          options={options()}
          current={options().find((option) => option.value === (saved()?.backup ?? ""))}
          value={(option) => option.value}
          label={(option) => option.label}
          placement="bottom-end"
          disabled={!saved() || state().status === "saving"}
          onSelect={(option) => option && void save(option.value)}
        />
      </SettingsRow>
      <Show when={settings.error || saveError()}>
        <p class="px-3 py-2 text-11-regular" role="alert">
          {saveError() ?? "Could not load saved Go keys. Reopen settings to retry."}
        </p>
      </Show>
    </SettingsList>
  )
}
