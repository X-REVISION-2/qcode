import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { Agent } from "@opencode/schema/agent"
import { Model } from "@opencode/schema/model"
import { Session } from "@opencode/schema/session"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const Policy = Schema.Struct({
  localOnly: Schema.Boolean,
  spendLimit: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThan(0))),
})
const Item = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  model: Schema.optional(Model.Ref),
  agent: Schema.optional(Agent.ID),
  sessionID: Schema.optional(Session.ID),
  messageID: Schema.optional(Schema.String),
  directory: Schema.optional(Schema.String),
})
export const WorkspaceInput = Schema.Struct({
  action: Schema.Literals([
    "doctor",
    "policy",
    "set-policy",
    "prompts",
    "save-prompt",
    "delete-prompt",
    "profiles",
    "save-profile",
    "delete-profile",
    "handoff",
    "checks",
    "run-check",
    "check-result",
    "cancel-check",
    "search",
    "baseline",
    "capture-baseline",
    "recover",
    "secrets",
    "bookmarks",
    "bookmark-candidates",
    "save-bookmark",
    "delete-bookmark",
    "bundles",
    "save-bundle",
    "delete-bundle",
    "progress",
    "labels",
    "set-labels",
    "label-sessions",
    "history",
    "record-command",
    "draft-check",
    "context",
    "worktrees",
    "activity",
    "scrub-export",
    "pins",
    "toggle-pin",
    "permission-history",
    "compare",
    "compare-candidates",
    "dev-tasks",
    "save-dev-task",
    "delete-dev-task",
    "start-dev-task",
    "stop-dev-task",
    "dev-task-output",
  ]),
  sessionID: Schema.optional(Session.ID),
  id: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  query: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Array(Schema.String)),
  skills: Schema.optional(Schema.Array(Schema.String)),
  redactPaths: Schema.optional(Schema.Boolean),
  includeTools: Schema.optional(Schema.Boolean),
  policy: Schema.optional(
    Schema.Struct({
      localOnly: Schema.optional(Policy.fields.localOnly),
      spendLimit: Schema.optional(Policy.fields.spendLimit),
    }),
  ),
  model: Schema.optional(Model.Ref),
  agent: Schema.optional(Agent.ID),
})
export const WorkspaceOutput = Schema.Struct({
  items: Schema.optional(Schema.Array(Item)),
  text: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  policy: Schema.optional(Policy),
  cost: Schema.optional(Schema.Finite),
  status: Schema.optional(Schema.Literals(["running", "passed", "failed", "cancelled"])),
})

export const QcodeGroup = HttpApiGroup.make("server.qcode").add(
  HttpApiEndpoint.post("experimental.qcode.workspace", "/api/experimental/qcode/workspace", {
    query: LocationQuery,
    payload: WorkspaceInput,
    success: WorkspaceOutput,
    error: InvalidRequestError,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.qcode.workspace",
        description: "Experimental: may change without compatibility guarantees.",
      }),
    ),
)
