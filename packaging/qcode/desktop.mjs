import { spawnSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const dir = path.dirname(fileURLToPath(import.meta.url))
const desktop = path.resolve(dir, "../../packages/desktop")
const { version, name } = JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"))
const target = process.argv[2] ?? `${process.platform}-${process.arch}`
const [platform, arch] = target.split("-")
const flags = { darwin: "--mac", linux: "--linux", win32: "--win" }
if (process.argv.length > 3 || !Object.hasOwn(flags, platform) || !["arm64", "x64"].includes(arch) || target !== `${platform}-${arch}`) {
  throw new Error("Usage: node packaging/qcode/desktop.mjs [darwin|linux|win32]-[arm64|x64]")
}
if (process.platform !== platform) throw new Error(`Build the ${target} installer on ${platform}.`)

const native = JSON.parse(await readFile(path.join(dir, "dist", target, "package.json"), "utf8"))
if (native.name !== `${name}-${target}` || native.version !== version) {
  throw new Error(`Run node packaging/qcode/build.mjs ${target} to prepare the bundled CLI.`)
}

const env = {
  ...process.env,
  QCODE_DESKTOP_RELEASE: "1",
  OPENCODE_CHANNEL: "prod",
  OPENCODE_TARGET: target.replace(/^win32-/, "windows-"),
  OPENCODE_VERSION: version,
}

for (const args of [
  ["run", "build"],
  ["x", "electron-builder", flags[platform], `--${arch}`, "--publish", "never", "--config", "electron-builder.config.ts"],
]) {
  const result = spawnSync("bun", args, { cwd: desktop, stdio: "inherit", env })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
