import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Stream } from "effect"
import { Environment } from "../../../environment/index.js"
import type { PluginInternal } from "../../internal.js"
import { GeminiAcpClient } from "./acp-client.js"
import { GeminiAISDK } from "./aisdk.js"
import { GeminiIntegration } from "./integration.js"
import { GeminiProvider } from "./provider.js"
import { GeminiSessionHooks } from "./session.js"

export const ID = "opencode.provider.gemini-agent"

export const GeminiAgentPlugin = define({
  id: ID,
  effect: Effect.fn("GeminiAgent.Plugin")(function* (ctx) {
    const environment = yield* Effect.serviceOption(Environment.Service)
    const remote = Option.isSome(environment) && !environment.value.local
    if (remote) return

    const manager = new GeminiAcpClient.Manager(ctx.location.directory)
    yield* Effect.addFinalizer(() => Effect.sync(() => manager.disposeAll()))

    yield* ctx.event
      .subscribe({
        types: ["session.deleted", "session.revert.staged", "session.revert.committed"],
      })
      .pipe(
        Stream.runForEach((event) => Effect.sync(() => manager.resetSession(event.data.sessionID))),
        Effect.forkScoped({ startImmediately: true }),
      )

    const providerHandle = yield* GeminiProvider.register(ctx)
    const triggerRefresh = () => {
      void Effect.runPromise(providerHandle.refresh().pipe(Effect.orElseSucceed(() => undefined)))
    }
    yield* GeminiIntegration.register(ctx, triggerRefresh)
    yield* GeminiAISDK.register(ctx, manager)
    yield* GeminiSessionHooks.register(ctx)
  }),
} satisfies PluginInternal.InternalPlugin)
