export * as QcodePolicy from "./policy.js"

import { createHash } from "node:crypto"
import { Project } from "@opencode/schema/project"
import { Effect, Schema } from "effect"
import { KV } from "../kv.js"
import { SessionStore } from "../session/store.js"
import type { SessionSchema } from "../session/schema.js"

export const Policy = Schema.Struct({
  localOnly: Schema.Boolean,
  spendLimit: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThan(0))),
})
export type Policy = typeof Policy.Type
const defaults: Policy = { localOnly: false, spendLimit: null }
const decode = Schema.decodeUnknownOption(Policy)
export const projectDefaultsID = (project: Project.ID, directory: string) =>
  `defaults:${createHash("sha256")
    .update(project === Project.ID.global ? directory : project)
    .digest("hex")}`
const key = (id: string) => `qcode:policy:${id}`

export const root = Effect.fn("QcodePolicy.root")(function* (
  store: SessionStore.Interface,
  session: SessionSchema.Info,
) {
  let current = session
  const visited = new Set<string>()
  while (current.parentID && !visited.has(current.id)) {
    visited.add(current.id)
    const parent = yield* store.get(current.parentID)
    if (!parent) break
    current = parent
  }
  return current
})

export const read = Effect.fn("QcodePolicy.read")(function* (kv: KV.Interface, id: string) {
  const value = yield* kv.get(key(id))
  const parsed = decode(value)
  const initial = parsed._tag === "Some" ? parsed.value : defaults
  const localOnly = yield* kv.get(`${key(id)}:local`)
  const spendLimit = yield* kv.get(`${key(id)}:limit`)
  return {
    localOnly: typeof localOnly === "boolean" ? localOnly : initial.localOnly,
    spendLimit:
      spendLimit === "off"
        ? null
        : typeof spendLimit === "number" && Number.isFinite(spendLimit) && spendLimit > 0
          ? spendLimit
          : initial.spendLimit,
  }
})

export const save = (kv: KV.Interface, id: string, policy: Policy) => kv.set(key(id), policy)
export const remove = (kv: KV.Interface, id: string) =>
  Effect.all([kv.remove(key(id)), kv.remove(`${key(id)}:local`), kv.remove(`${key(id)}:limit`)], { discard: true })

// Independent controls have separate override keys, so two clients editing different controls do not lose each other's changes.
export const patch = Effect.fn("QcodePolicy.patch")(function* (kv: KV.Interface, id: string, changes: Partial<Policy>) {
  if (changes.localOnly !== undefined) yield* kv.set(`${key(id)}:local`, changes.localOnly)
  if (changes.spendLimit !== undefined) yield* kv.set(`${key(id)}:limit`, changes.spendLimit ?? "off")
  return yield* read(kv, id)
})

export const family = Effect.fn("QcodePolicy.family")(function* (
  store: SessionStore.Interface,
  session: SessionSchema.Info,
) {
  const sessions = [session]
  const visited = new Set([session.id])
  for (const parent of sessions) {
    for (const child of yield* store.list({ parentID: parent.id })) {
      if (visited.has(child.id)) continue
      visited.add(child.id)
      sessions.push(child)
    }
  }
  return sessions
})

export function localEndpoint(value: string | undefined) {
  if (!value) return false
  try {
    const url = new URL(value)
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")
    )
  } catch {
    return false
  }
}

export const effective = Effect.fn("QcodePolicy.effective")(function* (
  kv: KV.Interface,
  store: SessionStore.Interface,
  session: SessionSchema.Info,
) {
  const owner = yield* root(store, session)
  return { owner, policy: yield* read(kv, owner.id) }
})

export const inspect = Effect.fn("QcodePolicy.inspect")(function* (
  kv: KV.Interface,
  store: SessionStore.Interface,
  session: SessionSchema.Info,
) {
  const { owner, policy } = yield* effective(kv, store, session)
  const sessions = yield* family(store, owner)
  return { owner, policy, cost: sessions.reduce((sum, item) => sum + item.cost, 0) }
})

export const blocked = Effect.fn("QcodePolicy.blocked")(function* (
  kv: KV.Interface,
  store: SessionStore.Interface,
  session: SessionSchema.Info,
  endpoint: string | undefined,
) {
  const { owner, policy } = yield* effective(kv, store, session)
  if (policy.localOnly && !localEndpoint(endpoint)) {
    return "Local-only session: select a model served on this server's loopback interface, or disable Local-only in Qcode session controls."
  }
  if (policy.spendLimit !== null) {
    const sessions = yield* family(store, owner)
    const spent = sessions.reduce((sum, item) => sum + item.cost, 0)
    if (spent >= policy.spendLimit) {
      return `Qcode spending limit reached ($${spent.toFixed(4)} recorded, $${policy.spendLimit.toFixed(4)} limit). Raise or clear the limit and recover the session to continue.`
    }
  }
})
