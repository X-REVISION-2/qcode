import { cp, mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const output = path.join(root, "dist/static")
const socket = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
const port = socket.port
socket.stop()
const origin = `http://127.0.0.1:${port}`
const server = Bun.spawn(["node", ".output/server/index.mjs"], {
  cwd: root,
  env: { ...process.env, NODE_ENV: "production", STAGE: "production", HOST: "127.0.0.1", PORT: String(port) },
  stdout: "ignore",
  stderr: "inherit",
})

try {
  let ready = false
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await fetch(origin).then(() => true).catch(() => false)) {
      ready = true
      break
    }
    await Bun.sleep(100)
  }
  if (!ready) throw new Error("Static export server did not start")

  await rm(output, { recursive: true, force: true })
  await cp(path.join(root, ".output/public"), output, { recursive: true })
  const sitemap = await fetch(`${origin}/sitemap-pages.xml`)
  if (!sitemap.ok) throw new Error(`Sitemap returned ${sitemap.status}`)
  const xml = await sitemap.text()
  const pages = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]).pathname)
  if (!pages.includes("/")) throw new Error("Sitemap is missing the homepage")

  async function save(url: string, file: string, expected = 200) {
    const response = await fetch(`${origin}${url}`, { redirect: "manual", headers: { "Accept-Language": "en" } })
    if (response.status !== expected) throw new Error(`${url} returned ${response.status}, expected ${expected}`)
    const target = path.join(output, file)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, new Uint8Array(await response.arrayBuffer()))
  }

  for (const page of pages) {
    await save(page, page === "/" ? "index.html" : `${page.replace(/^\/+|\/+$/g, "")}/index.html`)
    const markdown = page === "/" ? "/index.md" : `${page}.md`
    const response = await fetch(`${origin}${markdown}`, { headers: { "Accept-Language": "en" } })
    if (response.ok && response.headers.get("content-type")?.includes("text/markdown")) {
      const target = path.join(output, markdown)
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, new Uint8Array(await response.arrayBuffer()))
    }
  }
  for (const file of ["sitemap.xml", "sitemap-pages.xml", "robots.txt", "humans.txt", "llms.txt", "llms-full.txt", "changelog.json", "changelog.xml", "product-videos.json", "status.json", ".well-known/security.txt", ".well-known/apple-app-site-association", "oauth/opencode/client.json"]) {
    await save(`/${file}`, file)
  }
  await mkdir(path.join(output, "v2"), { recursive: true })
  await cp(path.join(root, "../../install"), path.join(output, "v2/install"))
  await save("/static-export-missing-page", "404.html", 404)
  const manifest = await Bun.file(path.join(root, "media-manifest.txt")).text()
  const media = manifest.split("\n").filter((line) => line && !line.startsWith("#")).map((line) => {
    const [hash, size, file] = line.trim().split(/\s+/)
    return { hash, size: Number(size), file }
  })
  for (let i = 0; i < media.length; i += 8) {
    await Promise.all(media.slice(i, i + 8).map(async (item) => {
      const response = await fetch(`https://opencode.ai/files/site/2026-11${item.file}`)
      if (!response.ok) throw new Error(`Media ${item.file} returned ${response.status}`)
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.length !== item.size || new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== item.hash)
        throw new Error(`Media ${item.file} does not match media-manifest.txt`)
      const target = path.join(output, "files/site/2026-11", item.file)
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, bytes)
    }))
  }
  console.log(`static export: verified ${media.length} media files`)
  console.log(`static export: ${pages.length} pages in ${output}`)
} finally {
  server.kill()
  await server.exited
}
