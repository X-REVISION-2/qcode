import type { ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { For } from "solid-js"
import { Keymap } from "../context/keymap"
import { useLocal } from "../context/local"
import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"

const modelTypes = [
  process.platform === "darwin"
    ? {
        title: "Local MLX",
        detail:
          "Start a model in Exo and select it in /models. For other MLX runtimes, use /mlx to download weights, then configure your runtime as a provider.",
      }
    : {
        title: "Local Ollama",
        detail:
          "Install Ollama separately, start it, and pull a model with ollama pull <model>. qcode discovers models at 127.0.0.1:11434. Choose a tool-capable model in /ollama.",
      },
  {
    title: "Connected cloud providers",
    detail:
      "OpenAI and Anthropic run models remotely. Use /connect for sign-in and API key options. Usage depends on your provider and plan.",
  },
  {
    title: "Hosted models",
    detail:
      "Big Pickle and other OpenCode-hosted models run remotely and may have usage limits. Choose a model with /models.",
  },
]

export function DialogModelHelp() {
  const dialog = useDialog()
  const dimensions = useTerminalDimensions()
  const local = useLocal()
  const theme = useTheme().surface("dialog")
  let scroll: ScrollBoxRenderable | undefined
  const close = () => dialog.clear()
  const height = () => Math.max(1, Math.floor(dimensions().height * 0.75) - 6)

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "return", title: "Close model help", group: "Dialog", run: close },
      { bind: "escape", title: "Close model help", group: "Dialog", run: close },
      { bind: "up", title: "Scroll model help up", group: "Dialog", run: () => scroll?.scrollBy(-1) },
      { bind: "down", title: "Scroll model help down", group: "Dialog", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: "Previous model help page", group: "Dialog", run: () => scroll?.scrollBy(-height()) },
      { bind: "pagedown", title: "Next model help page", group: "Dialog", run: () => scroll?.scrollBy(height()) },
    ],
  }))

  return (
    <DialogLayout
      header={<DialogHeader title="Model help" onClose={close} />}
      footer={{ actions: { primary: [{ title: "close", key: "enter", onTrigger: close }] } }}
    >
      <scrollbox ref={(value) => (scroll = value)} maxHeight={height()}>
        <box gap={1}>
          <text fg={theme.text.muted} wrapMode="word">
            {local.model.current()
              ? `Current: ${local.model.parsed().model} · ${local.model.parsed().provider}`
              : "No model selected. Open /models to choose one."}
          </text>
          <For each={modelTypes}>
            {(entry) => (
              <box>
                <text fg={theme.text.base}>{entry.title}</text>
                <text fg={theme.text.muted} wrapMode="word">
                  {entry.detail}
                </text>
              </box>
            )}
          </For>
        </box>
      </scrollbox>
    </DialogLayout>
  )
}
