import { expect } from "bun:test"
import { Credential } from "@opencode/core/credential"
import { Integration } from "@opencode/core/integration"
import { ProviderRefresh } from "@opencode/core/plugin/provider/refresh"
import { UsageLimits } from "@opencode/core/usage-limits"
import { Model } from "@opencode/schema/model"
import { Money } from "@opencode/schema/money"
import { Provider } from "@opencode/schema/provider"
import { Effect, Exit, Layer } from "effect"
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)

const unused = () => Effect.die("unused")

const signedIn = Credential.OAuth.make({
  type: "oauth",
  methodID: Integration.MethodID.make("device"),
  access: "console-access",
  refresh: "console-refresh",
  expires: 1,
  metadata: { server: "https://dev.opencode.ai/console", orgID: "wrk_anomaly", orgName: "Anomaly" },
})

const budget = {
  policyID: "policy_engineering",
  ruleID: "rule_astra",
  limitDollars: 20,
  spentDollars: 15,
  scope: "each",
  per: "model",
  modelCount: 1,
  coverage: "models",
  models: [
    {
      providerID: "opencode",
      connectionID: "conn_managed",
      modelID: "gpt-6-astra",
      name: "GPT-6 Astra",
      spentDollars: 15,
    },
  ],
  vendors: [{ id: "openai", name: "OpenAI" }],
  inputPriceAtLeast: 3,
  picked: false,
  shared: false,
  resetsAt: "2026-11-01T00:00:00.000Z",
}

const meter = (status: string, percent: number) => ({ status, percent, resetsAt: "2026-10-24T17:00:00.000Z" })

const goUsage = {
  usage: { rolling: meter("ok", 42), weekly: meter("ok", 18), monthly: meter("rate-limited", 100) },
}

/** Usage limits for a location whose active OpenCode Console connection resolves to `credential`. */
const withLimits = <A, E>(
  credential: Credential.Value | undefined,
  respond: (url: string, request: HttpClientRequest.HttpClientRequest) => Response,
  input: {
    /** Every Console and inference request the limits made. */
    readonly requests?: HttpClientRequest.HttpClientRequest[]
    /** Every provider config reload the limits asked for. */
    readonly refreshes?: string[]
  },
  body: (limits: UsageLimits.Interface) => Effect.Effect<A, E>,
  list: Integration.Interface["list"] = () => Effect.succeed([]),
  resolve: Integration.Interface["connection"]["resolve"] = () => Effect.succeed(credential),
) => {
  const requests = input.requests ?? []
  const refreshes = input.refreshes ?? []
  return Effect.flatMap(UsageLimits.Service, body).pipe(
    Effect.provide(
      UsageLimits.layer.pipe(
        Layer.provide(
          Layer.merge(
            Layer.mock(Integration.Service, {
              revision: () => 0,
              get: unused,
              list,
              connection: {
                active: () =>
                  Effect.succeed(
                    credential && {
                      type: "credential" as const,
                      id: Credential.ID.make("console"),
                      label: "Anomaly",
                      method: "oauth" as const,
                    },
                  ),
                resolve,
                key: unused,
                external: unused,
                activate: unused,
                remove: unused,
                status: unused,
              },
              oauth: { connect: unused, status: unused, complete: unused, cancel: unused },
              command: { connect: unused, status: unused, cancel: unused },
            }),
            Layer.merge(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make((request: HttpClientRequest.HttpClientRequest) =>
                  Effect.sync(() => {
                    requests.push(request)
                    return HttpClientResponse.fromWeb(request, respond(request.url, request))
                  }),
                ),
              ),
              Layer.mock(ProviderRefresh.Service, {
                register: () => Effect.void,
                request: (integrationID) =>
                  Effect.sync(() => {
                    refreshes.push(integrationID)
                  }),
              }),
            ),
          ),
        ),
      ),
    ),
  )
}

/** Reads usage limits once. */
const read = (
  credential: Credential.Value | undefined,
  respond: (url: string) => Response,
  requests: HttpClientRequest.HttpClientRequest[] = [],
  refreshes: string[] = [],
) => withLimits(credential, respond, { requests, refreshes }, (limits) => limits.get())

const readWith = <A, E>(
  credential: Credential.Value | undefined,
  respond: (url: string, request: HttpClientRequest.HttpClientRequest) => Response,
  requests: HttpClientRequest.HttpClientRequest[],
  select: (limits: UsageLimits.Interface) => Effect.Effect<A, E>,
  list: Integration.Interface["list"] = () => Effect.succeed([]),
  resolve: Integration.Interface["connection"]["resolve"] = () => Effect.succeed(credential),
) => withLimits(credential, respond, { requests }, select, list, resolve)

it.effect("reads separate API and Vibe balances with the configured Mistral key", () =>
  Effect.gen(function* () {
    const requests: HttpClientRequest.HttpClientRequest[] = []
    const reset = "2026-12-01T00:00:00Z"
    const result = yield* readWith(
      Credential.Key.make({ type: "key", key: "test-mistral-key" }),
      () =>
        Response.json({
          api_budget: { initial_budget: 0, usage_percentage: 0, currency: "USD", reset_at: reset },
          vibe_budget: { initial_budget: 10, usage_percentage: 25, currency: "USD", reset_at: reset },
        }),
      requests,
      (limits) => limits.mistral(),
    )
    expect(requests.map((request) => [request.url, request.headers.authorization])).toEqual([
      ["https://api.mistral.ai/v1/billing/budget", "Bearer test-mistral-key"],
    ])
    expect(result).toEqual({
      api: { remaining: 0, total: 0, usedPercent: 0, currency: "USD", resetsAt: Date.parse(reset) },
      vibe: { remaining: 7.5, total: 10, usedPercent: 25, currency: "USD", resetsAt: Date.parse(reset) },
    })
  }),
)

it.effect("reads the member's Go allowance and budgets from the Console they signed in to", () =>
  Effect.gen(function* () {
    const requests: HttpClientRequest.HttpClientRequest[] = []
    const refreshes: string[] = []
    const limits = yield* read(
      signedIn,
      (url) => (url.endsWith("/zen/go/v1/usage") ? Response.json(goUsage) : Response.json([budget])),
      requests,
      refreshes,
    )

    expect(limits).toEqual({
      workspace: {
        id: "wrk_anomaly",
        name: "Anomaly",
        usageURL: "https://dev.opencode.ai/console/wrk_anomaly/activity/overview",
      },
      go: {
        rolling: { percent: 42, limited: false, resetsAt: Date.parse("2026-10-24T17:00:00.000Z") },
        weekly: { percent: 18, limited: false, resetsAt: Date.parse("2026-10-24T17:00:00.000Z") },
        monthly: { percent: 100, limited: true, resetsAt: Date.parse("2026-10-24T17:00:00.000Z") },
      },
      budgets: [
        {
          id: "rule_astra",
          limit: Money.USD.make(20),
          spent: Money.USD.make(15),
          scope: "each",
          per: "model",
          coverage: "models",
          models: [
            {
              providerID: Provider.ID.make("opencode"),
              modelID: Model.ID.make("gpt-6-astra"),
              name: "GPT-6 Astra",
              spent: Money.USD.make(15),
            },
          ],
          vendors: ["OpenAI"],
          inputPriceAtLeast: Money.USDPerMillionTokens.make(3),
          picked: false,
          shared: false,
          resetsAt: Date.parse("2026-11-01T00:00:00.000Z"),
        },
      ],
    })
    // A Go allowance is what the provider config may still lack, so the read asks for a reload.
    expect(refreshes).toEqual(["opencode"])
    // Console reads the workspace from x-org-id; inference, which serves Go, from x-opencode-org-id.
    expect(
      requests
        .map((request) => ({
          url: request.url,
          authorization: request.headers.authorization,
          workspace: Object.entries(request.headers).filter(([name]) => name.endsWith("org-id")),
        }))
        .toSorted((a, b) => a.url.localeCompare(b.url)),
    ).toEqual([
      {
        url: "https://dev.opencode.ai/console/api/policies/current-budgets",
        authorization: "Bearer console-access",
        workspace: [["x-org-id", "wrk_anomaly"]],
      },
      {
        url: "https://dev.opencode.ai/zen/go/v1/usage",
        authorization: "Bearer console-access",
        workspace: [["x-opencode-org-id", "wrk_anomaly"]],
      },
    ])
  }),
)

it.effect("asks for a config reload once a minute while Console reports Go", () =>
  Effect.gen(function* () {
    const refreshes: string[] = []
    yield* withLimits(
      signedIn,
      (url) => (url.endsWith("/current-budgets") ? Response.json([]) : Response.json(goUsage)),
      { refreshes },
      (limits) =>
        Effect.gen(function* () {
          yield* limits.get()
          yield* TestClock.adjust("30 seconds")
          yield* limits.get()
          expect(refreshes).toEqual(["opencode"])
          yield* TestClock.adjust("31 seconds")
          yield* limits.get()
        }),
    )

    expect(refreshes).toEqual(["opencode", "opencode"])
  }),
)

it.effect("has no Go allowance or budgets to show where Console refuses them", () =>
  Effect.gen(function* () {
    // Go refuses a workspace without the member's subscription; Console refuses budgets to a service account's key.
    const requests: HttpClientRequest.HttpClientRequest[] = []
    const refreshes: string[] = []
    const limits = yield* read(
      signedIn,
      () => Response.json({ type: "error" }, { status: 403 }),
      requests,
      refreshes,
    )

    expect(limits).toEqual({
      workspace: {
        id: "wrk_anomaly",
        name: "Anomaly",
        usageURL: "https://dev.opencode.ai/console/wrk_anomaly/activity/overview",
      },
      budgets: [],
    })
    // Without Go there is no subscription for the cached config to have missed.
    expect(refreshes).toEqual([])
  }),
)

it.effect("has nothing to show for a location that isn't signed in to OpenCode Console", () =>
  Effect.gen(function* () {
    expect(yield* read(undefined, () => Response.json([budget]))).toBeUndefined()
  }),
)

it.effect("reports a Console that can't answer as unavailable", () =>
  Effect.gen(function* () {
    // Go has nothing to show, so only the Console's failure can fail the read.
    const exit = yield* read(signedIn, (url) =>
      url.endsWith("/current-budgets")
        ? new Response("upstream down", { status: 502 })
        : Response.json({ type: "error" }, { status: 403 }),
    ).pipe(Effect.exit)

    expect(Exit.isFailure(exit) && Exit.findErrorOption(exit)).toMatchObject({
      value: { _tag: "UsageLimits.UnavailableError" },
    })
  }),
)

it.effect("reads each saved Go key separately and keeps a failed account visible", () =>
  Effect.gen(function* () {
    const requests: HttpClientRequest.HttpClientRequest[] = []
    const primary = Credential.ID.make("primary")
    const backup = Credential.ID.make("backup")
    const account = yield* readWith(
      undefined,
      (_, request) =>
        request.headers.authorization === "Bearer backup-key"
          ? new Response(null, { status: 401 })
          : Response.json({
              usage: { rolling: meter("ok", 42), weekly: meter("ok", 18), monthly: meter("rate-limited", 100) },
            }),
      requests,
      (limits) => limits.accounts(),
      () =>
        Effect.succeed([
          {
            id: Integration.ID.make("opencode-go"),
            name: "OpenCode Go",
            methods: [{ type: "key" }],
            connections: [
              { type: "credential", method: "key", id: primary, label: "Primary" },
              { type: "credential", method: "key", id: backup, label: "Backup" },
            ],
          },
        ]),
      (connection) =>
        Effect.succeed(
          Credential.Key.make({
            type: "key",
            key: connection.type === "credential" && connection.id === primary ? "primary-key" : "backup-key",
          }),
        ),
    )
    expect(requests.map((item) => item.headers.authorization).sort()).toEqual([
      "Bearer backup-key",
      "Bearer primary-key",
    ])
    expect(account).toMatchObject([
      {
        label: "Primary",
        active: true,
        status: "available",
        meters: [
          { label: "5-hour limit", window: "5h", usedPercent: 42 },
          { label: "Weekly limit", window: "7d", usedPercent: 18 },
          { label: "Monthly limit", window: "monthly", usedPercent: 100 },
        ],
      },
      { label: "Backup", active: false, status: "unavailable", meters: [] },
    ])
    expect(JSON.stringify(account)).not.toContain("primary-key")
    expect(JSON.stringify(account)).not.toContain("backup-key")
  }),
)

it.effect(
  "reads Codex account windows using their OAuth credentials and leaves token sharing and API keys unsupported",
  () =>
    Effect.gen(function* () {
      const requests: HttpClientRequest.HttpClientRequest[] = []
      const ids = ["codex", "sharing", "api"].map((id) => Credential.ID.make(id))
      const account = yield* readWith(
        undefined,
        () =>
          Response.json({
            plan_type: "plus",
            rate_limit: {
              primary_window: { used_percent: 35, limit_window_seconds: 18000, reset_at: 1793491200 },
              secondary_window: { used_percent: 85, limit_window_seconds: 604800, reset_at: 1794096000 },
            },
          }),
        requests,
        (limits) => limits.accounts(),
        () =>
          Effect.succeed([
            {
              id: Integration.ID.make("openai"),
              name: "OpenAI",
              methods: [{ type: "key" }],
              connections: ids.map((id, index) => ({
                type: "credential",
                id,
                label: id,
                method: index === 2 ? "key" : "oauth",
              })),
            },
          ]),
        (connection) =>
          Effect.succeed(
            Credential.OAuth.make({
              type: "oauth",
              methodID: Integration.MethodID.make(
                connection.type === "credential" && connection.id === ids[0]
                  ? "chatgpt-browser"
                  : "chatgpt-token-sharing",
              ),
              access: "codex-access",
              refresh: "codex-refresh",
              expires: 0,
              metadata: { accountID: "test-account" },
            }),
          ),
      )
      expect(account).toMatchObject([
        {
          status: "available",
          plan: "plus",
          meters: [
            { label: "5-hour limit", window: "5h", usedPercent: 35, resetsAt: 1793491200000 },
            { label: "Weekly limit", window: "7d", usedPercent: 85, resetsAt: 1794096000000 },
          ],
        },
        { status: "unsupported", meters: [] },
        { status: "unsupported", meters: [] },
      ])
      expect(
        requests.map((request) => [request.url, request.headers.authorization, request.headers["chatgpt-account-id"]]),
      ).toEqual([["https://chatgpt.com/backend-api/wham/usage", "Bearer codex-access", "test-account"]])
    }),
)

it.effect("reads only the matching local Codex account's plan windows for token sharing", () =>
  Effect.sync(() => {
    const account = { account: { type: "chatgpt", email: "person@example.test", planType: "plus" } }
    const rateLimits = {
      primary: { usedPercent: 35, windowDurationMins: 300, resetsAt: 1793491200 },
      secondary: { usedPercent: 85, windowDurationMins: 10080, resetsAt: 1794096000 },
    }
    const limits = {
      rateLimits,
      rateLimitsByLimitId: {
        codex: rateLimits,
        additional: { limitName: "Extra", primary: null, secondary: null },
      },
    }
    const plan = UsageLimits.decodeCodexPlan(account, limits)
    expect(UsageLimits.matchingCodexPlan(plan, "PERSON@example.test")).toEqual({
      plan: "plus",
      meters: [
        { label: "5-hour limit", window: "5h", usedPercent: 35, resetsAt: 1793491200000 },
        { label: "Weekly limit", window: "7d", usedPercent: 85, resetsAt: 1794096000000 },
      ],
    })
    expect(UsageLimits.matchingCodexPlan(plan, "someone-else@example.test")).toBeUndefined()
    expect(UsageLimits.decodeCodexPlan({ account: { type: "apiKey" } }, limits)).toBeUndefined()
  }),
)
