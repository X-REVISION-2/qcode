import { Skill } from "@opencode/schema/skill"
import { Location } from "@opencode/schema/location"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { ConflictError, FileNotFoundError, ForbiddenError, InvalidRequestError, ServiceUnavailableError, SkillLoadError, SkillNotFoundError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const EditorDocument = Schema.Struct({ content: Schema.String, revision: Schema.String })
const EditorItem = Schema.Struct({ id: Schema.String, name: Schema.String, description: Schema.optional(Schema.String), scope: Schema.Literals(["project", "user"]) })
const EditorErrors = [InvalidRequestError, ForbiddenError, SkillNotFoundError, ConflictError, ServiceUnavailableError] as const

export const SkillGroup = HttpApiGroup.make("server.skill")
  .add(HttpApiEndpoint.get("skill.editor.list", "/api/experimental/skill/editor", {
    query: LocationQuery, success: Schema.Struct({ data: Schema.Array(EditorItem) }), error: EditorErrors,
  }).annotateMerge(locationQueryOpenApi).annotateMerge(OpenApi.annotations({ identifier: "experimental.skill.editor.list", summary: "List editable skills" })))
  .add(HttpApiEndpoint.post("skill.editor.create", "/api/experimental/skill/editor", {
    query: LocationQuery, payload: Schema.Struct({ scope: Schema.Literals(["project", "user"]), name: Schema.String, content: Schema.String }),
    success: Schema.Struct({ id: Schema.String, name: Schema.String, ...EditorDocument.fields }), error: EditorErrors,
  }).annotateMerge(locationQueryOpenApi).annotateMerge(OpenApi.annotations({ identifier: "experimental.skill.editor.create", summary: "Create a local skill" })))
  .add(HttpApiEndpoint.get("skill.editor.get", "/api/experimental/skill/:skillID/editor", {
    params: { skillID: Skill.ID }, query: LocationQuery, success: EditorDocument, error: EditorErrors,
  }).annotateMerge(locationQueryOpenApi).annotateMerge(OpenApi.annotations({ identifier: "experimental.skill.editor.get", summary: "Read editable skill markdown" })))
  .add(HttpApiEndpoint.put("skill.editor.save", "/api/experimental/skill/:skillID/editor", {
    params: { skillID: Skill.ID }, query: LocationQuery, payload: EditorDocument, success: EditorDocument, error: EditorErrors,
  }).annotateMerge(locationQueryOpenApi).annotateMerge(OpenApi.annotations({ identifier: "experimental.skill.editor.save", summary: "Save editable skill markdown" })))
  .add(
    HttpApiEndpoint.get("skill.list", "/api/skill", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Skill.Info)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "skill.list",
          summary: "List skills",
          description: "Retrieve currently registered skills.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("skill.file", "/api/experimental/skill/:skillID/file/*", {
      params: { skillID: Skill.ID },
      query: LocationQuery,
      success: Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array()),
      error: [SkillNotFoundError, FileNotFoundError, SkillLoadError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.skill.file",
          summary: "Read skill file",
          description:
            "Read one file of a skill, loading it when the skill serves it on demand. SKILL.md returns the body without frontmatter. Experimental: may change without compatibility guarantees.",
          transform: (operation) => ({ ...operation }),
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "skill",
      description: "Experimental skill routes.",
    }),
  )
