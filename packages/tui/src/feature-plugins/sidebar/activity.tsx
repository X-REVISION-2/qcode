import { createSessionActivity } from "@opencode/client/solid"
import { webSource } from "@opencode/client/promise"
import { Plugin } from "@opencode/plugin/tui"
import { createMemo, For, Show, type JSX } from "solid-js"
import { Spinner } from "../../component/spinner"
import { Link } from "../../ui/link"

const sourceIcons = {
  terminal: "›",
  folder: "▤",
  globe: "◎",
  code: "◇",
}

export function SidebarActivity(props: { context: Plugin.Context; sessionID: string }) {
  const context = props.context
  const theme = context.theme
  const data = context.data.session
  const isChild = () => !!data.get(props.sessionID)?.parentID
  const { models, children, sources } = createSessionActivity(
    data,
    () => props.sessionID,
    isChild,
    () => {
      const current = isChild() ? undefined : context.ui.model.current()
      return current ? { id: current.modelID, providerID: current.providerID, variant: current.variant } : undefined
    },
  )

  function Section(section: { title: string; count: number; empty: string; children: JSX.Element }) {
    return (
      <box gap={1} minWidth={0}>
        <box flexDirection="row" justifyContent="space-between">
          <text fg={theme.text.base}>
            <b>{section.title}</b>
          </text>
          <text fg={theme.text.muted}>{section.count}</text>
        </box>
        <Show when={section.count} fallback={<text fg={theme.text.muted}>{section.empty}</text>}>
          <box>{section.children}</box>
        </Show>
      </box>
    )
  }

  return (
    <box gap={1} minWidth={0}>
      <Section title="Models" count={models().length} empty="—">
        <For each={models()}>
          {(model) => (
            <box flexDirection="row" gap={1} minWidth={0}>
              <text fg={theme.text.muted} flexShrink={0}>
                ▣
              </text>
              <box flexGrow={1} flexShrink={1} minWidth={0}>
                <text fg={theme.text.base} wrapMode="word">
                  {model.id}
                </text>
                <text fg={theme.text.muted} wrapMode="word">
                  {model.providerID}
                  {model.variant ? ` · ${model.variant}` : ""}
                </text>
              </box>
            </box>
          )}
        </For>
      </Section>
      <Section title="Subagents" count={children().length} empty="—">
        <For each={children()}>
          {(child) => {
            const status = createMemo(() => {
              if (data.permission.list(child.id)?.length || data.form.list(child.id)?.length) return "question"
              if (data.status(child.id) === "running") return "running"
              return child.outcome
            })
            const label = () => {
              switch (status()) {
                case "question":
                  return "Waiting for input"
                case "running":
                  return "Working"
                case "succeeded":
                  return "Done"
                case "failed":
                  return "Failed"
                case "interrupted":
                  return "Interrupted"
                default:
                  return "Idle"
              }
            }
            const mark = () =>
              status() === "question" ? "?" : status() === "succeeded" ? "✓" : status() === "failed" ? "×" : "·"
            const color = () => {
              switch (status()) {
                case "question":
                  return theme.text.feedback.warning.base
                case "running":
                  return theme.text.feedback.info.base
                case "succeeded":
                  return theme.text.feedback.success.base
                case "failed":
                  return theme.text.feedback.error.base
                default:
                  return theme.text.muted
              }
            }
            return (
              <box
                flexDirection="row"
                gap={1}
                minWidth={0}
                onMouseUp={() => context.ui.router.navigate({ type: "session", sessionID: child.id })}
              >
                <box width={1} flexShrink={0}>
                  <Show when={status() === "running"} fallback={<text fg={color()}>{mark()}</text>}>
                    <Spinner color={color()} />
                  </Show>
                </box>
                <box flexGrow={1} minWidth={0} flexShrink={1}>
                  <text fg={theme.text.base} wrapMode="word">
                    {child.title || child.agent || child.id}
                  </text>
                  <text fg={color()} wrapMode="word">
                    {child.agent ? `${child.agent} · ` : ""}
                    {label()}
                  </text>
                </box>
              </box>
            )
          }}
        </For>
      </Section>
      <Section title="Sources" count={sources().length} empty="No sources yet">
        <For each={sources()}>
          {(source) => {
            const url = () => (source.icon === "globe" && source.detail ? webSource(source.detail)?.url : undefined)
            return (
              <box flexDirection="row" gap={1} minWidth={0}>
                <text fg={theme.text.muted} flexShrink={0}>
                  {sourceIcons[source.icon]}
                </text>
                <box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Show
                    when={url()}
                    fallback={
                      <text fg={theme.text.base} wrapMode="word">
                        {source.label}
                      </text>
                    }
                  >
                    {(href) => (
                      <Link href={href()} fg={theme.text.base} wrapMode="word">
                        {source.label}
                      </Link>
                    )}
                  </Show>
                  <Show when={source.detail}>
                    <text fg={theme.text.muted} wrapMode="word">
                      {source.detail}
                    </text>
                  </Show>
                </box>
              </box>
            )
          }}
        </For>
      </Section>
    </box>
  )
}

export default Plugin.define({
  id: "opencode.sidebar.activity",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarActivity context={context} sessionID={props.sessionID} />,
    })
  },
})
