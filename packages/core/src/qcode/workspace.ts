export * as QcodeWorkspace from "./workspace.js"

import { createHash } from "node:crypto"
import { spawn } from "node:child_process"
import { StringDecoder } from "node:string_decoder"
import { readFile, lstat, readlink } from "node:fs/promises"
import path from "node:path"
import { Effect, Schema } from "effect"
import { KV } from "../kv.js"

const MAX_OUTPUT = 48_000
const MAX_FILES = 500

export type Command = { id: string; title: string; executable: string; args: string[] }
export type Result = { code: number | null; output: string; duration: number }

export function execute(
  directory: string,
  executable: string,
  args: readonly string[],
  timeout = 10_000,
  signal?: AbortSignal,
): Promise<Result> {
  return new Promise((resolve) => {
    const start = Date.now()
    let output = ""
    let truncated = false
    const collect = (text: string) => {
      if (output.length + text.length > MAX_OUTPUT) truncated = true
      output = (output + text).slice(-MAX_OUTPUT)
    }
    // Only fixed, discovered package script names are passed to Windows command shims.
    const shim = process.platform === "win32" && ["npm", "pnpm", "yarn", "bun"].includes(executable)
    const child = spawn(shim ? "cmd.exe" : executable, shim ? ["/d", "/s", "/c", executable, ...args] : [...args], {
      cwd: directory,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    })
    let finished = false
    const stop = () => {
      try {
        if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL")
        else if (child.pid) {
          const killer = spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
            windowsHide: true,
            stdio: "ignore",
          })
          killer.on("error", () => child.kill("SIGKILL"))
        } else child.kill("SIGKILL")
      } catch {
        /* process already exited */
      }
    }
    const complete = (code: number | null, reason = "") => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      signal?.removeEventListener("abort", cancel)
      collect(stdout.end())
      collect(stderr.end())
      resolve({
        code,
        output: `${truncated ? "[Earlier output truncated]\n" : ""}${output}${reason}`,
        duration: Date.now() - start,
      })
    }
    const cancel = () => {
      stop()
      complete(null, "\nCancelled.")
    }
    const stdout = new StringDecoder("utf8")
    const stderr = new StringDecoder("utf8")
    const timer = setTimeout(() => {
      stop()
      complete(null, `\nTimed out after ${timeout / 1000}s.`)
    }, timeout)
    signal?.addEventListener("abort", cancel, { once: true })
    if (signal?.aborted) cancel()
    child.stdout?.on("data", (chunk: Buffer) => collect(stdout.write(chunk)))
    child.stderr?.on("data", (chunk: Buffer) => collect(stderr.write(chunk)))
    child.on("error", (error) => complete(null, `\n${error.message}`))
    child.on("close", (code) => complete(code))
  })
}

const digest = (value: Buffer | string) => createHash("sha256").update(value).digest("hex")
const exists = (filename: string) =>
  lstat(filename).then(
    () => true,
    () => false,
  )

export async function discover(directory: string): Promise<Command[]> {
  const commands: Command[] = []
  try {
    const manifest = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"))
    const declared = typeof manifest.packageManager === "string" ? manifest.packageManager.split("@")[0] : ""
    const packageManager = ["npm", "pnpm", "yarn", "bun"].includes(declared)
      ? declared
      : (await exists(path.join(directory, "bun.lock"))) || (await exists(path.join(directory, "bun.lockb")))
        ? "bun"
        : (await exists(path.join(directory, "pnpm-lock.yaml")))
          ? "pnpm"
          : (await exists(path.join(directory, "yarn.lock")))
            ? "yarn"
            : "npm"
    for (const name of Object.keys(manifest.scripts ?? {})) {
      if (!/^(?:test|lint|build|typecheck|check)(?::[a-zA-Z0-9_.-]+)*$/.test(name)) continue
      if (typeof manifest.scripts[name] !== "string") continue
      commands.push({
        id: `package:${name}`,
        title: `${packageManager} run ${name}`,
        executable: packageManager,
        args: ["run", name],
      })
    }
  } catch {
    /* no valid package manifest */
  }
  if (await exists(path.join(directory, "Cargo.toml"))) {
    commands.push({ id: "cargo:check", title: "cargo check", executable: "cargo", args: ["check"] })
    commands.push({ id: "cargo:test", title: "cargo test", executable: "cargo", args: ["test"] })
  }
  if (await exists(path.join(directory, "go.mod"))) {
    commands.push({ id: "go:test", title: "go test ./...", executable: "go", args: ["test", "./..."] })
    commands.push({ id: "go:vet", title: "go vet ./...", executable: "go", args: ["vet", "./..."] })
  }
  if (await exists(path.join(directory, "pyproject.toml"))) {
    commands.push({
      id: "python:test",
      title: "python -m pytest",
      executable: process.platform === "win32" ? "python" : "python3",
      args: ["-m", "pytest"],
    })
  }
  return commands
}

export const Baseline = Schema.Struct({
  directory: Schema.String,
  head: Schema.String,
  captured: Schema.Number,
  files: Schema.Record(Schema.String, Schema.String),
  truncated: Schema.Boolean,
})
export type Baseline = typeof Baseline.Type
const baselineKey = (id: string) => `qcode:baseline:${id}`
export const removeBaseline = (kv: KV.Interface, id: string) => kv.remove(baselineKey(id))
const decode = Schema.decodeUnknownOption(Baseline)

export async function snapshot(directory: string): Promise<Baseline> {
  const root = await execute(directory, "git", ["rev-parse", "--show-toplevel"])
  if (root.code !== 0) throw new Error("This directory is not in a Git repository.")
  const repo = root.output.trimEnd()
  const head = await execute(repo, "git", ["rev-parse", "--verify", "HEAD"])
  const changes = await execute(repo, "git", [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--no-renames",
  ])
  if (changes.code !== 0) throw new Error("Git status failed.")
  if (changes.output.startsWith("[Earlier output truncated]"))
    throw new Error("Git status is too large to capture a reliable baseline.")
  const entries = changes.output.split("\0").filter(Boolean)
  const files: Record<string, string> = Object.create(null)
  const index = await execute(repo, "git", ["diff", "--cached", "--raw", "--no-abbrev", "-z", "--no-renames"])
  const staged = new Map<string, string>()
  if (index.code === 0 && !index.output.startsWith("[Earlier output truncated]")) {
    const values = index.output.split("\0")
    for (let i = 0; i + 1 < values.length; i += 2) staged.set(values[i + 1]!, values[i]!)
  }
  for (const entry of entries.slice(0, MAX_FILES)) {
    const status = entry.slice(0, 2)
    const name = entry.slice(3)
    const filename = path.join(repo, name)
    const info = await lstat(filename).catch(() => undefined)
    const content = !info
      ? "missing"
      : info.isSymbolicLink()
        ? digest(await readlink(filename))
        : info.isFile() && info.size <= 8 * 1024 * 1024
          ? digest(await readFile(filename))
          : `${info.size}:${info.mtimeMs}:${info.mode}`
    files[name] = `${status}:${staged.get(name) ?? ""}:${content}`
  }
  return {
    directory: repo,
    head: head.code === 0 ? head.output.trim() : "unborn",
    captured: Date.now(),
    files,
    truncated: entries.length > MAX_FILES,
  }
}

export const loadBaseline = Effect.fn("Qcode.loadBaseline")(function* (kv: KV.Interface, id: string) {
  const parsed = decode(yield* kv.get(baselineKey(id)))
  return parsed._tag === "Some" ? parsed.value : undefined
})

export const captureBaseline = Effect.fn("Qcode.captureBaseline")(function* (
  kv: KV.Interface,
  id: string,
  directory: string,
) {
  const baseline = yield* Effect.tryPromise({
    try: () => snapshot(directory),
    catch: (error) => new Error(String(error)),
  })
  yield* kv.set(baselineKey(id), baseline)
  return baseline
})

export async function compare(baseline: Baseline, current: Baseline) {
  const committedPaths = new Set<string>()
  if (baseline.head !== current.head && current.head !== "unborn") {
    // Before the first commit the comparison tree is empty, even if several commits have since landed.
    const args =
      baseline.head === "unborn"
        ? ["ls-tree", "-r", "--name-only", "-z", current.head]
        : ["diff", "--name-only", "-z", baseline.head, current.head, "--"]
    const committed = await execute(current.directory, "git", args)
    if (committed.code !== 0) throw new Error("Git could not compare the saved baseline with the current commit.")
    if (committed.output.startsWith("[Earlier output truncated]\n"))
      throw new Error("The committed file list is too large to compare reliably.")
    for (const name of committed.output.split("\0")) if (name) committedPaths.add(name)
  }
  const names = new Set([...Object.keys(baseline.files), ...Object.keys(current.files), ...committedPaths])
  return [...names]
    .sort()
    .map((name) => ({
      id: name,
      title: name,
      description: committedPaths.has(name)
        ? "Committed since capture"
        : baseline.files[name] === current.files[name]
          ? "Pre-existing unchanged"
          : baseline.files[name] === undefined
            ? "New change"
            : current.files[name] === undefined
              ? "Returned to clean"
              : "Existing change modified",
    }))
    .sort(
      (a, b) => Number(a.description === "Pre-existing unchanged") - Number(b.description === "Pre-existing unchanged"),
    )
}
