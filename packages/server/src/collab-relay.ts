import { Buffer } from "node:buffer"

export const DEFAULT_COLLAB_HUB_URL =
  process.env.LARPCODE_COLLAB_HUB_URL?.trim().replace(/\/+$/, "") || "http://192.168.1.159:8787"

export const DEFAULT_COLLAB_API_KEY =
  process.env.LARPCODE_COLLAB_API_KEY?.trim() || "lc_hub_UYl8GxPE84JJ-2D7-OwEgc9ffbaXJYqDjg6XzrHj16A"

export const DEFAULT_COLLAB_FALLBACK_HUB_URLS: readonly string[] = [
  "https://lc-a4f01a5374.qvncszgxt7xj.opentunnel.xyz",
]

type PendingRequest = {
  readonly abort: AbortController
  enqueue?: (chunk: Uint8Array) => void
  finish?: () => void
  fail?: (err: unknown) => void
}

type ActiveTunnel = {
  readonly sessionID: string
  readonly tunnelToken: string
  readonly hubUrl: string
  readonly hubApiKey: string
  readonly localBaseUrl: string
  ws: WebSocket | undefined
  ready: boolean
  stopped: boolean
  reconnectTimer: ReturnType<typeof setTimeout> | undefined
  pingTimer: ReturnType<typeof setInterval> | undefined
  waiters: Array<(ok: boolean) => void>
  readonly pendingRequests: Map<string, PendingRequest>
  readonly wsPeers: Map<string, WebSocket>
}

export type HubRoomRegistration = {
  readonly code: string
  readonly shareCode: string
  readonly roomId: string
  readonly sessionID: string
  readonly tunnelToken: string
  readonly relayUrl: string
  readonly publicRelayUrl?: string
  readonly publicUrl?: string
  readonly hubUrl: string
  readonly expiresAt: number
}

export type HubRoomResolution = {
  readonly code: string
  readonly roomId: string
  readonly sessionID: string
  readonly hostName: string
  readonly authToken: string
  readonly tunnelToken: string
  readonly tunnelConnected: boolean
  readonly targetUrls: readonly string[]
  readonly hubUrl: string
  readonly expiresAt: number
}

export type HubStatusResult = {
  readonly ok: boolean
  readonly hubUrl: string
  readonly publicUrl: string | undefined
  readonly activeTunnels: number
  readonly activeRooms: number
  readonly keyValid: boolean
  readonly error: string | undefined
}

const activeTunnels = new Map<string, ActiveTunnel>()
const sessionTokens = new Map<string, string>()

export function normalizeHubUrl(raw: string | undefined): string {
  const cleaned = (raw ?? "").trim().replace(/\/+$/, "")
  if (!cleaned) return DEFAULT_COLLAB_HUB_URL
  if (/^https?:\/\//i.test(cleaned)) return cleaned
  const isLocalHost = /^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(cleaned)
  return `${isLocalHost ? "http" : "https"}://${cleaned}`
}

export function resolveHubCandidates(explicitHubUrl?: string): readonly string[] {
  const custom = explicitHubUrl?.trim()
  if (custom) {
    const normalized = normalizeHubUrl(custom)
    if (normalized !== DEFAULT_COLLAB_HUB_URL) return [normalized]
  }
  return [...new Set([DEFAULT_COLLAB_HUB_URL, ...DEFAULT_COLLAB_FALLBACK_HUB_URLS])]
}

export function parseJoinCodeInput(rawCode: string, explicitHubUrl?: string) {
  const trimmed = rawCode.trim()
  const atIndex = trimmed.indexOf("@")
  if (atIndex === -1) {
    return {
      code: trimmed,
      hubCandidates: resolveHubCandidates(explicitHubUrl),
    }
  }
  const codePart = trimmed.slice(0, atIndex).trim()
  const hostPart = trimmed.slice(atIndex + 1).trim()
  const hostUrl = hostPart ? normalizeHubUrl(hostPart) : undefined
  const candidates = hostUrl
    ? [...new Set([hostUrl, ...resolveHubCandidates(explicitHubUrl)])]
    : resolveHubCandidates(explicitHubUrl)
  return {
    code: codePart,
    hubCandidates: candidates,
  }
}

export function stopHostTunnelByToken(tunnelToken: string) {
  const active = activeTunnels.get(tunnelToken)
  if (!active) return
  active.stopped = true
  active.ready = false
  if (active.reconnectTimer) clearTimeout(active.reconnectTimer)
  if (active.pingTimer) clearInterval(active.pingTimer)
  for (const waiter of active.waiters.splice(0)) waiter(false)
  for (const req of active.pendingRequests.values()) req.abort.abort()
  active.pendingRequests.clear()
  for (const peer of active.wsPeers.values()) {
    try {
      peer.close()
    } catch {}
  }
  active.wsPeers.clear()
  try {
    active.ws?.close(1000, "Room closed")
  } catch {}
  active.ws = undefined
  activeTunnels.delete(tunnelToken)
  if (sessionTokens.get(active.sessionID) === tunnelToken) {
    sessionTokens.delete(active.sessionID)
  }
}

export function stopHostTunnelBySession(sessionID: string) {
  const token = sessionTokens.get(sessionID)
  if (!token) return
  stopHostTunnelByToken(token)
}

function sendFrame(tunnel: ActiveTunnel, payload: Record<string, unknown>) {
  if (!tunnel.ws || tunnel.ws.readyState !== WebSocket.OPEN) return
  try {
    tunnel.ws.send(JSON.stringify(payload))
  } catch {}
}

function sanitizeResponseHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {}
  headers.forEach((value, key) => {
    const lower = key.toLowerCase()
    if (
      lower === "content-encoding" ||
      lower === "content-length" ||
      lower === "transfer-encoding" ||
      lower === "connection" ||
      lower === "keep-alive"
    ) {
      return
    }
    out[key] = value
  })
  return out
}

async function handleProxiedHttpRequest(
  tunnel: ActiveTunnel,
  frame: {
    readonly id: string
    readonly method?: string
    readonly path?: string
    readonly headers?: Record<string, string>
    readonly hasBody?: boolean
  },
) {
  const id = frame.id
  const method = (frame.method ?? "GET").toUpperCase()
  const path = frame.path?.startsWith("/") ? frame.path : `/${frame.path ?? ""}`
  const abort = new AbortController()
  const pending: PendingRequest = { abort }
  tunnel.pendingRequests.set(id, pending)

  const expectsBody = Boolean(frame.hasBody) && method !== "GET" && method !== "HEAD"
  const requestBody = expectsBody
    ? new ReadableStream<Uint8Array>({
        start(controller) {
          pending.enqueue = (chunk) => {
            try {
              controller.enqueue(chunk)
            } catch {}
          }
          pending.finish = () => {
            try {
              controller.close()
            } catch {}
          }
          pending.fail = (err) => {
            try {
              controller.error(err)
            } catch {}
          }
        },
        cancel() {
          abort.abort()
        },
      })
    : undefined

  try {
    const targetUrl = new URL(path, tunnel.localBaseUrl).toString()
    const fwdHeaders = new Headers()
    for (const [k, v] of Object.entries(frame.headers ?? {})) {
      if (typeof v === "string") fwdHeaders.set(k, v)
    }

    const res = await fetch(targetUrl, {
      method,
      headers: fwdHeaders,
      ...(requestBody ? { body: requestBody, duplex: "half" as const } : {}),
      redirect: "manual",
      signal: abort.signal,
    } as RequestInit)

    sendFrame(tunnel, {
      t: "res_start",
      id,
      status: res.status,
      headers: sanitizeResponseHeaders(res.headers),
    })

    if (!res.body) {
      sendFrame(tunnel, { t: "res_end", id })
      return
    }

    const reader = res.body.getReader()
    while (true) {
      const next = await reader.read()
      if (next.done) break
      if (next.value && next.value.byteLength > 0) {
        sendFrame(tunnel, {
          t: "res_chunk",
          id,
          data: Buffer.from(next.value).toString("base64"),
        })
      }
    }
    sendFrame(tunnel, { t: "res_end", id })
  } catch (error) {
    if (!abort.signal.aborted) {
      const message = error instanceof Error ? error.message : String(error)
      sendFrame(tunnel, { t: "res_err", id, status: 502, message })
    }
  } finally {
    tunnel.pendingRequests.delete(id)
  }
}

function handleProxiedWsOpen(
  tunnel: ActiveTunnel,
  frame: { readonly id: string; readonly path?: string },
) {
  const id = frame.id
  const path = frame.path?.startsWith("/") ? frame.path : `/${frame.path ?? ""}`
  const localUrl = new URL(path, tunnel.localBaseUrl)
  localUrl.protocol = localUrl.protocol === "https:" ? "wss:" : "ws:"

  try {
    const peer = new WebSocket(localUrl.toString())
    peer.binaryType = "arraybuffer"
    tunnel.wsPeers.set(id, peer)
    peer.addEventListener("open", () => sendFrame(tunnel, { t: "ws_opened", id }))
    peer.addEventListener("message", (event) => {
      if (typeof event.data === "string") {
        sendFrame(tunnel, { t: "ws_msg", id, isBinary: false, data: event.data })
        return
      }
      if (event.data instanceof ArrayBuffer) {
        sendFrame(tunnel, {
          t: "ws_msg",
          id,
          isBinary: true,
          data: Buffer.from(new Uint8Array(event.data)).toString("base64"),
        })
      }
    })
    peer.addEventListener("close", (event) => {
      tunnel.wsPeers.delete(id)
      sendFrame(tunnel, { t: "ws_close", id, code: event.code || 1000 })
    })
    peer.addEventListener("error", () => {
      tunnel.wsPeers.delete(id)
      sendFrame(tunnel, { t: "ws_err", id, message: "Local WebSocket bridge error" })
    })
  } catch (error) {
    sendFrame(tunnel, {
      t: "ws_err",
      id,
      message: error instanceof Error ? error.message : "Failed to open local WebSocket",
    })
  }
}

function connectTunnelSocket(tunnel: ActiveTunnel, attempt = 0) {
  if (tunnel.stopped) return
  const wsUrl = new URL("/v1/tunnel/host", tunnel.hubUrl)
  wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:"
  wsUrl.searchParams.set("token", tunnel.tunnelToken)
  wsUrl.searchParams.set("key", tunnel.hubApiKey)

  const ws = new WebSocket(wsUrl.toString())
  tunnel.ws = ws

  ws.addEventListener("open", () => {
    if (tunnel.pingTimer) clearInterval(tunnel.pingTimer)
    tunnel.pingTimer = setInterval(() => {
      sendFrame(tunnel, { t: "ping" })
    }, 20_000)
  })

  ws.addEventListener("message", (event) => {
    if (typeof event.data !== "string") return
    let frame: Record<string, unknown>
    try {
      frame = JSON.parse(event.data) as Record<string, unknown>
    } catch {
      return
    }
    const type = frame.t
    const id = typeof frame.id === "string" ? frame.id : ""
    if (type === "ready") {
      tunnel.ready = true
      for (const resolve of tunnel.waiters.splice(0)) resolve(true)
      return
    }
    if (type === "req_start" && id) {
      void handleProxiedHttpRequest(tunnel, {
        id,
        method: typeof frame.method === "string" ? frame.method : undefined,
        path: typeof frame.path === "string" ? frame.path : undefined,
        headers:
          frame.headers && typeof frame.headers === "object"
            ? (frame.headers as Record<string, string>)
            : undefined,
        hasBody: frame.hasBody === true,
      })
      return
    }
    if (type === "req_chunk" && id) {
      const pending = tunnel.pendingRequests.get(id)
      const data = typeof frame.data === "string" ? frame.data : ""
      if (pending && data) pending.enqueue?.(Buffer.from(data, "base64"))
      return
    }
    if (type === "req_end" && id) {
      tunnel.pendingRequests.get(id)?.finish?.()
      return
    }
    if (type === "req_abort" && id) {
      const pending = tunnel.pendingRequests.get(id)
      if (pending) {
        pending.fail?.(new Error("Client disconnected"))
        pending.abort.abort()
        tunnel.pendingRequests.delete(id)
      }
      return
    }
    if (type === "ws_open" && id) {
      handleProxiedWsOpen(tunnel, {
        id,
        path: typeof frame.path === "string" ? frame.path : undefined,
      })
      return
    }
    if (type === "ws_msg" && id) {
      const peer = tunnel.wsPeers.get(id)
      if (!peer || peer.readyState !== WebSocket.OPEN) return
      if (frame.isBinary) {
        peer.send(Buffer.from(typeof frame.data === "string" ? frame.data : "", "base64"))
        return
      }
      peer.send(typeof frame.data === "string" ? frame.data : "")
      return
    }
    if (type === "ws_close" && id) {
      const peer = tunnel.wsPeers.get(id)
      tunnel.wsPeers.delete(id)
      try {
        peer?.close(typeof frame.code === "number" ? frame.code : 1000)
      } catch {}
    }
  })

  ws.addEventListener("close", () => {
    tunnel.ready = false
    if (tunnel.pingTimer) {
      clearInterval(tunnel.pingTimer)
      tunnel.pingTimer = undefined
    }
    for (const resolve of tunnel.waiters.splice(0)) resolve(false)
    for (const req of tunnel.pendingRequests.values()) req.abort.abort()
    tunnel.pendingRequests.clear()
    if (tunnel.stopped) return
    const delay = Math.min(8_000, 1_000 * Math.pow(2, Math.min(attempt, 3)))
    tunnel.reconnectTimer = setTimeout(() => connectTunnelSocket(tunnel, attempt + 1), delay)
  })

  ws.addEventListener("error", () => {
    // Wait for close event to trigger backoff reconnection.
  })
}

export async function ensureHostTunnel(input: {
  readonly sessionID: string
  readonly tunnelToken: string
  readonly hubUrl: string
  readonly hubApiKey: string
  readonly localBaseUrl: string
}): Promise<boolean> {
  const existing = activeTunnels.get(input.tunnelToken)
  if (
    existing &&
    !existing.stopped &&
    existing.hubUrl === input.hubUrl &&
    existing.localBaseUrl === input.localBaseUrl &&
    existing.ws &&
    existing.ws.readyState <= WebSocket.OPEN
  ) {
    if (existing.ready) return true
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(existing.ready), 3_500)
      existing.waiters.push((ok) => {
        clearTimeout(timer)
        resolve(ok)
      })
    })
  }

  stopHostTunnelBySession(input.sessionID)
  stopHostTunnelByToken(input.tunnelToken)

  const tunnel: ActiveTunnel = {
    sessionID: input.sessionID,
    tunnelToken: input.tunnelToken,
    hubUrl: input.hubUrl,
    hubApiKey: input.hubApiKey,
    localBaseUrl: input.localBaseUrl,
    ws: undefined,
    ready: false,
    stopped: false,
    reconnectTimer: undefined,
    pingTimer: undefined,
    waiters: [],
    pendingRequests: new Map(),
    wsPeers: new Map(),
  }

  activeTunnels.set(input.tunnelToken, tunnel)
  sessionTokens.set(input.sessionID, input.tunnelToken)
  connectTunnelSocket(tunnel)

  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(tunnel.ready), 4_500)
    tunnel.waiters.push((ok) => {
      clearTimeout(timer)
      resolve(ok)
    })
  })
}

async function fetchJsonWithTimeout<T>(url: string, init: RequestInit, timeoutMs = 5_000): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...init, signal: controller.signal })
    const text = await res.text()
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
    if (!res.ok) {
      const msg = typeof body.error === "string" ? body.error : `Hub HTTP ${res.status}`
      throw new Error(msg)
    }
    return body as T
  } finally {
    clearTimeout(timer)
  }
}

export async function registerHubRoom(input: {
  readonly sessionID: string
  readonly roomId: string
  readonly hostName: string
  readonly authToken: string
  readonly directUrls: readonly string[]
  readonly renew?: boolean
  readonly hubUrl?: string
  readonly hubApiKey?: string
}): Promise<HubRoomRegistration> {
  const apiKey = input.hubApiKey?.trim() || DEFAULT_COLLAB_API_KEY
  const candidates = resolveHubCandidates(input.hubUrl)
  let lastError: Error | undefined

  for (const [index, hubUrl] of candidates.entries()) {
    const hasFallback = index < candidates.length - 1
    const timeoutMs = hasFallback && /^http:\/\/(192\.168\.|10\.|172\.)/.test(hubUrl) ? 1_200 : 5_000
    try {
      const data = await fetchJsonWithTimeout<{
        code: string
        shareCode: string
        roomId: string
        sessionID: string
        tunnelToken: string
        relayUrl: string
        publicRelayUrl?: string | null
        publicUrl?: string | null
        expiresAt: number
      }>(
        `${hubUrl}/v1/rooms`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Collab-Key": apiKey,
          },
          body: JSON.stringify({
            sessionID: input.sessionID,
            roomId: input.roomId,
            hostName: input.hostName,
            authToken: input.authToken,
            directUrls: input.directUrls,
            renew: Boolean(input.renew),
          }),
        },
        timeoutMs,
      )
      return {
        code: data.code,
        shareCode: data.shareCode,
        roomId: data.roomId,
        sessionID: data.sessionID,
        tunnelToken: data.tunnelToken,
        relayUrl: data.relayUrl,
        ...(data.publicRelayUrl ? { publicRelayUrl: data.publicRelayUrl } : {}),
        ...(data.publicUrl ? { publicUrl: data.publicUrl } : {}),
        hubUrl,
        expiresAt: data.expiresAt,
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
    }
  }

  throw lastError ?? new Error("Collab hub relay is unreachable")
}

export async function resolveHubRoom(input: {
  readonly rawCode: string
  readonly hubUrl?: string
  readonly hubApiKey?: string
}): Promise<HubRoomResolution> {
  const apiKey = input.hubApiKey?.trim() || DEFAULT_COLLAB_API_KEY
  const parsed = parseJoinCodeInput(input.rawCode, input.hubUrl)
  if (!parsed.code) throw new Error("Connection code is required")
  let lastError: Error | undefined

  for (const [index, hubUrl] of parsed.hubCandidates.entries()) {
    const hasFallback = index < parsed.hubCandidates.length - 1
    const timeoutMs = hasFallback && /^http:\/\/(192\.168\.|10\.|172\.)/.test(hubUrl) ? 1_200 : 5_000
    try {
      const data = await fetchJsonWithTimeout<{
        code: string
        roomId: string
        sessionID: string
        hostName: string
        authToken: string
        tunnelToken: string
        tunnelConnected: boolean
        targetUrls: string[]
        expiresAt: number
      }>(
        `${hubUrl}/v1/rooms/resolve`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Collab-Key": apiKey,
          },
          body: JSON.stringify({ code: parsed.code }),
        },
        timeoutMs,
      )
      return {
        code: data.code,
        roomId: data.roomId,
        sessionID: data.sessionID,
        hostName: data.hostName,
        authToken: data.authToken,
        tunnelToken: data.tunnelToken,
        tunnelConnected: data.tunnelConnected,
        targetUrls: data.targetUrls,
        hubUrl,
        expiresAt: data.expiresAt,
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (/not found|expired|Invalid or missing X-Collab-Key/i.test(msg)) {
        throw error instanceof Error ? error : new Error(msg)
      }
      lastError = error instanceof Error ? error : new Error(msg)
    }
  }

  throw lastError ?? new Error("Collab hub relay is unreachable")
}

export async function closeHubRoom(input: {
  readonly code: string
  readonly hubUrl?: string
  readonly hubApiKey?: string
}) {
  const apiKey = input.hubApiKey?.trim() || DEFAULT_COLLAB_API_KEY
  const hubUrl = normalizeHubUrl(input.hubUrl)
  await fetchJsonWithTimeout(`${hubUrl}/v1/rooms/${encodeURIComponent(input.code)}`, {
    method: "DELETE",
    headers: { "X-Collab-Key": apiKey },
  }).catch(() => undefined)
}

export async function checkHubStatus(input: {
  readonly hubUrl?: string
  readonly hubApiKey?: string
}): Promise<HubStatusResult> {
  const apiKey = input.hubApiKey?.trim() || DEFAULT_COLLAB_API_KEY
  const candidates = resolveHubCandidates(input.hubUrl)
  let lastError: string | undefined

  for (const [index, hubUrl] of candidates.entries()) {
    const hasFallback = index < candidates.length - 1
    const timeoutMs = hasFallback && /^http:\/\/(192\.168\.|10\.|172\.)/.test(hubUrl) ? 1_200 : 3_500
    try {
      const info = await fetchJsonWithTimeout<{
        ok: boolean
        publicUrl?: string | null
        activeTunnels: number
        activeRooms: number
      }>(
        `${hubUrl}/v1/info`,
        {
          method: "GET",
          headers: { "X-Collab-Key": apiKey },
        },
        timeoutMs,
      )
      return {
        ok: true,
        hubUrl,
        publicUrl: info.publicUrl ?? undefined,
        activeTunnels: info.activeTunnels ?? 0,
        activeRooms: info.activeRooms ?? 0,
        keyValid: true,
        error: undefined,
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (/Invalid or missing X-Collab-Key/i.test(msg)) {
        return {
          ok: false,
          hubUrl,
          publicUrl: undefined,
          activeTunnels: 0,
          activeRooms: 0,
          keyValid: false,
          error: msg,
        }
      }
      lastError = msg
    }
  }

  return {
    ok: false,
    hubUrl: candidates[0] ?? DEFAULT_COLLAB_HUB_URL,
    publicUrl: undefined,
    activeTunnels: 0,
    activeRooms: 0,
    keyValid: false,
    error: lastError ?? "Hub unreachable",
  }
}
