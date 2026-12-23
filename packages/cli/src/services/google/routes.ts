import { Effect } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import type { Transform } from "@opencode/server/process"

export function googleUI(
  handle: (request: Request) => Promise<Response>,
  live: () => boolean,
  fallback: Transform,
): Transform {
  return (app) => {
    const base = fallback(app)
    return Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const path = new URL(request.url, "http://localhost").pathname
      if (path !== "/qcode" && !path.startsWith("/qcode/")) return yield* base
      if (!live()) return HttpServerResponse.empty({ status: 404 })
      if (path === "/qcode") return HttpServerResponse.empty({ status: 302, headers: { location: "/qcode/" } })
      const web = yield* HttpServerRequest.toWeb(request)
      const response = yield* Effect.tryPromise(() => handle(web))
      return HttpServerResponse.fromWeb(response)
    })
  }
}
