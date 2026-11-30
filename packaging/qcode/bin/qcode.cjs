#!/usr/bin/env node

const { spawn } = require("node:child_process")
const { existsSync } = require("node:fs")
const path = require("node:path")
const { name, version, optionalDependencies } = require("../package.json")

const nativePackage = `${name}-${process.platform}-${process.arch}`
if (!Object.hasOwn(optionalDependencies, nativePackage)) {
  console.error(`qcode does not support ${process.platform}/${process.arch}.`)
  process.exit(1)
}
if (process.platform === "linux" && !process.report.getReport().header.glibcVersionRuntime) {
  console.error("This qcode release requires a glibc-based Linux distribution.")
  process.exit(1)
}

const args = process.argv.slice(2)
if (args[0] === "install") {
  if (args.length > 1) {
    console.error("Usage: npx @xr2/qcode install")
    process.exit(1)
  }
  const npmCli = [
    process.env.npm_execpath,
    ...[path.dirname(process.execPath), ...(process.env.PATH ?? "").split(path.delimiter)]
      .filter(Boolean)
      .map((dir) => path.join(dir, "node_modules", "npm", "bin", "npm-cli.js")),
  ].find((file) => file && path.basename(file) === "npm-cli.js" && existsSync(file))
  if (!npmCli && process.platform === "win32") {
    console.error(`No npm CLI found. Run npm install --global ${name}@${version} from a shell with npm on PATH.`)
    process.exit(1)
  }
  console.log("Installing qcode globally with npm...")
  const npmArgs = ["install", "--global", `${name}@${version}`]
  const installer = spawn(npmCli ? process.execPath : "npm", npmCli ? [npmCli, ...npmArgs] : npmArgs, {
    stdio: "inherit",
    env: process.env,
  })
  installer.on("error", (error) => {
    console.error(`Unable to start npm: ${error.message}`)
    process.exitCode = 1
  })
  installer.on("exit", (code, signal) => {
    if (signal) {
      process.exitCode = 1
      return
    }
    if (code === 0) console.log("qcode is installed. Run qcode in your project directory.")
    process.exitCode = code ?? 1
  })
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => installer.kill(signal))
  }
  return
}
if (args[0] === "upgrade" || args[0] === "update" || args[0] === "uninstall") {
  console.error("Manage qcode updates and removal through npm.")
  process.exit(1)
}

let executable
try {
  executable = require.resolve(`${nativePackage}/executable`)
} catch {
  console.error(`Unable to locate ${nativePackage}. Reinstall ${name} with npm optional dependencies enabled.`)
  process.exit(1)
}

const child = spawn(executable, args, {
  stdio: "inherit",
  env: { ...process.env, OPENCODE_DISABLE_AUTOUPDATE: "1" },
})
const signals = ["SIGINT", "SIGTERM", "SIGHUP"]
for (const signal of signals) {
  process.on(signal, () => child.kill(signal))
}
child.on("error", (error) => {
  console.error(`Unable to start qcode: ${error.message}`)
  process.exitCode = 1
})
child.on("exit", (code, signal) => {
  if (signal) {
    process.removeAllListeners(signal)
    process.kill(process.pid, signal)
    return
  }
  process.exitCode = code ?? 1
})
