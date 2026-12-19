export * as SkillEditor from "./skill-editor.js"

import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { mkdir, open, realpath, lstat, rename, unlink, rmdir } from "node:fs/promises"
import path from "node:path"
import { Skill } from "@opencode/core/skill"
import { SkillFile } from "@opencode/core/config/plugin/skill-file"
import { Location } from "@opencode/core/location"
import { Global } from "@opencode/util/global"
import { ConflictError, ForbiddenError, InvalidRequestError, SkillNotFoundError } from "@opencode/protocol/errors"
import { Effect } from "effect"

type Scope = "project" | "user"
type Failure = ConflictError | ForbiddenError | InvalidRequestError | SkillNotFoundError
const invalid = (message: string) => new InvalidRequestError({ message })
const forbidden = () => new ForbiddenError({ message: "This skill is not in an editable local skill root" })
const conflict = (message: string) => new ConflictError({ message })
const revision = (content: string) => createHash("sha256").update(content).digest("hex")
const locks = new Map<string, Promise<void>>()

async function locked<T>(key: string, action: () => Promise<T>): Promise<T> {
  const prior = locks.get(key) ?? Promise.resolve()
  let release!: () => void
  const current = new Promise<void>((resolve) => { release = resolve })
  const tail = prior.then(() => current)
  locks.set(key, tail)
  await prior
  try { return await action() } finally {
    release()
    if (locks.get(key) === tail) locks.delete(key)
  }
}

function roots(project: string, global: Global.Interface): Array<{ scope: Scope; path: string }> {
  return [
    { scope: "project", path: path.join(project, ".opencode", "skills") },
    { scope: "project", path: path.join(project, ".agents", "skills") },
    { scope: "user", path: path.join(global.config, "skills") },
    { scope: "user", path: path.join(global.home, ".agents", "skills") },
  ]
}

function within(root: string, file: string) {
  const relative = path.relative(root, file)
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

// Disallow symbolic links at and below an approved root, including the document itself.
async function checked(root: string, file: string) {
  const base = path.resolve(root)
  const target = path.resolve(file)
  if (!within(base, target)) throw forbidden()
  const rootInfo = await lstat(base).catch(() => undefined)
  const parentInfo = await lstat(path.dirname(base)).catch(() => undefined)
  if (!rootInfo || !parentInfo || rootInfo.isSymbolicLink() || parentInfo.isSymbolicLink()) throw forbidden()
  let current = base
  for (const part of path.relative(base, target).split(path.sep)) {
    current = path.join(current, part)
    const info = await lstat(current).catch(() => undefined)
    if (!info || info.isSymbolicLink()) throw forbidden()
  }
  return target
}

function parsed(root: string, file: string, content: string, id: string) {
  const result = SkillFile.parse(root, file, content)
  if (result._tag !== "Parsed" || result.skill.id !== id) throw invalid("Invalid skill markdown or skill identity")
  return result.skill
}

async function readFile(root: string, file: string) {
  await checked(root, file)
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try { return await handle.readFile({ encoding: "utf8" }) } finally { await handle.close() }
}

export const operation = <A>(run: () => Promise<A>) => Effect.tryPromise({
  try: run,
  catch: (error): Failure => error instanceof ConflictError || error instanceof ForbiddenError || error instanceof InvalidRequestError || error instanceof SkillNotFoundError
    ? error : invalid("Unable to access the local skill file"),
})

export const context = Effect.gen(function* () {
  const location = yield* Location.Service
  const global = Global.make({ config: process.env.OPENCODE_CONFIG_DIR ?? Global.Path.config })
  const skill = yield* Skill.Service
  return { location, global, skill }
})

export async function target(info: Skill.Info, project: string, global: Global.Interface) {
  const source = path.resolve(info.path)
  for (const root of roots(project, global)) {
    const canonical = await realpath(root.path).catch(() => undefined)
    const relative = within(path.resolve(root.path), source) ? path.relative(root.path, source)
      : canonical && within(canonical, source) ? path.relative(canonical, source) : undefined
    if (!relative) continue
    const file = path.join(root.path, relative)
    const content = await readFile(root.path, file)
    parsed(root.path, file, content, info.id)
    return { ...root, file, content }
  }
  throw forbidden()
}

export async function catalog(skills: Skill.Info[], project: string, global: Global.Interface) {
  const result: Array<{ id: string; name: string; description?: string; scope: Scope }> = []
  for (const info of skills) {
    const entry = await target(info, project, global).catch(() => undefined)
    if (entry) result.push({ id: info.id, name: info.name, ...(info.description === undefined ? {} : { description: info.description }), scope: entry.scope })
  }
  return { data: result }
}

export async function save(info: Skill.Info, project: string, global: Global.Interface, input: { content: string; revision: string }) {
  return locked(info.path, async () => {
    const entry = await target(info, project, global)
    if (revision(entry.content) !== input.revision) throw conflict("Skill changed since it was opened")
    parsed(entry.path, entry.file, input.content, info.id)
    const handle = await open(entry.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const current = await handle.readFile({ encoding: "utf8" })
      if (revision(current) !== input.revision) throw conflict("Skill changed since it was opened")
      const mode = (await handle.stat()).mode & 0o777
      const temporary = path.join(path.dirname(entry.file), `.qcode-skill-${crypto.randomUUID()}.tmp`)
      try {
        const output = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, mode)
        try {
          await output.chmod(mode)
          await output.writeFile(input.content, "utf8")
        } finally { await output.close() }
        if (revision(await readFile(entry.path, entry.file)) !== input.revision) throw conflict("Skill changed since it was opened")
        await rename(temporary, entry.file)
      } finally { await unlink(temporary).catch(() => undefined) }
    } finally { await handle.close() }
    return { content: input.content, revision: revision(input.content) }
  })
}

export async function create(project: string, global: Global.Interface, input: { scope: Scope; name: string; content: string }) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.name) || input.name.length > 64) throw invalid("Skill name must use lowercase letters, numbers, and single hyphens")
  const root = roots(project, global).find((entry) => entry.scope === input.scope)!.path
  const file = path.join(root, input.name, "SKILL.md")
  const info = parsed(root, file, input.content, input.name)
  return locked(file, async () => {
    // Create the root one component at a time, refusing links in the project or user skill path.
    const anchor = input.scope === "project" ? project : global.config
    const anchorInfo = await lstat(anchor).catch(() => undefined)
    if (!anchorInfo || anchorInfo.isSymbolicLink()) throw forbidden()
    let current = path.resolve(anchor)
    for (const part of path.relative(current, root).split(path.sep)) {
      current = path.join(current, part)
      await mkdir(current).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error })
      if ((await lstat(current)).isSymbolicLink()) throw forbidden()
    }
    const dir = path.dirname(file)
    try { await mkdir(dir) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw conflict("Skill already exists")
      throw error
    }
    let created: { ino: number; dev: number } | undefined
    try {
      const handle = await open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600)
      try {
        const stat = await handle.stat()
        created = { ino: stat.ino, dev: stat.dev }
        await handle.writeFile(input.content, "utf8")
      } finally { await handle.close() }
    } catch (error) {
      const current = await lstat(file).catch(() => undefined)
      if (created && current && current.ino === created.ino && current.dev === created.dev) await unlink(file).catch(() => undefined)
      await rmdir(dir).catch(() => undefined)
      throw error
    }
    return { id: info.id, name: info.name, content: input.content, revision: revision(input.content) }
  })
}

export function document(content: string) { return { content, revision: revision(content) } }
