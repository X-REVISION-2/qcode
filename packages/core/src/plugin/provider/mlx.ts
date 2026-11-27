import { mlxPort, mlxRepository } from "@opencode/util/qcode-mlx"
import { Effect, Schema } from "effect"
import { createLocalProviderPlugin } from "./local.js"

const ModelList = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String })),
})

export const make = createLocalProviderPlugin({
  id: "qcode.provider.mlx",
  providerID: "mlx",
  name: "MLX",
  origin: `http://127.0.0.1:${mlxPort}`,
  discover: (client) =>
    Effect.map(client.getJson("/v1/models", ModelList), ({ data }) => data.filter(({ id }) => mlxRepository.test(id))),
  model: ({ id }) => ({ id, name: id.slice("mlx-community/".length), tools: true }),
})

export const MLXPlugin = make(undefined, "5 seconds")
