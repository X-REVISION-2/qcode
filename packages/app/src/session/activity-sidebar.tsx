import { For, Show } from "solid-js"
import { createSessionActivity } from "@opencode/client/solid"
import { Icon } from "@opencode/ui/icon"
import { ActivityRing } from "@opencode/ui/activity-ring"
import { useLanguage } from "@/runtime/i18n/language"
import { useLocal } from "@/providers/models/selection"
import { sessionHref, requireServerKey } from "@/shell/routes/session"
import { A } from "@solidjs/router"
import type { SessionModel } from "./model"

export function SessionActivitySidebar(props: { session: SessionModel }) {
  const language = useLanguage()
  const local = useLocal()
  const data = props.session.shared.data
  const { sources, children, models } = createSessionActivity(
    data.session,
    props.session.identity.sessionID,
    props.session.data.isChild,
    () => {
      const current = props.session.data.isChild() ? undefined : local.model.current()
      return current
        ? { id: current.id, providerID: current.provider.id, variant: local.model.variant.current() }
        : undefined
    },
  )

  return (
    <aside
      data-slot="session-activity-sidebar"
      data-scrollable
      class="flex w-[224px] shrink-0 min-h-0 flex-col gap-4 overflow-y-auto rounded-[10px] bg-v2-background-bg-base px-3 py-4 text-[13px] leading-4 shadow-[var(--v2-elevation-raised)]"
    >
      <section class="flex flex-col gap-2">
        <h2 class="flex items-center justify-between font-medium text-v2-text-text-base">
          {language.t("settings.models.title")}
          <span class="text-[11px] tabular-nums text-v2-text-text-faint">{models().length}</span>
        </h2>
        <Show when={models().length} fallback={<span class="text-v2-text-text-faint">—</span>}>
          <For each={models()}>
            {(model) => (
              <div class="flex min-w-0 items-start gap-2" title={model.id}>
                <Icon name="server" class="shrink-0 text-v2-icon-icon-muted" />
                <div class="min-w-0">
                  <div class="break-all text-v2-text-text-base">{model.id}</div>
                  <div class="break-all text-[11px] text-v2-text-text-faint">
                    {model.providerID}
                    {model.variant ? ` · ${model.variant}` : ""}
                  </div>
                </div>
              </div>
            )}
          </For>
        </Show>
      </section>
      <section class="flex flex-col gap-2 border-t border-v2-border-border-muted pt-3">
        <h2 class="flex items-center justify-between font-medium text-v2-text-text-base">
          {language.t("session.activity.section.subagents")}
          <span class="text-[11px] tabular-nums text-v2-text-text-faint">{children().length}</span>
        </h2>
        <Show when={children().length} fallback={<span class="text-v2-text-text-faint">—</span>}>
          <For each={children()}>
            {(child) => {
              const status = () => (data.session.status(child.id) === "running" ? "running" : child.outcome)
              return (
                <A
                  href={sessionHref(requireServerKey(props.session.identity.params.serverKey), child.id)}
                  class="flex min-w-0 items-start gap-2 rounded-[6px] py-1 hover:bg-v2-overlay-simple-overlay-hover"
                >
                  <Show
                    when={status() === "running"}
                    fallback={
                      <Icon
                        name={status() === "succeeded" ? "check" : status() === "failed" ? "close" : "code"}
                        class="shrink-0"
                        classList={{
                          "text-v2-state-fg-success": status() === "succeeded",
                          "text-v2-state-fg-danger": status() === "failed",
                        }}
                      />
                    }
                  >
                    <ActivityRing class="shrink-0 text-v2-state-fg-info" />
                  </Show>
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-v2-text-text-base" title={child.title}>
                      {child.title || child.agent || child.id}
                    </div>
                    <div class="truncate text-[11px] text-v2-text-text-faint">
                      {child.agent}
                      <Show when={status()}>{(value) => <> · {language.t(`session.child.status.${value()}`)}</>}</Show>
                    </div>
                  </div>
                </A>
              )
            }}
          </For>
        </Show>
      </section>
      <section class="flex flex-col gap-2 border-t border-v2-border-border-muted pt-3">
        <h2 class="flex items-center justify-between font-medium text-v2-text-text-base">
          {language.t("ui.sources.title")}
          <span class="text-[11px] tabular-nums text-v2-text-text-faint">{sources().length}</span>
        </h2>
        <Show
          when={sources().length}
          fallback={<span class="text-v2-text-text-faint">{language.t("ui.sources.none")}</span>}
        >
          <For each={sources()}>
            {(source) => {
              const url = () =>
                source.icon === "globe" &&
                source.detail &&
                /^https?:\/\//i.test(source.detail) &&
                URL.canParse(source.detail)
                  ? source.detail
                  : undefined
              return (
                <div class="flex min-w-0 items-start gap-2" title={source.detail ?? source.label}>
                  <Icon name={source.icon} class="shrink-0 text-v2-icon-icon-muted" />
                  <div class="min-w-0 flex-1">
                    <Show when={url()} fallback={<div class="truncate text-v2-text-text-base">{source.label}</div>}>
                      {(href) => (
                        <a
                          class="block truncate text-v2-text-text-base hover:underline"
                          href={href()}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {source.label}
                        </a>
                      )}
                    </Show>
                    <Show when={source.detail}>
                      <div class="truncate font-mono text-[11px] text-v2-text-text-faint">{source.detail}</div>
                    </Show>
                  </div>
                </div>
              )
            }}
          </For>
        </Show>
      </section>
    </aside>
  )
}
