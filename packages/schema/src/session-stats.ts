export * as SessionStats from "./session-stats.js"

import { Schema } from "effect"
import { Model } from "./model.js"
import { Money } from "./money.js"
import { DateTimeUtcFromMillis, NonNegativeInt, optional } from "./schema.js"
import { TokenUsage } from "./token-usage.js"

export const Activity = Schema.Struct({
  date: Schema.String,
  steps: NonNegativeInt,
}).annotate({ identifier: "SessionStats.Activity" })
export type Activity = typeof Activity.Type

export const ModelUsage = Schema.Struct({
  model: Model.Ref,
  steps: NonNegativeInt,
  tokens: TokenUsage.Info,
  cost: Money.USD,
  /** Cost at catalog API rates, regardless of the actual charge. */
  estimatedCost: Money.USD.pipe(optional),
  /** Recorded tokens for which catalog pricing was unavailable. */
  unpricedTokens: NonNegativeInt.pipe(optional),
}).annotate({ identifier: "SessionStats.ModelUsage" })
export type ModelUsage = typeof ModelUsage.Type

export const ToolUsage = Schema.Struct({
  name: Schema.String,
  calls: NonNegativeInt,
  succeeded: NonNegativeInt,
  failed: NonNegativeInt,
  unfinished: NonNegativeInt,
  durationP50: Schema.Finite.pipe(optional),
}).annotate({ identifier: "SessionStats.ToolUsage" })
export type ToolUsage = typeof ToolUsage.Type

export const ToolMode = Schema.Literals(["none", "summary", "detail"])
export type ToolMode = typeof ToolMode.Type

export const ToolTotals = Schema.Struct({
  calls: NonNegativeInt,
  succeeded: NonNegativeInt,
  failed: NonNegativeInt,
  unfinished: NonNegativeInt,
}).annotate({ identifier: "SessionStats.ToolTotals" })
export type ToolTotals = typeof ToolTotals.Type

export const Tools = Schema.Union([
  Schema.Struct({ mode: Schema.Literal("none") }),
  Schema.Struct({ mode: Schema.Literal("summary"), totals: ToolTotals }),
  Schema.Struct({ mode: Schema.Literal("detail"), totals: ToolTotals, usage: Schema.Array(ToolUsage) }),
]).annotate({ identifier: "SessionStats.Tools" })
export type Tools = typeof Tools.Type

export const Info = Schema.Struct({
  range: Schema.Struct({
    from: DateTimeUtcFromMillis,
    to: DateTimeUtcFromMillis,
  }),
  sessions: NonNegativeInt,
  subagents: NonNegativeInt,
  prompts: NonNegativeInt,
  steps: NonNegativeInt,
  tokens: TokenUsage.Info,
  cost: Money.USD,
  /** Cost at catalog API rates, regardless of the actual charge. */
  estimatedCost: Money.USD.pipe(optional),
  /** Recorded tokens for which catalog pricing was unavailable. */
  unpricedTokens: NonNegativeInt.pipe(optional),
  tools: Tools,
  activeDays: NonNegativeInt,
  streak: NonNegativeInt,
  activity: Schema.Array(Activity),
  models: Schema.Array(ModelUsage),
}).annotate({ identifier: "SessionStats.Info" })
export type Info = typeof Info.Type

// Model variants are separate in stats. Combine them for the provider usage views.
export function providerUsage(
  models: readonly { model: { providerID: string }; tokens: TokenUsage.Info; cost: number }[],
) {
  const providers = new Map<string, { providerID: string; tokens: number; cost: number }>()
  for (const model of models) {
    const tokens = TokenUsage.total(model.tokens)
    if (tokens === 0 && model.cost === 0) continue
    const provider = providers.get(model.model.providerID) ?? { providerID: model.model.providerID, tokens: 0, cost: 0 }
    provider.tokens += tokens
    provider.cost += model.cost
    providers.set(provider.providerID, provider)
  }
  return [...providers.values()].sort((a, b) => b.tokens - a.tokens || a.providerID.localeCompare(b.providerID))
}

export const providerUsageWindow = 30 * 24 * 60 * 60 * 1000
