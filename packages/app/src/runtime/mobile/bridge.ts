import { Option, Predicate, Schema } from "effect"
import type { JsonValue } from "@opencode/client/promise"

export const MOBILE_LOCAL_SERVER_URL = "http://127.0.0.1:4197"

export type JsonObject = { [key: string]: JsonValue }

const UnknownJsonSchema = Schema.fromJsonString(Schema.Unknown)

export function parseJson(raw: string): JsonValue | undefined {
  const decoded = Option.getOrUndefined(Schema.decodeUnknownOption(UnknownJsonSchema)(raw))

  // SAFETY: JSON.parse output conforms to the JsonValue union.
  return decoded === undefined ? undefined : (decoded as JsonValue)
}

export function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return Predicate.isObject(value) && !Array.isArray(value)
}

export function parseJsonObject(raw: string): JsonObject | undefined {
  const parsed = parseJson(raw)

  return isJsonObject(parsed) ? parsed : undefined
}

export function readJsonString(record: JsonObject, key: string) {
  const value = record[key]

  return Predicate.isString(value) ? value : undefined
}

export function readJsonNumber(record: JsonObject, key: string) {
  const value = record[key]

  return Predicate.isNumber(value) && Number.isFinite(value) ? value : undefined
}

export function readJsonBoolean(record: JsonObject, key: string) {
  const value = record[key]

  return Predicate.isBoolean(value) ? value : undefined
}

export function readJsonObject(record: JsonObject, key: string) {
  const value = record[key]

  return isJsonObject(value) ? value : undefined
}

export type MobileNativeDirEntry = {
  readonly name: string
  readonly path: string
  readonly type: "file" | "directory"
  readonly size: number
  readonly mtimeMs: number
}

export type MobileNativeFindEntry = {
  readonly path: string
  readonly absolute: string
  readonly type: "file" | "directory"
}

export type MobileNativeGrepMatch = {
  readonly path: string
  readonly line: number
  readonly text: string
}

export type MobileNativePaths = {
  readonly home: string
  readonly documents: string
  readonly root: string
  readonly defaultWorkspace: string
  readonly modelsDir?: string
  readonly imageModelsDir?: string
  readonly generatedImagesDir?: string
  readonly stateFile: string
}

export type MobileNativeDownloadSnapshot = {
  readonly taskId: string
  readonly phase: "idle" | "downloading" | "completed" | "cancelled" | "error"
  readonly percent?: number
  readonly downloadedBytes?: number
  readonly totalBytes?: number
  readonly savedPath?: string
  readonly error?: string
  readonly updatedAt: number
}

export type MobileNativeHttpResponse = {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly bodyBase64: string
}

export type MobileNativeStreamResponseEvent = {
  readonly id: string
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
}

export type MobileNativeStreamChunkEvent = {
  readonly id: string
  readonly dataBase64: string
}

export type MobileNativeStreamEndEvent = {
  readonly id: string
  readonly error?: string
}

type MobilePluginListenerHandle = {
  readonly remove: () => Promise<void>
}

type MobileHttpRequestPayload = {
  readonly id?: string
  readonly url: string
  readonly method: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
  readonly bodyBase64?: string
}

export interface MobileNativeBridge {
  getPaths(): Promise<MobileNativePaths>
  listDir(opts: { readonly path: string }): Promise<{ readonly entries: readonly MobileNativeDirEntry[] }>
  findFiles(opts: {
    readonly root: string
    readonly type?: "all" | "file" | "directory"
    readonly limit?: number
  }): Promise<{ readonly entries: readonly MobileNativeFindEntry[] }>
  grepFiles(opts: {
    readonly root: string
    readonly pattern: string
    readonly limit?: number
  }): Promise<{ readonly matches: readonly MobileNativeGrepMatch[] }>
  readFile(opts: { readonly path: string; readonly encoding?: "utf8" | "base64" }): Promise<{
    readonly content?: string
    readonly dataBase64?: string
    readonly size: number
    readonly binary?: boolean
  }>
  writeFile(opts: {
    readonly path: string
    readonly content?: string
    readonly dataBase64?: string
  }): Promise<{ readonly path: string; readonly size: number }>
  mkdir(opts: { readonly path: string }): Promise<{ readonly path: string }>
  deletePath(opts: { readonly path: string }): Promise<{ readonly deleted: boolean }>
  stat(opts: { readonly path: string }): Promise<{
    readonly exists: boolean
    readonly path: string
    readonly type?: "file" | "directory"
    readonly size?: number
    readonly mtimeMs?: number
  }>
  pickDirectory(): Promise<{ readonly paths?: readonly string[]; readonly cancelled: boolean }>
  pickFiles(opts?: { readonly multiple?: boolean }): Promise<{
    readonly paths?: readonly string[]
    readonly cancelled: boolean
  }>
  revealPath(opts: { readonly path: string }): Promise<{ readonly ok: boolean }>
  httpFetch(opts: MobileHttpRequestPayload): Promise<MobileNativeHttpResponse>
  httpStreamStart(opts: MobileHttpRequestPayload): Promise<{ readonly started: boolean }>
  httpStreamAbort(opts: { readonly id: string }): Promise<{ readonly aborted: boolean }>
  downloadFile?(opts: {
    readonly taskId?: string
    readonly url: string
    readonly destPath: string
    readonly headers?: Readonly<Record<string, string>>
  }): Promise<{ readonly started: boolean; readonly taskId: string; readonly destPath: string }>
  getDownloadStatus?(opts?: { readonly taskId?: string }): Promise<MobileNativeDownloadSnapshot>
  cancelDownload?(opts?: { readonly taskId?: string }): Promise<{ readonly cancelled: boolean }>
  readState(): Promise<{ readonly exists: boolean; readonly json?: string }>
  writeState(opts: { readonly json: string }): Promise<{ readonly ok: boolean }>
  readBackup?(): Promise<{ readonly exists: boolean; readonly json?: string }>
  writeBackup?(opts: { readonly json: string }): Promise<{ readonly ok: boolean }>
  addListener(
    eventName: "httpStreamResponse",
    listener: (event: MobileNativeStreamResponseEvent) => void,
  ): Promise<MobilePluginListenerHandle>
  addListener(
    eventName: "httpStreamChunk",
    listener: (event: MobileNativeStreamChunkEvent) => void,
  ): Promise<MobilePluginListenerHandle>
  addListener(
    eventName: "httpStreamEnd",
    listener: (event: MobileNativeStreamEndEvent) => void,
  ): Promise<MobilePluginListenerHandle>
}

interface CapacitorGlobal {
  readonly isNativePlatform?: () => boolean
  readonly getPlatform?: () => string
  readonly registerPlugin?: (name: string) => MobileNativeBridge
  readonly Plugins?: {
    readonly LarpCodeNative?: MobileNativeBridge
  }
}

declare global {
  interface Window {
    Capacitor?: CapacitorGlobal
  }
}

let cachedBridge: MobileNativeBridge | undefined

let streamSeq = 0

function readCapacitorGlobal() {
  if (typeof window === "undefined") return undefined

  return window.Capacitor
}

export function isMobileNativeApp() {
  const cap = readCapacitorGlobal()

  if (!cap) return false

  return Boolean(cap.isNativePlatform?.() && (cap.Plugins?.LarpCodeNative || cap.registerPlugin))
}

export function getMobileNativeBridge() {
  if (cachedBridge) return cachedBridge

  const cap = readCapacitorGlobal()

  if (!cap?.isNativePlatform?.()) return undefined

  const existing = cap.Plugins?.LarpCodeNative

  if (existing) {
    cachedBridge = existing

    return existing
  }

  if (cap.registerPlugin) {
    cachedBridge = cap.registerPlugin("LarpCodeNative")

    return cachedBridge
  }

  return undefined
}

export function bytesToBase64(bytes: Uint8Array) {
  let binary = ""

  for (let offset = 0; offset < bytes.length; offset += 0x4000) {
    const slice = bytes.subarray(offset, offset + 0x4000)
    binary += String.fromCharCode(...slice)
  }

  return btoa(binary)
}

export function base64ToBytes(base64: string) {
  if (!base64) return new Uint8Array(0)

  const binary = atob(base64)
  const out = new Uint8Array(binary.length)

  for (let index = 0; index < binary.length; index++) {
    out[index] = binary.charCodeAt(index)
  }

  return out
}

export function isMobileLocalServerUrl(input: string) {
  return input === MOBILE_LOCAL_SERVER_URL || input.startsWith(`${MOBILE_LOCAL_SERVER_URL}/`)
}

function headerRecordFromInit(headersInit: RequestInit["headers"]) {
  const map = new Map<string, string>()

  if (!headersInit) return Object.fromEntries(map)

  const headers = new Headers(headersInit)

  headers.forEach((value, key) => {
    map.set(key, value)
  })

  return Object.fromEntries(map)
}

async function encodeRequestBody(body: RequestInit["body"]) {
  if (body === undefined || body === null) return {}

  if (Predicate.isString(body)) return { body }

  if (body instanceof Uint8Array) return { bodyBase64: bytesToBase64(body) }

  if (body instanceof ArrayBuffer) return { bodyBase64: bytesToBase64(new Uint8Array(body)) }

  if (body instanceof Blob) return { bodyBase64: bytesToBase64(new Uint8Array(await body.arrayBuffer())) }

  return { body: String(body) }
}

type StreamCallbacks = {
  readonly onResponse: (event: MobileNativeStreamResponseEvent) => void
  readonly onChunk: (event: MobileNativeStreamChunkEvent) => void
  readonly onEnd: (event: MobileNativeStreamEndEvent) => void
}

const activeStreamCallbacks = new Map<string, StreamCallbacks>()

const streamListenersRegistered = new WeakSet<MobileNativeBridge>()

function ensureNativeStreamListeners(bridge: MobileNativeBridge) {
  if (streamListenersRegistered.has(bridge)) return

  streamListenersRegistered.add(bridge)

  void bridge.addListener("httpStreamResponse", (event) => {
    activeStreamCallbacks.get(event.id)?.onResponse(event)
  })

  void bridge.addListener("httpStreamChunk", (event) => {
    activeStreamCallbacks.get(event.id)?.onChunk(event)
  })

  void bridge.addListener("httpStreamEnd", (event) => {
    const handler = activeStreamCallbacks.get(event.id)

    if (!handler) return

    activeStreamCallbacks.delete(event.id)
    handler.onEnd(event)
  })
}

/** Perform an HTTP request directly via native URLSession (no WKWebView CORS limits) with full ReadableStream support. */
export async function mobileNativeHttpFetch(
  input: string | URL | Request,
  init?: RequestInit,
  options?: { readonly stream?: boolean },
) {
  const bridge = getMobileNativeBridge()

  if (!bridge) return globalThis.fetch(input, init)

  const requestUrl = input instanceof Request ? input.url : String(input)
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
  const headers = headerRecordFromInit(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  const allowBody = method !== "GET" && method !== "HEAD"
  const rawBody = allowBody ? (init?.body ?? (input instanceof Request ? await input.clone().arrayBuffer() : undefined)) : undefined
  const bodySource = rawBody instanceof ArrayBuffer && rawBody.byteLength === 0 ? undefined : rawBody
  const bodyPayload = await encodeRequestBody(bodySource)

  const parsedUrl = URL.canParse(requestUrl) ? new URL(requestUrl) : undefined

  const isEventStream =
    Boolean(options?.stream) ||
    Boolean(headers.accept?.includes("text/event-stream")) ||
    Boolean(parsedUrl && (parsedUrl.pathname.endsWith("/api/event") || parsedUrl.pathname.endsWith("/event")))

  if (isEventStream) {
    return startNativeStreamingFetch(bridge, {
      url: requestUrl,
      method,
      headers,
      signal: signal ?? undefined,
      ...bodyPayload,
    })
  }

  if (signal?.aborted) throw new DOMException("Aborted", "AbortError")

  const response = await bridge.httpFetch({
    url: requestUrl,
    method,
    headers,
    ...bodyPayload,
  })

  const nullBodyStatus = response.status === 204 || response.status === 205 || response.status === 304

  return new Response(nullBodyStatus ? null : base64ToBytes(response.bodyBase64), {
    status: response.status,
    headers: response.headers,
  })
}

function startNativeStreamingFetch(
  bridge: MobileNativeBridge,
  payload: MobileHttpRequestPayload & { readonly signal?: AbortSignal },
) {
  ensureNativeStreamListeners(bridge)
  streamSeq += 1
  const id = `stream_${Date.now()}_${streamSeq}`

  return new Promise<Response>((resolve, reject) => {
    let settled = false
    let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controllerRef = controller
      },
      cancel() {
        activeStreamCallbacks.delete(id)
        void bridge.httpStreamAbort({ id }).catch(() => undefined)
      },
    })

    const onAbort = () => {
      activeStreamCallbacks.delete(id)
      void bridge.httpStreamAbort({ id }).catch(() => undefined)
      const abortErr = new DOMException("Aborted", "AbortError")

      if (!settled) {
        settled = true
        reject(abortErr)

        return
      }

      try {
        controllerRef?.error(abortErr)
      } catch {}
    }

    if (payload.signal?.aborted) {
      onAbort()

      return
    }

    payload.signal?.addEventListener("abort", onAbort, { once: true })

    activeStreamCallbacks.set(id, {
      onResponse(event) {
        if (settled) return

        settled = true
        resolve(new Response(stream, { status: event.status, headers: event.headers }))
      },
      onChunk(event) {
        const bytes = base64ToBytes(event.dataBase64)

        if (bytes.length === 0) return

        try {
          controllerRef?.enqueue(bytes)
        } catch {}
      },
      onEnd(event) {
        payload.signal?.removeEventListener("abort", onAbort)

        if (!settled) {
          settled = true
          reject(new Error(event.error ?? "Native HTTP stream ended before headers"))

          return
        }

        if (event.error) {
          try {
            controllerRef?.error(new Error(event.error))
          } catch {}

          return
        }

        try {
          controllerRef?.close()
        } catch {}
      },
    })

    void bridge
      .httpStreamStart({
        id,
        url: payload.url,
        method: payload.method,
        headers: payload.headers,
        body: payload.body,
        bodyBase64: payload.bodyBase64,
      })
      .catch((error) => {
        activeStreamCallbacks.delete(id)
        payload.signal?.removeEventListener("abort", onAbort)

        if (!settled) {
          settled = true
          reject(error)
        }
      })
  })
}
