import { Effect, Schema } from "effect"
import type { ServiceConfig } from "./service-config"

type Account = NonNullable<ServiceConfig.Info["googleClients"]>[number]
export const origin = (value: string) => {
  const url = URL.parse(value)
  if (!url || url.protocol !== "https:" || ![url.origin, url.origin + "/qcode"].includes(value.replace(/\/$/, "")))
    throw new Error("Paste the HTTPS link from Pairing on your computer")
  return url.origin
}

export async function post<A>(
  account: { origin: string; token?: string },
  path: string,
  schema: Schema.Codec<A>,
  data: object = {},
) {
  const response = await fetch(origin(account.origin) + "/qcode/" + path, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json", ...(account.token && { Authorization: "Bearer " + account.token }) },
    body: JSON.stringify(data),
  })
  if (response.status === 401) throw new Error("Session expired. Sign out and sign in again.")
  if (!response.ok) throw new Error("Could not reach the shared computer")
  return Schema.decodeUnknownSync(schema)(await response.json())
}

const machine = Schema.Struct({ id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{24}$/)), name: Schema.String })
const directory = Schema.Struct({
  email: Schema.String,
  machines: Schema.Array(
    Schema.Union([
      Schema.Struct({ ...machine.fields, online: Schema.Literal(false) }),
      Schema.Struct({
        ...machine.fields,
        online: Schema.Literal(true),
        url: Schema.String,
        password: Schema.String.check(Schema.isPattern(/^qc1_[\w-]{43}$/)),
      }),
    ]),
  ),
})

export const list = (account: Account) =>
  Effect.tryPromise({
    try: async () => {
      const result = await post(account, "machines", directory)
      for (const entry of result.machines)
        if (entry.online && entry.url !== account.origin) throw new Error("Unexpected computer link")
      return result.machines
    },
    catch: (error) => new Error(error instanceof Error ? error.message : "Computer unavailable"),
  })

export const resolveMachine = Effect.fnUntraced(function* (name: string) {
  const { ServiceConfig } = yield* Effect.promise(() => import("./service-config"))
  const accounts = (yield* ServiceConfig.read()).googleClients
  if (!accounts?.length) return yield* Effect.fail(new Error("Run qcode account login first"))
  const matches = (yield* available(accounts)).filter((item) => item.id === name || item.name === name)
  if (matches.length !== 1) return yield* Effect.fail(new Error("Use a unique machine ID from qcode account list"))
  if (!matches[0].online) return yield* Effect.fail(new Error("This computer is offline"))
  return matches[0]
})

export const available = (accounts: readonly Account[]) =>
  Effect.forEach(accounts, (account) => list(account).pipe(Effect.orElseSucceed(() => [])), { concurrency: 4 }).pipe(
    Effect.map((rows) => rows.flat()),
  )
