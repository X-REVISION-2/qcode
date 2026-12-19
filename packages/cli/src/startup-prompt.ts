import { BoxRenderable, createCliRenderer, TextareaRenderable, TextRenderable, type KeyEvent } from "@opentui/core"

let active: Awaited<ReturnType<typeof createCliRenderer>> | undefined
let take: (() => { text: string; cursor: number; submit: boolean }) | undefined

export const StartupPrompt = {
  get active() {
    return active !== undefined
  },
  async open() {
    try {
      const renderer = await createCliRenderer({
        externalOutputMode: "passthrough",
        targetFps: 60,
        autoFocus: false,
        exitOnCtrlC: false,
        openConsoleOnError: false,
        useMouse: false,
        useKittyKeyboard: {},
        consoleOptions: { keyBindings: [{ name: "y", ctrl: true, action: "copy-selection" }] },
      })
      active = renderer
      const frame = new BoxRenderable(renderer, {
        width: "100%",
        height: "100%",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: 1,
      })
      const title = new TextRenderable(renderer, { content: "qcode", fg: "#ff9d54" })
      const status = new TextRenderable(renderer, { content: "Connecting…" })
      let submitted: string | undefined
      const input = new TextareaRenderable(renderer, {
        width: "100%",
        maxWidth: 75,
        height: 3,
        placeholder: "Type a prompt…",
        keyBindings: [
          { name: "return", action: "submit" },
          { name: "kpenter", action: "submit" },
          { name: "linefeed", action: "submit" },
          { name: "return", shift: true, action: "newline" },
        ],
        onSubmit: () => {
          if (!input.plainText.trim()) return
          submitted = input.plainText
          status.content = "Prompt queued · Connecting…"
        },
        onContentChange: () => {
          if (submitted === input.plainText) return
          submitted = undefined
          status.content = "Connecting…"
        },
      })
      frame.add(title)
      frame.add(input)
      frame.add(status)
      renderer.root.add(frame)
      input.focus()
      const cancel = (event: KeyEvent) => {
        if (event.ctrl && event.name === "c") {
          event.preventDefault()
          renderer.destroy()
        }
      }
      renderer.keyInput.on("keypress", cancel)
      take = () => {
        const draft = { text: input.plainText, cursor: input.cursorOffset, submit: submitted === input.plainText }
        renderer.keyInput.off("keypress", cancel)
        frame.destroyRecursively()
        return draft
      }
      renderer.once("destroy", () => {
        // The full CLI installs its own shutdown handlers during bootstrap.
        if (active === renderer) void renderer.closed.catch(() => {}).then(() => process.exit(130))
      })
      renderer.requestRender()
      await renderer.idle()
    } catch {
      await StartupPrompt.close()
    }
  },
  handoff() {
    if (!active || !take) return
    const renderer = active
    const draft = take()
    active = undefined
    take = undefined
    return { renderer, draft, mode: renderer.themeMode, complete: () => {} }
  },
  async close() {
    const renderer = active
    active = undefined
    take = undefined
    if (!renderer) return
    if (!renderer.isDestroyed) renderer.destroy()
    await renderer.closed.catch(() => {})
  },
}
