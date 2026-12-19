import { copyFile, chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import path from "node:path"

const dir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dir, "../..")
const manifest = JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"))
const workspace = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"))
const native = `${process.platform}-${process.arch}`
const args = process.argv.slice(2)
const version = manifest.version
const targets = args[0] === "--all" && args.length === 1
  ? Object.keys(manifest.optionalDependencies).map((name) => name.slice(manifest.name.length + 1))
  : args.length ? args : [native]
const builds = [...new Set(targets)].map((platformTarget) => {
  const name = `${manifest.name}-${platformTarget}`
  if (!Object.hasOwn(manifest.optionalDependencies, name) || manifest.optionalDependencies[name] !== version) {
    throw new Error(`No qcode ${version} package is configured for ${platformTarget}.`)
  }
  const [platform, arch] = platformTarget.split("-")
  const target = `${platform === "win32" ? "windows" : platform}-${arch}${arch === "x64" ? "-baseline" : ""}`
  return { platformTarget, platform, arch, name, target }
})

const output = path.join(root, "dist", "qcode-cli-build", builds.length === 1 ? builds[0].platformTarget : "all")
const result = spawnSync("bun", ["run", "script/build.ts", "--skip-install", `--outdir=${output}`], {
  cwd: path.join(root, "packages/cli"),
  stdio: "inherit",
  env: {
    ...process.env,
    BUN_COMPILE_RELEASE: process.env.BUN_COMPILE_RELEASE ?? workspace.packageManager.replace("bun@", "bun-v"),
    OPENCODE_TARGET: builds.map((build) => build.target).join(","),
    OPENCODE_VERSION: version,
    OPENCODE_CHANNEL: "local",
    QCODE_CLI_NAME: "qcode",
  },
})
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)

for (const { platformTarget, platform, arch, name, target } of builds) {
  const platformDir = path.join(dir, "dist", platformTarget)
  const ext = platform === "win32" ? ".exe" : ""
  const binary = `bin/qcode-native${ext}`
  await rm(platformDir, { recursive: true, force: true })
  await mkdir(path.join(platformDir, "bin"), { recursive: true })
  await copyFile(path.join(output, `cli-${target}`, "bin", `opencode${ext}`), path.join(platformDir, binary))
  await chmod(path.join(platformDir, binary), 0o755)
  await copyFile(path.join(dir, "LICENSE"), path.join(platformDir, "LICENSE"))
  await writeFile(
    path.join(platformDir, "package.json"),
    JSON.stringify({
      name,
      version,
      description: `Native qcode executable for ${platform}/${arch}`,
      license: manifest.license,
      os: [platform],
      cpu: [arch],
      ...(platform === "linux" ? { libc: ["glibc"] } : {}),
      files: [binary],
      exports: { "./executable": `./${binary}` },
    }, null, 2) + "\n",
  )
}
