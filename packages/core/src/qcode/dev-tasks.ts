import { spawn } from "node:child_process"
import { StringDecoder } from "node:string_decoder"
import { realpath, stat } from "node:fs/promises"
import path from "node:path"

export type DevTask = { id: string; title: string; text: string; directory: string }
type State = "running" | "passed" | "failed" | "cancelled"
type Run = { status: State; output: string; stop: () => void }
const runs = new Map<string, Run>()

export async function validateTask(root: string, task: DevTask) {
  if (
    !task.title.trim() ||
    task.title.length > 100 ||
    !task.text.trim() ||
    task.text.length > 2000 ||
    task.text.includes("\0")
  )
    throw new Error("Enter a task name and command (up to 2,000 characters).")
  const base = await realpath(root)
  const directory = await realpath(path.resolve(base, task.directory || "."))
  const relative = path.relative(base, directory)
  if (
    relative === ".." ||
    relative.startsWith(".." + path.sep) ||
    path.isAbsolute(relative) ||
    !(await stat(directory)).isDirectory()
  )
    throw new Error("Select a working directory within the project.")
  return { ...task, directory: relative || "." }
}

export function status(key: string) {
  return runs.get(key)?.status
}

export async function start(key: string, root: string, input: DevTask) {
  const task = await validateTask(root, input)
  if (status(key) === "running") throw new Error("This task is already running.")
  if ([...runs.values()].filter((run) => run.status === "running").length >= 20)
    throw new Error("Stop a running task first.")
  const child = spawn(task.text, {
    shell: true,
    cwd: path.resolve(root, task.directory),
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  })
  const run: Run = {
    status: "running",
    output: "",
    stop: () => {
      if (run.status !== "running") return
      run.status = "cancelled"
      try {
        if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL")
        else if (child.pid) {
          const killer = spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
            windowsHide: true,
            stdio: "ignore",
          })
          killer.on("error", () => child.kill())
        } else child.kill()
      } catch {
        /* process already exited */
      }
    },
  }
  const stdout = new StringDecoder("utf8")
  const stderr = new StringDecoder("utf8")
  const append = (text: string) => {
    run.output = (run.output + text).slice(-48_000)
  }
  child.stdout.on("data", (chunk: Buffer) => append(stdout.write(chunk)))
  child.stderr.on("data", (chunk: Buffer) => append(stderr.write(chunk)))
  child.on("error", (error) => {
    run.status = "failed"
    append(`\n${error.message}`)
  })
  child.on("close", (code) => {
    append(stdout.end() + stderr.end() + `\nExit: ${code ?? "signal"}`)
    if (run.status === "running") run.status = code === 0 ? "passed" : "failed"
  })
  runs.set(key, run)
  return run.status
}

export function stop(key: string) {
  runs.get(key)?.stop()
}
export function remove(key: string) {
  stop(key)
  runs.delete(key)
}
export function output(key: string) {
  const run = runs.get(key)
  return run
    ? { status: run.status, text: run.output || "Waiting for output…" }
    : { text: "Task has not run in this server process." }
}

export function stopAll() {
  for (const run of runs.values()) run.stop()
  runs.clear()
}
