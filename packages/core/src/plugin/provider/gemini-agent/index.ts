import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Stream } from "effect"
import { Credential } from "../../../credential.js"
import { Environment } from "../../../environment/index.js"
import { DEFAULT_COOLDOWN_MS, createCooldownTracker } from "../../../integration/account-rotation.js"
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

    const cooldowns = createCooldownTracker()
    const syncActive = () =>
      Effect.runPromise(
        GeminiIntegration.syncActiveCredential(ctx).pipe(
          Effect.orElseSucceed(() => ({ switched: false, key: undefined, profileDir: undefined })),
        ),
      )

    const rotateGoogleAccount = () =>
      Effect.runPromise(
        Effect.gen(function* () {
          const info = yield* ctx.integration
            .get({ integrationID: GeminiProvider.INTEGRATION_ID })
            .pipe(Effect.orElseSucceed(() => undefined))
          const accounts = (info?.data.connections ?? []).filter(
            (conn): conn is Extract<typeof conn, { type: "credential" }> => conn.type === "credential",
          )
          if (accounts.length < 2) return { rotated: false as const }

          const active = accounts[0]
          if (!active) return { rotated: false as const }

          const now = Date.now()
          cooldowns.mark(Credential.ID.make(active.id), DEFAULT_COOLDOWN_MS, now)
          const next = accounts.find(
            (item) => item.id !== active.id && !cooldowns.isCoolingDown(Credential.ID.make(item.id), now),
          )
          if (!next) return { rotated: false as const }

          yield* ctx.credential.activate({ credentialID: next.id }).pipe(Effect.orElseSucceed(() => undefined))
          yield* GeminiIntegration.syncActiveCredential(ctx).pipe(
            Effect.orElseSucceed(() => ({ switched: true, key: undefined, profileDir: undefined })),
          )
          return { rotated: true as const, label: next.label }
        }),
      )

    const manager = new GeminiAcpClient.Manager(ctx.location.directory, {
      prepareAuth: syncActive,
      onRateLimit: async () => {
        const result = await rotateGoogleAccount()
        if (result.rotated) manager.disposeAll()
        return result
      },
    })
    yield* Effect.addFinalizer(() => Effect.sync(() => manager.disposeAll()))

    yield* ctx.event
      .subscribe({
        types: ["session.deleted", "session.revert.staged", "session.revert.committed"],
      })
      .pipe(
        Stream.runForEach((event) => Effect.sync(() => manager.resetSession(event.data.sessionID))),
        Effect.forkScoped({ startImmediately: true }),
      )

    const initialAuth = yield* GeminiIntegration.syncActiveCredential(ctx).pipe(
      Effect.orElseSucceed(() => ({ switched: false, key: undefined, profileDir: undefined })),
    )
    const providerHandle = yield* GeminiProvider.register(ctx, initialAuth.profileDir)
    const triggerRefresh = (profileDir?: string) => {
      void Effect.runPromise(providerHandle.refresh(profileDir).pipe(Effect.orElseSucceed(() => undefined)))
    }

    yield* ctx.event
      .subscribe({
        types: ["credential.switched"],
      })
      .pipe(
        Stream.runForEach((event) =>
          event.data.integrationID === GeminiProvider.INTEGRATION_ID
            ? GeminiIntegration.syncActiveCredential(ctx).pipe(
                Effect.tap((res) =>
                  Effect.sync(() => {
                    manager.disposeAll()
                    if (res.profileDir) triggerRefresh(res.profileDir)
                  }),
                ),
                Effect.orElseSucceed(() => undefined),
              )
            : Effect.void,
        ),
        Effect.forkScoped({ startImmediately: true }),
      )

    yield* GeminiIntegration.register(ctx, triggerRefresh)
    yield* GeminiAISDK.register(ctx, manager)
    yield* GeminiSessionHooks.register(ctx)
  }),
} satisfies PluginInternal.InternalPlugin)
