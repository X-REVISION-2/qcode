import { Service } from "@opencode/client/effect/service"
import { OpenCode } from "@opencode/client/promise"
import { Global } from "@opencode/util/global"
import { Effect, FileSystem, Option, Schedule, Schema } from "effect"
import { randomBytes } from "node:crypto"
import path from "node:path"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServiceConfig } from "../../services/service-config"
import { available, origin, post } from "../../services/account"
import { digest, openDatabase } from "../../services/google"
import { RemoteTunnel } from "../../services/remote-tunnel"
import { openUrl } from "../../ui/prompt"

const challenge = Schema.Struct({
  id: Schema.String,
  poll: Schema.String,
  code: Schema.String.check(Schema.isPattern(/^\d{8}$/)),
})
const pending = Schema.Struct({ ...challenge.fields, origin: Schema.String })
const response = Schema.Union([
  Schema.Struct({ pending: Schema.Literal(true) }),
  Schema.Struct({ token: Schema.String, email: Schema.String }),
])
const print = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n")

function ownerEmail(root: string, id: string) {
  using db = openDatabase(root)
  if (!db.query("SELECT 1 FROM sqlite_master WHERE name='owner'").get()) return
  return db.query<{ email: string }, [string]>("SELECT email FROM owner WHERE id=?").get(id)?.email
}

export default Runtime.handler(
  Commands.commands.account,
  Effect.fn("cli.account")(function* (input) {
    const config = yield* ServiceConfig.read()
    const accounts = config.googleClients ?? []
    const global = yield* Global.Service
    const link = Option.getOrUndefined(input.origin)
    const action = input.action
    if (action === "login" || (input.desktop && action === "finish")) {
      const fs = yield* FileSystem.FileSystem
      const file = path.join(global.state, ServiceConfig.filename() + ".direct-login")
      const attempt = yield* Effect.gen(function* () {
        if (action === "finish")
          return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(pending))(yield* fs.readFileString(file))
        const base = yield* Effect.try({
          try: () => origin(link?.trim() ?? ""),
          catch: (error) => error,
        })
        const login = yield* Effect.tryPromise(() => post({ origin: base }, "start", challenge))
        return { ...login, origin: base }
      })
      const url = attempt.origin + "/qcode/login?id=" + encodeURIComponent(attempt.id)
      if (action === "login" && input.desktop) {
        yield* fs.makeDirectory(global.state, { recursive: true })
        yield* fs.writeFileString(file, JSON.stringify(attempt), { mode: 0o600 })
        print({ url, code: attempt.code })
        return
      }
      if (!input.desktop) {
        process.stderr.write("Open " + url + " and enter " + attempt.code + " to sign in with Google.\n")
        if (process.stdout.isTTY) yield* openUrl(url)
      }
      const session = yield* Effect.gen(function* () {
        while (true) {
          const result = yield* Effect.tryPromise({
            try: () => post({ origin: attempt.origin, token: attempt.poll }, "poll", response, { id: attempt.id }),
            catch: (error) => error,
          })
          if ("token" in result) return result
          yield* Effect.sleep("2 seconds")
        }
      }).pipe(Effect.timeout("10 minutes"))
      if (input.desktop) yield* fs.remove(file, { force: true })
      const previous = accounts.find((item) => item.origin === attempt.origin)
      yield* ServiceConfig.saveGoogle({
        googleClients: [
          ...accounts.filter((item) => item.origin !== attempt.origin),
          { ...session, origin: attempt.origin },
        ],
      })
      if (previous) yield* Effect.tryPromise(() => post(previous, "logout", Schema.Struct({}))).pipe(Effect.ignore)
      if (!input.desktop) process.stdout.write("Signed in as " + session.email + "\n")
      return
    }
    if (action === "list") {
      const machines = yield* available(accounts)
      if (input.desktop) {
        print(machines)
        return
      }
      for (const item of machines) process.stdout.write(item.name + "  @" + item.id + "\n")
      if (!machines.length)
        process.stdout.write("No connected computers. Use qcode account login --origin <HTTPS link>.\n")
      return
    }
    if (action === "logout") {
      const base = link ? yield* Effect.try(() => origin(link)) : undefined
      const selected = accounts.filter((item) => !base || item.origin === base)
      yield* ServiceConfig.saveGoogle({ googleClients: accounts.filter((item) => !selected.includes(item)) })
      yield* Effect.forEach(
        selected,
        (item) =>
          Effect.tryPromise(() => post(item, "logout", Schema.Struct({}))).pipe(
            Effect.catch(() =>
              Effect.sync(() => {
                process.stderr.write("Local sign-in removed. The computer could not confirm revocation.\n")
              }),
            ),
          ),
        { concurrency: 4 },
      )
      return
    }
    if (action === "disable") {
      if (config.googleHost) {
        yield* Service.stop(yield* ServiceConfig.options())
        yield* ServiceConfig.saveGoogle({ googleHost: undefined })
        if (!config.disabled) yield* Service.ensure(yield* ServiceConfig.options())
      }
      if (!input.desktop) process.stdout.write("Google access disabled on this computer.\n")
      return
    }
    const hostname = config.remote
      ? yield* RemoteTunnel.hostname(config.remote.route).pipe(Effect.orElseSucceed(() => undefined))
      : undefined
    const base = hostname ? "https://" + hostname : undefined
    const host = config.googleHost
    const owner = host && host.origin === base ? yield* Effect.try(() => ownerEmail(global.state, host.id)) : undefined
    if (action === "status") {
      if (input.desktop) {
        print({
          owner,
          sharing: !!host,
          url: base ? base + "/qcode/" : undefined,
          email: accounts[0]?.email,
          clients: accounts.length,
        })
        return
      }
      process.stdout.write(
        "Google remote access " + (owner ? "enabled for " + owner : host ? "awaiting setup" : "off") + "\n",
      )
      if (base) process.stdout.write("Computer link  " + base + "/qcode/\n")
      if (!base) process.stdout.write("Turn on Remote access first with qcode service set remote true.\n")
      if (accounts.length)
        process.stdout.write("Connected logins  " + accounts.map((item) => item.email).join(", ") + "\n")
      return
    }
    if (action !== "enable")
      return yield* Effect.fail(new Error("Expected login, logout, list, status, enable or disable"))
    if (!base || config.disabled)
      return yield* Effect.fail(new Error("Enable the background service and Remote access first"))
    if (owner) {
      if (!input.desktop) process.stdout.write("Already enabled for " + owner + " at " + base + "/qcode/\n")
      return
    }
    const claim = randomBytes(32).toString("base64url")
    yield* Service.stop(yield* ServiceConfig.options())
    yield* ServiceConfig.saveGoogle({
      googleHost: {
        origin: base,
        id: randomBytes(12).toString("hex"),
        claim: digest(claim),
        until: Date.now() + 600000,
      },
    })
    // The service starts locally before OpenTunnel attaches the public route.
    const endpoint = yield* Service.ensure(yield* ServiceConfig.options())
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    yield* Effect.tryPromise(async () => {
      const info = await client.server.info()
      if (!info.urls.includes(base)) throw new Error("Waiting for remote access")
    }).pipe(
      Effect.retry({ schedule: Schedule.spaced("1 second") }),
      Effect.timeoutOrElse({
        duration: "30 seconds",
        orElse: () => Effect.fail(new Error("Remote access is still connecting. Restart Google setup in Pairing.")),
      }),
    )
    const url = base + "/qcode/#setup=" + claim
    if (input.desktop) {
      print({ url })
      return
    }
    process.stderr.write(
      "Choose the Google account for this computer using this private link within ten minutes. Do not share it.\n" +
        url +
        "\n",
    )
    if (process.stdout.isTTY) yield* openUrl(url)
  }),
)
