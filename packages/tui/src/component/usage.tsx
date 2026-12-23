import { GoRefusal } from "@opencode/schema/go-refusal"
import type { ModelInfo, SessionMessageAssistant, UsageLimitsAccountMeter } from "@opencode/client"
import { SessionStats } from "@opencode/schema/session-stats"
import { openUrl } from "@opencode/util/open"
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { useClient } from "../context/client"
import { useData } from "../context/data"
import { Keymap } from "../context/keymap"
import { useLocal } from "../context/local"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import { useStorage } from "../context/storage"
import { SplitBorder } from "../ui/border"
import { Link } from "../ui/link"
import { DIALOG_LIST_INSET, DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import {
  formatDollars,
  formatDay,
  formatReset,
  goActionLabel,
  goWindowName,
  limitScope,
  modelUsage,
  goLimitLink,
  goLimitName,
  refusalReset,
  retryReset,
  servedByConsole,
  usageLevel,
  quotaProviders,
  selectQuotaMetric,
  type ModelUsage,
} from "../util/usage-limits"

/**
 * The OpenCode Console limits on this location's models. Limits load once; `refresh` reloads them, since spend moves
 * with every request, and keeps showing the ones already loaded meanwhile.
 */
export function useUsageLimits() {
  const data = useData()
  const location = useLocation()
  const ref = () => location.ref ?? data.location.default()
  const providers = createMemo(() => new Map((data.location.provider.list(ref()) ?? []).map((item) => [item.id, item])))
  const info = () => data.location.usage.limits(ref())
  const usage = (model: ModelInfo) => {
    const value = info()
    return value ? modelUsage(value, model, providers().get(model.providerID)) : undefined
  }
  return {
    /** Undefined until loaded, and null when the location isn't signed in to OpenCode Console. */
    info,
    load: (refresh = false) => {
      if (refresh) data.location.usage.invalidate(ref())
      void data.location.usage.sync(ref()).catch(() => undefined)
    },
    models: () => data.location.model.list(ref()) ?? [],
    usage,
    /** The workspace's Go allowance, shown at the top of `/usage`. */
    go: () => info()?.go,
    served: (providerID: string) => servedByConsole(providers().get(providerID)),
    /** Whether OpenCode Console serves the provider, Go included. */
    fromConsole: (providerID: string) => providers().get(providerID)?.integrationID === "opencode",
    /** A paid model OpenCode Console serves without any limit on it. */
    unlimited: (model: ModelInfo) =>
      Boolean(info()) &&
      servedByConsole(providers().get(model.providerID)) &&
      !model.cost.every((cost) => cost.input === 0) &&
      usage(model) === undefined,
  }
}

export function useAccountUsage() {
  const data = useData()
  const location = useLocation()
  const client = useClient()
  const ref = () => location.ref ?? data.location.default()
  const resource = data.location.usage.accounts
  return {
    accounts: () => resource.list(ref()),
    ref,
    load(refresh = false) {
      const target = ref()
      if (client.connection.status() !== "connected") return
      if (refresh) resource.invalidate(target)
      void resource.sync(target).catch(() => undefined)
    },
  }
}

export const USAGE_INDICATOR_WIDTH = 9

export function UsageIndicator() {
  const usage = useAccountUsage()
  const data = useData()
  const local = useLocal()
  const theme = useTheme()
  const dialog = useDialog()
  const toast = useToast()
  const [prefs, update] = useStorage().store<{ provider?: string; metric?: string }>("weekly-usage", { initial: {} })
  createEffect(() => usage.load())
  const timer = setInterval(() => usage.load(true), 120_000)
  onCleanup(() => clearInterval(timer))

  const providers = createMemo(() => quotaProviders(usage.accounts() ?? []))
  const selected = createMemo(() => {
    const items = providers()
    const model = local.model.current()
    const provider = data.location.provider.list(usage.ref())?.find((item) => item.id === model?.providerID)
    const current = items.find(
      (item) => item.account.active && item.account.integrationID === (provider?.integrationID ?? model?.providerID),
    )
    return (
      items.find((item) => item.id === prefs.provider) ??
      items.find((item) => item.account.active && item.account.integrationID === prefs.provider) ??
      (selectQuotaMetric(current) ? current : items.find((item) => selectQuotaMetric(item))) ??
      current ??
      items[0]
    )
  })
  const metric = () => selectQuotaMetric(selected(), prefs.metric)
  const remaining = () => metric()?.remaining
  const ring = () => {
    const value = remaining()
    return value === undefined ? "◌" : (["○", "◔", "◑", "◕", "●"][Math.round(value / 25)] ?? "○")
  }
  const color = () => {
    const value = remaining()
    return value === undefined || value > 15
      ? theme.text.muted
      : value > 0
        ? theme.text.feedback.warning.base
        : theme.text.feedback.error.base
  }
  const open = () => {
    usage.load(true)
    dialog.replace(() => (
      <DialogSelect<{ provider: string; metric?: string }>
        title="Usage provider & metric"
        options={providers().flatMap((item) => {
          const provider = item.id
          const category = item.title
          const options: {
            title: string
            category: string
            value: { provider: string; metric?: string }
            footer: string
            disabled: boolean
          }[] = item.metrics.map((entry) => ({
            title: entry.meter.label,
            category,
            value: { provider, metric: entry.meter.label },
            footer:
              entry.remaining === undefined
                ? entry.meter.used === undefined
                  ? "Unavailable"
                  : formatDollars(entry.meter.used)
                : `${Math.round(entry.remaining)}% left`,
            disabled: entry.remaining === undefined,
          }))
          if (!selectQuotaMetric(item)) {
            options.unshift({
              title: "Usage unavailable",
              category,
              value: { provider, metric: undefined },
              footer: "Unavailable",
              disabled: false,
            })
          }
          return options
        })}
        current={selected() ? { provider: selected()!.id, metric: metric()?.meter.label } : undefined}
        onSelect={({ value }) => {
          void update((draft) => {
            draft.provider = value.provider
            draft.metric = value.metric
          }).catch(toast.error)
          dialog.clear()
        }}
      />
    ))
  }

  return (
    <box
      id="usage-indicator"
      width={USAGE_INDICATOR_WIDTH}
      height={1}
      flexShrink={0}
      alignItems="center"
      justifyContent="center"
      onMouseUp={open}
    >
      <text fg={color()} selectable={false}>
        {ring()} {remaining() === undefined ? "—" : `${Math.round(remaining()!)}%`}
      </text>
    </box>
  )
}

/** How a model's limits read where they are short on space: nothing while there's plenty left. */
export function limitLabel(usage: ModelUsage | undefined, model: ModelInfo) {
  if (!usage) return undefined
  const level = usageLevel(usage, model)
  if (level === "plenty") return undefined
  if (level === "reached") return { text: "Limit reached", danger: true }
  return { text: `${formatDollars(usage.left)} left`, danger: level === "out" }
}

export function DialogProviderUsage() {
  const client = useClient()
  const data = useData()
  const location = useLocation()
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const [result, statsActions] = createResource(() =>
    client.api.experimental.session
      .stats(
        { from: Date.now() - SessionStats.providerUsageWindow, tools: "none" },
        { signal: AbortSignal.timeout(15_000) },
      )
      .then(
        (stats) => stats.models,
        () => null,
      ),
  )
  const accountUsage = useAccountUsage()
  const accounts = accountUsage.accounts
  onMount(() => accountUsage.load(true))
  const names = createMemo(
    () =>
      new Map(
        (data.location.provider.list(location.ref ?? data.location.default()) ?? []).map((provider) => [
          provider.id,
          provider.name,
        ]),
      ),
  )
  const rows = createMemo(() => SessionStats.providerUsage(result() ?? []))
  const number = new Intl.NumberFormat()
  const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 4 })
  const totalTokens = () => rows().reduce((sum, row) => sum + row.tokens, 0)
  const totalCost = () => rows().reduce((sum, row) => sum + row.cost, 0)
  const height = () => Math.max(1, Math.floor(dimensions().height * 0.75) - 7)

  let scroll: ScrollBoxRenderable | undefined
  const openLimits = () => dialog.replace(() => <DialogUsage />)
  const refresh = () => {
    accountUsage.load(true)
    void statsActions.refetch()
  }
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "return", title: "OpenCode limits", group: "Dialog", run: openLimits },
      { bind: "r", title: "Refresh usage", group: "Dialog", run: refresh },
      {
        bind: "m",
        title: "Open Mistral billing",
        group: "Dialog",
        run: () => void openUrl("https://admin.mistral.ai/organization/billing").catch(() => undefined),
      },
      { bind: "escape", title: "Close usage", group: "Dialog", run: () => dialog.clear() },
      { bind: "up", title: "Scroll usage up", group: "Dialog", run: () => scroll?.scrollBy(-1) },
      { bind: "down", title: "Scroll usage down", group: "Dialog", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: "Previous usage page", group: "Dialog", run: () => scroll?.scrollBy(-height()) },
      { bind: "pagedown", title: "Next usage page", group: "Dialog", run: () => scroll?.scrollBy(height()) },
    ],
  }))

  return (
    <DialogLayout
      header={<DialogHeader title="Usage" onClose={() => dialog.clear()} />}
      footer={{
        actions: {
          primary: [
            { title: "Refresh", key: "r", onTrigger: refresh },
            { title: "Console limits", key: "enter", onTrigger: openLimits },
          ],
        },
      }}
    >
      <scrollbox ref={(value) => (scroll = value)} maxHeight={height()}>
        <box gap={1}>
          <box gap={1}>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
              Accounts & API keys
            </text>
            <Switch>
              <Match when={accounts() === undefined}>
                <text fg={theme.text.muted}>Checking live provider limits…</text>
              </Match>
              <Match when={accounts() === null}>
                <text fg={theme.text.feedback.error.base} wrapMode="word">
                  Could not load account usage. Press R to retry.
                </text>
              </Match>
              <Match when={accounts()?.length === 0}>
                <text fg={theme.text.muted} wrapMode="word">
                  No connected accounts. Use /connect to add one.
                </text>
              </Match>
              <Match when={true}>
                <For each={accounts() ?? []}>
                  {(account) => (
                    <box gap={1}>
                      <box>
                        <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="word">
                          {account.provider}
                          {account.label !== account.provider ? ` · ${account.label}` : ""}
                        </text>
                        <text fg={theme.text.muted} wrapMode="word">
                          {account.method === "oauth"
                            ? "Account"
                            : account.method === "external"
                              ? "External credentials"
                              : "API key"}
                          {account.plan ? ` · ${account.plan}` : ""}
                          {account.active ? " · Active" : " · Saved"}
                        </text>
                      </box>
                      <Switch>
                        <Match when={account.status === "unsupported"}>
                          <text fg={theme.text.muted} wrapMode="word">
                            Live quota unavailable for this provider. See recorded usage below.
                          </text>
                        </Match>
                        <Match when={account.status === "unavailable"}>
                          <text fg={theme.text.muted} wrapMode="word">
                            Provider did not return a quota for this connection.
                          </text>
                        </Match>
                        <Match when={true}>
                          <For each={account.meters}>{(meter) => <AccountUsageMeter meter={meter} />}</For>
                        </Match>
                      </Switch>
                      <Show when={account.usageURL}>
                        {(url) => (
                          <Link href={url()} fg={theme.text.muted}>
                            Manage usage ↗
                          </Link>
                        )}
                      </Show>
                    </box>
                  )}
                </For>
              </Match>
            </Switch>
          </box>
          <box gap={1}>
            <box>
              <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                Recorded usage · Last 30 days
              </text>
              <text fg={theme.text.muted} wrapMode="word">
                Across projects on this server, grouped by provider.
              </text>
            </box>
            <Switch>
              <Match when={result.loading}>
                <text fg={theme.text.muted}>Loading usage history…</text>
              </Match>
              <Match when={result() === null}>
                <text fg={theme.text.feedback.error.base}>Could not load recorded usage. Press R to retry.</text>
              </Match>
              <Match when={rows().length === 0}>
                <text fg={theme.text.muted}>No usage recorded.</text>
              </Match>
              <Match when={true}>
                <box>
                  <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="word">
                    {number.format(totalTokens())} tokens · {money.format(totalCost())} recorded cost
                  </text>
                  <For each={rows()}>
                    {(row) => (
                      <text fg={theme.text.base} wrapMode="word">
                        {names().get(row.providerID) ?? row.providerID} · {number.format(row.tokens)} tokens ·{" "}
                        {money.format(row.cost)}
                      </text>
                    )}
                  </For>
                  <text fg={theme.text.muted} wrapMode="word">
                    Subscription or unpriced usage may have $0 recorded cost.
                  </text>
                </box>
              </Match>
            </Switch>
          </box>
        </box>
      </scrollbox>
    </DialogLayout>
  )
}

function AccountUsageMeter(props: { meter: UsageLimitsAccountMeter }) {
  const theme = useTheme().surface("dialog")
  const remaining = () => (props.meter.usedPercent === undefined ? undefined : 100 - props.meter.usedPercent)
  const filled = () => Math.round((remaining() ?? 0) / 5)
  const format = (value: number) =>
    props.meter.currency
      ? new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: props.meter.currency,
          maximumFractionDigits: 4,
        }).format(value)
      : new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(value)
  return (
    <box>
      <text fg={theme.text.base} wrapMode="word">
        {props.meter.label}
      </text>
      <Show when={remaining() !== undefined}>
        <text fg={theme.text.base}>
          <span style={{ fg: remaining() === 0 ? theme.text.feedback.error.base : theme.text.base }}>
            {"█".repeat(filled())}
          </span>
          <span style={{ fg: theme.text.muted }}>{"░".repeat(20 - filled())}</span> {Math.round(remaining() ?? 0)}% left
        </text>
      </Show>
      <Show when={props.meter.used !== undefined || props.meter.resetsAt !== undefined}>
        <text fg={theme.text.muted} wrapMode="word">
          {props.meter.used !== undefined
            ? format(props.meter.used) +
              (props.meter.limit !== undefined ? ` of ${format(props.meter.limit)}` : "") +
              " used"
            : ""}
          {props.meter.used !== undefined && props.meter.resetsAt !== undefined ? " · " : ""}
          {props.meter.resetsAt !== undefined ? `Resets ${formatReset(props.meter.resetsAt)}` : ""}
        </text>
      </Show>
    </box>
  )
}

/** The models the workspace limits, with what each has left. */
export function DialogUsage() {
  const limits = useUsageLimits()
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  onMount(() => limits.load(true))
  const key = (model: ModelInfo) => `${model.providerID}/${model.id}`
  const rows = createMemo(() =>
    limits
      .models()
      .flatMap((model) => {
        const usage = limits.usage(model)
        return usage ? [{ model, usage, level: usageLevel(usage, model) }] : []
      })
      .toSorted((a, b) => a.model.name.localeCompare(b.model.name)),
  )
  // The Go allowance comes first, above the Console limits.
  const go = createMemo(() => {
    const value = limits.go()
    if (!value) return []
    return GO_WINDOWS.map(([window, title]) => ({ title, value: `go:${window}`, meter: value[window] }))
  })
  // Spend shared between models would look counted twice on every row, so only the selected one shows it.
  const [active, setActive] = createSignal<string>()
  const selected = () => active() ?? go()[0]?.value ?? (rows()[0] ? key(rows()[0].model) : undefined)
  const resets = () => Math.min(...rows().map((row) => row.usage.resetsAt))

  return (
    <Switch>
      <Match when={limits.info()}>
        {(info) => (
          <DialogSelect
            title="Usage"
            description={[
              info().workspace.name ? `Workspace: ${info().workspace.name}` : undefined,
              rows().length > 0
                ? `${go().length > 0 ? "Console limits reset" : "Resets"} ${formatReset(resets())}`
                : undefined,
            ]
              .filter(Boolean)
              .join(" · ")}
            placeholder="Search models"
            options={[
              ...go().map((row) => ({
                title: row.title,
                value: row.value,
                category: "OpenCode Go",
                description: `resets ${formatReset(row.meter.resetsAt)}`,
                footer: `${Math.round(row.meter.percent)}% used`,
                footerColor: row.meter.limited ? theme.text.feedback.error.base : undefined,
              })),
              ...rows().map((row) => ({
                title: row.model.name,
                value: key(row.model),
                category: go().length > 0 ? "Console limits" : undefined,
                footer: selected() === key(row.model) ? `${formatDollars(row.usage.left)} left` : undefined,
                footerColor:
                  row.level === "out" || row.level === "reached" ? theme.text.feedback.error.base : undefined,
                onSelect: () => dialog.replace(() => <DialogUsageModel model={row.model} />),
              })),
            ]}
            onMove={(option) => setActive(option.value)}
            emptyView={
              <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
                <text fg={theme.text.muted} wrapMode="word">
                  No limits apply to your models. Paid models stop only if the workspace runs out of credits.
                </text>
              </box>
            }
          />
        )}
      </Match>
      <Match when={limits.info() === null}>
        <DialogLayout header={<DialogHeader title="Usage" />}>
          <text fg={theme.text.muted} wrapMode="word">
            Sign in to OpenCode Console with /connect to see your workspace's usage limits.
          </text>
        </DialogLayout>
      </Match>
      <Match when={true}>
        <DialogLayout header={<DialogHeader title="Usage" />}>
          <text fg={theme.text.muted}>Loading…</text>
        </DialogLayout>
      </Match>
    </Switch>
  )
}

/** Every limit on one model, the one setting what's left marked. */
export function DialogUsageModel(props: { model: ModelInfo }) {
  const limits = useUsageLimits()
  const theme = useTheme().surface("dialog")
  const usage = () => limits.usage(props.model)
  const short = () => {
    const value = usage()
    if (!value) return false
    const level = usageLevel(value, props.model)
    return level === "out" || level === "reached"
  }
  const workspace = () => limits.info()?.workspace.name

  return (
    <DialogLayout
      header={
        <DialogHeader
          titleView={
            <text fg={theme.text.base}>
              <span style={{ fg: theme.text.muted }}>Usage › </span>
              {props.model.name}
            </text>
          }
        />
      }
    >
      <Show when={usage()} fallback={<text fg={theme.text.muted}>No limits apply to {props.model.name}.</text>}>
        {(value) => (
          <box gap={1}>
            <box>
              <text fg={short() ? theme.text.feedback.error.base : theme.text.base} attributes={TextAttributes.BOLD}>
                {formatDollars(value().left)} remaining
              </text>
              <text fg={theme.text.muted}>Resets {formatReset(value().resetsAt)}</text>
            </box>
            <box>
              <text fg={theme.text.muted}>Limits</text>
              <For each={value().limits}>
                {(item, index) => (
                  <box>
                    <text fg={theme.text.base}>
                      <span
                        style={{
                          fg:
                            index() > 0
                              ? theme.text.muted
                              : value().reached
                                ? theme.text.feedback.error.base
                                : theme.text.feedback.warning.base,
                        }}
                      >
                        {index() === 0 ? "•" : "-"}{" "}
                      </span>
                      {formatDollars(item.spent)} used of {formatDollars(item.budget.limit)}
                    </text>
                    <box paddingLeft={2}>
                      <text fg={theme.text.muted} wrapMode="word">
                        {limitScope(item.budget, workspace())}
                      </text>
                    </box>
                  </box>
                )}
              </For>
            </box>
          </box>
        )}
      </Show>
    </DialogLayout>
  )
}

const GO_WINDOWS = [
  ["rolling", "5-hour"],
  ["weekly", "Weekly"],
  ["monthly", "Monthly"],
] as const

// Each warning shows once per model while OpenCode runs, however many sessions use the model.
const warned = new Set<string>()

/** Reloads limits as the session's turns end, and warns once as the selected model runs low and once at its limit. */
export function useUsageAlerts(sessionID: () => string) {
  const data = useData()
  const local = useLocal()
  const toast = useToast()
  const keymap = Keymap.use()
  const dialog = useDialog()
  const limits = useUsageLimits()
  onCleanup(
    data.on("session.execution.succeeded", (event) => {
      if (event.data.sessionID === sessionID() && limits.info()) limits.load(true)
    }),
  )
  createEffect(() => {
    const selected = local.model.current()
    const model = limits
      .models()
      .find((item) => item.providerID === selected?.providerID && item.id === selected?.modelID)
    const usage = model && limits.usage(model)
    if (!model || !usage) return
    const level = usageLevel(usage, model)
    if (level === "plenty") return
    const key = `${model.providerID}/${model.id}:${level === "reached" ? "reached" : "low"}`
    if (warned.has(key)) return
    warned.add(key)
    if (level === "reached") {
      toast.show({
        title: `${model.name} limit reached`,
        message: `Resets ${formatReset(usage.resetsAt)}`,
        variant: "error",
        action: { label: "Switch model", run: () => keymap.dispatch("model.list") },
      })
      return
    }
    toast.show({
      title: `Running low on ${model.name}`,
      message: `${formatDollars(usage.left)} left · resets ${formatReset(usage.resetsAt)}`,
      variant: "warning",
      action: { label: "View usage", run: () => dialog.replace(() => <DialogUsage />) },
    })
  })
}

/** Why a turn stopped at a usage limit or for lack of credits, and how to keep going; nothing for other errors. */
export function useLimitNotice(message: () => SessionMessageAssistant) {
  const limits = useUsageLimits()
  const shortcut = Keymap.useShortcut("model.list")
  return createMemo(() => {
    const value = message()
    const error = value.error
    if (!error) return
    const reset = refusalReset(error) ?? retryReset(error, value.time.completed ?? value.time.created)
    const resets = reset === undefined ? "" : `Resets ${formatReset(reset)}. `
    const name =
      limits.models().find((item) => item.providerID === value.model.providerID && item.id === value.model.id)?.name ??
      value.model.id
    const go = goNotice(error, resets, limits.fromConsole(value.model.providerID))
    if (go) return { ...go, key: shortcut() ?? "/models" }
    if (error.type === "provider.go-limit")
      return {
        title: `OpenCode Go ${[goLimitName(error), "usage limit reached"].filter(Boolean).join(" ")}`,
        body: `${resets}Switch to a free model with`,
        key: shortcut() ?? "/models",
        link: { label: "Or turn on Extra Usage on your Go page to keep going now:", href: goLimitLink(error) },
      }
    if (error.type === "provider.model-budget-limit")
      return { title: `${name} usage limit reached`, body: `${resets}Switch model with`, key: shortcut() ?? "/models" }
    if (error.type === "provider.budget-limit")
      return {
        title: "Usage limit reached",
        body: `${resets}Paid models are paused. Switch to a free model with`,
        key: shortcut() ?? "/models",
      }
    if (error.status === 402 && limits.served(value.model.providerID))
      return {
        title: `${limits.info()?.workspace.name ?? "Your workspace"} is out of credits`,
        body: "Paid models are paused until an admin adds credits in OpenCode Console.",
      }
    return undefined
  })
}

/**
 * A Go refusal, usage limit or empty balance says what happened, when Go comes back, and links the steps OpenCode
 * Console offers in its metadata. Without an offered step it is left to the notice or error line shown before, except
 * that a limit or empty balance names who can take the step.
 */
function goNotice(error: NonNullable<SessionMessageAssistant["error"]>, resets: string, fromConsole: boolean) {
  // Console's free limit says the workspace has Go while this client is still on a free model: the fix is to pick a
  // Go model, not a step in Console's metadata.
  if (error.type === "provider.go-active")
    return { title: "OpenCode Go is active", body: "Switch to an OpenCode Go model with" }
  // Any provider can answer 402 with a body, so only OpenCode Console's own gets Go's wording.
  const funding = error.status === 402 && fromConsole
  if (!funding && error.type !== "provider.go-limit" && error.type !== "provider.go-access") return
  const refusal = GoRefusal.decode(error.response?.body)
  if (!refusal) return
  const plan = GoRefusal.planName(refusal.product)
  const links = [refusal.action, refusal.secondary].flatMap((action) =>
    action ? [{ label: `${goActionLabel(action.kind, plan)}:`, href: action.url }] : [],
  )
  // Console offers no step to a plain member or a service key, only who can take it, so the notice says the same.
  const admin = (text: string) => (links.length > 0 ? "" : `${text} `)
  if (funding) {
    if (refusal.source === undefined || (links.length === 0 && refusal.workspace === undefined)) return
    const title = refusal.source === "go_balance" ? "OpenCode Go limit used up" : "Your balance is empty"
    const empty = refusal.source === "go_balance" ? "Your balance has run out. " : ""
    return {
      title,
      body: `${empty}${admin("An owner or admin can add balance.")}Switch to a free model with`,
      links,
    }
  }
  if (error.type === "provider.go-limit") {
    const title = `OpenCode ${plan} ${[goWindowName(refusal.limitName), "limit reached"].filter(Boolean).join(" ")}`
    if (links.length === 0 && refusal.workspace === undefined) return
    return {
      title,
      body: `${resets}${admin("An owner or admin can turn on Use balance.")}Switch to a free model with`,
      links,
    }
  }
  if (links.length === 0) return
  const body = (text: string) => ({ body: `${text} Switch to a free model with`, links })
  if (refusal.reason === "ended")
    return { title: `OpenCode ${plan} has ended`, ...body("Your sessions and settings are unchanged.") }
  if (refusal.reason === "paused")
    return refusal.resumesAt === undefined
      ? { title: `OpenCode ${plan} is paused`, ...body("It resumes on its own at the end of the pause.") }
      : {
          title: `OpenCode ${plan} is paused until ${formatDay(refusal.resumesAt)}`,
          ...body("It resumes on its own then."),
        }
  if (refusal.reason === "lapsed")
    return {
      title: `OpenCode ${plan} is waiting for its renewal`,
      ...body(
        refusal.action?.kind === "pay"
          ? `${plan} comes back as soon as next month is paid.`
          : `${plan} comes back once the payment method is updated.`,
      ),
    }
  return undefined
}

export function UsageLimitNotice(props: {
  notice: {
    title: string
    body: string
    key?: string
    link?: { label: string; href: string }
    links?: ReadonlyArray<{ label: string; href: string }>
  }
}) {
  const theme = useTheme()
  return (
    <box
      marginLeft={2}
      border={["left"]}
      customBorderChars={SplitBorder.customBorderChars}
      borderColor={theme.border.base}
      paddingLeft={1}
      paddingTop={1}
      paddingBottom={1}
    >
      <text fg={theme.text.base}>{props.notice.title}</text>
      <text fg={theme.text.muted} wrapMode="word">
        {props.notice.body}
        <Show when={props.notice.key}>
          {(key) => (
            <>
              {" "}
              <span style={{ fg: theme.text.base }}>{key()}</span> to continue.
            </>
          )}
        </Show>
      </text>
      <Show when={props.notice.link}>
        {(link) => (
          <box paddingTop={1}>
            <text fg={theme.text.muted} wrapMode="word">
              {link().label}
            </text>
            <Link href={link().href} fg={theme.text.base} />
          </box>
        )}
      </Show>
      <Show when={props.notice.links?.length}>
        <box paddingTop={1}>
          <For each={props.notice.links}>
            {(link, index) => (
              <box paddingTop={index() > 0 ? 1 : 0}>
                <text fg={theme.text.muted} wrapMode="word">
                  {link.label}
                </text>
                <Link href={link.href} fg={theme.text.base} />
              </box>
            )}
          </For>
        </box>
      </Show>
    </box>
  )
}
