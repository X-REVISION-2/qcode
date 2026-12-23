export * as UsageLimits from "./usage-limits.js"

import { Model } from "@opencode/schema/model"
import { Money } from "@opencode/schema/money"
import { Provider } from "@opencode/schema/provider"
import { UsageLimits } from "@opencode/schema/usage-limits"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { httpClient } from "@opencode/util/effect/app-node-platform"
import { Context, Clock, Duration, Effect, Layer, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { ConsoleAccess } from "./console-access.js"
import type { Credential } from "./credential.js"
import { Integration } from "./integration.js"
import { ProviderRefresh } from "./plugin/provider/refresh.js"
import { spawn } from "node:child_process"
import { homedir } from "node:os"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { createInterface } from "node:readline"
import { IntegrationConnection } from "./integration/connection.js"

export const Info = UsageLimits.Info
export type Info = UsageLimits.Info

export class UnavailableError extends Schema.TaggedError<UnavailableError>()("UsageLimits.UnavailableError", {
  message: Schema.String,
}) {}

export interface Interface {
  /** The usage limits of the OpenCode Console workspace this location is signed in to, if it is. */
  readonly mistral: () => Effect.Effect<typeof UsageLimits.Mistral.Type | undefined, UnavailableError>
  readonly get: () => Effect.Effect<Info | undefined, UnavailableError>
  readonly accounts: () => Effect.Effect<UsageLimits.Account[]>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/UsageLimits") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const integrations = yield* Integration.Service
    const http = yield* HttpClient.HttpClient
    const refreshes = yield* ProviderRefresh.Service
    const [codexPlans] = yield* Effect.cachedInvalidateWithTTL(readLocalCodexPlans(http), Duration.seconds(30))
    // A Console config fetched before the workspace subscribed to Go still lacks its provider, so the first read that
    // reports Go asks the provider plugin to reload. Once a minute per workspace keeps checkout polling, which reads
    // this every few seconds, from re-fetching while Console still lags behind the purchase.
    const announced = new Map<string, number>()
    const announce = Effect.fnUntraced(function* (workspaceID: string) {
      const now = yield* Clock.currentTimeMillis
      const last = announced.get(workspaceID)
      if (last !== undefined && now - last < Duration.toMillis(Duration.minutes(1))) return
      announced.set(workspaceID, now)
      yield* refreshes.request("opencode")
    })

    const get = Effect.fn("UsageLimits.get")(function* () {
      const connection = yield* integrations.connection.active(Integration.ID.make("opencode"))
      if (!connection) return undefined
      const credential = yield* integrations.connection
        .resolve(connection)
        .pipe(Effect.mapError((error) => new UnavailableError({ message: error.message })))
      if (!credential || credential.type === "external") return undefined
      const workspaceID = credential.metadata?.orgID
      if (typeof workspaceID !== "string") return undefined
      const server = ConsoleAccess.server(credential)
      const [budgets, go] = yield* Effect.all(
        [readBudgets(http, server, credential), readGo(http, server, credential, workspaceID)],
        { concurrency: 2 },
      ).pipe(
        Effect.timeoutOrElse({
          duration: Duration.seconds(15),
          orElse: () => Effect.fail(new UnavailableError({ message: "OpenCode Console usage limits timed out" })),
        }),
      )
      if (go !== undefined) yield* announce(workspaceID)
      return {
        workspace: {
          id: workspaceID,
          ...(typeof credential.metadata?.orgName === "string" ? { name: credential.metadata.orgName } : {}),
          usageURL: `${server}/${workspaceID}/activity/overview`,
        },
        ...(go === undefined ? {} : { go }),
        budgets,
      }
    })

    const mistral = Effect.fn("UsageLimits.mistral")(function* () {
      const connection = yield* integrations.connection.active(Integration.ID.make("mistral"))
      const credential = connection
        ? yield* integrations.connection
            .resolve(connection)
            .pipe(Effect.mapError(() => new UnavailableError({ message: "Could not resolve the Mistral credential" })))
        : undefined
      const key = credential?.type === "key" ? credential.key : process.env.MISTRAL_API_KEY || process.env.VIBE_KEY
      if (!key) return undefined

      return yield* readMistral(http, key)
    })

    const accounts = Effect.fn("UsageLimits.accounts")(function* () {
      const connections = (yield* integrations.list()).flatMap((integration) => {
        const entries: IntegrationConnection.Info[] = [...integration.connections]
        if (
          integration.id === "mistral" &&
          process.env.VIBE_KEY &&
          !entries.some((entry) => entry.type === "env" && entry.name === "VIBE_KEY")
        ) {
          entries.push({ type: "env", name: "VIBE_KEY" })
        }
        return entries.map((connection, index) => ({ integration, connection, active: index === 0 }))
      })
      let includeCodex = false
      const rows: UsageLimits.Account[] = yield* Effect.forEach(
        connections,
        ({ integration, connection, active }) => {
          const account = {
            integrationID: integration.id,
            connectionID: IntegrationConnection.key(connection),
            provider: integration.name,
            label: connection.type === "credential" ? connection.label : connection.name,
            method: connection.type === "credential" ? connection.method : ("env" as const),
            active,
            usageURL: accountUsageURL(
              integration.id,
              connection.type === "credential" && connection.method === "oauth",
            ),
          }
          const supported =
            (integration.id === "openai" && account.method === "oauth") ||
            (["opencode", "opencode-go", "mistral", "openrouter"].includes(integration.id) &&
              account.method !== "external")
          if (!supported) return Effect.succeed<UsageLimits.Account>({ ...account, status: "unsupported", meters: [] })
          return Effect.gen(function* () {
            const credential = yield* integrations.connection.resolve(connection)
            if (!credential || credential.type === "external")
              return { ...account, status: "unavailable", meters: [] } satisfies UsageLimits.Account
            if (integration.id === "openai" && credential.type === "oauth" && !codexCredential(credential)) {
              if (credential.methodID === "chatgpt-token-sharing" && typeof credential.metadata?.email === "string") {
                includeCodex = true
                const identity = credential.metadata.email
                const plans = yield* codexPlans
                const plan = plans.find((item) => matchingCodexPlan(item, identity))
                if (plan?.meters.length)
                  return {
                    ...account,
                    identity,
                    plan: plan.plan,
                    meters: plan.meters,
                    provider: "OpenAI (Codex plan)",
                    status: "available",
                  } satisfies UsageLimits.Account
                return {
                  ...account,
                  identity,
                  ...(plan ? { provider: "OpenAI (Codex plan)" } : {}),
                  status: plan ? "unavailable" : "unsupported",
                  meters: [],
                } satisfies UsageLimits.Account
              }
              return { ...account, status: "unsupported", meters: [] } satisfies UsageLimits.Account
            }
            const usage = yield* readAccount(http, integration.id, credential)
            return {
              ...account,
              ...(integration.id === "openai" && typeof credential.metadata?.email === "string"
                ? { identity: credential.metadata.email }
                : {}),
              status: usage.meters.length > 0 ? "available" : "unavailable",
              ...usage,
            } satisfies UsageLimits.Account
          }).pipe(
            Effect.timeout(Duration.seconds(15)),
            Effect.orElseSucceed((): UsageLimits.Account => ({ ...account, status: "unavailable", meters: [] })),
          )
        },
        { concurrency: "unbounded" },
      )
      if (!includeCodex) return rows
      // The account chooser may also watch a saved Codex login that is not an inference connection in QCode.
      const plans = yield* codexPlans
      return [
        ...rows,
        ...plans
          .filter((plan) => !rows.some((row) => row.identity && matchingCodexPlan(plan, row.identity)))
          .map(
            (plan): UsageLimits.Account => ({
              integrationID: "openai",
              connectionID: `codex:${plan.sessionID || plan.email}`,
              provider: "OpenAI (Codex plan)",
              label: plan.email,
              identity: plan.email,
              method: "oauth",
              active: false,
              plan: plan.plan,
              status: plan.meters.length ? "available" : "unavailable",
              meters: plan.meters,
              usageURL: accountUsageURL("openai", true),
            }),
          ),
      ]
    })

    return Service.of({ get, mistral, accounts })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Integration.node, ProviderRefresh.node, httpClient],
})

// One budget as `GET /api/policies/current-budgets` describes it.
const ConsoleBudget = Schema.Struct({
  ruleID: Schema.String,
  limitDollars: Schema.Finite,
  spentDollars: Schema.Finite,
  scope: UsageLimits.Budget.fields.scope,
  per: UsageLimits.Budget.fields.per,
  coverage: UsageLimits.Budget.fields.coverage,
  models: Schema.Array(
    Schema.Struct({
      providerID: Schema.String,
      modelID: Schema.String,
      name: Schema.String,
      spentDollars: Schema.optional(Schema.Finite),
    }),
  ),
  vendors: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  inputPriceAtLeast: Schema.optional(Schema.Finite),
  picked: Schema.Boolean,
  shared: Schema.Boolean,
  resetsAt: Schema.DateFromString,
})

const GoMeter = Schema.Struct({
  status: Schema.Literals(["ok", "rate-limited"]),
  percent: Schema.Finite,
  resetsAt: Schema.DateFromString,
})
const GoUsage = Schema.Struct({ usage: Schema.Struct({ rolling: GoMeter, weekly: GoMeter, monthly: GoMeter }) })

/** Every budget covering the member. Console refuses a service account's key with 403, and it has no budgets. */
function readBudgets(http: HttpClient.HttpClient, server: string, credential: Credential.Key | Credential.OAuth) {
  return ConsoleAccess.request(http, {
    url: `${server}/api/policies/current-budgets`,
    headers: ConsoleAccess.headers(credential),
  }).pipe(
    Effect.flatMap((response) =>
      response.status === 403
        ? Effect.succeed([])
        : HttpClientResponse.filterStatusOk(response).pipe(
            Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Array(ConsoleBudget))),
            Effect.map((budgets) =>
              budgets.map((budget) => ({
                id: budget.ruleID,
                limit: Money.USD.make(budget.limitDollars),
                spent: Money.USD.make(budget.spentDollars),
                scope: budget.scope,
                per: budget.per,
                coverage: budget.coverage,
                models: budget.models.map((model) => ({
                  providerID: Provider.ID.make(model.providerID),
                  modelID: Model.ID.make(model.modelID),
                  name: model.name,
                  ...(model.spentDollars === undefined ? {} : { spent: Money.USD.make(model.spentDollars) }),
                })),
                vendors: budget.vendors.map((vendor) => vendor.name),
                ...(budget.inputPriceAtLeast === undefined
                  ? {}
                  : { inputPriceAtLeast: Money.USDPerMillionTokens.make(budget.inputPriceAtLeast) }),
                picked: budget.picked,
                shared: budget.shared,
                resetsAt: budget.resetsAt.getTime(),
              })),
            ),
          ),
    ),
    Effect.scoped,
    Effect.mapError(
      (error) => new UnavailableError({ message: `OpenCode Console budgets are unavailable: ${error.message}` }),
    ),
  )
}

/**
 * The Go allowance, from the inference API that shares the Console's origin. Go refuses (403) a workspace the member
 * doesn't subscribe to Go in, which has no allowance to show.
 */
function readGo(
  http: HttpClient.HttpClient,
  server: string,
  credential: Credential.Key | Credential.OAuth,
  workspaceID?: string,
) {
  return HttpClient.withScope(http)
    .execute(
      HttpClientRequest.get(`${new URL(server).origin}/zen/go/v1/usage`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bearerToken(credential.type === "oauth" ? credential.access : credential.key),
        HttpClientRequest.setHeaders(workspaceID === undefined ? {} : { "x-opencode-org-id": workspaceID }),
      ),
    )
    .pipe(
      Effect.flatMap((response) =>
        response.status === 403
          ? Effect.succeed(undefined)
          : HttpClientResponse.filterStatusOk(response).pipe(
              Effect.flatMap(HttpClientResponse.schemaBodyJson(GoUsage)),
              Effect.map((body) => ({
                rolling: meter(body.usage.rolling),
                weekly: meter(body.usage.weekly),
                monthly: meter(body.usage.monthly),
              })),
            ),
      ),
      Effect.scoped,
      Effect.mapError(
        (error) => new UnavailableError({ message: `OpenCode Go usage is unavailable: ${error.message}` }),
      ),
    )
}

function meter(value: typeof GoMeter.Type) {
  return { percent: value.percent, limited: value.status === "rate-limited", resetsAt: value.resetsAt.getTime() }
}

const MistralMeter = Schema.Struct({
  usage_percentage: Schema.Finite,
  initial_budget: Schema.Finite,
  currency: Schema.optional(Schema.NullOr(Schema.String)),
  reset_at: Schema.DateFromString,
})
const MistralResponse = Schema.Struct({ api_budget: MistralMeter, vibe_budget: MistralMeter })

function mistralBudget(value: typeof MistralMeter.Type) {
  const usedPercent = Math.min(100, Math.max(0, value.usage_percentage))
  const total = Math.max(0, value.initial_budget)
  return {
    usedPercent,
    remaining: total * ((100 - usedPercent) / 100),
    total,
    currency: value.currency && /^[A-Z]{3}$/.test(value.currency) ? value.currency : null,
    resetsAt: value.reset_at.getTime(),
  }
}

function readMistral(http: HttpClient.HttpClient, key: string) {
  return HttpClient.withScope(http)
    .execute(
      HttpClientRequest.get("https://api.mistral.ai/v1/billing/budget").pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bearerToken(key),
      ),
    )
    .pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(MistralResponse)),
      Effect.map((body) => ({ api: mistralBudget(body.api_budget), vibe: mistralBudget(body.vibe_budget) })),
      Effect.scoped,
      Effect.timeout(Duration.seconds(10)),
      Effect.mapError(() => new UnavailableError({ message: "Mistral billing did not return a budget for this key" })),
    )
}

const CodexWindow = Schema.Struct({
  used_percent: Schema.Finite,
  limit_window_seconds: Schema.Finite,
  reset_at: Schema.Finite,
})
const CodexLimit = Schema.Struct({
  primary_window: Schema.optional(Schema.NullOr(CodexWindow)),
  secondary_window: Schema.optional(Schema.NullOr(CodexWindow)),
})
const CodexUsage = Schema.Struct({
  plan_type: Schema.optional(Schema.String),
  rate_limit: Schema.optional(Schema.NullOr(CodexLimit)),
  additional_rate_limits: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          limit_name: Schema.String,
          rate_limit: Schema.optional(Schema.NullOr(CodexLimit)),
        }),
      ),
    ),
  ),
})

const OpenRouterUsage = Schema.Struct({
  data: Schema.Struct({
    usage: Schema.Finite,
    usage_daily: Schema.Finite,
    usage_weekly: Schema.Finite,
    usage_monthly: Schema.Finite,
    limit: Schema.NullOr(Schema.Finite),
    limit_remaining: Schema.NullOr(Schema.Finite),
    limit_reset: Schema.optional(Schema.NullOr(Schema.String)),
  }),
})

function percent(value: number) {
  return Math.max(0, Math.min(100, value))
}

function accountUsageURL(id: string, oauth: boolean) {
  if (id === "openai") return oauth ? "https://chatgpt.com/settings/usage" : "https://platform.openai.com/usage"
  if (id === "mistral") return "https://admin.mistral.ai/organization/billing"
  if (id === "openrouter") return "https://openrouter.ai/activity"
  if (id === "opencode" || id === "opencode-go") return ConsoleAccess.defaultServer
  if (id === "anthropic") return oauth ? "https://claude.ai/settings/usage" : "https://platform.claude.com/usage"
  return undefined
}

function codexCredential(credential: Credential.OAuth) {
  return credential.methodID === "chatgpt-browser" || credential.methodID === "chatgpt-headless"
}

function goMeters(go: UsageLimits.Go | undefined): UsageLimits.AccountMeter[] {
  if (!go) return []
  return [
    { label: "5-hour limit", window: "5h", usedPercent: percent(go.rolling.percent), resetsAt: go.rolling.resetsAt },
    { label: "Weekly limit", window: "7d", usedPercent: percent(go.weekly.percent), resetsAt: go.weekly.resetsAt },
    {
      label: "Monthly limit",
      window: "monthly",
      usedPercent: percent(go.monthly.percent),
      resetsAt: go.monthly.resetsAt,
    },
  ]
}

function codexWindowMeter(
  seconds: number,
  usedPercent: number,
  resetsAt?: number,
  prefix = "",
): UsageLimits.AccountMeter {
  const label =
    seconds === 604800
      ? "Weekly limit"
      : seconds >= 86400 && seconds % 86400 === 0
        ? `${seconds / 86400}-day limit`
        : seconds >= 3600 && seconds % 3600 === 0
          ? `${seconds / 3600}-hour limit`
          : `${Math.max(1, Math.round(seconds / 60))}-minute limit`
  const window =
    prefix !== ""
      ? undefined
      : seconds === 18000
        ? "5h"
        : seconds === 604800
          ? "7d"
          : seconds >= 28 * 86400 && seconds <= 31 * 86400
            ? "monthly"
            : undefined
  return { label: prefix + label, window, usedPercent: percent(usedPercent), resetsAt }
}

function codexMeters(limit: typeof CodexLimit.Type | null | undefined, prefix = ""): UsageLimits.AccountMeter[] {
  if (!limit) return []
  return [limit.primary_window, limit.secondary_window].flatMap((window) =>
    window ? [codexWindowMeter(window.limit_window_seconds, window.used_percent, window.reset_at * 1000, prefix)] : [],
  )
}

const CodexRpc = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.Number,
    result: Schema.optional(Schema.Unknown),
  }),
)
const CodexAccount = Schema.Struct({
  account: Schema.NullOr(
    Schema.Struct({
      type: Schema.String,
      email: Schema.optional(Schema.String),
      planType: Schema.optional(Schema.String),
    }),
  ),
})
const CodexPlanWindow = Schema.Struct({
  usedPercent: Schema.Finite,
  windowDurationMins: Schema.optional(Schema.NullOr(Schema.Finite)),
  resetsAt: Schema.optional(Schema.NullOr(Schema.Finite)),
})
const CodexPlanLimit = Schema.Struct({
  limitName: Schema.optional(Schema.NullOr(Schema.String)),
  primary: Schema.optional(Schema.NullOr(CodexPlanWindow)),
  secondary: Schema.optional(Schema.NullOr(CodexPlanWindow)),
})
const CodexPlanLimits = Schema.Struct({
  rateLimits: Schema.NullOr(CodexPlanLimit),
  rateLimitsByLimitId: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, CodexPlanLimit))),
})

const CodexSessions = Schema.Struct({
  sessions: Schema.Array(
    Schema.Struct({
      sessionId: Schema.String,
      email: Schema.optional(Schema.NullOr(Schema.String)),
      userId: Schema.optional(Schema.NullOr(Schema.String)),
      isActive: Schema.Boolean,
      selectedWorkspaceAccountId: Schema.optional(Schema.NullOr(Schema.String)),
      workspaces: Schema.optional(
        Schema.Array(
          Schema.Struct({
            accountId: Schema.String,
            kind: Schema.optional(Schema.NullOr(Schema.String)),
          }),
        ),
      ),
    }),
  ),
})
const CodexStoredSessions = Schema.fromJsonString(
  Schema.Struct({
    other_sessions: Schema.optional(
      Schema.Array(
        Schema.Struct({
          auth_mode: Schema.optional(Schema.String),
          tokens: Schema.optional(
            Schema.Struct({
              account_id: Schema.optional(Schema.NullOr(Schema.String)),
              access_token: Schema.String,
            }),
          ),
        }),
      ),
    ),
  }),
)
const CodexAccessClaims = Schema.Struct({
  exp: Schema.Finite,
  "https://api.openai.com/auth": Schema.Struct({
    chatgpt_account_id: Schema.String,
    chatgpt_user_id: Schema.String,
    chatgpt_plan_type: Schema.optional(Schema.String),
  }),
  "https://api.openai.com/profile": Schema.Struct({ email: Schema.String }),
})

interface LocalCodexPlan {
  sessionID?: string
  email: string
  plan?: string
  meters: UsageLimits.AccountMeter[]
}

/** Decode the responses of Codex's account/read and account/rateLimits/read RPCs. */
export function decodeCodexPlan(accountResult: unknown, limitResult: unknown): LocalCodexPlan | undefined {
  const account = Option.getOrUndefined(Schema.decodeUnknownOption(CodexAccount)(accountResult))?.account
  const limits = Option.getOrUndefined(Schema.decodeUnknownOption(CodexPlanLimits)(limitResult))
  if (account?.type !== "chatgpt" || !account.email || !limits) return undefined
  const read = (limit: typeof CodexPlanLimit.Type | null | undefined, prefix = "") =>
    [limit?.primary, limit?.secondary].flatMap((window) => {
      if (!window?.windowDurationMins || window.windowDurationMins <= 0) return []
      return [
        codexWindowMeter(
          window.windowDurationMins * 60,
          window.usedPercent,
          window.resetsAt == null ? undefined : window.resetsAt * 1000,
          prefix,
        ),
      ]
    })
  const named = limits.rateLimitsByLimitId ?? {}
  const meters = [
    ...read(named.codex ?? limits.rateLimits),
    ...Object.entries(named).flatMap(([id, limit]) =>
      id === "codex" ? [] : read(limit, `${limit.limitName || id} · `),
    ),
  ]
  if (!meters.length) return undefined
  return { email: account.email, plan: account.planType, meters }
}

/** Never attribute the local Codex login's quota to a different ChatGPT identity. */
export function matchingCodexPlan(plan: LocalCodexPlan | undefined, email: string) {
  if (!plan || plan.email.trim().toLowerCase() !== email.trim().toLowerCase()) return undefined
  return { plan: plan.plan, meters: plan.meters }
}

/** Query the official local Codex app-server, without reading or copying its saved credentials. */
function readLocalCodexSnapshot() {
  return Effect.tryPromise({
    try: (signal) =>
      new Promise<{ active?: LocalCodexPlan; saved: typeof CodexSessions.Type.sessions } | undefined>((resolve) => {
        const child = spawn("codex", ["-c", 'model_provider="openai"', "app-server", "--listen", "stdio://"], {
          cwd: homedir(),
          stdio: ["pipe", "pipe", "ignore"],
          windowsHide: true,
        })
        const lines = createInterface({ input: child.stdout })
        let account: unknown
        let limits: unknown
        let sessions: unknown
        const received = new Set<number>()
        let finished = false

        const finish = (result?: { active?: LocalCodexPlan; saved: typeof CodexSessions.Type.sessions }) => {
          if (finished) return
          finished = true
          signal.removeEventListener("abort", cancel)
          lines.close()
          child.stdin.end()
          child.kill()
          resolve(result)
        }
        const cancel = () => finish()
        const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n")
        child.on("error", cancel)
        child.on("exit", cancel)
        child.stdin.on("error", cancel)
        signal.addEventListener("abort", cancel, { once: true })
        if (signal.aborted) return cancel()

        lines.on("line", (line) => {
          const reply = Option.getOrUndefined(Schema.decodeUnknownOption(CodexRpc)(line))
          if (!reply) return
          if (reply.id === 1) {
            if (reply.result === undefined) return finish()
            send({ method: "initialized" })
            send({ id: 2, method: "account/read", params: { refreshToken: false } })
            send({ id: 3, method: "account/rateLimits/read" })
            send({ id: 4, method: "accountSession/list", params: {} })
          } else if (reply.id === 2) {
            received.add(reply.id)
            account = reply.result
          } else if (reply.id === 3) {
            received.add(reply.id)
            limits = reply.result
          } else if (reply.id === 4) {
            received.add(reply.id)
            sessions = reply.result
          }
          if (received.size === 3) {
            const saved = Option.getOrUndefined(Schema.decodeUnknownOption(CodexSessions)(sessions))?.sessions ?? []
            const active = decodeCodexPlan(account, limits)
            finish({
              active: active ? { ...active, sessionID: saved.find((item) => item.isActive)?.sessionId } : undefined,
              saved,
            })
          }
        })
        send({
          id: 1,
          method: "initialize",
          params: {
            clientInfo: { name: "qcode_usage", title: "Qcode Usage", version: "1.0.0" },
            capabilities: { experimentalApi: true },
          },
        })
      }),
    catch: () => new Error("Could not read local Codex usage"),
  }).pipe(
    Effect.timeout(Duration.seconds(8)),
    Effect.orElseSucceed(() => undefined),
  )
}

/** Read the active account via the official RPC. For extra managed file-backed logins, use only their
 * existing access grants and never switch, refresh or rewrite the Codex credential store. */
function readLocalCodexPlans(http: HttpClient.HttpClient) {
  return Effect.gen(function* () {
    const snapshot = yield* readLocalCodexSnapshot()
    if (!snapshot) return []
    const active: LocalCodexPlan[] = snapshot.active
      ? [snapshot.active]
      : snapshot.saved.flatMap((item) =>
          item.isActive && item.email ? [{ email: item.email, sessionID: item.sessionId, meters: [] }] : [],
        )
    const inactive = snapshot.saved.filter((item) => !item.isActive && item.email)
    if (!inactive.length) return active
    const stored = yield* Effect.tryPromise(() =>
      readFile(path.join(process.env.CODEX_HOME || path.join(homedir(), ".codex"), "auth.json"), "utf8"),
    ).pipe(
      Effect.map(
        (text) => Option.getOrUndefined(Schema.decodeUnknownOption(CodexStoredSessions)(text))?.other_sessions ?? [],
      ),
      Effect.orElseSucceed(() => []),
    )
    const { decodeJwt } = yield* Effect.promise(() => import("jose"))
    const tokens = stored.flatMap((item) => {
      if (item.auth_mode !== "chatgpt" || !item.tokens) return []
      try {
        const claims = Option.getOrUndefined(
          Schema.decodeUnknownOption(CodexAccessClaims)(decodeJwt(item.tokens.access_token)),
        )
        return claims && claims.exp > Date.now() / 1000 ? [{ tokens: item.tokens, claims }] : []
      } catch {
        return []
      }
    })
    const others = yield* Effect.forEach(
      inactive,
      (session) =>
        Effect.gen(function* () {
          const email = session.email!
          const empty: LocalCodexPlan = { email, sessionID: session.sessionId, meters: [] }
          const match = tokens.find(
            ({ tokens, claims }) =>
              claims["https://api.openai.com/profile"].email.toLowerCase() === email.toLowerCase() &&
              claims["https://api.openai.com/auth"].chatgpt_user_id === session.userId &&
              claims["https://api.openai.com/auth"].chatgpt_account_id === session.selectedWorkspaceAccountId &&
              tokens.account_id === session.selectedWorkspaceAccountId,
          )
          if (!match) return empty
          // Workspace-managed accounts may require a routed backend. Leave those to the active app-server.
          const workspace = session.workspaces?.find((item) => item.accountId === session.selectedWorkspaceAccountId)
          const plan = match.claims["https://api.openai.com/auth"].chatgpt_plan_type
          if (workspace?.kind !== "personal" && !["free", "go", "plus", "pro", "prolite"].includes(plan ?? ""))
            return empty
          const usage = yield* readCodexUsage(
            http,
            match.tokens.access_token,
            match.tokens.account_id ?? undefined,
          ).pipe(
            Effect.timeout(Duration.seconds(4)),
            Effect.orElseSucceed(() => undefined),
          )
          return usage ? { ...empty, ...usage } : empty
        }),
      { concurrency: 2 },
    )
    return [...active, ...others]
  })
}

function spendMeter(
  label: string,
  used: number,
  limit?: number,
  resetsAt?: number,
  currency = "USD",
): UsageLimits.AccountMeter {
  return {
    label,
    used,
    limit,
    usedPercent: limit !== undefined && limit > 0 ? percent((used / limit) * 100) : undefined,
    resetsAt,
    currency,
  }
}

function readCodexUsage(http: HttpClient.HttpClient, access: string, accountID?: string) {
  return Effect.gen(function* () {
    // Codex's backend client uses this endpoint with the ChatGPT OAuth grant and workspace header.
    const body = yield* HttpClient.withScope(http)
      .execute(
        HttpClientRequest.get("https://chatgpt.com/backend-api/wham/usage").pipe(
          HttpClientRequest.acceptJson,
          HttpClientRequest.bearerToken(access),
          HttpClientRequest.setHeaders(typeof accountID === "string" ? { "chatgpt-account-id": accountID } : {}),
        ),
      )
      .pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(CodexUsage)),
        Effect.scoped,
      )
    return {
      plan: body.plan_type,
      meters: [
        ...codexMeters(body.rate_limit),
        ...(body.additional_rate_limits ?? []).flatMap((item) => codexMeters(item.rate_limit, `${item.limit_name} · `)),
      ],
    }
  })
}

function readAccount(http: HttpClient.HttpClient, id: string, credential: Credential.Key | Credential.OAuth) {
  return Effect.gen(function* () {
    if (id === "openai" && credential.type === "oauth" && codexCredential(credential))
      return yield* readCodexUsage(
        http,
        credential.access,
        typeof credential.metadata?.accountID === "string" ? credential.metadata.accountID : undefined,
      )
    if (id === "opencode-go" && credential.type === "key")
      return { meters: goMeters(yield* readGo(http, ConsoleAccess.defaultServer, credential)) }
    if (id === "opencode") {
      const workspaceID = credential.metadata?.orgID
      const server = ConsoleAccess.server(credential)
      const [budgets, go] = yield* Effect.all(
        [
          typeof workspaceID === "string"
            ? readBudgets(http, server, credential).pipe(Effect.orElseSucceed(() => []))
            : Effect.succeed([]),
          readGo(http, server, credential, typeof workspaceID === "string" ? workspaceID : undefined).pipe(
            Effect.orElseSucceed(() => undefined),
          ),
        ],
        { concurrency: 2 },
      )
      return {
        meters: [
          ...goMeters(go),
          ...budgets.map((budget) =>
            spendMeter(
              budget.coverage === "all" ? "Workspace budget" : "Model budget",
              budget.spent,
              budget.limit,
              budget.resetsAt,
            ),
          ),
        ],
      }
    }
    if (id === "mistral" && credential.type === "key") {
      const budgets = yield* readMistral(http, credential.key)
      return {
        meters: (["api", "vibe"] as const).map((kind) => {
          const budget = budgets[kind]
          return {
            label: kind === "api" ? "API budget" : "Vibe budget",
            usedPercent: budget.total > 0 ? budget.usedPercent : undefined,
            resetsAt: budget.resetsAt,
            used: budget.total - budget.remaining,
            limit: budget.total,
            currency: budget.currency ?? undefined,
          }
        }),
      }
    }
    if (id === "openrouter" && credential.type === "key") {
      const { data } = yield* HttpClient.withScope(http)
        .execute(
          HttpClientRequest.get("https://openrouter.ai/api/v1/key").pipe(
            HttpClientRequest.acceptJson,
            HttpClientRequest.bearerToken(credential.key),
          ),
        )
        .pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap(HttpClientResponse.schemaBodyJson(OpenRouterUsage)),
          Effect.scoped,
        )
      return {
        meters: [
          ...(data.limit != null && data.limit_remaining != null
            ? [
                {
                  ...spendMeter(
                    `Key limit${data.limit_reset ? ` (${data.limit_reset})` : ""}`,
                    Math.max(0, data.limit - data.limit_remaining),
                    data.limit,
                  ),
                  window: data.limit_reset === "weekly" ? ("7d" as const) : undefined,
                },
              ]
            : []),
          spendMeter("Today", data.usage_daily),
          spendMeter("This week", data.usage_weekly),
          spendMeter("This month", data.usage_monthly),
          spendMeter("Lifetime", data.usage),
        ],
      }
    }
    return { meters: [] }
  })
}
