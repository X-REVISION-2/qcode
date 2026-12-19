import type { SessionStatsInfo } from "@opencode/client"
import { TokenUsage } from "@opencode/schema/token-usage"
import { createMemo, createResource } from "solid-js"
import type { Plugin } from "@opencode/plugin/tui"
import { lastAssistantWithUsage } from "@opencode/client/solid"

export function statsMetrics(stats: SessionStatsInfo) {
  return [
    {
      label: "tokens",
      value: TokenUsage.total(stats.tokens),
    },
    { label: "best streak", value: stats.streak },
    { label: "active days", value: stats.activeDays },
    { label: "sessions", value: stats.sessions },
  ]
}

export function statsNumber(value: number) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value)
}

export function estimatedCost(cost: number | undefined, unpricedTokens: number, tokens: number) {
  if (cost === undefined || (tokens > 0 && unpricedTokens >= tokens)) return "unavailable"
  const amount = cost > 0 && cost < 0.01 ? "<$0.01" : `$${cost.toFixed(2)}`
  return unpricedTokens > 0 ? `${amount} (partial)` : amount
}

export function activeModelEstimate(
  stats: Pick<SessionStatsInfo, "models" | "estimatedCost">,
  providerID: string,
  modelID: string,
) {
  if (stats.estimatedCost === undefined) return "unavailable"
  const matches = stats.models.filter((item) => item.model.providerID === providerID && item.model.id === modelID)
  return estimatedCost(
    matches.reduce((sum, item) => sum + (item.estimatedCost ?? 0), 0),
    matches.reduce((sum, item) => sum + (item.unpricedTokens ?? TokenUsage.total(item.tokens)), 0),
    matches.reduce((sum, item) => sum + TokenUsage.total(item.tokens), 0),
  )
}

export function createSessionEstimate(context: Plugin.Context, sessionID: () => string | undefined) {
  const session = createMemo(() => {
    const id = sessionID()
    return id ? context.data.session.get(id) : undefined
  })
  const model = createMemo(() => {
    const info = session()
    return (
      info?.model ??
      (info && lastAssistantWithUsage(context.data.session.message.list(info.id), info.revert?.messageID)?.model)
    )
  })
  // Refresh after recorded usage changes, including zero-spend subscription calls.
  const version = createMemo(() => {
    const info = session()
    return info && model() ? `${info.id}:${JSON.stringify(info.tokens)}:${info.cost}` : false
  })
  const [stats] = createResource(version, async (key) => {
    const id = key.split(":")[0]
    const result = await context.client.experimental.session
      .stats({ session: id, tools: "none" })
      .catch(() => undefined)
    return { id, result }
  })
  return createMemo(() => {
    const info = session()
    const selected = model()
    if (!info || !selected) return
    const value = stats.latest
    if (value?.id !== info.id) return
    return value.result ? activeModelEstimate(value.result, selected.providerID, selected.id) : "unavailable"
  })
}
