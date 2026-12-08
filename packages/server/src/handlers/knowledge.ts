import { SessionKnowledge } from "@opencode/core/session/knowledge"
import { Location } from "@opencode/core/location"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api"
import { Api } from "../api"

function request<A, E, R>(operation: Effect.Effect<A, E, R>) {
  return operation.pipe(
    Effect.mapError((error) => {
      if (error instanceof Error && "code" in error)
        return new InvalidRequestError({
          message:
            error.code === "ENOENT"
              ? "This Markdown document is no longer available."
              : error.code === "EEXIST"
                ? "AGENTS.md already exists. Refresh the graph to open it."
                : "Could not access the project Markdown vault.",
        })
      return new InvalidRequestError({
        message: error instanceof Error ? error.message : "Could not load the Markdown document.",
      })
    }),
  )
}

export const KnowledgeHandler = HttpApiBuilder.group(Api, "server.knowledge", (handlers) =>
  Effect.gen(function* () {
    const vault = yield* SessionKnowledge.Service
    return handlers
      .handle("knowledge.graph", () => Location.Service.use((location) => request(vault.graph(location))))
      .handle("knowledge.read", ({ params }) =>
        Location.Service.use((location) => request(vault.read(location, params.id))),
      )
      .handle("knowledge.snapshot", ({ params }) =>
        Location.Service.use((location) =>
          request(vault.read(location, params.id)).pipe(
            Effect.flatMap(({ node, markdown }) => {
              const bytes = Buffer.from(markdown, "utf8")
              if (bytes.byteLength > SessionKnowledge.attachmentLimit)
                return Effect.fail(
                  new InvalidRequestError({
                    message:
                      "This Markdown file exceeds the attachment limit. Save the relevant excerpt as a memory and attach it instead.",
                  }),
                )
              return Effect.succeed({
                node,
                name: `${node.external ? `${node.project} - ` : ""}${node.title
                  .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
                  .slice(0, 160)
                  .replace(/\.md$/i, "")}.md`,
                uri: `data:text/plain;qcode-ref=${node.id};base64,${bytes.toString("base64")}`,
              })
            }),
          ),
        ),
      )
      .handle("knowledge.save", ({ payload }) =>
        Location.Service.use((location) => request(vault.save(location, payload))),
      )
      .handle("knowledge.instructions", ({ payload }) =>
        Location.Service.use((location) => request(vault.instructions(location, payload))),
      )
      .handle("knowledge.remove", ({ params }) =>
        Location.Service.use((location) =>
          request(vault.remove(location, params.id)).pipe(Effect.as(HttpApiSchema.NoContent.make())),
        ),
      )
  }),
)
