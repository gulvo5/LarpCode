export * as GeminiAcpLanguageModel from "./language-model.js"

import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
  LanguageModelV3StreamResult,
} from "@ai-sdk/provider"
import { Provider } from "@opencode/schema/provider"
import type { GeminiAcpClient } from "./acp-client.js"
import { GeminiSessionHooks } from "./session.js"

export interface Dependencies {
  readonly run: (request: GeminiAcpClient.RunRequest, signal: AbortSignal) => Promise<void>
}

export class Model implements LanguageModelV3 {
  readonly specificationVersion = "v3"
  readonly provider = Provider.ID.geminiCli
  readonly supportedUrls = {}

  constructor(
    readonly modelId: string,
    readonly dependencies: Dependencies,
  ) {}

  async doGenerate(_options: LanguageModelV3CallOptions): Promise<never> {
    throw new Error("Google Gemini Antigravity models only support streaming")
  }

  async doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
    const abort = new AbortController()
    const signal = options.abortSignal ? AbortSignal.any([abort.signal, options.abortSignal]) : abort.signal
    const headers = options.headers ?? {}
    const sessionID = headers[GeminiSessionHooks.SESSION_HEADER]
    const kind = headers[GeminiSessionHooks.REQUEST_KIND_HEADER]
    const variant = headers[GeminiSessionHooks.VARIANT_HEADER]
    let cancelled = false
    let task: Promise<void> | undefined

    const stream = new ReadableStream<LanguageModelV3StreamPart>({
      start: (controller) => {
        controller.enqueue({ type: "stream-start", warnings: [] })
        task = this.dependencies
          .run(
            {
              sessionID,
              kind,
              modelId: this.modelId,
              ...(variant ? { variant } : {}),
              prompt: options.prompt,
              emit: (part) => {
                if (!cancelled) controller.enqueue(part)
              },
            },
            signal,
          )
          .then(
            () => {
              if (!cancelled) controller.close()
            },
            (error) => {
              if (!cancelled) controller.error(error)
            },
          )
      },
      cancel: () => {
        cancelled = true
        abort.abort()
        return task
      },
    })

    return { stream }
  }
}
