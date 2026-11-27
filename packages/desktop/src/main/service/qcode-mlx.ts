import { type ChildProcess, spawn } from "node:child_process"
import { once } from "node:events"
import { setTimeout as delay } from "node:timers/promises"
import { listMLXModels, mlxPort, mlxRepository } from "@opencode/util/qcode-mlx"
import { app } from "electron"

const endpoint = `http://127.0.0.1:${mlxPort}/v1/models`
let active: { process: ChildProcess; model: string } | undefined
let starting = false

type Download = {
  model: string
  status: "running" | "complete" | "cancelled" | "missing" | "failed"
}
let download: Download | null = null
let downloadController: AbortController | undefined

app.on("will-quit", () => {
  active?.process.kill()
  downloadController?.abort()
})

export function mlxDownload(action: "status" | "start" | "cancel", model?: string): Download | null {
  if (app.isPackaged || process.env.QCODE_DESKTOP_DEV !== "1") return null
  if (action === "cancel" && download?.model === model) downloadController?.abort()
  if (action !== "start" || downloadController || !model || !mlxRepository.test(model)) return download

  const controller = new AbortController()
  downloadController = controller
  download = { model, status: "running" }
  const child = spawn("hf", ["download", model], {
    signal: controller.signal,
    stdio: "ignore",
    env: { ...process.env, HF_HUB_DISABLE_PROGRESS_BARS: "1" },
  })
  let error: NodeJS.ErrnoException | undefined
  child.on("error", (cause) => {
    error = cause
  })
  child.once("close", (code) => {
    downloadController = undefined
    const status = controller.signal.aborted
      ? "cancelled"
      : error?.code === "ENOENT"
        ? "missing"
        : code === 0
          ? "complete"
          : "failed"
    download = { model, status }
  })
  return download
}

export async function searchMLX(query: string, signal: AbortSignal) {
  if (app.isPackaged || process.env.QCODE_DESKTOP_DEV !== "1") return null

  return listMLXModels(query.trim().slice(0, 200), AbortSignal.any([signal, AbortSignal.timeout(15000)])).catch(
    () => null,
  )
}

export async function startMLX(model: string, signal: AbortSignal) {
  if (
    app.isPackaged ||
    process.env.QCODE_DESKTOP_DEV !== "1" ||
    process.platform !== "darwin" ||
    process.arch !== "arm64"
  )
    return "unsupported"
  if (!mlxRepository.test(model)) return "failed"
  if (starting) return "busy"
  if (active?.model === model && !active.process.killed) return "ready"

  starting = true
  let child: ChildProcess | undefined
  let ready = false
  try {
    if (active) {
      const closed = once(active.process, "close", { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })
      active.process.kill()
      await closed
    }

    signal.throwIfAborted()
    const occupant = await fetch(endpoint, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(800)]),
      redirect: "error",
    }).catch(() => undefined)
    if (occupant) return "portInUse"
    child = spawn("mlx_lm.server", ["--model", model, "--host", "127.0.0.1", "--port", String(mlxPort)], {
      stdio: "ignore",
    })
    const server = child
    active = { process: server, model }
    let error: NodeJS.ErrnoException | undefined
    server.on("error", (cause) => {
      error = cause
    })
    server.once("close", () => {
      if (active?.process === server) active = undefined
    })

    const startup = AbortSignal.any([signal, AbortSignal.timeout(15 * 60 * 1000)])
    while (!startup.aborted) {
      await delay(500, undefined, { signal: startup })
      if (error?.code === "ENOENT") return "missing"
      if (error || server.exitCode !== null || server.signalCode !== null) return "failed"
      const response = await fetch(endpoint, {
        signal: AbortSignal.any([startup, AbortSignal.timeout(1000)]),
        redirect: "error",
      }).catch(() => undefined)
      if (!response?.ok) continue
      const body = await response.json().catch(() => undefined)
      if (Array.isArray(body?.data) && body.data.some((item: { id?: string }) => item?.id === model)) {
        ready = true
        return "ready"
      }
    }
    return "failed"
  } catch {
    return "failed"
  } finally {
    if (!ready) child?.kill()
    starting = false
  }
}
