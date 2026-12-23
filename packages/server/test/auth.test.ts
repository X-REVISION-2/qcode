import { expect, test } from "bun:test"
import { ServerAuth } from "@opencode/server/auth"
import { Option, Redacted } from "effect"

test("accepts only the fixed opencode username", () => {
  const config = { password: Option.some("secret"), username: "opencode" }
  expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make("secret") }, config)).toBe(true)
  expect(ServerAuth.authorized({ username: "custom", password: Redacted.make("secret") }, config)).toBe(false)
})

test("session tokens expire, resist tampering, and are revoked by changing the password", () => {
  const config = { password: Option.some("secret"), username: "opencode" }
  const now = Date.now()
  const token = ServerAuth.issueSession(config, now)
  if (!token) throw new Error("Expected a session token")
  expect(ServerAuth.verifySession(token, config, now)).toBe(true)
  expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make(token) }, config)).toBe(true)
  expect(ServerAuth.verifySession(token, config, now + ServerAuth.SESSION_TTL_SECONDS * 1000)).toBe(false)
  expect(ServerAuth.verifySession(`${token}x`, config, now)).toBe(false)
  const parts = token.split(".")
  expect(ServerAuth.verifySession(`${Number(parts[0]) + 1}.${parts[1]}`, config, now)).toBe(false)
  expect(ServerAuth.verifySession(token, { ...config, password: Option.some("rotated") }, now)).toBe(false)
  expect(ServerAuth.issueSession({ ...config, password: Option.none() })).toBeUndefined()
})

test("account access requires opt-in, an approved grant and the server username", async () => {
  const { authorizedRequest } = await import("../src/middleware/authorization")
  const { HttpServerRequest } = await import("effect/http")
  const { Effect } = await import("effect")
  const grant = "qc1_" + "a".repeat(43)
  const request = (password: string, accountAccess?: ServerAuth.Info["accountAccess"], username = "opencode") => {
    const authorization = "Basic " + Buffer.from(username + ":" + password).toString("base64")
    return Effect.runPromise(
      authorizedRequest(
        HttpServerRequest.fromWeb(new Request("https://host.example.com/api/info", { headers: { authorization } })),
        { password: Option.some("local"), username: "opencode", accountAccess },
      ),
    )
  }
  const check = async (password: string) => password === grant
  expect(await request(grant)).toBe(false)
  expect(await request(grant, check)).toBe(true)
  expect(await request(grant, check, "other")).toBe(false)
  expect(await request("other", async () => true)).toBe(false)
  expect(
    await request(grant, async () => {
      throw new Error("offline")
    }),
  ).toBe(false)
  expect(await request("local", check)).toBe(true)
})
