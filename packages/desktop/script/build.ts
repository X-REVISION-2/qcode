#!/usr/bin/env bun
import { $ } from "bun"
import { exists } from "node:fs/promises"
import path from "node:path"
import { copyBuiltCliToResources, copyCliToResources, downloadCliToResources, getCurrentCli, resolveChannel } from "./utils"
import { verifyBundles } from "./verify-bundles"

// Prepares resources/ (icons, metainfo, the bundled CLI) for OPENCODE_CHANNEL and builds the app into out/.
// The CLI comes from ../cli/dist when it holds the target; otherwise dev downloads the published dev CLI,
// beta the beta CLI, and prod fails.
const dir = path.resolve(import.meta.dir, "..")

const cli = path.resolve(dir, "../cli/dist")

const channel = resolveChannel()

process.chdir(dir)

await $`bun ./script/copy-icons.ts ${channel}`

if (process.env.QCODE_DESKTOP_RELEASE === "1") {
  const target = getCurrentCli()
  const pkg = path.resolve(dir, `../../packaging/qcode/dist/${target.os}-${target.cpu}`)
  const native = await Bun.file(path.join(pkg, "package.json")).json()
  if (native.version !== process.env.OPENCODE_VERSION) throw new Error(`Rebuild the qcode CLI package at ${pkg}`)
  await copyCliToResources(pkg, `resources/opencode-cli${target.os === "win32" ? ".exe" : ""}`, "qcode-native")
} else {
  await $`bun ./script/copy-metainfo.ts ${channel}`

  const built = await exists(path.join(cli, getCurrentCli().package.replace("@opencode/", "")))

  if (channel === "prod" && !built)
    throw new Error(`Production desktop builds bundle the CLI from ${cli}; build it first`)

  if (built) await copyBuiltCliToResources(cli)

  if (!built) await downloadCliToResources(channel === "beta" ? "beta" : undefined)
}

await $`bunx electron-vite build`

await verifyBundles(path.join(dir, "out"))
