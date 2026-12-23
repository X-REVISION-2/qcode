import type { ModelInfo } from "@opencode/client"
import type { ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { For, Show } from "solid-js"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { modelPreferenceKey } from "../model-preference"
import { DialogHeader, DialogLayout } from "../ui/dialog"

export function prioritizeFavorites<T extends { value: { providerID: string; modelID: string } }>(
  options: T[],
  favorites: Set<string>,
) {
  return options.toSorted(
    (a, b) => Number(favorites.has(modelPreferenceKey(b.value))) - Number(favorites.has(modelPreferenceKey(a.value))),
  )
}

// The server owns model order (`Model.available()`: preferred free models first when signed out, newest first
// otherwise). This only applies the picker's grouping and keeps the server's order for everything else.
export function sortModelOptions<
  T extends {
    providerID?: string
    providerName?: string
    free?: boolean
  },
>(options: T[], grouped = true) {
  return options.toSorted((a, b) => {
    const provider = grouped
      ? Number(b.providerID === "opencode-go") - Number(a.providerID === "opencode-go") ||
        Number(b.providerID === "opencode") - Number(a.providerID === "opencode")
      : 0
    if (provider !== 0) return provider

    const name = grouped ? (a.providerName ?? "").localeCompare(b.providerName ?? "") : 0
    if (name !== 0) return name

    return Number(b.free === true) - Number(a.free === true)
  })
}

export function isFreeModel(model: { cost: ReadonlyArray<{ input: number }> }) {
  return model.cost.length > 0 && model.cost.every((cost) => cost.input === 0)
}

/** The favorite marker. A styled span keeps its color on the highlighted row, where plain trailing text turns secondary. */
export function FavoriteMarker() {
  const theme = useTheme().surface("dialog")
  return <span style={{ fg: theme.text.formfield.selected }}>*</span>
}

/**
 * Price, input modalities, context window and reasoning support for the selected model, after what its usage limits
 * leave when `usage` says so.
 */
export function ModelDetail(props: {
  model: ModelInfo
  price?: boolean
  usage?: { readonly text: string; readonly danger?: boolean }
}) {
  const theme = useTheme().surface("dialog")
  const price = () => {
    if (isFreeModel(props.model)) return "Free"
    const cost = props.model.cost[0]
    if (!cost) return ""
    return `$${dollars(cost.input)}/$${dollars(cost.output)}`
  }
  const facts = () =>
    [
      props.model.capabilities.input.map(modality).join(", "),
      tokens(props.model.limit.context),
      ...(props.model.variants.length > 0 ? ["Reasoning"] : []),
    ].filter(Boolean)
  const list = (items: string[]) => (
    <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
      <For each={items}>
        {(fact, index) => (
          <>
            {index() > 0 && <span style={{ fg: theme.hue.neutral[400] }}> · </span>}
            {fact}
          </>
        )}
      </For>
    </text>
  )
  return (
    <Show
      when={props.usage}
      fallback={
        <box flexDirection="row" justifyContent={props.price === false ? "flex-start" : "space-between"} gap={2}>
          <Show when={props.price !== false}>
            <text fg={theme.text.muted} wrapMode="none">
              {price()}
            </text>
          </Show>
          {list(facts())}
        </box>
      }
    >
      {(usage) => (
        <box flexDirection="row" justifyContent="space-between" gap={2}>
          <text fg={usage().danger ? theme.text.feedback.error.base : theme.text.muted} wrapMode="none">
            {usage().text}
          </text>
          {list([...(price() && price() !== "Free" ? [`${price()} per 1M`] : [price()]), ...facts()].filter(Boolean))}
        </box>
      )}
    </Show>
  )
}

export function ModelCard(props: { model: ModelInfo; close: () => void }) {
  const model = props.model
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const height = () => Math.max(1, Math.floor(dimensions().height * 0.6) - 6)
  let scroll: ScrollBoxRenderable | undefined
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "escape,return", title: "Back to model picker", group: "Dialog", run: props.close },
      { bind: "up", title: "Scroll up", group: "Dialog", run: () => scroll?.scrollBy(-1) },
      { bind: "down", title: "Scroll down", group: "Dialog", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: "Previous page", group: "Dialog", run: () => scroll?.scrollBy(-height()) },
      { bind: "pagedown", title: "Next page", group: "Dialog", run: () => scroll?.scrollBy(height()) },
    ],
  }))
  const details = [
    ["Provider / model", `${model.providerID}/${model.id}`],
    ["Context window", `${model.limit.context.toLocaleString()} tokens`],
    ["Output limit", `${model.limit.output.toLocaleString()} tokens`],
    ["Input modalities", model.capabilities.input.join(", ") || "Unknown"],
    ["Output modalities", model.capabilities.output.join(", ") || "Unknown"],
    ["Tool calling", model.capabilities.tools ? "Supported" : "Unavailable"],
    ["Reasoning variants", model.variants.map((variant) => variant.id).join(", ") || "Default"],
    ["Availability", model.status],
    ...(model.time.released > 0 ? [["Release date", new Date(model.time.released).toLocaleDateString()]] : []),
    ...model.cost.map((cost) => [
      cost.tier ? `Pricing above ${tokens(cost.tier.size)} context tokens` : "Pricing per million tokens",
      `$${cost.input} input / $${cost.output} output · cache $${cost.cache.read} read / $${cost.cache.write} write`,
    ]),
  ]
  return (
    <DialogLayout
      header={<DialogHeader title={model.name} closeLabel="back · esc" onClose={props.close} />}
      footer={{ actions: { primary: [{ title: "Back to model picker", key: "enter", onTrigger: props.close }] } }}
    >
      <scrollbox ref={(value) => (scroll = value)} height={height()} marginBottom={1}>
        <For each={details}>
          {([label, value]) => (
            <box marginBottom={1}>
              <text fg={theme.text.base} wrapMode="word">
                {label}
              </text>
              <text fg={theme.text.muted} wrapMode="word">
                {value}
              </text>
            </box>
          )}
        </For>
      </scrollbox>
    </DialogLayout>
  )
}

function dollars(value: number) {
  return String(Number(value.toFixed(2)))
}

function modality(value: string) {
  if (value === "pdf") return "PDF"
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function tokens(value: number) {
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`
  return String(value)
}
