import { RGBA, TextAttributes } from "@opentui/core"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { createMemo } from "solid-js"

const yellow = RGBA.fromHex("#facc15")
const black = RGBA.fromHex("#000000")

/** Identifies fixture-backed or simulated conversations at the point of input. */
export function DemoStrip() {
  const dimensions = useTerminalDimensions()
  const stripes = createMemo(() => "▞".repeat(dimensions().width))
  return (
    <box width="100%" height={1} flexShrink={0} flexDirection="row" backgroundColor={yellow}>
      <text flexGrow={1} flexBasis={0} fg={black} bg={yellow} wrapMode="none">
        {stripes()}
      </text>
      <text fg={black} bg={yellow} attributes={TextAttributes.BOLD} flexShrink={0}>
        {" DEMO DATA "}
      </text>
      <text flexGrow={1} flexBasis={0} fg={black} bg={yellow} wrapMode="none">
        {stripes()}
      </text>
    </box>
  )
}
