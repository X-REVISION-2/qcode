import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { generateKeyPair, SignJWT } from "jose"
import { signIn, clientID, identify } from "../src/services/google/identity"
import { origin } from "../src/services/account"
import { accounts, digest } from "../src/services/google"

const base = "https://computer.example.org"
const address = base + "/qcode/"
const claim = "private setup proof"
const config = {
  origin: base,
  id: "a".repeat(24),
  claim: digest(claim),
  until: Date.now() + 600000,
  // The email stays the same to ensure access depends on the Google subject.
  identify: async (sub: string) => ({ sub, email: "same@example.org" }),
}

function fixture(db: Database, until = config.until) {
  let proof = ""
  const host = accounts(db, {
    ...config,
    until,
    async identify(sub, nonce) {
      proof = nonce
      return config.identify(sub)
    },
  })
  const get = (path: string, cookie = "") => host.handle(new Request(address + path, { headers: { cookie } }))
  const post = (path: string, data = {}, headers = {}) =>
    host.handle(
      new Request(address + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: base, ...headers },
        body: JSON.stringify(data),
      }),
    )
  async function login(path: string, sub: string) {
    const redirect = await get(path)
    const target = new URL(redirect.headers.get("location")!)
    expect(target.origin).toBe(signIn)
    expect(target.search).toBe("")
    const params = new URLSearchParams(target.hash.slice(1))
    expect(params.get("computer")).toBe(base)
    const state = params.get("state")!
    const cookie = redirect.headers.get("set-cookie")!.split(";")[0]
    const callback = (source: string, session: string) =>
      host.handle(
        new Request(address + "callback", {
          method: "POST",
          headers: { origin: source, cookie: session },
          body: new URLSearchParams({ state, credential: sub }),
        }),
      )
    expect((await callback("https://other.example.org", cookie)).status).toBe(401)
    expect((await callback(signIn, "")).headers.has("set-cookie")).toBeFalse()
    const response = await callback(signIn, cookie)
    expect(proof).toBe(digest(base + "\n" + state))
    expect((await callback(signIn, cookie)).headers.has("set-cookie")).toBeFalse()
    return { response, cookie }
  }
  async function setup() {
    const { id } = await (await post("web/setup", { claim })).json()
    const { response } = await login("login?id=" + id, "alice")
    expect(response.status).toBe(303)
    return response.headers
      .getSetCookie()
      .find((value) => value.startsWith("__Host-qcode-web="))!
      .split(";")[0]
  }
  return { ...host, get, post, login, setup }
}

test("only local setup can enroll a Google identity, and only that identity can sign in", async () => {
  using db = new Database(":memory:")
  const host = fixture(db)
  expect((await host.post("start")).status).toBe(401)
  expect((await host.get("web/login")).headers.has("location")).toBeFalse()
  expect((await host.post("web/setup", { claim: "invalid" })).status).toBe(400)
  expect((await host.post("web/setup", { claim }, { origin: "https://other.example.org" })).status).toBe(401)
  expect((await host.post("web/setup", { claim, padding: "x".repeat(8192) })).status).toBe(400)
  const cookie = await host.setup()
  expect((await host.post("web/setup", { claim })).status).toBe(400)
  expect(await (await host.login("web/login", "bob")).response.text()).toContain("Access denied")
  expect((await host.login("web/login", "alice")).response.status).toBe(303)
  expect((await host.post("web/state", {}, { cookie, origin: "https://other.example.org" })).status).toBe(401)
  const { machines } = await (await host.post("web/state", {}, { cookie })).json()
  expect(machines).toHaveLength(1)
  expect(machines[0].url).toBe(base)
  expect(await host.authorize(machines[0].password)).toBeTrue()
  expect((await host.post("web/logout", {}, { cookie })).status).toBe(200)
  expect(await host.authorize(machines[0].password)).toBeFalse()
  expect((await host.post("web/state", {}, { cookie })).status).toBe(401)
})

test("expired setup cannot claim a computer", async () => {
  using db = new Database(":memory:")
  expect((await fixture(db, 0).post("web/setup", { claim })).status).toBe(400)
})

test("native access needs the device code and matching poll secret, and stops after re-enrollment", async () => {
  using db = new Database(":memory:")
  const host = fixture(db)
  await host.setup()
  const begin = async () => (await host.post("start")).json()
  const blocked = await begin()
  expect(await (await host.login("login?id=" + blocked.id, "bob")).response.text()).toContain("Access denied")
  const { id, code, poll } = await begin()
  const { cookie } = await host.login("login?id=" + id, "alice")
  const collect = (token: string) => host.post("poll", { id }, { authorization: "Bearer " + token })
  expect((await collect(poll)).status).toBe(202)
  const approval = await host.handle(
    new Request(address + "approve?id=" + id, {
      method: "POST",
      headers: { origin: base, cookie },
      body: new URLSearchParams({ code }),
    }),
  )
  expect(await approval.text()).toContain("Device approved")
  expect((await collect(blocked.poll)).status).toBe(401)
  const { token } = await (await collect(poll)).json()
  expect((await collect(poll)).status).toBe(401)
  const { machines } = await (await host.post("machines", {}, { authorization: "Bearer " + token })).json()
  expect(await fixture(db).authorize(machines[0].password)).toBeTrue()
  const next = accounts(db, { ...config, id: "b".repeat(24) })
  expect(await next.authorize(machines[0].password)).toBeFalse()
})

test("connections accept only plain HTTPS computer links", () => {
  expect(origin(address)).toBe(base)
  expect(origin(base)).toBe(base)
  for (const bad of [
    "http://computer.example.org",
    "https://user@computer.example.org",
    address + "#setup=secret",
    address + "callback",
    base + "?other=1",
  ]) {
    expect(() => origin(bad)).toThrow()
  }
})

test("Google credentials must be signed, fresh and bound to the client and computer challenge", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const key = async () => publicKey
  const claims = {
    nonce: "this computer",
    sub: "one",
    email: "one@example.org",
    email_verified: true,
    iss: "https://accounts.google.com",
    aud: clientID,
  }
  const sign = (changes: object = {}) =>
    new SignJWT({ ...claims, ...changes })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey)
  const credential = await sign()
  expect(await identify(credential, claims.nonce, key)).toEqual({ sub: "one", email: claims.email })
  const check = (value: string) => identify(value, claims.nonce, key)
  for (const change of [
    { aud: "other" },
    { azp: "other" },
    { iss: "https://other.example.org" },
    { nonce: "other" },
    { email_verified: false },
  ]) {
    await expect(check(await sign(change))).rejects.toThrow()
  }
  const expired = await new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256" })
    .setIssuedAt()
    .setExpirationTime(1)
    .sign(privateKey)
  await expect(check(expired)).rejects.toThrow()
  const other = await generateKeyPair("RS256")
  await expect(identify(credential, claims.nonce, async () => other.publicKey)).rejects.toThrow()
})

test("the static page and host use the same public client", async () => {
  const source = await Bun.file(new URL("../../../services/accounts/static/app.js", import.meta.url)).text()
  expect(source).toContain(clientID)
  expect(source).toContain(signIn)
})
