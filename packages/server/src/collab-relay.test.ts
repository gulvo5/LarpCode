import { describe, expect, test } from "bun:test"
import {
  DEFAULT_COLLAB_FALLBACK_HUB_URLS,
  DEFAULT_COLLAB_HUB_URL,
  ensureHostTunnel,
  normalizeHubUrl,
  parseJoinCodeInput,
  registerHubRoom,
  resolveHubCandidates,
  resolveHubRoom,
  stopHostTunnelBySession,
} from "./collab-relay"

describe("collab relay helpers", () => {
  test("normalizes hub URLs with LAN vs HTTPS protocol defaults", () => {
    expect(normalizeHubUrl("")).toBe(DEFAULT_COLLAB_HUB_URL)
    expect(normalizeHubUrl("192.168.1.159:8787/")).toBe("http://192.168.1.159:8787")
    expect(normalizeHubUrl("collab.example.com/")).toBe("https://collab.example.com")
    expect(normalizeHubUrl("https://custom.hub:8443///")).toBe("https://custom.hub:8443")
  })

  test("resolves candidate hub list with explicit override vs fallback order", () => {
    expect(resolveHubCandidates()).toEqual([DEFAULT_COLLAB_HUB_URL, ...DEFAULT_COLLAB_FALLBACK_HUB_URLS])
    expect(resolveHubCandidates("https://my-hub.example.com")).toEqual(["https://my-hub.example.com"])
  })

  test("parses bare join codes and @host codes", () => {
    expect(parseJoinCodeInput("4K7-9M2")).toEqual({
      code: "4K7-9M2",
      hubCandidates: [DEFAULT_COLLAB_HUB_URL, ...DEFAULT_COLLAB_FALLBACK_HUB_URLS],
    })
    expect(parseJoinCodeInput(" 4k7-9m2@custom.tunnel.xyz ")).toEqual({
      code: "4k7-9m2",
      hubCandidates: ["https://custom.tunnel.xyz", DEFAULT_COLLAB_HUB_URL, ...DEFAULT_COLLAB_FALLBACK_HUB_URLS],
    })
  })
})

describe("collab relay tunnel protocol", () => {
  test("registers room code, opens reverse tunnel, and streams HTTP + SSE replies", async () => {
    const localBackend = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === "/api/hello") {
          return Response.json({ ok: true, auth: req.headers.get("authorization") })
        }
        if (url.pathname === "/api/sse") {
          const encoder = new TextEncoder()
          const body = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode("data: first\n\n"))
              controller.enqueue(encoder.encode("data: second\n\n"))
              controller.close()
            },
          })
          return new Response(body, { headers: { "content-type": "text/event-stream" } })
        }
        return new Response("not found", { status: 404 })
      },
    })

    let hostWs: { send(msg: string): void } | undefined
    const pending = new Map<
      string,
      {
        start: (info: { status: number; headers: Record<string, string> }) => void
        chunk: (buf: Uint8Array) => void
        end: () => void
      }
    >()

    const mockRelay = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req, server) {
        const url = new URL(req.url)
        if (url.pathname === "/v1/rooms" && req.method === "POST") {
          return Response.json({
            code: "7K4-M9P",
            shareCode: "7K4-M9P",
            roomId: "room_test",
            sessionID: "ses_test",
            tunnelToken: "tok_test",
            relayUrl: `${url.origin}/r/tok_test`,
            expiresAt: Math.floor(Date.now() / 1000) + 3600,
          })
        }
        if (url.pathname === "/v1/rooms/resolve" && req.method === "POST") {
          return Response.json({
            code: "7K4-M9P",
            roomId: "room_test",
            sessionID: "ses_test",
            hostName: "23:59",
            authToken: "tok_auth",
            tunnelToken: "tok_test",
            tunnelConnected: Boolean(hostWs),
            targetUrls: [`${url.origin}/r/tok_test`],
            expiresAt: Math.floor(Date.now() / 1000) + 3600,
          })
        }
        if (url.pathname === "/v1/tunnel/host") {
          if (server.upgrade(req)) return undefined
        }
        if (url.pathname.startsWith("/r/tok_test/")) {
          const id = crypto.randomUUID()
          const targetPath = url.pathname.replace("/r/tok_test", "") + url.search
          return new Promise<Response>((resolve) => {
            const chunks: Uint8Array[] = []
            pending.set(id, {
              start({ status, headers }) {
                const stream = new ReadableStream<Uint8Array>({
                  start(controller) {
                    const entry = pending.get(id)
                    if (!entry) return
                    for (const buf of chunks) controller.enqueue(buf)
                    entry.chunk = (buf) => controller.enqueue(buf)
                    entry.end = () => {
                      controller.close()
                      pending.delete(id)
                    }
                  },
                })
                resolve(new Response(stream, { status, headers }))
              },
              chunk(buf) {
                chunks.push(buf)
              },
              end() {
                pending.delete(id)
              },
            })
            hostWs?.send(
              JSON.stringify({
                t: "req_start",
                id,
                method: req.method,
                path: targetPath,
                headers: { authorization: req.headers.get("authorization") ?? "" },
                hasBody: false,
              }),
            )
          })
        }
        return new Response("not found", { status: 404 })
      },
      websocket: {
        open(ws) {
          hostWs = ws
          ws.send(JSON.stringify({ t: "ready", token: "tok_test" }))
        },
        message(_ws, raw) {
          const frame = JSON.parse(String(raw)) as {
            t: string
            id?: string
            status?: number
            headers?: Record<string, string>
            data?: string
          }
          const entry = frame.id ? pending.get(frame.id) : undefined
          if (!entry) return
          if (frame.t === "res_start") {
            entry.start({ status: frame.status ?? 200, headers: frame.headers ?? {} })
            return
          }
          if (frame.t === "res_chunk" && frame.data) {
            entry.chunk(new Uint8Array(Buffer.from(frame.data, "base64")))
            return
          }
          if (frame.t === "res_end") entry.end()
        },
        close() {
          hostWs = undefined
        },
      },
    })

    const hubUrl = `http://127.0.0.1:${mockRelay.port}`
    try {
      const reg = await registerHubRoom({
        sessionID: "ses_test",
        roomId: "room_test",
        hostName: "23:59",
        authToken: "tok_auth",
        directUrls: [],
        hubUrl,
        hubApiKey: "test-key",
      })
      expect(reg.code).toBe("7K4-M9P")

      const ready = await ensureHostTunnel({
        sessionID: "ses_test",
        tunnelToken: reg.tunnelToken,
        hubUrl,
        hubApiKey: "test-key",
        localBaseUrl: `http://127.0.0.1:${localBackend.port}`,
      })
      expect(ready).toBe(true)

      const resolved = await resolveHubRoom({ rawCode: "7k4m9p", hubUrl, hubApiKey: "test-key" })
      expect(resolved.tunnelConnected).toBe(true)

      const helloRes = await fetch(`${resolved.targetUrls[0]}/api/hello`, {
        headers: { Authorization: "Basic dGVzdA==" },
      })
      expect(helloRes.status).toBe(200)
      expect(await helloRes.json()).toEqual({ ok: true, auth: "Basic dGVzdA==" })

      const sseRes = await fetch(`${resolved.targetUrls[0]}/api/sse`)
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream")
      expect(await sseRes.text()).toBe("data: first\n\ndata: second\n\n")
    } finally {
      stopHostTunnelBySession("ses_test")
      mockRelay.stop(true)
      localBackend.stop(true)
    }
  })
})
