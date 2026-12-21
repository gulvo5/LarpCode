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
  COMPACT_MOBILE_PROVIDERS,
  type CompactMobileProto,
  type CompactMobileProviderRow,
} from "./catalog.generated"
import {
  mobileNativeHttpFetch,
  parseJsonObject,
  type JsonObject,
} from "./bridge"

export type MobileProviderProtocol = "openai-compatible" | "openai-responses" | "anthropic" | "gemini"

export type MobileModelSpec = {
  readonly id: string
  readonly name: string
  readonly family: string
  readonly context: number
  readonly output: number
  readonly reasoning?: boolean
  readonly free?: boolean
  readonly input?: readonly string[]
  readonly protocol?: MobileProviderProtocol
  readonly baseUrl?: string
}

export type MobileProviderSpec = {
  readonly id: string
  readonly name: string
  readonly protocol: MobileProviderProtocol
  readonly defaultBaseUrl: string
  readonly models: readonly MobileModelSpec[]
  readonly defaultEndpointPlaceholder?: string
  readonly defaultModelPlaceholder?: string
  readonly optionalKey?: boolean
}

const PREFERRED_OPENCODE_FREE = [
  "big-pickle",
  "deepseek-v4.1-flash-free",
  "muse-spark-1.3-contributor-free",
  "glm-5-free",
  "mimo-v2-flash-free",
  "minimax-m3.1-flash-free",
] as const

const PREFERRED_OPENCODE_FREE_SET = new Set<string>(PREFERRED_OPENCODE_FREE)

function decodeProtocol(code: CompactMobileProto): MobileProviderProtocol {
  if (code === "a") return "anthropic"

  if (code === "g") return "gemini"

  if (code === "r") return "openai-responses"

  return "openai-compatible"
}

function expandCompactProvider(row: CompactMobileProviderRow): MobileProviderSpec {
  const [id, name, defProtoCode, defUrl, compactModels] = row
  const defaultProto = decodeProtocol(defProtoCode)

  const models: MobileModelSpec[] = compactModels.map((item) => {
    const modelId = item[0]
    const modelName = item[1]
    const family = item[2]
    const context = item[3]
    const output = item[4]
    const reasoning = item[5] === 1
    const free = item[6] === 1
    const hasImg = item[7] === 1
    const protoCode = item[8]
    const customUrl = item[9]

    const model: MobileModelSpec = {
      id: modelId,
      name: modelName,
      family,
      context,
      output,
      input: hasImg ? ["text", "image"] : ["text"],
      reasoning: reasoning ? true : undefined,
      free: free ? true : undefined,
      protocol: protoCode ? decodeProtocol(protoCode) : undefined,
      baseUrl: customUrl || undefined,
    }

    return model
  })

  if (id === "lmstudio") {
    return {
      id,
      name,
      protocol: defaultProto,
      defaultBaseUrl: defUrl || "http://127.0.0.1:1234/v1",
      defaultEndpointPlaceholder: "http://192.168.1.50:1234/v1",
      defaultModelPlaceholder: "local-model",
      optionalKey: true,
      models,
    }
  }

  return {
    id,
    name,
    protocol: defaultProto,
    defaultBaseUrl: defUrl,
    models,
  }
}

const OLLAMA_MOBILE_PROVIDER: MobileProviderSpec = {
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
}

export const MOBILE_PROVIDERS: readonly MobileProviderSpec[] = [
  ...COMPACT_MOBILE_PROVIDERS.map(expandCompactProvider),
  OLLAMA_MOBILE_PROVIDER,
]

const MOBILE_PROVIDER_MAP = new Map<string, MobileProviderSpec>(
  MOBILE_PROVIDERS.map((spec) => [spec.id, spec]),
)

export function findMobileProviderSpec(providerID: string) {
  return MOBILE_PROVIDER_MAP.get(providerID)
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

  const credentialsByProvider = new Map<string, CredentialEntry[]>()

  for (const entry of credentials) {
    const existing = credentialsByProvider.get(entry.integrationID)

    if (existing) existing.push(entry)
    else credentialsByProvider.set(entry.integrationID, [entry])
  }

  for (const spec of MOBILE_PROVIDERS) {
    const entries = credentialsByProvider.get(spec.id) ?? []
    const isOpencode = spec.id === "opencode"

    if (entries.length === 0 && !isOpencode) continue

    const hasExplicitOpencodeKey =
      isOpencode &&
      entries.some((entry) => entry.value.type !== "key" || (entry.value.key && entry.value.key !== "public"))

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

    const orderedModels =
      isOpencode && !hasExplicitOpencodeKey
        ? [
            ...PREFERRED_OPENCODE_FREE.flatMap((id) => {
              const found = spec.models.find((m) => m.id === id)

              return found ? [found] : []
            }),
            ...spec.models.filter((m) => !PREFERRED_OPENCODE_FREE_SET.has(m.id)),
          ]
        : spec.models

    for (const model of orderedModels) {
      if (isOpencode && !hasExplicitOpencodeKey && !model.free) continue

      if (seenModels.has(model.id)) continue

      seenModels.add(model.id)
      const price = model.free ? 0 : 1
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
        cost: [{ input: price, output: price, cache: { read: 0, write: 0 } }],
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
  const modelSpec = options.spec.models.find((item) => item.id === options.modelID)
  const stored = options.credentials.filter((entry) => entry.integrationID === options.spec.id)

  const isOpencodeFreeFallback =
    options.spec.id === "opencode" &&
    stored.length === 0 &&
    Boolean(modelSpec?.free || options.modelID.endsWith("-free") || options.modelID === "big-pickle")

  const usable: readonly CredentialEntry[] = isOpencodeFreeFallback
    ? [
        {
          id: "cred_opencode_public",
          integrationID: "opencode",
          label: "OpenCode Free",
          active: true,
          value: { type: "key", key: "public" },
        },
      ]
    : stored

  if (usable.length === 0) {
    throw new MobileProviderHttpError(`Connect ${options.spec.name} with an API key first`, 401)
  }

  let lastError: MobileProviderHttpError | undefined

  // Rotate automatically across connected keys for the provider when rate-limited (429).
  for (const credential of usable) {
    try {
      return await runSingleCredentialStream({ ...options, modelSpec, credential })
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
  readonly modelSpec?: MobileModelSpec
  readonly credential: CredentialEntry
  readonly modelID: string
  readonly messages: readonly MobileTurnMessage[]
  readonly tools: readonly MobileToolDeclaration[]
  readonly signal: AbortSignal
  readonly callbacks: MobileStreamCallbacks
}): Promise<MobileStepStreamResult> {
  const apiKey = options.credential.value.type === "key" ? options.credential.value.key : ""
  const protocol = options.modelSpec?.protocol ?? options.spec.protocol

  const baseUrl = (
    credentialMetadataString(options.credential, "baseUrl") ??
    options.modelSpec?.baseUrl ??
    options.spec.defaultBaseUrl
  ).replace(/\/+$/, "")

  if (protocol === "gemini") {
    return streamGemini({ ...options, apiKey, baseUrl })
  }

  if (protocol === "anthropic") {
    return streamAnthropic({ ...options, apiKey, baseUrl })
  }

  if (protocol === "openai-responses") {
    return streamOpenAIResponses({ ...options, apiKey, baseUrl })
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

const ResponsesEventSchema = Schema.Struct({
  type: Schema.String,
  delta: Schema.optional(Schema.String),
  item_id: Schema.optional(Schema.String),
  output_index: Schema.optional(Schema.Number),
  item: Schema.optional(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      type: Schema.optional(Schema.String),
      call_id: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
      arguments: Schema.optional(Schema.String),
    }),
  ),
  response: Schema.optional(
    Schema.Struct({
      usage: Schema.optional(
        Schema.Struct({
          input_tokens: Schema.optional(Schema.Number),
          output_tokens: Schema.optional(Schema.Number),
        }),
      ),
    }),
  ),
})

const decodeResponsesEvent = Schema.decodeUnknownOption(Schema.fromJsonString(ResponsesEventSchema))

type ResponsesInputItem =
  | { readonly role: "user" | "assistant"; readonly content: string }
  | { readonly type: "function_call"; readonly call_id: string; readonly name: string; readonly arguments: string }
  | { readonly type: "function_call_output"; readonly call_id: string; readonly output: string }

type ResponsesRequestBody = {
  model: string
  input: ResponsesInputItem[]
  stream: true
  instructions?: string
  tools?: Array<{
    type: "function"
    name: string
    description: string
    parameters: MobileToolDeclaration["parameters"]
  }>
}

async function streamOpenAIResponses(options: {
  readonly baseUrl: string
  readonly apiKey: string
  readonly modelID: string
  readonly messages: readonly MobileTurnMessage[]
  readonly tools: readonly MobileToolDeclaration[]
  readonly signal: AbortSignal
  readonly callbacks: MobileStreamCallbacks
}): Promise<MobileStepStreamResult> {
  const instructions = options.messages
    .flatMap((msg) => (msg.role === "system" ? [msg.text] : []))
    .join("\n\n")

  const inputItems: ResponsesInputItem[] = []

  for (const msg of options.messages) {
    if (msg.role === "system") continue

    if (msg.role === "user") {
      inputItems.push({ role: "user", content: msg.text })
      continue
    }

    if (msg.role === "assistant") {
      if (msg.text) inputItems.push({ role: "assistant", content: msg.text })

      for (const call of msg.toolCalls ?? []) {
        inputItems.push({
          type: "function_call",
          call_id: call.id,
          name: call.name,
          arguments: call.inputText,
        })
      }

      continue
    }

    inputItems.push({
      type: "function_call_output",
      call_id: msg.callId,
      output: msg.output,
    })
  }

  const body: ResponsesRequestBody = {
    model: options.modelID,
    input: inputItems,
    stream: true,
  }

  if (instructions) body.instructions = instructions

  if (options.tools.length > 0) {
    body.tools = options.tools.map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }))
  }

  const headers = new Headers({
    "content-type": "application/json",
    accept: "text/event-stream",
  })

  if (options.apiKey && options.apiKey !== "local") {
    headers.set("authorization", `Bearer ${options.apiKey}`)
  }

  const response = await mobileNativeHttpFetch(
    `${options.baseUrl}/responses`,
    {
      method: "POST",
      headers,
      signal: options.signal,
      body: JSON.stringify(body),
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
  let tokens = zeroTokens()
  const activeCalls = new Map<string, { id: string; name: string; inputText: string }>()
  const finishedTools: MobileToolCallOutput[] = []

  for await (const raw of iterateSseJsonPayloads(response)) {
    const event = Option.getOrUndefined(decodeResponsesEvent(raw))

    if (!event) continue

    if (event.type === "response.reasoning_summary_text.delta" && event.delta) {
      if (!firstToken) {
        firstToken = true
        options.callbacks.onFirstToken()
      }

      if (!reasoningStarted) {
        reasoningStarted = true
        options.callbacks.onReasoningStart()
      }

      reasoning += event.delta
      options.callbacks.onReasoningDelta(event.delta)
    }

    if (event.type === "response.output_text.delta" && event.delta) {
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

      text += event.delta
      options.callbacks.onTextDelta(event.delta)
    }

    if (event.type === "response.output_item.added" && event.item?.type === "function_call") {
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

      const itemKey = event.item.id ?? String(event.output_index ?? activeCalls.size)
      const callId = event.item.call_id ?? itemKey
      const callName = event.item.name ?? "read"

      activeCalls.set(itemKey, { id: callId, name: callName, inputText: "" })
      options.callbacks.onToolInputStart(callId, callName)
    }

    if (event.type === "response.function_call_arguments.delta" && event.delta && event.item_id) {
      const current = activeCalls.get(event.item_id)

      if (current) {
        current.inputText += event.delta
        options.callbacks.onToolInputDelta(current.id, event.delta)
      }
    }

    if (event.type === "response.output_item.done" && event.item?.type === "function_call") {
      const itemKey = event.item.id ?? String(event.output_index ?? "")
      const current = activeCalls.get(itemKey)

      if (current) {
        const finalArgs = current.inputText || event.item.arguments || "{}"
        options.callbacks.onToolInputEnd(current.id, finalArgs)
        finishedTools.push({ id: current.id, name: current.name, inputText: finalArgs })
        activeCalls.delete(itemKey)
      }
    }

    if (event.type === "response.completed" && event.response?.usage) {
      tokens = {
        input: event.response.usage.input_tokens ?? tokens.input,
        output: event.response.usage.output_tokens ?? tokens.output,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      }
    }
  }

  if (reasoningStarted) options.callbacks.onReasoningEnd(reasoning)

  if (textStarted) options.callbacks.onTextEnd(text)

  for (const leftover of activeCalls.values()) {
    const finalArgs = leftover.inputText || "{}"
    options.callbacks.onToolInputEnd(leftover.id, finalArgs)
    finishedTools.push({ id: leftover.id, name: leftover.name, inputText: finalArgs })
  }

  return {
    text,
    reasoning,
    toolCalls: finishedTools,
    finishReason: finishedTools.length > 0 ? "tool-calls" : "stop",
    tokens,
  }
}
