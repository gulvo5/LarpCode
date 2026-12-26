export * as GeminiSessionHooks from "./session.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { GeminiProvider } from "./provider.js"

export const SESSION_HEADER = "x-gemini-cli-opencode-session-id"
export const REQUEST_KIND_HEADER = "x-gemini-cli-opencode-request-kind"
export const VARIANT_HEADER = "x-gemini-cli-opencode-variant"

export const register = Effect.fn("GeminiSessionHooks.register")(function* (ctx: Context) {
  yield* ctx.session.hook(
    "model.request",
    (event) =>
      Effect.sync(() => {
        event.headers[SESSION_HEADER] = event.sessionID
        event.headers[REQUEST_KIND_HEADER] = event.kind
        if (event.model.variant) event.headers[VARIANT_HEADER] = event.model.variant
      }),
    { providerID: GeminiProvider.ID },
  )
  // Antigravity CLI runs its own stream retry handling; replaying full turns in OpenCode would duplicate work.
  yield* ctx.session.hook(
    "retry",
    (event) =>
      Effect.sync(() => {
        event.decision = { retry: false }
      }),
    { providerID: GeminiProvider.ID },
  )
})
