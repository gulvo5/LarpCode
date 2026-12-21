import { Option, Predicate, Schema } from "effect"
import type {
  CredentialEntry,
  IntegrationInfo,
  IntegrationMethod,
  ModelInfo,
  ProviderInfo,
  TokenUsageInfo,
} from "@opencode/client/promise"
import {
  mobileNativeHttpFetch,
  parseJsonObject,
  type JsonObject,
} from "./bridge"

export type MobileProviderProtocol = "openai-compatible" | "anthropic" | "gemini"

export type MobileProviderSpec = {
  readonly id: string
  readonly name: string
  readonly protocol: MobileProviderProtocol
  readonly defaultBaseUrl: string
  readonly models: readonly {
    readonly id: string
    readonly name: string
    readonly family: string
    readonly context: number
    readonly output: number
    readonly reasoning?: boolean
    readonly input?: readonly string[]
  }[]
  readonly defaultEndpointPlaceholder?: string
  readonly defaultModelPlaceholder?: string
  readonly optionalKey?: boolean
}

export const MOBILE_PROVIDERS: readonly MobileProviderSpec[] = [
  {
    id: "google",
    name: "Google Gemini",
    protocol: "gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    models: [
      { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", family: "gemini-pro", context: 1_048_576, output: 65_536, reasoning: true },
      { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", family: "gemini-flash", context: 1_048_576, output: 65_536, reasoning: true },
      { id: "gemini-2.5-flash-lite", name: "Gemini 2.5 Flash Lite", family: "gemini-flash", context: 1_048_576, output: 65_536 },
      { id: "gemini-3-flash-preview", name: "Gemini 3 Flash Preview", family: "gemini-flash", context: 1_048_576, output: 65_536, reasoning: true },
      { id: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro Preview", family: "gemini-pro", context: 1_048_576, output: 65_536, reasoning: true },
    ],
  },
  {
    id: "openai",
    name: "OpenAI",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://api.openai.com/v1",
    models: [
      { id: "gpt-4.1", name: "GPT-4.1", family: "gpt-4.1", context: 1_000_000, output: 32_768 },
      { id: "gpt-4o", name: "GPT-4o", family: "gpt-4o", context: 128_000, output: 16_384 },
      { id: "o4-mini", name: "o4-mini", family: "o4", context: 200_000, output: 100_000, reasoning: true },
      { id: "gpt-5", name: "GPT-5", family: "gpt-5", context: 400_000, output: 128_000, reasoning: true },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    protocol: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    models: [
      { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", family: "claude-sonnet", context: 200_000, output: 64_000, reasoning: true },
      { id: "claude-opus-4-1", name: "Claude Opus 4.1", family: "claude-opus", context: 200_000, output: 32_000, reasoning: true },
      { id: "claude-3-5-haiku-latest", name: "Claude 3.5 Haiku", family: "claude-haiku", context: 200_000, output: 8_192 },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    models: [
      { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4 (OpenRouter)", family: "claude", context: 200_000, output: 64_000, reasoning: true },
      { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro (OpenRouter)", family: "gemini", context: 1_048_576, output: 65_536, reasoning: true },
      { id: "openai/gpt-4o", name: "GPT-4o (OpenRouter)", family: "gpt", context: 128_000, output: 16_384 },
      { id: "deepseek/deepseek-r1", name: "DeepSeek R1 (OpenRouter)", family: "deepseek", context: 128_000, output: 32_768, reasoning: true },
      { id: "qwen/qwen3-coder", name: "Qwen3 Coder (OpenRouter)", family: "qwen", context: 262_144, output: 65_536 },
    ],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    models: [
      { id: "deepseek-chat", name: "DeepSeek Chat", family: "deepseek", context: 128_000, output: 8_192 },
      { id: "deepseek-reasoner", name: "DeepSeek Reasoner", family: "deepseek", context: 128_000, output: 65_536, reasoning: true },
    ],
  },
  {
    id: "groq",
    name: "Groq",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    models: [
      { id: "llama-3.3-70b-versatile", name: "Llama 3.3 70B", family: "llama", context: 128_000, output: 32_768 },
      { id: "qwen/qwen3-32b", name: "Qwen3 32B", family: "qwen", context: 131_072, output: 32_768, reasoning: true },
    ],
  },
  {
    id: "xai",
    name: "xAI Grok",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://api.x.ai/v1",
    models: [
      { id: "grok-3", name: "Grok 3", family: "grok", context: 131_072, output: 32_768 },
      { id: "grok-3-mini", name: "Grok 3 Mini", family: "grok", context: 131_072, output: 32_768, reasoning: true },
    ],
  },
  {
    id: "ollama",
    name: "Ollama / Custom OpenAI Server",
    protocol: "openai-compatible",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    defaultEndpointPlaceholder: "http://192.168.1.50:11434/v1",
    defaultModelPlaceholder: "qwen2.5-coder:7b",
    optionalKey: true,
    models: [
      { id: "qwen3:8b", name: "Qwen3 8B", family: "qwen", context: 131_072, output: 32_768, reasoning: true },
      { id: "qwen2.5-coder:7b", name: "Qwen 2.5 Coder 7B", family: "qwen", context: 32_768, output: 8_192 },
    ],
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    protocol: "openai-compatible",
    defaultBaseUrl: "http://127.0.0.1:1234/v1",
    defaultEndpointPlaceholder: "http://192.168.1.50:1234/v1",
    defaultModelPlaceholder: "local-model",
    optionalKey: true,
    models: [],
  },
]

export function findMobileProviderSpec(providerID: string) {
  return MOBILE_PROVIDERS.find((spec) => spec.id === providerID)
}

function activeCredentialsFor(credentials: readonly CredentialEntry[], providerID: string) {
  return credentials.filter((entry) => entry.integrationID === providerID)
}

function credentialMetadataString(entry: CredentialEntry, key: string) {
  const metadata = entry.value.metadata

  if (!metadata) return undefined

  const value = metadata[key]

  return Predicate.isString(value) && value.trim() ? value.trim() : undefined
}

export function buildMobileIntegrations(credentials: readonly CredentialEntry[]): IntegrationInfo[] {
  return MOBILE_PROVIDERS.map((spec) => {
    const entries = activeCredentialsFor(credentials, spec.id)

    const keyMethod: IntegrationMethod = spec.optionalKey
      ? {
          type: "key",
          label: "Endpoint & Key",
          form: [
            {
              key: "baseUrl",
              type: "string",
              title: "Base URL",
              default: spec.defaultBaseUrl,
              placeholder: spec.defaultEndpointPlaceholder,
              required: true,
            },
            {
              key: "modelId",
              type: "string",
              title: "Model ID",
              placeholder: spec.defaultModelPlaceholder,
            },
          ],
        }
      : {
          type: "key",
          label: "API Key",
        }

    return {
      id: spec.id,
      name: spec.name,
      methods: [keyMethod],
      connections: entries.map((entry) => ({
        type: "credential",
        id: entry.id,
        label: entry.label,
        method: entry.value.type,
      })),
    }
  })
}

export function buildMobileProvidersAndModels(credentials: readonly CredentialEntry[]) {
  const providers: ProviderInfo[] = []
  const models: ModelInfo[] = []

  for (const spec of MOBILE_PROVIDERS) {
    const entries = activeCredentialsFor(credentials, spec.id)

    if (entries.length === 0) continue

    providers.push({
      id: spec.id,
      integrationID: spec.id,
      name: spec.name,
      activation: "enabled",
      package: `@larpcode/mobile-${spec.id}`,
    })

    const seenModels = new Set<string>()

    for (const entry of entries) {
      const customModelsRaw = credentialMetadataString(entry, "models")

      const extraModels = customModelsRaw
        ? customModelsRaw
            .split("\n")
            .map((item) => item.trim())
            .filter(Boolean)
        : []

      const singleCustom = credentialMetadataString(entry, "modelId")

      for (const customModel of [...extraModels, ...(singleCustom ? [singleCustom] : [])]) {
        if (seenModels.has(customModel)) continue

        seenModels.add(customModel)
        models.push({
          id: customModel,
          modelID: customModel,
          providerID: spec.id,
          type: "chat",
          family: spec.id,
          name: customModel,
          capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
          variants: [],
          time: { released: 0 },
          cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
          status: "active",
          enabled: true,
          limit: { context: 128_000, output: 16_384 },
        })
      }
    }

    for (const model of spec.models) {
      if (seenModels.has(model.id)) continue

      seenModels.add(model.id)
      models.push({
        id: model.id,
        modelID: model.id,
        providerID: spec.id,
        type: "chat",
        family: model.family,
        name: model.name,
        compatibility: model.reasoning ? { reasoningField: "reasoning_content" } : undefined,
        capabilities: {
          tools: true,
          input: [...(model.input ?? ["text", "image"])],
          output: ["text"],
        },
        variants: model.reasoning ? [{ id: "high" }, { id: "medium" }] : [],
        time: { released: 0 },
        cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
        status: "active",
        enabled: true,
        limit: { context: model.context, output: model.output },
      })
    }
  }

  return { providers, models }
}

export type MobileToolDeclaration = {
  readonly name: string
  readonly description: string
  readonly parameters: {
    readonly type: "object"
    readonly properties: Readonly<Record<string, { readonly type: string; readonly description: string }>>
    readonly required: readonly string[]
  }
}

export type MobileToolCallOutput = {
  readonly id: string
  readonly name: string
  readonly inputText: string
}

export type MobileTurnMessage =
  | { readonly role: "system"; readonly text: string }
  | { readonly role: "user"; readonly text: string }
  | {
      readonly role: "assistant"
      readonly text: string
      readonly reasoning?: string
      readonly toolCalls?: readonly MobileToolCallOutput[]
    }
  | {
      readonly role: "tool"
      readonly callId: string
      readonly name: string
      readonly output: string
      readonly isError?: boolean
    }

export type MobileStreamCallbacks = {
  readonly onFirstToken: () => void
  readonly onTextStart: () => void
  readonly onTextDelta: (delta: string) => void
  readonly onTextEnd: (fullText: string) => void
  readonly onReasoningStart: () => void
  readonly onReasoningDelta: (delta: string) => void
  readonly onReasoningEnd: (fullText: string) => void
  readonly onToolInputStart: (id: string, name: string) => void
  readonly onToolInputDelta: (id: string, delta: string) => void
  readonly onToolInputEnd: (id: string, fullArgsText: string) => void
}

export type MobileStepStreamResult = {
  readonly text: string
  readonly reasoning: string
  readonly toolCalls: readonly MobileToolCallOutput[]
  readonly finishReason: "stop" | "tool-calls" | "length"
  readonly tokens: TokenUsageInfo
}

export class MobileProviderHttpError extends Error {
  readonly status: number
  readonly retryAfterMs?: number

  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message)
    this.name = "MobileProviderHttpError"
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

function zeroTokens(): TokenUsageInfo {
  return { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
}

function parseToolArgsObject(raw: string): JsonObject {
  return parseJsonObject(raw || "{}") ?? {}
}

function parseRetryAfterMs(headers: Headers) {
  const header = headers.get("retry-after")

  if (!header) return undefined

  const seconds = Number.parseFloat(header)

  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds * 1000)

  return undefined
}

async function* iterateSseJsonPayloads(response: Response) {
  if (!response.body) return

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  try {
    while (true) {
      const next = await reader.read()

      if (next.done) break

      buffer += decoder.decode(next.value, { stream: true })
      buffer = buffer.replaceAll("\r\n", "\n").replaceAll("\r", "\n")

      let boundary = buffer.indexOf("\n\n")

      while (boundary !== -1) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)

        const joined = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n")
          .trim()

        if (joined && joined !== "[DONE]") {
          yield joined
        }

        boundary = buffer.indexOf("\n\n")
      }
    }

    const tail = buffer.trim()

    if (tail.startsWith("data:")) {
      const joined = tail
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n")
        .trim()

      if (joined && joined !== "[DONE]") yield joined
    }
  } finally {
    reader.releaseLock()
  }
}

export async function streamMobileLlmStep(options: {
  readonly spec: MobileProviderSpec
  readonly credentials: readonly CredentialEntry[]
  readonly modelID: string
  readonly messages: readonly MobileTurnMessage[]
  readonly tools: readonly MobileToolDeclaration[]
  readonly signal: AbortSignal
  readonly callbacks: MobileStreamCallbacks
}) {
  const usable = options.credentials.filter((entry) => entry.integrationID === options.spec.id)

  if (usable.length === 0) {
    throw new MobileProviderHttpError(`Connect ${options.spec.name} with an API key first`, 401)
  }

  let lastError: MobileProviderHttpError | undefined

  // Rotate automatically across connected keys for the provider when rate-limited (429).
  for (const credential of usable) {
    try {
      return await runSingleCredentialStream({ ...options, credential })
    } catch (error) {
      if (error instanceof MobileProviderHttpError && error.status === 429 && usable.length > 1) {
        lastError = error
        continue
      }

      throw error
    }
  }

  throw lastError ?? new MobileProviderHttpError("All provider credentials exhausted", 429)
}

async function runSingleCredentialStream(options: {
  readonly spec: MobileProviderSpec
  readonly credential: CredentialEntry
  readonly modelID: string
  readonly messages: readonly MobileTurnMessage[]
  readonly tools: readonly MobileToolDeclaration[]
  readonly signal: AbortSignal
  readonly callbacks: MobileStreamCallbacks
}): Promise<MobileStepStreamResult> {
  const apiKey = options.credential.value.type === "key" ? options.credential.value.key : ""

  const baseUrl = (credentialMetadataString(options.credential, "baseUrl") ?? options.spec.defaultBaseUrl).replace(
    /\/+$/,
    "",
  )

  if (options.spec.protocol === "gemini") {
    return streamGemini({ ...options, apiKey, baseUrl })
  }

  if (options.spec.protocol === "anthropic") {
    return streamAnthropic({ ...options, apiKey, baseUrl })
  }

  return streamOpenAICompatible({ ...options, apiKey, baseUrl })
}

const OpenAiChunkSchema = Schema.Struct({
  choices: Schema.optional(
    Schema.Array(
      Schema.Struct({
        finish_reason: Schema.optional(Schema.NullOr(Schema.String)),
        delta: Schema.optional(
          Schema.Struct({
            content: Schema.optional(Schema.NullOr(Schema.String)),
            reasoning_content: Schema.optional(Schema.NullOr(Schema.String)),
            tool_calls: Schema.optional(
              Schema.Array(
                Schema.Struct({
                  index: Schema.optional(Schema.Number),
                  id: Schema.optional(Schema.String),
                  function: Schema.optional(
                    Schema.Struct({
                      name: Schema.optional(Schema.String),
                      arguments: Schema.optional(Schema.String),
                    }),
                  ),
                }),
              ),
            ),
          }),
        ),
      }),
    ),
  ),
  usage: Schema.optional(
    Schema.Struct({
      prompt_tokens: Schema.optional(Schema.Number),
      completion_tokens: Schema.optional(Schema.Number),
    }),
  ),
})

const decodeOpenAiChunk = Schema.decodeUnknownOption(Schema.fromJsonString(OpenAiChunkSchema))

type OpenAiAssistantMessage = {
  role: "assistant"
  content: string | null
  tool_calls?: Array<{
    id: string
    type: "function"
    function: { name: string; arguments: string }
  }>
}

type OpenAiRequestBody = {
  model: string
  messages: Array<
    | { role: "system" | "user"; content: string }
    | { role: "tool"; tool_call_id: string; content: string }
    | OpenAiAssistantMessage
  >
  stream: true
  stream_options: { include_usage: true }
  tools?: Array<{
    type: "function"
    function: {
      name: string
      description: string
      parameters: MobileToolDeclaration["parameters"]
    }
  }>
}

type AnthropicBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "tool_use"; readonly id: string; readonly name: string; readonly input: JsonObject }
  | { readonly type: "tool_result"; readonly tool_use_id: string; readonly content: string; readonly is_error: boolean }

type AnthropicChatMessage = {
  readonly role: "user" | "assistant"
  readonly content: string | readonly AnthropicBlock[]
}

type AnthropicRequestBody = {
  model: string
  max_tokens: number
  stream: true
  messages: AnthropicChatMessage[]
  system?: string
  tools?: Array<{
    name: string
    description: string
    input_schema: MobileToolDeclaration["parameters"]
  }>
}

type GeminiPart =
  | { readonly text: string }
  | { readonly functionCall: { readonly name: string; readonly args: JsonObject } }
  | { readonly functionResponse: { readonly name: string; readonly response: { readonly output: string } } }

type GeminiContent = {
  readonly role: "user" | "model"
  readonly parts: readonly GeminiPart[]
}

type GeminiRequestBody = {
  contents: GeminiContent[]
  systemInstruction?: { parts: Array<{ text: string }> }
  tools?: Array<{
    functionDeclarations: Array<{
      name: string
      description: string
      parameters: MobileToolDeclaration["parameters"]
    }>
  }>
}

async function streamOpenAICompatible(options: {
  readonly baseUrl: string
  readonly apiKey: string
  readonly modelID: string
  readonly messages: readonly MobileTurnMessage[]
  readonly tools: readonly MobileToolDeclaration[]
  readonly signal: AbortSignal
  readonly callbacks: MobileStreamCallbacks
}): Promise<MobileStepStreamResult> {
  const mappedMessages: OpenAiRequestBody["messages"] = []

  for (const msg of options.messages) {
    if (msg.role === "tool") {
      mappedMessages.push({ role: "tool", tool_call_id: msg.callId, content: msg.output })
      continue
    }

    if (msg.role === "assistant") {
      const assistantPayload: OpenAiAssistantMessage = {
        role: "assistant",
        content: msg.text || null,
      }

      if (msg.toolCalls && msg.toolCalls.length > 0) {
        assistantPayload.tool_calls = msg.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.inputText },
        }))
      }

      mappedMessages.push(assistantPayload)
      continue
    }

    mappedMessages.push({ role: msg.role, content: msg.text })
  }

  const headers = new Headers({
    "content-type": "application/json",
    accept: "text/event-stream",
  })

  if (options.apiKey && options.apiKey !== "local") {
    headers.set("authorization", `Bearer ${options.apiKey}`)
  }

  const requestBody: OpenAiRequestBody = {
    model: options.modelID,
    messages: mappedMessages,
    stream: true,
    stream_options: { include_usage: true },
  }

  if (options.tools.length > 0) {
    requestBody.tools = options.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }))
  }

  const response = await mobileNativeHttpFetch(
    `${options.baseUrl}/chat/completions`,
    {
      method: "POST",
      headers,
      signal: options.signal,
      body: JSON.stringify(requestBody),
    },
    { stream: true },
  )

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "")

    throw new MobileProviderHttpError(
      bodyText || `Provider returned HTTP ${response.status}`,
      response.status,
      parseRetryAfterMs(response.headers),
    )
  }

  let firstToken = false
  let textStarted = false
  let reasoningStarted = false
  let text = ""
  let reasoning = ""
  let finishReason: MobileStepStreamResult["finishReason"] = "stop"
  let tokens = zeroTokens()

  const toolCalls = new Map<number, { id: string; name: string; inputText: string }>()

  for await (const raw of iterateSseJsonPayloads(response)) {
    const parsed = Option.getOrUndefined(decodeOpenAiChunk(raw))

    if (!parsed) continue

    if (parsed.usage) {
      tokens = {
        input: parsed.usage.prompt_tokens ?? tokens.input,
        output: parsed.usage.completion_tokens ?? tokens.output,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      }
    }

    const choice = parsed.choices?.[0]

    if (!choice) continue

    if (choice.finish_reason === "tool_calls") finishReason = "tool-calls"

    if (choice.finish_reason === "length") finishReason = "length"

    const delta = choice.delta

    if (!delta) continue

    if (delta.reasoning_content) {
      if (!firstToken) {
        firstToken = true
        options.callbacks.onFirstToken()
      }

      if (!reasoningStarted) {
        reasoningStarted = true
        options.callbacks.onReasoningStart()
      }

      reasoning += delta.reasoning_content
      options.callbacks.onReasoningDelta(delta.reasoning_content)
    }

    if (delta.content) {
      if (!firstToken) {
        firstToken = true
        options.callbacks.onFirstToken()
      }

      if (reasoningStarted) {
        reasoningStarted = false
        options.callbacks.onReasoningEnd(reasoning)
      }

      if (!textStarted) {
        textStarted = true
        options.callbacks.onTextStart()
      }

      text += delta.content
      options.callbacks.onTextDelta(delta.content)
    }

    for (const part of delta.tool_calls ?? []) {
      if (!firstToken) {
        firstToken = true
        options.callbacks.onFirstToken()
      }

      if (reasoningStarted) {
        reasoningStarted = false
        options.callbacks.onReasoningEnd(reasoning)
      }

      if (textStarted) {
        textStarted = false
        options.callbacks.onTextEnd(text)
      }

      const idx = part.index ?? 0
      const current = toolCalls.get(idx)

      if (!current) {
        const callId = part.id || `call_${Date.now()}_${idx}`
        const callName = part.function?.name || "read"
        const argsDelta = part.function?.arguments ?? ""

        toolCalls.set(idx, { id: callId, name: callName, inputText: argsDelta })
        options.callbacks.onToolInputStart(callId, callName)

        if (argsDelta) options.callbacks.onToolInputDelta(callId, argsDelta)

        continue
      }

      if (part.function?.name && !current.name) current.name = part.function.name

      if (part.function?.arguments) {
        current.inputText += part.function.arguments
        options.callbacks.onToolInputDelta(current.id, part.function.arguments)
      }
    }
  }

  if (reasoningStarted) options.callbacks.onReasoningEnd(reasoning)

  if (textStarted) options.callbacks.onTextEnd(text)

  const orderedTools = [...toolCalls.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1])

  for (const call of orderedTools) {
    options.callbacks.onToolInputEnd(call.id, call.inputText || "{}")
  }

  if (orderedTools.length > 0) finishReason = "tool-calls"

  return { text, reasoning, toolCalls: orderedTools, finishReason, tokens }
}

const AnthropicEventSchema = Schema.Struct({
  type: Schema.String,
  index: Schema.optional(Schema.Number),
  message: Schema.optional(
    Schema.Struct({
      usage: Schema.optional(
        Schema.Struct({
          input_tokens: Schema.optional(Schema.Number),
          output_tokens: Schema.optional(Schema.Number),
        }),
      ),
    }),
  ),
  content_block: Schema.optional(
    Schema.Struct({
      type: Schema.String,
      id: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
    }),
  ),
  delta: Schema.optional(
    Schema.Struct({
      type: Schema.optional(Schema.String),
      text: Schema.optional(Schema.String),
      thinking: Schema.optional(Schema.String),
      partial_json: Schema.optional(Schema.String),
      stop_reason: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
  usage: Schema.optional(
    Schema.Struct({
      output_tokens: Schema.optional(Schema.Number),
    }),
  ),
})

const decodeAnthropicEvent = Schema.decodeUnknownOption(Schema.fromJsonString(AnthropicEventSchema))

async function streamAnthropic(options: {
  readonly baseUrl: string
  readonly apiKey: string
  readonly modelID: string
  readonly messages: readonly MobileTurnMessage[]
  readonly tools: readonly MobileToolDeclaration[]
  readonly signal: AbortSignal
  readonly callbacks: MobileStreamCallbacks
}): Promise<MobileStepStreamResult> {
  const systemText = options.messages
    .flatMap((msg) => (msg.role === "system" ? [msg.text] : []))
    .join("\n\n")

  const chatMessages: AnthropicChatMessage[] = []

  for (const msg of options.messages) {
    if (msg.role === "system") continue

    if (msg.role === "user") {
      chatMessages.push({ role: "user", content: msg.text })
      continue
    }

    if (msg.role === "assistant") {
      const blocks: AnthropicBlock[] = []

      if (msg.text) blocks.push({ type: "text", text: msg.text })

      for (const call of msg.toolCalls ?? []) {
        blocks.push({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: parseToolArgsObject(call.inputText),
        })
      }

      chatMessages.push({ role: "assistant", content: blocks })
      continue
    }

    chatMessages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: msg.callId, content: msg.output, is_error: Boolean(msg.isError) }],
    })
  }

  const anthropicBody: AnthropicRequestBody = {
    model: options.modelID,
    max_tokens: 8192,
    stream: true,
    messages: chatMessages,
  }

  if (systemText) anthropicBody.system = systemText

  if (options.tools.length > 0) {
    anthropicBody.tools = options.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }))
  }

  const response = await mobileNativeHttpFetch(
    `${options.baseUrl}/messages`,
    {
      method: "POST",
      signal: options.signal,
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream",
        "x-api-key": options.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(anthropicBody),
    },
    { stream: true },
  )

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "")

    throw new MobileProviderHttpError(
      bodyText || `Anthropic HTTP ${response.status}`,
      response.status,
      parseRetryAfterMs(response.headers),
    )
  }

  let firstToken = false
  let text = ""
  let reasoning = ""
  let inputTokens = 0
  let outputTokens = 0
  let finishReason: MobileStepStreamResult["finishReason"] = "stop"
  const activeBlocks = new Map<number, { type: string; id?: string; name?: string; text: string }>()
  const finishedTools: MobileToolCallOutput[] = []

  for await (const raw of iterateSseJsonPayloads(response)) {
    const event = Option.getOrUndefined(decodeAnthropicEvent(raw))

    if (!event) continue

    if (event.type === "message_start" && event.message?.usage) {
      inputTokens = event.message.usage.input_tokens ?? inputTokens
      outputTokens = event.message.usage.output_tokens ?? outputTokens
    }

    if (event.type === "content_block_start" && event.index !== undefined && event.content_block) {
      const block = event.content_block
      activeBlocks.set(event.index, { type: block.type, id: block.id, name: block.name, text: "" })

      if (!firstToken) {
        firstToken = true
        options.callbacks.onFirstToken()
      }

      if (block.type === "thinking") options.callbacks.onReasoningStart()

      if (block.type === "text") options.callbacks.onTextStart()

      if (block.type === "tool_use") options.callbacks.onToolInputStart(block.id ?? `call_${event.index}`, block.name ?? "read")
    }

    if (event.type === "content_block_delta" && event.index !== undefined && event.delta) {
      const block = activeBlocks.get(event.index)

      if (!block) continue

      if (event.delta.thinking) {
        block.text += event.delta.thinking
        reasoning += event.delta.thinking
        options.callbacks.onReasoningDelta(event.delta.thinking)
      }

      if (event.delta.text) {
        block.text += event.delta.text
        text += event.delta.text
        options.callbacks.onTextDelta(event.delta.text)
      }

      if (event.delta.partial_json) {
        block.text += event.delta.partial_json
        options.callbacks.onToolInputDelta(block.id ?? `call_${event.index}`, event.delta.partial_json)
      }
    }

    if (event.type === "content_block_stop" && event.index !== undefined) {
      const block = activeBlocks.get(event.index)

      if (!block) continue

      if (block.type === "thinking") options.callbacks.onReasoningEnd(block.text)

      if (block.type === "text") options.callbacks.onTextEnd(block.text)

      if (block.type === "tool_use") {
        const callId = block.id ?? `call_${event.index}`
        const callArgs = block.text || "{}"
        options.callbacks.onToolInputEnd(callId, callArgs)
        finishedTools.push({ id: callId, name: block.name ?? "read", inputText: callArgs })
      }
    }

    if (event.type === "message_delta") {
      if (event.delta?.stop_reason === "tool_use") finishReason = "tool-calls"

      if (event.delta?.stop_reason === "max_tokens") finishReason = "length"

      if (event.usage?.output_tokens !== undefined) outputTokens = event.usage.output_tokens
    }
  }

  if (finishedTools.length > 0) finishReason = "tool-calls"

  return {
    text,
    reasoning,
    toolCalls: finishedTools,
    finishReason,
    tokens: { input: inputTokens, output: outputTokens, reasoning: 0, cache: { read: 0, write: 0 } },
  }
}

const GeminiPartSchema = Schema.Struct({
  text: Schema.optional(Schema.String),
  thought: Schema.optional(Schema.Boolean),
  functionCall: Schema.optional(
    Schema.Struct({
      name: Schema.String,
      args: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
})

const GeminiResponseSchema = Schema.Struct({
  candidates: Schema.optional(
    Schema.Array(
      Schema.Struct({
        finishReason: Schema.optional(Schema.String),
        content: Schema.optional(
          Schema.Struct({
            parts: Schema.optional(Schema.Array(GeminiPartSchema)),
          }),
        ),
      }),
    ),
  ),
  usageMetadata: Schema.optional(
    Schema.Struct({
      promptTokenCount: Schema.optional(Schema.Number),
      candidatesTokenCount: Schema.optional(Schema.Number),
      thoughtsTokenCount: Schema.optional(Schema.Number),
    }),
  ),
})

const decodeGeminiResponse = Schema.decodeUnknownOption(Schema.fromJsonString(GeminiResponseSchema))

async function streamGemini(options: {
  readonly baseUrl: string
  readonly apiKey: string
  readonly modelID: string
  readonly messages: readonly MobileTurnMessage[]
  readonly tools: readonly MobileToolDeclaration[]
  readonly signal: AbortSignal
  readonly callbacks: MobileStreamCallbacks
}): Promise<MobileStepStreamResult> {
  const systemText = options.messages
    .flatMap((msg) => (msg.role === "system" ? [msg.text] : []))
    .join("\n\n")

  const contents: GeminiContent[] = []

  for (const msg of options.messages) {
    if (msg.role === "system") continue

    if (msg.role === "user") {
      contents.push({ role: "user", parts: [{ text: msg.text }] })
      continue
    }

    if (msg.role === "assistant") {
      const parts: GeminiPart[] = []

      if (msg.text) parts.push({ text: msg.text })

      for (const call of msg.toolCalls ?? []) {
        parts.push({ functionCall: { name: call.name, args: parseToolArgsObject(call.inputText) } })
      }

      contents.push({ role: "model", parts })
      continue
    }

    contents.push({
      role: "user",
      parts: [
        {
          functionResponse: {
            name: msg.name,
            response: { output: msg.output },
          },
        },
      ],
    })
  }

  const url = `${options.baseUrl}/models/${encodeURIComponent(options.modelID)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(options.apiKey)}`

  const geminiBody: GeminiRequestBody = { contents }

  if (systemText) geminiBody.systemInstruction = { parts: [{ text: systemText }] }

  if (options.tools.length > 0) {
    geminiBody.tools = [
      {
        functionDeclarations: options.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        })),
      },
    ]
  }

  const response = await mobileNativeHttpFetch(
    url,
    {
      method: "POST",
      signal: options.signal,
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify(geminiBody),
    },
    { stream: true },
  )

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "")

    throw new MobileProviderHttpError(
      bodyText || `Gemini HTTP ${response.status}`,
      response.status,
      parseRetryAfterMs(response.headers),
    )
  }

  let firstToken = false
  let textStarted = false
  let reasoningStarted = false
  let text = ""
  let reasoning = ""
  let tokens = zeroTokens()
  const toolCalls: MobileToolCallOutput[] = []
  let callIndex = 0

  for await (const raw of iterateSseJsonPayloads(response)) {
    const payload = Option.getOrUndefined(decodeGeminiResponse(raw))

    if (!payload) continue

    if (payload.usageMetadata) {
      tokens = {
        input: payload.usageMetadata.promptTokenCount ?? tokens.input,
        output: payload.usageMetadata.candidatesTokenCount ?? tokens.output,
        reasoning: payload.usageMetadata.thoughtsTokenCount ?? tokens.reasoning,
        cache: { read: 0, write: 0 },
      }
    }

    const parts = payload.candidates?.[0]?.content?.parts ?? []

    for (const part of parts) {
      if (part.thought && part.text) {
        if (!firstToken) {
          firstToken = true
          options.callbacks.onFirstToken()
        }

        if (!reasoningStarted) {
          reasoningStarted = true
          options.callbacks.onReasoningStart()
        }

        reasoning += part.text
        options.callbacks.onReasoningDelta(part.text)
        continue
      }

      if (part.text) {
        if (!firstToken) {
          firstToken = true
          options.callbacks.onFirstToken()
        }

        if (reasoningStarted) {
          reasoningStarted = false
          options.callbacks.onReasoningEnd(reasoning)
        }

        if (!textStarted) {
          textStarted = true
          options.callbacks.onTextStart()
        }

        text += part.text
        options.callbacks.onTextDelta(part.text)
      }

      if (part.functionCall) {
        if (!firstToken) {
          firstToken = true
          options.callbacks.onFirstToken()
        }

        if (reasoningStarted) {
          reasoningStarted = false
          options.callbacks.onReasoningEnd(reasoning)
        }

        if (textStarted) {
          textStarted = false
          options.callbacks.onTextEnd(text)
        }

        callIndex += 1
        const callId = `gemini_call_${Date.now()}_${callIndex}`
        const inputText = JSON.stringify(part.functionCall.args ?? {})

        options.callbacks.onToolInputStart(callId, part.functionCall.name)
        options.callbacks.onToolInputDelta(callId, inputText)
        options.callbacks.onToolInputEnd(callId, inputText)
        toolCalls.push({ id: callId, name: part.functionCall.name, inputText })
      }
    }
  }

  if (reasoningStarted) options.callbacks.onReasoningEnd(reasoning)

  if (textStarted) options.callbacks.onTextEnd(text)

  return {
    text,
    reasoning,
    toolCalls,
    finishReason: toolCalls.length > 0 ? "tool-calls" : "stop",
    tokens,
  }
}
