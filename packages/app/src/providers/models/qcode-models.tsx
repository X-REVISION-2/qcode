import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { SearchList } from "@opencode/ui/search-list"
import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useLocal, type ModelSelection } from "./selection"

export function QcodeModels(props: {
  selection?: ModelSelection
  initialTab?: "local" | "help"
  downloadOnly?: boolean
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const mlx = usePlatform().qcode?.mlx
  const localProvider = mlx ? "exo" : "ollama"
  const localDescription = mlx ? "qcode.exo.description" : "qcode.ollama.description"
  const localEmpty = mlx ? "qcode.exo.empty" : "qcode.ollama.empty"
  const selection = props.selection ?? useLocal().model
  const [tab, setTab] = createSignal<"mlx" | "local" | "help">(
    props.initialTab === "help" ? "help" : props.initialTab === "local" || !mlx ? "local" : "mlx",
  )
  const [downloadOnly, setDownloadOnly] = createSignal(!!props.downloadOnly)
  const [retry, setRetry] = createSignal(0)
  const [download, setDownload] = createSignal<Awaited<ReturnType<NonNullable<typeof mlx>["downloadMLX"]>>>(null)
  let disposed = false
  let downloadRequest = 0
  const manageDownload = async (action: "status" | "start" | "cancel", model?: string) => {
    if (!mlx) return
    const sequence = ++downloadRequest
    const current = await mlx.downloadMLX(action, model).catch(() => null)
    if (!disposed && sequence === downloadRequest) setDownload(current)
  }

  if (mlx) {
    void manageDownload("status")
    const timer = setInterval(() => void manageDownload("status"), 1000)
    onCleanup(() => {
      disposed = true
      clearInterval(timer)
    })
  }

  const [query, setQuery] = createSignal("")
  const [catalog, setCatalog] = createSignal<string[]>([])
  const [catalogState, setCatalogState] = createSignal<"loading" | "ready" | "error">("loading")
  const [pending, setPending] = createSignal<{ id: string; stage: "starting" | "discovering" }>()
  const [status, setStatus] = createSignal("")
  let request: AbortController | undefined

  createEffect(() => {
    if (tab() !== "mlx" || !mlx) return
    const search = query().trim()
    retry()
    const controller = new AbortController()
    setCatalog([])
    setCatalogState("loading")
    const timer = setTimeout(
      () => {
        void mlx.searchMLX(search, controller.signal).then(
          (models) => {
            if (controller.signal.aborted) return
            setCatalog(models ? Array.from(models) : [])
            setCatalogState(models ? "ready" : "error")
          },
          () => {
            if (!controller.signal.aborted) setCatalogState("error")
          },
        )
      },
      search ? 250 : 0,
    )
    onCleanup(() => {
      clearTimeout(timer)
      controller.abort()
    })
  })

  const localModels = createMemo(() => selection.list().filter((model) => model.provider.id === localProvider))
  const localRows = createMemo(() => {
    const search = query().trim().toLowerCase()
    return localModels().filter((model) => model.id.toLowerCase().includes(search) || model.name.toLowerCase().includes(search))
  })
  const selectModel = (providerID: string, modelID: string) => {
    selection.set({ providerID, modelID }, { recent: true })
    dialog.close()
  }

  createEffect(() => {
    const current = pending()
    if (current?.stage !== "discovering") return
    if (selection.list().some((model) => model.provider.id === "mlx" && model.id === current.id)) {
      selectModel("mlx", current.id)
      return
    }
    const timer = setTimeout(() => {
      setPending(undefined)
      setStatus(language.t("qcode.mlx.discoveryFailed"))
    }, 20000)
    onCleanup(() => clearTimeout(timer))
  })

  const start = async (id: string) => {
    if (!mlx || pending()) return
    const controller = new AbortController()
    request = controller
    setStatus("")
    setPending({ id, stage: "starting" })
    const result = await mlx.startMLX(id, controller.signal).catch(() => "failed" as const)
    if (controller.signal.aborted) return
    request = undefined
    if (result === "ready") {
      setPending({ id, stage: "discovering" })
      return
    }
    setPending(undefined)
    setStatus(language.t(`qcode.mlx.${result}`))
  }

  const cancel = () => {
    request?.abort()
    request = undefined
    setPending(undefined)
  }
  onCleanup(() => request?.abort())

  const selectTab = (value: "mlx" | "local" | "help") => {
    setQuery("")
    setStatus("")
    setTab(value)
  }

  return (
    <Dialog size="large">
      <DialogHeader>
        <DialogTitle>{language.t("qcode.models")}</DialogTitle>
      </DialogHeader>
      <DialogBody class="flex min-h-0 flex-1 flex-col">
        <div
          class="contents"
          onKeyDown={(event) => {
            if (!event.ctrlKey || event.altKey || event.metaKey || tab() !== "mlx") return
            const current = download()
            if (event.key.toLowerCase() === "r") {
              event.preventDefault()
              setRetry((value) => value + 1)
            }
            if (event.key.toLowerCase() === "x" && current?.status === "running") {
              event.preventDefault()
              void manageDownload("cancel", current.model)
            }
          }}
        >
          <div class="flex items-center gap-2 px-5 pt-2">
            <Show when={mlx}>
              <Button
                variant={tab() === "mlx" ? "neutral" : "ghost"}
                disabled={!!pending()}
                onClick={() => selectTab("mlx")}
              >
                {language.t("qcode.mlx.catalog")}
              </Button>
            </Show>
            <Button
              variant={tab() === "local" ? "neutral" : "ghost"}
              disabled={!!pending()}
              onClick={() => selectTab("local")}
            >
              {mlx ? "Exo" : "Ollama"}
            </Button>
            <Button
              variant={tab() === "help" ? "neutral" : "ghost"}
              disabled={!!pending()}
              onClick={() => selectTab("help")}
            >
              {language.t("qcode.modelHelp")}
            </Button>
          </div>
          <Show
            when={tab() === "help"}
            fallback={
              <>
                <p class="px-5 py-3 text-text-weak">
                  {language.t(
                    tab() === "local"
                      ? localDescription
                      : downloadOnly()
                        ? "qcode.mlx.downloadDescription"
                        : "qcode.mlx.description",
                  )}
                </p>
                <Show
                  when={tab() === "mlx"}
                  fallback={
                    <SearchList
                      query={query()}
                      onQuery={setQuery}
                      placeholder={language.t("dialog.model.search.placeholder")}
                      items={localRows()}
                      key={(row) => row.id}
                      empty={language.t(localModels().length ? "dialog.model.empty" : localEmpty)}
                      onSelect={(row) => selectModel(localProvider, row.id)}
                    >
                      {(row, attrs) => (
                        <button {...attrs} class="w-full truncate px-3 text-left">
                          {row().name}
                        </button>
                      )}
                    </SearchList>
                  }
                >
                  <Show when={!pending()}>
                    <div class="flex flex-wrap items-center gap-2 px-5 pb-2">
                      <Button variant={!downloadOnly() ? "neutral" : "ghost"} onClick={() => setDownloadOnly(false)}>
                        {language.t("qcode.mlx.chooseRun")}
                      </Button>
                      <Button variant={downloadOnly() ? "neutral" : "ghost"} onClick={() => setDownloadOnly(true)}>
                        {language.t("qcode.mlx.chooseDownload")}
                      </Button>
                      <Show when={catalogState() === "error"}>
                        <Button variant="ghost" onClick={() => setRetry((value) => value + 1)}>
                          {language.t("qcode.mlx.retry")}
                        </Button>
                      </Show>
                    </div>
                  </Show>
                  <Show
                    when={pending()}
                    fallback={
                      <SearchList
                        query={query()}
                        onQuery={setQuery}
                        placeholder={language.t("qcode.mlx.search")}
                        items={catalog()}
                        key={(id) => id}
                        empty={language.t(
                          catalogState() === "loading"
                            ? "qcode.mlx.loading"
                            : catalogState() === "error"
                              ? "qcode.mlx.searchFailed"
                              : "qcode.mlx.empty",
                        )}
                        onSelect={(id) => {
                          if (!downloadOnly()) return void start(id)
                          if (download()?.status !== "running") void manageDownload("start", id)
                        }}
                      >
                        {(id, attrs) => (
                          <button {...attrs} class="w-full truncate px-3 text-left">
                            {id()}
                          </button>
                        )}
                      </SearchList>
                    }
                  >
                    {(model) => (
                      <div class="flex flex-col items-start gap-3 px-5 py-2" aria-live="polite">
                        <p>{language.t(`qcode.mlx.${model().stage}`, { model: model().id })}</p>
                        <Button variant="neutral" onClick={cancel}>
                          {language.t("qcode.mlx.cancel")}
                        </Button>
                      </div>
                    )}
                  </Show>
                </Show>
                <Show when={tab() === "mlx" && download()}>
                  {(job) => (
                    <div class="flex flex-wrap items-center gap-2 px-5 py-2" role="status">
                      <span>{language.t(`qcode.mlx.download.${job().status}`, { model: job().model })}</span>
                      <Show when={job().status === "running"}>
                        <Button variant="ghost" onClick={() => void manageDownload("cancel", job().model)}>
                          {language.t("qcode.mlx.download.cancel")}
                        </Button>
                      </Show>
                    </div>
                  )}
                </Show>
                <Show when={status()}>
                  <p class="px-5 py-2 text-text-strong" role="status">
                    {status()}
                  </p>
                </Show>
              </>
            }
          >
            <div class="min-h-0 space-y-3 overflow-y-auto px-5 py-3 text-text-weak">
              <Show when={selection.current()} fallback={<p>{language.t("qcode.modelHelp.none")}</p>}>
                {(model) => <p>{language.t("qcode.modelHelp.active", { model: model().name })}</p>}
              </Show>
              <p>{language.t(mlx ? "qcode.modelHelp.local" : "qcode.ollama.description")}</p>
              <p>{language.t("qcode.modelHelp.cloud")}</p>
              <p>{language.t("qcode.modelHelp.hosted")}</p>
            </div>
          </Show>
        </div>
      </DialogBody>
    </Dialog>
  )
}
