import { useRenderer } from "@opentui/solid"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { createMemo, createSignal, Show } from "solid-js"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { useToast } from "../ui/toast"
import { canShowItermImage, showItermImage } from "../util/iterm-image"
import { createMediaSource } from "./media-source"

type ImagePreviewItem = Readonly<{
  uri: string
  mention?: Readonly<{ text: string }>
}>

export function DialogImagePreview(props: { images: readonly ImagePreviewItem[]; initial: number }) {
  const dialog = useDialog()
  const renderer = useRenderer()
  const toast = useToast()
  const dimensions = useTerminalDimensions()
  const theme = useTheme().surface("dialog")
  const [index, setIndex] = createSignal(Math.max(0, Math.min(props.images.length - 1, props.initial)))
  const current = createMemo(() => props.images[index()])
  const media = createMediaSource(() => current().uri)
  const imageHeight = createMemo(() => Math.max(3, dimensions().height - 8))
  const native = canShowItermImage()
  const [previewing, setPreviewing] = createSignal(false)

  dialog.setSize("xlarge")
  dialog.setCentered(true)

  function move(direction: number) {
    if (props.images.length < 2) return
    setIndex((value) => (value + direction + props.images.length) % props.images.length)
  }

  async function preview() {
    const source = media.source()
    if (!native || !source || previewing()) return
    setPreviewing(true)
    try {
      await showItermImage(renderer, source)
    } catch (error) {
      toast.error(error)
    } finally {
      setPreviewing(false)
    }
  }

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "left", title: "Previous image", group: "Dialog", run: () => move(-1) },
      { bind: "right", title: "Next image", group: "Dialog", run: () => move(1) },
      ...(native ? [{ bind: "i", title: "Full-window preview", group: "Dialog", run: preview }] : []),
    ],
  }))

  return (
    <DialogLayout
      id="prompt-image-viewer"
      header={<DialogHeader title={`Image ${index() + 1} of ${props.images.length}`} />}
      footer={{
        actions: {
          secondary: native
            ? [{ title: "Full-window preview", key: "i", onTrigger: preview, disabled: !media.source() }]
            : [],
          primary:
            props.images.length > 1
              ? [
                  { title: "previous", key: "←", onTrigger: () => move(-1) },
                  { title: "next", key: "→", onTrigger: () => move(1) },
                ]
              : [],
        },
        get children() {
          return (
            <text fg={media.failed() ? theme.text.feedback.error.base : theme.text.muted} wrapMode="none" truncate>
              {media.failed() ? "No preview" : (current().mention?.text ?? `Image ${index() + 1}`)}
            </text>
          )
        },
      }}
      legacyFooter={
        <box flexDirection="row" justifyContent="space-between">
          <text fg={theme.text.muted} onMouseUp={() => move(-1)}>
            {props.images.length > 1 ? "← previous" : ""}
          </text>
          <text fg={media.failed() ? theme.text.feedback.error.base : theme.text.muted} wrapMode="none" truncate>
            {media.failed() ? "No preview" : (current().mention?.text ?? `Image ${index() + 1}`)}
          </text>
          <box flexDirection="row" gap={2}>
            <Show when={native && media.source()}>
              <text fg={theme.text.muted} onMouseUp={preview}>
                i full-window
              </text>
            </Show>
            <text fg={theme.text.muted} onMouseUp={() => move(1)}>
              {props.images.length > 1 ? "next →" : ""}
            </text>
          </box>
        </box>
      }
    >
      <image
        id="prompt-image-viewer-image"
        source={media.source()}
        fit="fit"
        protocol="auto"
        width="100%"
        height={imageHeight()}
        onError={media.onError}
      />
    </DialogLayout>
  )
}
