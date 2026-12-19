import { createMemo, mapArray, type Accessor } from "solid-js"
import type { ModelRef, SessionInfo, SessionMessageInfo } from "../promise"
import { webSource, webSearchResults, webSourceIdentity, type SourceResult } from "../promise/web-sources"

type ActivityData = {
  get(sessionID: string): SessionInfo | undefined
  family(sessionID: string): readonly string[]
  message: { list(sessionID: string): readonly SessionMessageInfo[] }
}

export function createSessionActivity(
  data: ActivityData,
  sessionID: Accessor<string | undefined>,
  isChild: Accessor<boolean>,
  currentModel: Accessor<ModelRef | undefined>,
) {
  // Each message's activity is memoized independently so streaming text in the latest
  // assistant message doesn't reprocess previous tool calls.
  const activity = mapArray(
    () => {
      const id = sessionID()
      return id ? data.message.list(id) : []
    },
    (message) => createMemo(() => messageActivity(message)),
  )
  const sources = createMemo(() => {
    const unique = new Map<string, Source>()
    for (const entry of activity()) {
      for (const source of entry().sources) {
        const key = JSON.stringify(source)
        unique.delete(key)
        unique.set(key, source)
      }
    }
    return [...unique.values()].reverse()
  })
  const children = createMemo(() => {
    const id = sessionID()
    if (!id) return []
    return data.family(id).flatMap((child) => {
      const info = data.get(child)
      if (!info?.parentID || info.id === id) return []
      if (info.parentID === id || !isChild()) return [info]
      return []
    })
  })
  const models = createMemo(() => {
    const unique = new Map<string, ModelRef>()
    for (const entry of activity()) {
      for (const model of entry().models)
        unique.set(JSON.stringify([model.providerID, model.id, model.variant ?? ""]), model)
    }
    for (const child of children()) {
      const model = child.model
      if (model) unique.set(JSON.stringify([model.providerID, model.id, model.variant ?? ""]), model)
    }
    const id = sessionID()
    const selected = currentModel() ?? (id ? data.get(id)?.model : undefined)
    if (selected) {
      const key = JSON.stringify([selected.providerID, selected.id, selected.variant ?? ""])
      unique.delete(key)
      unique.set(key, selected)
    }
    return [...unique.values()].reverse()
  })
  return { sources, children, models }
}

type Source = { icon: "terminal" | "folder" | "globe" | "code"; label: string; detail?: string }

function toolSource(name: string, input: Record<string, unknown>): Source {
  const command = typeof input.command === "string" ? input.command : undefined
  const file = [input.filePath, input.file_path, input.path, input.filename].find(
    (value): value is string => typeof value === "string" && value.length > 0,
  )
  const url = typeof input.url === "string" ? input.url : undefined
  const query = [input.query, input.pattern].find((value): value is string => typeof value === "string")
  const tool = name === "Bun" && typeof input.method === "string" ? `Bun.${input.method}` : name
  if (command) return { icon: "terminal", label: tool, detail: command }
  if (url || name === "websearch" || name === "fetch") return { icon: "globe", label: tool, detail: url ?? query }
  if (file) {
    return { icon: "folder", label: file.split(/[\\/]/).filter(Boolean).at(-1) ?? file, detail: `${tool} · ${file}` }
  }
  return { icon: "code", label: tool, detail: query }
}

function messageActivity(message: SessionMessageInfo) {
  const sources: Source[] = []
  const models: ModelRef[] = []
  if (message.type === "assistant") {
    models.push(message.model)
    const websites = new Map<string, SourceResult>()
    for (const part of message.content) {
      if (part.type !== "tool" || part.state.status === "streaming") continue
      sources.push(toolSource(part.name, part.state.input))
      const calls = part.state.metadata?.toolCalls
      if (Array.isArray(calls)) {
        for (const call of calls) {
          if (!call || typeof call !== "object" || Array.isArray(call) || typeof call.tool !== "string") continue
          const input = call.input
          sources.push(toolSource(call.tool, input && typeof input === "object" && !Array.isArray(input) ? input : {}))
        }
      }
      if (part.name === "webfetch" && part.state.status !== "error" && typeof part.state.input.url === "string") {
        const page = webSource(part.state.input.url)
        if (page && !websites.has(webSourceIdentity(page.url))) websites.set(webSourceIdentity(page.url), page)
      }
      if (part.state.status === "completed") {
        if (part.name === "websearch") {
          const output = part.state.content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n")
          for (const page of webSearchResults(output)) {
            const key = webSourceIdentity(page.url)
            if (!websites.has(key)) websites.set(key, page)
          }
        }
        for (const content of part.state.content) {
          if (content.type === "file") sources.push({ icon: "folder", label: content.name ?? content.mime })
        }
      }
    }
    for (const source of websites.values()) {
      sources.push({ icon: "globe", label: source.title ?? source.site, detail: source.url })
    }
    for (const file of message.snapshot?.files ?? []) sources.push({ icon: "folder", label: file })
  }
  if (message.type === "shell") sources.push({ icon: "terminal", label: "shell", detail: message.command })
  if (message.type === "user") {
    for (const file of message.files ?? []) {
      sources.push({
        icon: "folder",
        label: file.name ?? (file.source.type === "uri" ? file.source.uri : file.mime),
      })
    }
  }
  if (message.type === "model-switched") models.push(message.model)
  if (message.type === "system" && Array.isArray(message.metadata?.instructionSources)) {
    for (const file of message.metadata.instructionSources) {
      if (typeof file === "string") sources.push({ icon: "folder", label: file })
    }
  }
  if (message.type === "skill") sources.push({ icon: "code", label: message.name })
  return { sources, models }
}
