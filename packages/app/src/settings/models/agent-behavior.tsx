import { agentBehaviors, createAgentBehavior, type AgentBehavior } from "@opencode/client/solid"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { createSignal, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { transitionFallbackSave, type FallbackSaveEvent, type FallbackSaveState } from "./fallbacks-machine"

export function AgentBehaviorSetting() {
  const language = useLanguage()
  const server = useServerSDK()
  const behavior = createAgentBehavior(() => server.api)
  const [state, setState] = createSignal<FallbackSaveState>({ status: "idle" })
  const dispatch = (event: FallbackSaveEvent) => setState((current) => transitionFallbackSave(current, event))
  onCleanup(server.event.on("config.updated", behavior.refresh))
  onCleanup(() => dispatch({ type: "disposed" }))

  async function save(value: AgentBehavior) {
    if (!behavior.current() || value === behavior.current() || state().status === "saving") return
    dispatch({ type: "submit" })
    const saved = await behavior.save(value).catch(() => false)

    if (saved) return dispatch({ type: "saved" })
    dispatch({ type: "failed", message: language.t("settings.models.behavior.error") })
  }

  return (
    <SettingsList>
      <SettingsRow
        title={language.t("settings.models.behavior.title")}
        description={language.t("settings.models.behavior.description")}
      >
        <Select
          aria-label={language.t("settings.models.behavior.title")}
          options={[...agentBehaviors]}
          current={behavior.current()}
          placeholder={behavior.error() ? undefined : language.t("common.loading")}
          value={(value) => value}
          label={(value) => language.t(`settings.models.behavior.${value}`)}
          placement="bottom-end"
          disabled={!behavior.current() || state().status === "saving"}
          onSelect={(value) => value && void save(value)}
        />
      </SettingsRow>
      <Show when={behavior.error() || state().status === "error"}>
        <p class="px-3 py-2 text-11-regular" role="alert">
          {language.t("settings.models.behavior.error")}
          <Show when={behavior.error()}>
            <Button type="button" onClick={behavior.refresh}>
              {language.t("common.retry")}
            </Button>
          </Show>
        </p>
      </Show>
    </SettingsList>
  )
}
