import {
  webSource,
  webSearchResults,
  webSourceIdentity,
  type SourceResult,
  type SessionMessageAssistant,
  type SessionMessageAssistantTool,
  type SessionMessageInfo,
} from "@opencode/client/promise"
import { Option, Schema } from "effect"
import { currentToolError, currentToolInput, currentToolOutput } from "../message/current-tool-state"

const decodeQuery = Schema.decodeUnknownOption(Schema.Struct({ query: Schema.String }))

const decodeURL = Schema.decodeUnknownOption(Schema.Struct({ url: Schema.String }))

export type { SourceResult } from "@opencode/client/promise"

type StepStatus = "running" | "completed" | "error"

export type SourceStep =
  | { type: "search"; id: string; query: string; status: StepStatus; results: SourceResult[]; error?: string }
  | ({ type: "fetch"; id: string; path: string; status: StepStatus; error?: string } & SourceResult)

export type TurnSources = {
  steps: SourceStep[]
  /** Distinct sources in the order the turn met them: search results and opened pages, deduped by URL. */
  sources: SourceResult[]
}

/** The web searches and page fetches of one turn's assistant messages, in the order they ran. */
export function turnSources(messages: readonly SessionMessageAssistant[]): TurnSources {
  const steps = messages.flatMap((message) => message.content.flatMap((content) => step(content)))
  const seen = new Set<string>()

  const sources = steps
    .flatMap((item) => (item.type === "search" ? item.results : item.status === "error" ? [] : [item]))
    .filter((item) => {
      const key = webSourceIdentity(item.url)

      if (seen.has(key)) return false
      seen.add(key)

      return true
    })

  return { steps, sources }
}

/** The assistant messages of the turn a user message opened, grouped as the timeline groups them. */
export function turnMessages(messages: readonly SessionMessageInfo[], from: string) {
  const start = messages.findIndex((message) => message.id === from)

  if (start === -1) return []

  const end = messages.findIndex(
    (message, index) => index > start && (message.type === "user" || message.type === "shell"),
  )

  return messages
    .slice(start + 1, end === -1 ? undefined : end)
    .filter((message): message is SessionMessageAssistant => message.type === "assistant")
}

function step(content: SessionMessageAssistant["content"][number]): SourceStep[] {
  if (content.type !== "tool" || content.state.status === "streaming") return []

  if (content.name === "websearch") return [search(content)]

  if (content.name !== "webfetch") return []

  const page = Option.getOrUndefined(
    decodeURL(currentToolInput(content)).pipe(Option.flatMapNullishOr((input) => webSource(input.url))),
  )

  if (!page) return []

  return [
    {
      type: "fetch",
      id: content.id,
      ...page,
      path: path(page.url),
      status: content.state.status,
      error: currentToolError(content),
    },
  ]
}

function search(tool: SessionMessageAssistantTool): SourceStep {
  return {
    type: "search",
    id: tool.id,
    query: Option.match(decodeQuery(currentToolInput(tool)), { onNone: () => "", onSome: (input) => input.query }),
    status: tool.state.status === "streaming" ? "running" : tool.state.status,
    results: tool.state.status === "completed" ? webSearchResults(currentToolOutput(tool) ?? "") : [],
    error: currentToolError(tool),
  }
}

function path(url: string) {
  const parsed = new URL(url)

  return `${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`
}
