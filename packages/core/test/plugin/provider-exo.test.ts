import { Config } from "@opencode/core/config"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import { ExoPlugin, make } from "@opencode/core/plugin/provider/exo"
import { Provider } from "@opencode/core/provider"
import { expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { testEffect } from "../lib/effect"
import { eventually } from "../lib/eventually"
import { PluginTestLayer } from "./fixture"

const it = testEffect(Layer.merge(PluginTestLayer, Config.testLayer()))

test("registers Exo as a built-in provider", () => {
  expect(ProviderPlugins).toContain(ExoPlugin)
})

it.live("discovers Exo text models and configures their chat endpoint", () =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request) => {
          if (new URL(request.url).pathname !== "/v1/models") return new Response(null, { status: 404 })
          return Response.json({
            object: "list",
            data: [
              {
                id: "mlx-community/Qwen3-Coder-30B-A3B-Instruct-4bit",
                name: "Qwen3 Coder",
                family: "qwen3",
                tasks: ["TextGeneration"],
                context_length: 131_072,
              },
              { id: "legacy-chat-model" },
              { id: "image-only-model", tasks: ["ImageGeneration"] },
            ],
          })
        },
      }),
    ),
    (server) =>
      Effect.gen(function* () {
        const plugin = yield* Plugin.Service
        const host = yield* PluginHost.make(plugin, "test")
        yield* make(server.url.origin, "1 hour").effect(host)

        const providers = yield* Provider.Service
        const models = yield* Model.Service
        const providerID = Provider.ID.make("exo")
        const id = Model.ID.make("mlx-community/Qwen3-Coder-30B-A3B-Instruct-4bit")
        const model = yield* eventually(models.get(providerID, id), (value) => value !== undefined)

        expect(yield* providers.get(providerID)).toMatchObject({
          name: "Exo",
          activation: "enabled",
          package: "@opencode/ai/providers/openai-compatible",
          settings: { baseURL: `${server.url.origin}/v1`, provider: "exo", apiKey: "" },
        })
        expect(model).toMatchObject({
          id,
          name: "Qwen3 Coder",
          family: "qwen3",
          capabilities: { tools: true, input: ["text"] },
          limit: { context: 131_072 },
        })
        expect(yield* models.get(providerID, Model.ID.make("legacy-chat-model"))).toBeDefined()
        expect(yield* models.get(providerID, Model.ID.make("image-only-model"))).toBeUndefined()
      }),
    (server) => Effect.promise(() => server.stop(true)),
  ),
)
