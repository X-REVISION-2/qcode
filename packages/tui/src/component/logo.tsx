import { For, onMount, Show } from "solid-js"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { useConfig } from "../config"
import { useTheme } from "../context/theme"
import { createAnimatable, tween } from "../ui/animation"

import { qcodeWordmark as wordmark } from "@opencode/util/qcode-wordmark"

const wordmarkWidth = wordmark[0].length
const letterWidth = 4
const letterStride = letterWidth + 1
const clockwise = [0, 1, 2, 3, 7, 11, 10, 9, 8, 4]
const cStroke = [3, 2, 1, 0, 4, 8, 9, 10, 11]
const qStroke = [...clockwise, 15]
const stagger = 5
const lastStroke = 4 * stagger + clockwise.length
const strokes = wordmark.map((line, row) =>
  Array.from(line, (cell, column) => {
    const letter = Math.floor(column / letterStride)
    const path = [qStroke, cStroke][letter] ?? clockwise
    const step = path.indexOf(row * letterWidth + (column % letterStride))
    return { cell, revealAt: step === -1 ? lastStroke : letter * stagger + step + 1 }
  }),
)

export function Logo(props: { playOpening?: () => boolean }) {
  const theme = useTheme()
  const config = useConfig().data
  const dimensions = useTerminalDimensions()
  const fullSize = () => dimensions().width >= wordmarkWidth + 4 && dimensions().height >= 20
  const motion = () => config.animations !== false && fullSize()
  const playOpening = props.playOpening?.() && motion()
  const trace = createAnimatable(
    { progress: playOpening ? 1 : lastStroke },
    { enabled: motion, transition: tween({ duration: 0.75, ease: (value) => 1 - (1 - value) ** 2 }) },
  )
  onMount(() => {
    if (playOpening) trace.animate({ progress: lastStroke })
  })

  return (
    <Show when={dimensions().height >= 12}>
      <Show
        when={fullSize()}
        fallback={
          <text fg={theme.text.base} selectable={false}>
            qcode
          </text>
        }
      >
        <box width={wordmarkWidth}>
          <For each={strokes}>
            {(line) => (
              <text fg={theme.text.base} selectable={false} wrapMode="none">
                {line
                  .map(({ cell, revealAt }) => (!motion() || trace.value().progress >= revealAt ? cell : " "))
                  .join("")}
              </text>
            )}
          </For>
        </box>
      </Show>
    </Show>
  )
}
