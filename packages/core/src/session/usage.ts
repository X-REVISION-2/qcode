export * as SessionUsage from "./usage.js"

import type { Usage } from "@opencode/ai/effect"
import { Money } from "@opencode/schema/money"
import type { TokenUsage } from "@opencode/schema/token-usage"
import type { Model } from "@opencode/schema/model"

const finite = (value: number) => (Number.isFinite(value) ? value : 0)
const safe = (value: number | undefined) => Math.max(0, finite(value ?? 0))

export const tokens = (usage: Usage | undefined): TokenUsage.Info => ({
  input: safe(usage?.nonCachedInputTokens),
  output: safe(usage?.visibleOutputTokens),
  reasoning: safe(usage?.reasoningTokens),
  cache: {
    read: safe(usage?.cacheReadInputTokens),
    write: safe(usage?.cacheWriteInputTokens),
  },
})

// Catalog pricing is the fallback for endpoints that don't report what they charged (`Usage.cost`).
export function calculateCost(costs: Model.Info["cost"], usage: TokenUsage.Info) {
  const context = usage.input + usage.cache.read + usage.cache.write
  const tier = costs
    .filter((cost) => cost.tier?.type === "context" && context > cost.tier.size)
    .toSorted((a, b) => (b.tier?.size ?? 0) - (a.tier?.size ?? 0))[0]
  const cost = tier ?? costs.find((cost) => cost.tier === undefined)
  if (!cost) return Money.USD.zero
  return Money.USD.make(
    (usage.input * finite(cost.input) +
      (usage.output + usage.reasoning) * finite(cost.output) +
      usage.cache.read * finite(cost.cache.read) +
      usage.cache.write * finite(cost.cache.write)) /
      1_000_000,
  )
}

// Use the public API catalog, before subscription integrations clear model prices.
const apiProviders = new Map([
  ["claude-agent", "anthropic"],
  ["openai-codex", "openai"],
  ["openai-chatgpt", "openai"],
  ["chatgpt", "openai"],
  ["ollama", "ollama-cloud"],
])

export function apiPricing(
  catalog: ReadonlyMap<string, Model.Info>,
  provider: string,
  model: string,
  at: number,
): Model.Info["cost"] | undefined {
  const source = apiProviders.get(provider) ?? provider
  const id =
    source === "anthropic"
      ? model.replace(/\[1m\]$/, "").replace(/^anthropic\./, "")
      : source === "ollama-cloud"
        ? model.replace(/:(latest|cloud)$/, "")
        : model
  const direct = catalog.get(`${source}/${model}`) ?? catalog.get(`${source}/${id}`)
  if (direct?.cost.length) return direct.cost
  // A local runtime can name an exact public API model with its qualified ID.
  if (["ollama", "mlx", "local"].includes(provider)) {
    const qualified = catalog.get(model)
    if (qualified?.cost.length) return qualified.cost
  }
  // Claude Agent may record a moving model alias. Use the newest released model in
  // that family at the time of the message, rather than pricing it as today's model.
  if (provider === "claude-agent" && ["opus", "sonnet", "haiku", "fable"].includes(id)) {
    return [...catalog.values()]
      .filter(
        (entry) =>
          entry.providerID === "anthropic" &&
          entry.id.startsWith(`claude-${id}-`) &&
          entry.time.released <= at &&
          entry.status !== "alpha" &&
          entry.cost.length > 0,
      )
      .sort((a, b) => b.time.released - a.time.released)[0]?.cost
  }
}

export type Recorded = {
  readonly tokens: TokenUsage.Info
  readonly cost: Money.USD
}

export const record = (usage: Usage | undefined, costs: Model.Info["cost"]): Recorded => {
  const normalized = tokens(usage)
  return {
    tokens: normalized,
    // What an endpoint says it charged beats the catalog, which can't see its peak pricing, subscriptions or routing.
    // A reported zero is authoritative.
    cost: usage?.cost === undefined ? calculateCost(costs, normalized) : Money.USD.make(usage.cost),
  }
}

export const add = (a: Recorded, b: Recorded): Recorded => ({
  cost: Money.USD.make(a.cost + b.cost),
  tokens: {
    input: a.tokens.input + b.tokens.input,
    output: a.tokens.output + b.tokens.output,
    reasoning: a.tokens.reasoning + b.tokens.reasoning,
    cache: {
      read: a.tokens.cache.read + b.tokens.cache.read,
      write: a.tokens.cache.write + b.tokens.cache.write,
    },
  },
})
