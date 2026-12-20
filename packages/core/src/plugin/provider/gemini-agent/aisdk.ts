export * as GeminiAISDK from "./aisdk.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import type { GeminiAcpClient } from "./acp-client.js"
import { GeminiAcpLanguageModel } from "./language-model.js"
import { GeminiProvider } from "./provider.js"

export const register = Effect.fn("GeminiAISDK.register")(function* (
  ctx: Context,
  manager: GeminiAcpClient.Manager,
) {
  yield* ctx.aisdk.hook(
    "sdk",
    (evt) =>
      Effect.sync(() => {
        if (evt.package !== GeminiProvider.PACKAGE) return
        const dependencies: GeminiAcpLanguageModel.Dependencies = {
          run: (request, signal) => manager.run(request, signal),
        }
        evt.sdk = {
          languageModel: (modelID: string) => new GeminiAcpLanguageModel.Model(modelID, dependencies),
        }
      }),
    { providerID: GeminiProvider.ID },
  )
})
