import { Button } from "@opencode/ui/button"
import { Switch } from "@opencode/ui/switch"
import { createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { useModels } from "@/providers/models/models"
import { useServerSDK } from "@/runtime/server/client"
import { SettingsList } from "@/settings/list"
import { transitionFallbackSave, type FallbackSaveEvent, type FallbackSaveState } from "./fallbacks-machine"

export function ModelFallbacks() {
  const server = useServerSDK()
  const models = useModels()
  const [saved, { mutate, refetch }] = createResource(async () => {
    const entries = await server.api.config.get(undefined, { signal: AbortSignal.timeout(15_000) })
    const entry = entries.findLast(
      (item) => item.type === "document" && item.info.experimental?.model_fallbacks !== undefined,
    )
    return entry?.type === "document" ? [...new Set(entry.info.experimental?.model_fallbacks)] : []
  })
  const [draft, setDraft] = createSignal<string[]>()
  const [state, setState] = createSignal<FallbackSaveState>({ status: "idle" })
  const dispatch = (event: FallbackSaveEvent) => setState((current) => transitionFallbackSave(current, event))
  const busy = () => state().status === "saving"
  const error = () => {
    const current = state()
    return current.status === "error" ? current.message : undefined
  }
  const lifetime = new AbortController()
  onCleanup(() => {
    dispatch({ type: "disposed" })
    lifetime.abort()
  })
  const [query, setQuery] = createSignal("")
  const order = () => draft() ?? (saved.error ? [] : (saved.latest ?? []))
  const changed = () =>
    draft() !== undefined &&
    (order().length !== saved.latest?.length || order().some((ref, index) => ref !== saved.latest?.[index]))
  const catalog = createMemo(
    () =>
      new Map(
        models.list().map((model) => [
          `${model.provider.id}/${model.id}`,
          {
            name: model.name,
            provider: model.provider.name,
          },
        ]),
      ),
  )
  const available = createMemo(() => {
    const enabled = new Set(order())
    const filter = query().trim().toLowerCase()
    return [...catalog()]
      .filter(
        ([ref, model]) => !enabled.has(ref) && `${ref} ${model.provider} ${model.name}`.toLowerCase().includes(filter),
      )
      .sort(([, left], [, right]) => left.provider.localeCompare(right.provider) || left.name.localeCompare(right.name))
  })

  function move(index: number, delta: number) {
    const next = [...order()]
    const target = index + delta
    if (target < 0 || target >= next.length) return
    const ref = next[index]
    next[index] = next[target]
    next[target] = ref
    setDraft(next)
  }

  onCleanup(server.event.on("config.updated", () => void refetch()))

  async function save(event: SubmitEvent) {
    event.preventDefault()
    if (busy() || !changed()) return
    const refs = order()
    dispatch({ type: "submit" })
    try {
      await server.api.experimental.config.update(
        { experimental: { model_fallbacks: refs } },
        { signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)]) },
      )
      if (dispatch({ type: "saved" }).status !== "idle") return
      mutate(refs)
      setDraft(undefined)
    } catch {
      dispatch({ type: "failed", message: "Could not save the fallback order. Try again." })
    }
  }

  return (
    <SettingsList>
      <form class="flex flex-col gap-2 px-3 py-3" onSubmit={save}>
        <h3 class="text-12-medium">Model fallback order</h3>
        <p class="text-11-regular text-v2-text-text-muted">
          When a plan runs out, QCode tries enabled models from top to bottom.
        </p>
        <Show
          when={!saved.loading && !saved.error}
          fallback={
            <Show when={saved.error} fallback={<p role="status">Loading fallback order…</p>}>
              <div class="flex items-center gap-2">
                <p role="alert">Could not load the fallback order.</p>
                <Button type="button" onClick={() => void refetch()}>
                  Retry
                </Button>
              </div>
            </Show>
          }
        >
          <Show when={order().length} fallback={<p class="text-11-regular">No fallback models enabled.</p>}>
            <ol aria-label="Enabled fallback models" class="flex flex-col gap-2">
              <For each={order()}>
                {(ref, index) => {
                  const name = () => catalog().get(ref)?.name ?? ref
                  return (
                    <li class="flex flex-wrap items-center gap-2">
                      <span class="min-w-0 flex-1 break-all">
                        {index() + 1}. {name()}
                        <span class="block text-11-regular text-v2-text-text-muted">
                          {catalog().get(ref) ? ref : "Currently unavailable"}
                        </span>
                      </span>
                      <Button
                        type="button"
                        aria-label={`Move ${name()} up`}
                        onClick={() => move(index(), -1)}
                        disabled={busy() || index() === 0}
                      >
                        Up
                      </Button>
                      <Button
                        type="button"
                        aria-label={`Move ${name()} down`}
                        onClick={() => move(index(), 1)}
                        disabled={busy() || index() === order().length - 1}
                      >
                        Down
                      </Button>
                      <Switch
                        hideLabel
                        checked
                        disabled={busy()}
                        onChange={() => setDraft(order().filter((item) => item !== ref))}
                      >
                        {`Enable ${name()} for fallback`}
                      </Switch>
                    </li>
                  )
                }}
              </For>
            </ol>
          </Show>
          <label class="text-12-medium" for="fallback-model-search">
            Available models
          </label>
          <input
            id="fallback-model-search"
            type="search"
            placeholder="Search models"
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
            class="rounded-md border border-v2-border-border-base bg-v2-background-bg-base px-2 py-1"
          />
          <ul aria-label="Available fallback models" class="flex max-h-64 flex-col gap-2 overflow-y-auto">
            <For
              each={available()}
              fallback={<li class="text-11-regular text-v2-text-text-muted">No matching models.</li>}
            >
              {([ref, model]) => (
                <li class="flex items-center justify-between gap-2">
                  <span class="min-w-0 break-all">
                    {model.name}
                    <span class="block text-11-regular text-v2-text-text-muted">{ref}</span>
                  </span>
                  <Switch hideLabel checked={false} disabled={busy()} onChange={() => setDraft([...order(), ref])}>
                    {`Enable ${model.name} for fallback`}
                  </Switch>
                </li>
              )}
            </For>
          </ul>
          <Show when={error()}>
            <p role="alert">{error()}</p>
          </Show>
          <div class="self-start">
            <Button type="submit" disabled={busy() || !changed()}>
              {busy() ? "Saving…" : "Save fallback order"}
            </Button>
          </div>
        </Show>
      </form>
    </SettingsList>
  )
}
