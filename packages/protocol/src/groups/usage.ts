import { Location } from "@opencode/schema/location"
import { UsageLimits } from "@opencode/schema/usage-limits"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ServiceUnavailableError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const UsageGroup = HttpApiGroup.make("server.usage")
  .add(
    HttpApiEndpoint.get("usage.limits", "/api/experimental/usage/limits", {
      query: LocationQuery,
      success: Location.response(Schema.NullOr(UsageLimits.Info)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.usage.limits",
          summary: "Get usage limits",
          description:
            "Return the OpenCode Go allowance and Console budgets of the OpenCode Console workspace the location is signed in to, or null when it isn't signed in.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("usage.accounts", "/api/experimental/usage/accounts", {
      query: LocationQuery,
      success: Location.response(Schema.Array(UsageLimits.Account)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.usage.accounts",
          summary: "Get provider account usage",
          description:
            "Experimental: may change without compatibility guarantees. Returns available live limits for connected accounts and API keys.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("usage.mistral", "/api/experimental/usage/mistral", {
      query: LocationQuery,
      success: Location.response(Schema.NullOr(UsageLimits.Mistral)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.usage.mistral",
          summary: "Get Mistral budgets",
          description:
            "Experimental: may change without compatibility guarantees. Returns the API and Vibe budgets visible to the configured Mistral key.",
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "usage",
      description: "Experimental usage limit routes.",
    }),
  )
