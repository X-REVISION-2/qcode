import { expect, test } from "bun:test"
import { Usage } from "@opencode/ai/effect"
import { Money } from "@opencode/schema/money"
import { SessionUsage } from "@opencode/core/session/usage"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"

// $1 per million fresh input tokens, so a million of them price at $1 from the catalog.
const costs = [
  {
    input: Money.USDPerMillionTokens.make(1),
    output: Money.USDPerMillionTokens.make(2),
    cache: { read: Money.USDPerMillionTokens.zero, write: Money.USDPerMillionTokens.zero },
  },
]

test("prices the tokens from the catalog when the endpoint reports no cost", () => {
  expect(SessionUsage.record(new Usage({ nonCachedInputTokens: 1_000_000 }), costs).cost).toBe(Money.USD.make(1))
})

test("keeps a reported zero cost, as for a request a subscription covered", () => {
  expect(SessionUsage.record(new Usage({ nonCachedInputTokens: 1_000_000, cost: 0 }), costs)).toEqual({
    tokens: { input: 1_000_000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: Money.USD.zero,
  })
})

test("Claude Agent aliases resolve to the public API model released at the time of use", () => {
  const sonnet = (id: string, date: string, input: number) => ({
    ...Model.Info.default(Provider.ID.anthropic, Model.ID.make(id)),
    time: { released: Date.parse(date) },
    cost: [{ ...costs[0], input: Money.USDPerMillionTokens.make(input) }],
  })
  const older = sonnet("claude-sonnet-4-5", "2025-09-29", 3)
  const newer = sonnet("claude-sonnet-5", "2026-06-29", 2)
  const catalog = new Map([
    [`anthropic/${older.id}`, older],
    [`anthropic/${newer.id}`, newer],
  ])
  expect(SessionUsage.apiPricing(catalog, "claude-agent", "sonnet[1m]", Date.UTC(2026, 0, 1))).toEqual(older.cost)
  expect(SessionUsage.apiPricing(catalog, "claude-agent", "sonnet", Date.UTC(2026, 8, 1))).toEqual(newer.cost)
  expect(SessionUsage.apiPricing(catalog, "claude-agent", "claude-sonnet-4-5", Date.UTC(2026, 8, 1))).toEqual(
    older.cost,
  )
  expect(SessionUsage.apiPricing(catalog, "local", "unknown", Date.UTC(2026, 8, 1))).toBeUndefined()
})

test("local models with known hosted equivalents use their published API rates", () => {
  const hosted = {
    ...Model.Info.default(Provider.ID.make("ollama-cloud"), Model.ID.make("gpt-oss:20b")),
    cost: costs,
  }
  const catalog = new Map([[`ollama-cloud/${hosted.id}`, hosted]])
  expect(SessionUsage.apiPricing(catalog, "ollama", "gpt-oss:20b", Date.now())).toEqual(costs)
  expect(SessionUsage.apiPricing(catalog, "mlx", "ollama-cloud/gpt-oss:20b", Date.now())).toEqual(costs)
  expect(SessionUsage.apiPricing(catalog, "ollama", "model-without-api", Date.now())).toBeUndefined()
})
