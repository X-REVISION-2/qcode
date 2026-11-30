import { readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"

const manifestPath = fileURLToPath(new URL("./package.json", import.meta.url))

export function nextVersion(current, published) {
  if (!/^\d+\.\d+\.\d+$/.test(current)) throw new Error(`Expected a stable version, got ${current}`)
  let [major, minor, patch] = current.split(".").map(Number)
  while (published.has(`${major}.${minor}.${patch}`)) patch++
  return `${major}.${minor}.${patch}`
}

async function main() {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
  if (process.argv[2] === "--resolve") {
    const packages = [manifest.name, ...Object.keys(manifest.optionalDependencies)]
    const versions = await Promise.all(packages.map(async (name) => {
      const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
        headers: { accept: "application/vnd.npm.install-v1+json" },
      })
      if (response.status === 404) return []
      if (!response.ok) throw new Error(`Cannot read ${name} from npm: ${response.status}`)
      const metadata = await response.json()
      if (!metadata.versions || typeof metadata.versions !== "object") throw new Error(`Invalid npm metadata for ${name}`)
      return Object.keys(metadata.versions)
    }))
    console.log(nextVersion(manifest.version, new Set(versions.flat())))
    return
  }
  if (process.argv[2] === "--set") {
    const version = process.argv[3]
    if (!version || nextVersion(version, new Set()) !== version) throw new Error("A stable version is required")
    manifest.version = version
    for (const name of Object.keys(manifest.optionalDependencies)) manifest.optionalDependencies[name] = version
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    return
  }
  throw new Error("Use --resolve or --set <version>")
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main()
