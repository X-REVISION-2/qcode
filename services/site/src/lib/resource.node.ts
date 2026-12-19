// `vite dev`'s stand-in for resource.cloudflare.ts: the same shape, read from process.env
// (STAGE and any secrets you export), waitUntil that just awaits, and no assets binding (the dev
// server serves built files itself).
export type Resources = { App: { stage: "production" | "dev" } } & Record<string, { value: string }>

export type AssetsBinding = { fetch(request: Request): Promise<Response> }

export const waitUntil = async (promise: Promise<unknown>) => {
  await promise
}

export const Resource = new Proxy({} as Resources, {
  get(_target, name: string) {
    if (name === "App") return { stage: process.env.STAGE === "production" ? "production" : "dev" }
    const value = process.env[name]
    if (!value) throw new Error(`"${name}" is not set in the environment`)
    return { value }
  },
})

export function assets(): AssetsBinding | undefined {
  if (process.env.NODE_ENV !== "production") return undefined
  return {
    async fetch(request) {
      const { readFile } = await import("node:fs/promises")
      const path = await import("node:path")
      const pathname = decodeURIComponent(new URL(request.url).pathname)
      const relative = pathname.replace(/^\/+/, "")
      if (relative.split("/").includes("..")) return new Response("Not found", { status: 404 })
      const file = path.resolve(process.cwd(), ".output/public", relative)
      const target = pathname.endsWith(".md") || pathname.endsWith(".txt") ? file : path.join(file, "index.html")
      const body = await readFile(target).catch(() => undefined)
      if (!body) return new Response("Not found", { status: 404 })
      const type = pathname.endsWith(".md") ? "text/markdown" : pathname.endsWith(".txt") ? "text/plain" : "text/html"
      return new Response(body, { headers: { "Content-Type": `${type}; charset=utf-8` } })
    },
  }
}
