import { createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import { useTheme } from "../context/theme"

import { qcodeWordmark as wordmark } from "@opencode/util/qcode-wordmark"

const wordmarkWidth = wordmark[0].length

export function Logo() {
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  const [reveal, setReveal] = createSignal(5)
  onMount(() => {
    const timer = setInterval(() => {
      const next = Math.min(wordmarkWidth, reveal() + 5)
      setReveal(next)
      if (next === wordmarkWidth) clearInterval(timer)
    }, 65)
    onCleanup(() => clearInterval(timer))
  })

  return (
    <Show when={dimensions().height >= 12}>
      <box>
        <For each={dimensions().width >= wordmarkWidth + 4 && dimensions().height >= 20 ? wordmark : ["qcode"]}>
          {(line) => (
            <text fg={theme.text.base} selectable={false} wrapMode="none">
              {line.slice(0, reveal())}
            </text>
          )}
        </For>
      </box>
    </Show>
  )
}
