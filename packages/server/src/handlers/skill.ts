import { Skill } from "@opencode/core/skill"
import path from "node:path"
import { ConflictError, FileNotFoundError, ForbiddenError, ServiceUnavailableError, SkillLoadError, SkillNotFoundError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"
import { SkillEditor } from "./skill-editor"

export const SkillHandler = HttpApiBuilder.group(Api, "server.skill", (handlers) =>
  handlers
    .handle("skill.editor.list", () => Effect.gen(function* () {
      const ctx = yield* SkillEditor.context
      const skills = yield* ctx.skill.list()
      const local = yield* Effect.filter(skills, (skill) => ctx.skill.origin(skill.id).pipe(Effect.map((origin) => origin?.type === "local-config")))
      return yield* SkillEditor.operation(() => SkillEditor.catalog(local, ctx.location.project.directory, ctx.global))
    }))
    .handle("skill.editor.get", ({ params }) => Effect.gen(function* () {
      const ctx = yield* SkillEditor.context
      const info = yield* ctx.skill.get(params.skillID)
      if (!info) return yield* new SkillNotFoundError({ skill: params.skillID, message: "Skill not found" })
      if ((yield* ctx.skill.origin(params.skillID))?.type !== "local-config") return yield* new ForbiddenError({ message: "This skill is managed by a plugin" })
      const entry = yield* SkillEditor.operation(() => SkillEditor.target(info, ctx.location.project.directory, ctx.global))
      return SkillEditor.document(entry.content)
    }))
    .handle("skill.editor.save", ({ params, payload }) => Effect.gen(function* () {
      const ctx = yield* SkillEditor.context
      const info = yield* ctx.skill.get(params.skillID)
      if (!info) return yield* new SkillNotFoundError({ skill: params.skillID, message: "Skill not found" })
      if ((yield* ctx.skill.origin(params.skillID))?.type !== "local-config") return yield* new ForbiddenError({ message: "This skill is managed by a plugin" })
      const document = yield* SkillEditor.operation(() => SkillEditor.save(info, ctx.location.project.directory, ctx.global, payload))
      yield* ctx.skill.refreshLocal()
      return document
    }))
    .handle("skill.editor.create", ({ payload }) => Effect.gen(function* () {
      const ctx = yield* SkillEditor.context
      if (!(yield* ctx.skill.localReady())) return yield* new ServiceUnavailableError({ message: "Local skills are still loading", service: "skill" })
      const existing = yield* ctx.skill.get(Skill.ID.make(payload.name))
      if (existing) return yield* new ConflictError({ message: "Skill ID already exists" })
      const document = yield* SkillEditor.operation(() => SkillEditor.create(ctx.location.project.directory, ctx.global, payload))
      yield* ctx.skill.refreshLocal(payload.scope === "project" ? path.join(ctx.location.project.directory, ".opencode", "skills") : path.join(ctx.global.config, "skills"))
      return document
    }))
    .handle("skill.list", () => response(Skill.Service.use((skill) => skill.list())))
    .handle("skill.file", (ctx) =>
      Effect.gen(function* () {
        const skills = yield* Skill.Service
        // The path after /api/experimental/skill/<id>/file/.
        const raw = new URL(ctx.request.url, "http://localhost").pathname.split("/").slice(6).join("/")
        const notFound = new FileNotFoundError({ path: raw, message: `File not found: ${raw}` })
        const file = yield* Effect.try({
          try: () => Skill.parseFilePath(decodeURIComponent(raw)),
          catch: () => notFound,
        })
        if (!file) return yield* notFound
        return yield* skills.read(ctx.params.skillID, file).pipe(
          Effect.catchTags({
            "Skill.NotFoundError": (error) =>
              Effect.fail(
                new SkillNotFoundError({ skill: ctx.params.skillID, message: `Skill not found: ${error.skill}` }),
              ),
            "Skill.FileNotFoundError": (error) =>
              Effect.fail(new FileNotFoundError({ path: error.file, message: `File not found: ${error.file}` })),
            "Skill.LoadError": (error) =>
              Effect.fail(new SkillLoadError({ skill: ctx.params.skillID, message: error.message })),
          }),
        )
      }),
    ),
)
