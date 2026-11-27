import { Effect, Schema } from "effect"
import { createLocalProviderPlugin } from "./local.js"

const ModelList = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.optional(Schema.NullOr(Schema.String)),
      family: Schema.optional(Schema.NullOr(Schema.String)),
      context_length: Schema.optional(Schema.NullOr(Schema.Int)),
      tasks: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
})

export const make = createLocalProviderPlugin({
  id: "opencode.provider.exo",
  providerID: "exo",
  name: "Exo",
  origin: "http://127.0.0.1:52415",
  discover: (client) =>
    Effect.map(client.getJson("/v1/models", ModelList), (response) =>
      response.data
        .filter((item) => item.id.trim().length > 0 && (item.tasks?.includes("TextGeneration") ?? true))
        .toSorted((a, b) => a.id.localeCompare(b.id)),
    ),
  // Exo exposes function calling for text generation through Chat Completions.
  // Individual models still need a tool-aware chat template to use tools reliably.
  model: (item) => ({
    id: item.id,
    name: item.name ?? undefined,
    family: item.family,
    context: item.context_length,
    tools: true,
  }),
})

export const ExoPlugin = make()
