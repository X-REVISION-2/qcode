import { identify, signIn } from "./identity"
import html from "./web/index.html" with { type: "text" }
import script from "./web/app.js" with { type: "text" }
import css from "./web/app.css" with { type: "text" }
import logo from "./web/qcode.svg" with { type: "text" }
import { mkdirSync, openSync, closeSync } from "node:fs"
import path from "node:path"
import { hostname } from "node:os"
import type { ServiceConfig } from "../service-config"
import { Database } from "bun:sqlite"
import { createHash, createHmac, randomBytes, randomInt } from "node:crypto"

const secret = () => randomBytes(32).toString("base64url")
export const digest = (value: string) => createHash("sha256").update(value).digest("hex")
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } })
const denied = () => json({ error: "Sign in again" }, 401)
const bad = () => json({ error: "Invalid request" }, 400)
const loginTTL = 600_000
const sessionTTL = 30 * 86_400_000

// These unauthenticated routes only need small forms, including when the client streams the body.
async function readForm(request: Request) {
  const reader = request.body?.getReader()
  if (!reader) return
  const bytes = new Uint8Array(8192)
  let offset = 0
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) return new TextDecoder().decode(bytes.subarray(0, offset))
    if (offset + chunk.value.length > bytes.length) {
      await reader.cancel()
      return
    }
    bytes.set(chunk.value, offset)
    offset += chunk.value.length
  }
}

type Identity = { sub: string; email: string }
type Host = NonNullable<ServiceConfig.Info["googleHost"]>
type Options = Host & {
  identify: (credential: string, nonce: string) => Promise<Identity>
}

function page(message: string, cookie?: string, form = "") {
  return new Response(
    `<!DOCTYPE html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>qcode · Sign in</title><style>body{font:17px/1.5 system-ui;background:#191919;color:#fafafa;margin:12vh auto;padding:24px;max-width:26rem}
    h1{font-size:24px}input,button{font:inherit;padding:12px;border-radius:9px;border:0;margin:6px 0;width:100%;box-sizing:border-box}
    button{background:#ff9759;color:#181818;font-weight:600;cursor:pointer}</style>
    <h1>qcode</h1><p>${Bun.escapeHTML(message)}</p>${form}</html>`,
    {
      headers: {
        "Content-Type": "text/html;charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
        "Referrer-Policy": "origin",
        ...(cookie && { "Set-Cookie": cookie }),
      },
    },
  )
}

export function accounts(db: Database, options: Options) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS owner(id TEXT PRIMARY KEY, sub TEXT NOT NULL,email TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(key TEXT PRIMARY KEY, host TEXT, expires INTEGER, grantHash TEXT UNIQUE);
  `)
  db.run("DELETE FROM owner WHERE id<>?", [options.id])
  db.run("DELETE FROM sessions WHERE host<>?", [options.id])
  const owner = () => db.query<Identity, [string]>("SELECT sub,email FROM owner WHERE id=?").get(options.id)
  const assets = new Map<string, [string, string]>([
    ["/", ["text/html;charset=utf-8", String(html)]],
    ["/app.js", ["text/javascript;charset=utf-8", String(script)]],
    ["/app.css", ["text/css;charset=utf-8", css]],
    ["/qcode.svg", ["image/svg+xml", logo]],
  ])
  const browserCookie = (token: string) =>
    `__Host-qcode-web=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${token ? sessionTTL / 1000 : 0}`
  const grant = (token: string) => "qc1_" + createHmac("sha256", token).update(options.id).digest("base64url")
  function issue() {
    const token = secret()
    db.run("INSERT INTO sessions VALUES(?,?,?,?)", [
      digest(token),
      options.id,
      Date.now() + sessionTTL,
      digest(grant(token)),
    ])
    return token
  }
  // Short-lived browser requests stay in memory. Only the initiating device holds the polling secret.
  type Login = {
    key: string
    code: string
    expires: number
    state?: string
    verifying?: boolean
    identity?: Identity
    approved?: boolean
    browser?: boolean
    enroll?: boolean
  }
  const pending = new Map<string, Login>()
  const cookie = (state: string) =>
    `__Host-qcode=${state}; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=${state ? 600 : 0}`
  const expired = () => page("Sign-in expired or cancelled. Start again from qcode.")
  function cleanup() {
    for (const [id, login] of pending) if (login.expires <= Date.now()) pending.delete(id)
    db.run("DELETE FROM sessions WHERE expires <= ?", [Date.now()])
  }

  async function handle(request: Request) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith("/qcode/")) return bad()
    const path = url.pathname.slice("/qcode".length)
    const asset = assets.get(path)
    if (request.method === "GET" && asset)
      return new Response(asset[1], {
        headers: {
          "Content-Type": asset[0],
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy":
            "default-src 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
          "Referrer-Policy": "no-referrer",
        },
      })
    const current = owner()
    const webLogin = path === "/web/login" && request.method === "GET"
    if (webLogin || path === "/login" || path === "/callback" || path === "/approve") {
      // The browser posts the credential directly from the static page to this host.
      // Only this short-lived cookie needs to accompany a cross-site form submission.
      if (
        path === "/callback" &&
        (request.method !== "POST" ||
          request.headers.get("origin") !== signIn ||
          !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))
      )
        return denied()
      const form = path === "/callback" ? new URLSearchParams(await readForm(request)) : undefined
      const id = webLogin ? secret() : (form?.get("state")?.split(".")[0] ?? url.searchParams.get("id") ?? "")
      if (webLogin) {
        if (!current) return page("Finish setup on the shared computer first.")
        cleanup()
        if (pending.size >= 5000) return json({}, 429)
        pending.set(id, { key: "", code: "", browser: true, expires: Date.now() + loginTTL })
      }
      const login = pending.get(id)
      if (!login || login.expires <= Date.now() || login.approved) return expired()
      if (webLogin || (path === "/login" && request.method === "GET")) {
        if (login.identity || login.verifying || (login.enroll && login.state)) return expired()
        const state = id + "." + secret()
        login.state = state
        // Keep the computer address and challenge out of HTTP requests to the static site.
        const params = new URLSearchParams({ computer: options.origin, state })
        return new Response(null, {
          status: 302,
          headers: {
            Location: signIn + "/#" + params,
            "Set-Cookie": cookie(state),
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
          },
        })
      }
      if (
        !login.state ||
        !request.headers
          .get("cookie")
          ?.split(/; */)
          .includes("__Host-qcode=" + login.state)
      )
        return expired()
      if (form) {
        const credential = form.get("credential")
        if (!credential || login.identity || login.verifying || form.get("state") !== login.state) return expired()
        login.verifying = true
        // A proof for one computer must never authorize another computer, even with the same Google client.
        const nonce = digest(options.origin + "\n" + login.state)
        const identity = await options.identify(credential, nonce).catch(() => undefined)
        if (!identity || login.expires <= Date.now()) {
          pending.delete(id)
          return expired()
        }
        // Only a short-lived, locally initiated setup can bind this host.
        if (login.enroll && options.until > Date.now()) {
          db.run("INSERT OR IGNORE INTO owner VALUES(?,?,?)", [options.id, identity.sub, identity.email])
        }
        if (identity.sub !== owner()?.sub) {
          pending.delete(id)
          return page("Access denied. Sign in with the Google account that set up this computer.", cookie(""))
        }
        if (login.browser) {
          pending.delete(id)
          const headers = new Headers({
            Location: "/qcode/",
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
          })
          headers.append("Set-Cookie", cookie(""))
          headers.append("Set-Cookie", browserCookie(issue()))
          return new Response(null, { status: 303, headers })
        }
        login.identity = identity
        return page(
          `Sign in as ${identity.email}? This device will be able to control this computer. Only enter the code shown in your own qcode app. Never use a code someone sent you.`,
          undefined,
          `<form method="post" action="/qcode/approve?id=${id}"><input required name="code" placeholder="8-digit code" inputmode="numeric" pattern="[0-9]{8}" autocomplete="off" aria-label="Device code"><button>Allow this device</button></form>`,
        )
      }
      if (
        path !== "/approve" ||
        request.method !== "POST" ||
        request.headers.get("origin") !== options.origin ||
        !login.identity
      )
        return expired()
      const code = new URLSearchParams(await readForm(request)).get("code")
      if (login.approved || login.expires <= Date.now() || code !== login.code) {
        pending.delete(id)
        return expired()
      }
      login.approved = true
      return page("Device approved. Return to qcode to connect.", cookie(""))
    }

    if (request.method !== "POST" || !request.headers.get("content-type")?.startsWith("application/json")) return bad()
    const browser = path.startsWith("/web/")
    if (browser && request.headers.get("origin") !== options.origin) return denied()
    const data = await readForm(request)
      .then((text) => text && JSON.parse(text))
      .catch(() => null)
    if (!data || typeof data !== "object") return bad()
    if (path === "/web/setup") {
      cleanup()
      if (
        current ||
        typeof data.claim !== "string" ||
        options.until <= Date.now() ||
        digest(data.claim) !== options.claim
      )
        return bad()
      const id = secret()
      pending.set(id, { key: "", code: "", browser: true, enroll: true, expires: options.until })
      return json({ id })
    }
    if (!current) return denied()
    if (path === "/start") {
      cleanup()
      if (pending.size >= 5000) return json({}, 429)
      const id = secret()
      const poll = secret()
      const code = randomInt(100000000).toString().padStart(8, "0")
      pending.set(id, { key: digest(poll), code, expires: Date.now() + loginTTL })
      return json({ id, poll, code, url: options.origin + "/qcode/login?id=" + id })
    }
    const token = browser
      ? /(?:^|; *)__Host-qcode-web=([\w-]{43})(?:;|$)/.exec(request.headers.get("cookie") ?? "")?.[1]
      : /^Bearer ([\w-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1]
    if (!token) return denied()
    const key = digest(token)
    if (path === "/poll") {
      const login = pending.get(data.id)
      if (!login || login.key !== key || login.expires <= Date.now()) return denied()
      if (!login.approved || !login.identity) return json({ pending: true }, 202)
      pending.delete(data.id)
      return json({ token: issue(), email: login.identity.email })
    }
    if (!db.query("SELECT 1 FROM sessions WHERE key=? AND host=? AND expires>?").get(key, options.id, Date.now()))
      return denied()
    if (path === "/logout" || path === "/web/logout") {
      db.run("DELETE FROM sessions WHERE key=?", [key])
      const response = json({})
      if (browser) response.headers.set("Set-Cookie", browserCookie(""))
      return response
    }
    if (path === "/machines" || path === "/web/state") {
      return json({
        email: current.email,
        account: options.id,
        machines: [
          {
            id: options.id,
            name: hostname(),
            online: true,
            url: options.origin,
            password: grant(token),
          },
        ],
      })
    }
    return bad()
  }
  return {
    handle,
    authorize: async (password: string) =>
      !!owner() &&
      !!db
        .query("SELECT 1 FROM sessions WHERE grantHash=? AND host=? AND expires>?")
        .get(digest(password), options.id, Date.now()),
  }
}

export function accountHost(db: Database, host: Host) {
  return accounts(db, { ...host, identify })
}

export function openDatabase(root: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const file = path.join(root, "qcode-google.sqlite")
  closeSync(openSync(file, "a", 0o600))
  const db = new Database(file)
  db.exec("PRAGMA busy_timeout=5000")
  return db
}
