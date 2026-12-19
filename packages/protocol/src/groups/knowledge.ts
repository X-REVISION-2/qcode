import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const Kind = Schema.Literals(["session", "memory", "instructions"])
const Node = Schema.Struct({
  id: Schema.String,
  kind: Kind,
  title: Schema.String,
  project: Schema.String,
  external: Schema.Boolean,
  sessionID: Schema.optional(Schema.String),
})
const Graph = Schema.Struct({
  nodes: Schema.Array(Node),
  edges: Schema.Array(Schema.Struct({ from: Schema.String, to: Schema.String })),
})
const Document = Schema.Struct({ node: Node, markdown: Schema.String, revision: Schema.optional(Schema.String) })
const Snapshot = Schema.Struct({ node: Node, name: Schema.String, uri: Schema.String })
const params = Schema.Struct({ id: Schema.String })
const location = { query: LocationQuery, error: InvalidRequestError }

export const KnowledgeGroup = HttpApiGroup.make("server.knowledge").add(
  HttpApiEndpoint.get("knowledge.graph", "/api/knowledge", {
    ...location,
    success: Graph,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(OpenApi.annotations({ identifier: "knowledge.graph" })),
  HttpApiEndpoint.get("knowledge.read", "/api/knowledge/document/:id", {
    ...location,
    params,
    success: Document,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(OpenApi.annotations({ identifier: "knowledge.read" })),
  HttpApiEndpoint.get("knowledge.snapshot", "/api/knowledge/attachment/:id", {
    ...location,
    params,
    success: Snapshot,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(OpenApi.annotations({ identifier: "knowledge.snapshot" })),
  HttpApiEndpoint.post("knowledge.save", "/api/knowledge/memory", {
    ...location,
    payload: Schema.Struct({
      id: Schema.optional(Schema.String),
      title: Schema.String,
      revision: Schema.optional(Schema.String),
      markdown: Schema.String,
      sessionID: Schema.optional(Schema.String),
    }),
    success: Document,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(OpenApi.annotations({ identifier: "knowledge.save" })),
  HttpApiEndpoint.post("knowledge.instructions", "/api/knowledge/instructions", {
    ...location,
    payload: Schema.Struct({ markdown: Schema.String, revision: Schema.optional(Schema.String) }),
    success: Document,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(OpenApi.annotations({ identifier: "knowledge.instructions" })),
  HttpApiEndpoint.delete("knowledge.remove", "/api/knowledge/memory/:id", {
    ...location,
    params,
    success: HttpApiSchema.NoContent,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(OpenApi.annotations({ identifier: "knowledge.remove" })),
)
