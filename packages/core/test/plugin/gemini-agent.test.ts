import { describe, expect, test } from "bun:test"
import type { LanguageModelV3Prompt, LanguageModelV3StreamPart } from "@ai-sdk/provider"
import { Effect, Schedule } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import type { ChildProcess } from "node:child_process"
import { EventEmitter } from "node:events"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { PassThrough } from "node:stream"
import { Credential } from "@opencode/core/credential"
import { Integration } from "@opencode/core/integration"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import { AcpConnection } from "@opencode/core/plugin/provider/gemini-agent/acp-rpc"
import { GeminiAcpClient } from "@opencode/core/plugin/provider/gemini-agent/acp-client"
import { GeminiAgentPlugin } from "@opencode/core/plugin/provider/gemini-agent/index"
import { GeminiIntegration } from "@opencode/core/plugin/provider/gemini-agent/integration"
import { GeminiProvider } from "@opencode/core/plugin/provider/gemini-agent/provider"
import { GeminiRuntime } from "@opencode/core/plugin/provider/gemini-agent/runtime"
import { Provider } from "@opencode/core/provider"
import { withEnv } from "../fixture/env"
import { tmpdir, withTempDir } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(PluginTestLayer)

function createMockChildProcess() {
  const emitter = new EventEmitter()
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  let killed = false

  const proc = Object.assign(emitter, {
    stdin,
    stdout,
    stderr,
    get killed() {
      return killed
    },
    kill: () => {
      killed = true
      return true
    },
  })

  return { proc: proc as unknown as ChildProcess, stdin, stdout, stderr, emitter }
}

describe("GeminiRuntime", () => {
  test("reads local OAuth credentials and account email from GEMINI_CLI_HOME", async () => {
    await using dir = await tmpdir()
    await Effect.runPromise(
      withEnv(
        {
          GEMINI_CLI_HOME: dir.path,
          GOOGLE_GENAI_USE_GCA: undefined,
          GOOGLE_CLOUD_ACCESS_TOKEN: undefined,
        },
        () =>
          Effect.promise(async () => {
            const missing = await GeminiRuntime.readLocalAuthState()
            expect(missing.authenticated).toBe(false)

            const geminiDir = GeminiRuntime.configDir()
            expect(geminiDir).toBe(path.join(dir.path, ".gemini"))
            await mkdir(geminiDir, { recursive: true })
            await writeFile(
              GeminiRuntime.oauthCredsPath(),
              JSON.stringify({
                access_token: "access-123",
                refresh_token: "refresh-456",
                expiry_date: Date.now() + 3_600_000,
              }),
            )
            await writeFile(
              GeminiRuntime.accountsPath(),
              JSON.stringify({ active: "operator@gmail.com", old: [] }),
            )

            const ready = await GeminiRuntime.readLocalAuthState()
            expect(ready.authenticated).toBe(true)
            expect(ready.email).toBe("operator@gmail.com")
            expect(ready.refreshToken).toBe("refresh-456")

            await GeminiRuntime.ensureOAuthPersonalSettings()
            const settingsRaw = await Bun.file(GeminiRuntime.settingsPath()).text()
            expect(JSON.parse(settingsRaw)).toEqual({
              security: { auth: { selectedType: "oauth-personal" } },
            })

            await GeminiRuntime.clearLocalAuth()
            const cleared = await GeminiRuntime.readLocalAuthState()
            expect(cleared.authenticated).toBe(false)
            expect(await Bun.file(GeminiRuntime.settingsPath()).exists()).toBe(true)

            expect(GeminiRuntime.geminiEnv().GEMINI_CLI_NO_RELAUNCH).toBe("1")
            await GeminiRuntime.saveLocalAuth({
              accessToken: "saved-access",
              refreshToken: "saved-refresh",
              expires: 1234567890,
              email: "saved@gmail.com",
            })
            const saved = await GeminiRuntime.readLocalAuthState()
            expect(saved.authenticated).toBe(true)
            expect(saved.email).toBe("saved@gmail.com")
            expect(saved.refreshToken).toBe("saved-refresh")
            expect(JSON.parse(await Bun.file(GeminiRuntime.accountsPath()).text())).toEqual({
              active: "saved@gmail.com",
              old: [],
            })
            expect(JSON.parse(await Bun.file(GeminiRuntime.settingsPath()).text())).toEqual({
              security: { auth: { selectedType: "oauth-personal" } },
            })
          }),
      ),
    )
  })

  test("prefers bundled cli-tools gemini-cli and node.exe when present", async () => {
    await using dir = await tmpdir()
    const toolsDir = path.join(dir.path, "cli-tools")
    const entry = path.join(toolsDir, "gemini-cli", "bundle", "gemini.js")
    const nodeBin = path.join(toolsDir, process.platform === "win32" ? "node.exe" : "node")
    await mkdir(path.dirname(entry), { recursive: true })
    await writeFile(entry, "console.log('gemini')\n")
    await writeFile(nodeBin, "")

    await Effect.runPromise(
      withEnv({ OPENCODE_CLI_TOOLS_DIR: toolsDir }, () =>
        Effect.sync(() => {
          const resolved = GeminiRuntime.resolveGeminiCommand()
          expect(resolved.command).toBe(nodeBin)
          expect(resolved.prefixArgs).toEqual([entry])
          expect(resolved.useShell).toBe(false)
        }),
      ),
    )
  })
})

describe("GeminiAcpClient prompt handoff and stream translation", () => {
  test("builds first-turn handoff with system instructions, image data, and slash-command guard", () => {
    const prompt: LanguageModelV3Prompt = [
      { role: "system", content: "Follow LarpCode rules carefully." },
      { role: "user", content: [{ type: "text", text: "Earlier question" }] },
      { role: "assistant", content: [{ type: "text", text: "Earlier answer" }] },
      {
        role: "user",
        content: [
          { type: "text", text: "/compact explain this image" },
          { type: "file", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) },
        ],
      },
    ]

    const first = GeminiAcpClient.buildTurnPromptBlocks(prompt, 0, true)
    expect(first.nextCount).toBe(4)
    expect(first.blocks.length).toBe(2)
    expect(first.blocks[0]).toEqual({
      type: "text",
      text: expect.stringContaining("<system_instructions>\nFollow LarpCode rules carefully.\n</system_instructions>"),
    })
    expect((first.blocks[0] as { text: string }).text).toContain("Prior conversation context:\nUser: Earlier question\n\nAssistant: Earlier answer")
    expect(first.blocks[1]).toEqual({
      type: "image",
      mimeType: "image/png",
      data: Buffer.from([1, 2, 3]).toString("base64"),
    })

    // A follow-up turn in the same ACP session only sends newly added user messages and guards leading '/'.
    const second = GeminiAcpClient.buildTurnPromptBlocks(
      [{ role: "user", content: [{ type: "text", text: "/help run check" }] }],
      1,
      false,
    )
    expect(second.blocks[0]).toEqual({
      type: "text",
      text: "User prompt:\n/help run check",
    })
  })

  test("translates ACP thoughts, text, tools, and usage into LanguageModelV3 stream parts", () => {
    const parts: LanguageModelV3StreamPart[] = []
    const translator = GeminiAcpClient.createStreamTranslator((part) => parts.push(part))

    translator.handleUpdate({
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "Planning the change" },
    })
    translator.handleUpdate({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "[MODE_UPDATE] yolo" },
    })
    translator.handleUpdate({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Reading file..." },
    })
    translator.handleUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "call-1",
      kind: "read",
      title: "ReadFile",
      locations: [{ path: "src/app.ts" }],
      status: "in_progress",
      content: [],
    })
    translator.handleUpdate({
      sessionUpdate: "tool_call_update",
      toolCallId: "call-1",
      status: "completed",
      content: [{ type: "content", content: { type: "text", text: "export const x = 1" } }],
    })
    translator.handleUpdate({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Done." },
    })
    translator.finish({
      stopReason: "end_turn",
      usage: { inputTokens: 120, cachedReadTokens: 20, outputTokens: 45, thoughtTokens: 10 },
    })

    expect(parts.map((p) => p.type)).toEqual([
      "reasoning-start",
      "reasoning-delta",
      "reasoning-end",
      "text-start",
      "text-delta",
      "text-end",
      "tool-call",
      "tool-result",
      "text-start",
      "text-delta",
      "text-end",
      "finish",
    ])

    const toolCall = parts.find((p) => p.type === "tool-call")
    expect(toolCall).toMatchObject({
      type: "tool-call",
      toolCallId: "call-1",
      toolName: "read",
      input: JSON.stringify({ filePath: "src/app.ts" }),
      providerExecuted: true,
    })

    const finish = parts.at(-1)
    expect(finish).toEqual({
      type: "finish",
      finishReason: { unified: "stop", raw: "end_turn" },
      usage: {
        inputTokens: { total: 120, noCache: 100, cacheRead: 20, cacheWrite: 0 },
        outputTokens: { total: 55, text: 45, reasoning: 10 },
      },
    })
  })
})

describe("AcpConnection JSON-RPC framing", () => {
  test("correlates requests, notifications, and incoming permission prompts", async () => {
    const mock = createMockChildProcess()
    const conn = new AcpConnection(mock.proc)
    const updates: unknown[] = []
    conn.onNotification((method, params) => {
      if (method === "session/update") updates.push(params)
    })
    conn.onServerRequest(async (_method, _params) => ({
      outcome: { outcome: "selected", optionId: "proceed_once" },
    }))

    const outbound: string[] = []
    mock.stdin.setEncoding("utf8")
    mock.stdin.on("data", (chunk: string) => {
      outbound.push(chunk)
    })

    const reqPromise = conn.request<{ ok: boolean }>("initialize", { protocolVersion: 1 })
    mock.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }) + "\n")
    expect(await reqPromise).toEqual({ ok: true })

    mock.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk" } },
      }) + "\n",
    )
    mock.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 99,
        method: "session/request_permission",
        params: { options: [{ optionId: "proceed_once" }] },
      }) + "\n",
    )

    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(updates).toHaveLength(1)
    expect(outbound.join("")).toContain('"id":99')
    expect(outbound.join("")).toContain('"optionId":"proceed_once"')
    conn.close()
  })
})

describe("GeminiAgentPlugin registration", () => {
  it.live("is included in ProviderPlugins and registers gemini-cli provider, Google icon, and OAuth method", () =>
    Effect.gen(function* () {
      expect(ProviderPlugins.includes(GeminiAgentPlugin)).toBe(true)

      const plugin = yield* Plugin.Service
      const host = yield* PluginHost.make(plugin, "test")
      yield* GeminiAgentPlugin.effect(host)

      const integrationService = yield* Integration.Service
      const integration = yield* integrationService.get(GeminiProvider.INTEGRATION_ID)
      expect(integration).toBeDefined()
      expect(integration?.name).toBe("Google Gemini")
      expect(integration?.methods.some((m) => m.type === "oauth" && m.id === GeminiIntegration.METHOD_ID)).toBe(true)

      const providerService = yield* Provider.Service
      const providers = yield* providerService.available()
      const geminiProvider = providers.find((p) => p.id === Provider.ID.geminiCli)
      expect(geminiProvider).toMatchObject({
        id: Provider.ID.geminiCli,
        canonical: Provider.ID.google,
        name: "Google Gemini",
      })

      const modelService = yield* Model.Service
      const models = yield* modelService.all()
      const geminiModels = models.filter((m) => m.providerID === Provider.ID.geminiCli)
      expect(geminiModels.some((m) => m.id === Model.ID.make("gemini-3.8-flash") && m.time.released > 0)).toBe(true)
      expect(geminiModels.some((m) => m.id === Model.ID.make("gemini-3.1-pro-preview") && m.time.released > 0)).toBe(true)
      expect(geminiModels.some((m) => m.id === Model.ID.make("gemini-3.5-flash") && m.time.released > 0)).toBe(true)
      expect(geminiModels.some((m) => m.id === Model.ID.make("gemini-2.5-pro") && m.time.released > 0)).toBe(true)
    }),
  )

  test("mergeCatalogModels keeps curated Gemini 3.x/3.8 models and incorporates live CLI limits and extras", () => {
    const merged = GeminiProvider.mergeCatalogModels([
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro CLI",
        family: "gemini",
        context: 2_000_000,
        output: 65_536,
        releaseDate: "2025-06-17",
      },
      {
        id: "gemini-next-preview",
        name: "Gemini Next Preview",
        family: "gemini-next",
        context: 1_048_576,
        output: 65_536,
        releaseDate: "2026-12-01",
      },
    ])

    expect(merged.some((m) => m.id === "gemini-3.8-flash")).toBe(true)
    expect(merged.some((m) => m.id === "gemini-3.1-pro-preview")).toBe(true)
    expect(merged.find((m) => m.id === "gemini-2.5-pro")?.context).toBe(2_000_000)
    expect(merged.some((m) => m.id === "gemini-next-preview")).toBe(true)
  })

  it.live("completes 1-click Google OAuth loopback flow and revokes persisted Gemini CLI credentials", () =>
    withTempDir((tmp) =>
      withEnv({ GEMINI_CLI_HOME: tmp.path }, () =>
        Effect.gen(function* () {
          const requests: Request[] = []
          const payload = Buffer.from(JSON.stringify({ sub: "gem-1", email: "gemini.op@gmail.com" })).toString("base64url")
          const idToken = `${Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url")}.${payload}.sig`
          const http = HttpClient.make((request) =>
            Effect.gen(function* () {
              const web = yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie)
              requests.push(web)
              if (web.url === "https://oauth2.googleapis.com/token") {
                return HttpClientResponse.fromWeb(
                  request,
                  Response.json({
                    access_token: "gem-access",
                    refresh_token: "gem-refresh",
                    expires_in: 3600,
                    id_token: idToken,
                    scope: GeminiIntegration.GEMINI_OAUTH_SCOPES.join(" "),
                    token_type: "Bearer",
                  }),
                )
              }
              if (web.url === "https://oauth2.googleapis.com/revoke") {
                return HttpClientResponse.fromWeb(request, new Response("", { status: 200 }))
              }
              return HttpClientResponse.fromWeb(request, new Response("unexpected request", { status: 500 }))
            }),
          )

          const plugin = yield* Plugin.Service
          const host = yield* PluginHost.make(plugin, "test-gemini-oauth")
          yield* GeminiAgentPlugin.effect(host).pipe(Effect.provideService(HttpClient.HttpClient, http))

          const integrations = yield* Integration.Service
          const credentials = yield* Credential.Service

          const attempt = yield* integrations.oauth.connect({
            integrationID: GeminiProvider.INTEGRATION_ID,
            methodID: GeminiIntegration.METHOD_ID,
            answer: {},
          })
          expect(attempt.url).toStartWith("https://accounts.google.com/o/oauth2/v2/auth")

          const authUrl = new URL(attempt.url)
          expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256")
          expect(authUrl.searchParams.get("client_id")).toBe(GeminiIntegration.geminiOAuthClient().clientID)

          const callback = new URL(authUrl.searchParams.get("redirect_uri") ?? "")
          expect(callback.hostname).toBe("127.0.0.1")
          expect(callback.pathname).toBe("/oauth2callback")
          callback.searchParams.set("state", authUrl.searchParams.get("state") ?? "")
          callback.searchParams.set("code", "gem-auth-code")

          const page = yield* Effect.promise(() => fetch(callback, { headers: { Connection: "close" } }))
          expect(page.status).toBe(200)
          expect(yield* Effect.promise(() => page.text())).toContain("Authorization successful")

          const status = yield* integrations.oauth
            .status({ integrationID: GeminiProvider.INTEGRATION_ID, attemptID: attempt.attemptID })
            .pipe(
              Effect.repeat({ until: (value) => value.status !== "pending", schedule: Schedule.spaced("1 millis") }),
              Effect.timeout("3 seconds"),
            )
          expect(status.status).toBe("complete")

          const exchange = requests.find((r) => r.url === "https://oauth2.googleapis.com/token")
          expect(exchange).toBeDefined()
          const exchangeForm = new URLSearchParams(yield* Effect.promise(() => exchange?.text() ?? Promise.resolve("")))
          expect(exchangeForm.get("grant_type")).toBe("authorization_code")
          expect(exchangeForm.get("code")).toBe("gem-auth-code")
          expect(exchangeForm.get("client_id")).toBe(GeminiIntegration.geminiOAuthClient().clientID)

          const stored = (yield* credentials.list(GeminiProvider.INTEGRATION_ID))[0]
          expect(stored?.label).toBe("gemini.op@gmail.com")
          expect(stored?.value).toMatchObject({
            type: "oauth",
            methodID: GeminiIntegration.METHOD_ID,
            access: "gem-access",
            refresh: "gem-refresh",
            metadata: { email: "gemini.op@gmail.com" },
          })

          const diskAuth = yield* Effect.promise(GeminiRuntime.readLocalAuthState)
          expect(diskAuth).toMatchObject({
            authenticated: true,
            email: "gemini.op@gmail.com",
            refreshToken: "gem-refresh",
          })

          if (!stored) throw new Error("Expected stored credential")
          yield* integrations.connection.remove(stored.id)

          const revoke = requests.find((r) => r.url === "https://oauth2.googleapis.com/revoke")
          expect(revoke).toBeDefined()
          const revokeForm = new URLSearchParams(yield* Effect.promise(() => revoke?.text() ?? Promise.resolve("")))
          expect(revokeForm.get("token")).toBe("gem-refresh")

          const cleared = yield* Effect.promise(GeminiRuntime.readLocalAuthState)
          expect(cleared.authenticated).toBe(false)
        }),
      ),
    ),
  )

  it.live("adds a second Google account interactively and syncs ~/.gemini when switching accounts", () =>
    withTempDir((tmp) =>
      withEnv({ GEMINI_CLI_HOME: tmp.path }, () =>
        Effect.gen(function* () {
          let tokenCall = 0
          const jwtFor = (email: string) => {
            const payload = Buffer.from(JSON.stringify({ sub: email, email })).toString("base64url")
            return `${Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url")}.${payload}.sig`
          }
          const http = HttpClient.make((request) =>
            Effect.gen(function* () {
              const web = yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie)
              if (web.url === "https://oauth2.googleapis.com/token") {
                tokenCall += 1
                const email = tokenCall === 1 ? "first@gmail.com" : "second@gmail.com"
                return HttpClientResponse.fromWeb(
                  request,
                  Response.json({
                    access_token: `access-${tokenCall}`,
                    refresh_token: `refresh-${tokenCall}`,
                    expires_in: 3600,
                    id_token: jwtFor(email),
                    scope: GeminiIntegration.GEMINI_OAUTH_SCOPES.join(" "),
                    token_type: "Bearer",
                  }),
                )
              }
              return HttpClientResponse.fromWeb(request, new Response("", { status: 200 }))
            }),
          )

          const plugin = yield* Plugin.Service
          const host = yield* PluginHost.make(plugin, "test-gemini-multi-account")
          yield* GeminiAgentPlugin.effect(host).pipe(Effect.provideService(HttpClient.HttpClient, http))

          const integrations = yield* Integration.Service
          const credentials = yield* Credential.Service

          const completeBrowserOAuth = (attempt: Integration.Attempt) =>
            Effect.gen(function* () {
              expect(attempt.url).toStartWith("https://accounts.google.com/o/oauth2/v2/auth")
              const authUrl = new URL(attempt.url)
              const callback = new URL(authUrl.searchParams.get("redirect_uri") ?? "")
              callback.searchParams.set("state", authUrl.searchParams.get("state") ?? "")
              callback.searchParams.set("code", `code-${tokenCall + 1}`)
              const page = yield* Effect.promise(() => fetch(callback, { headers: { Connection: "close" } }))
              expect(page.status).toBe(200)
              const status = yield* integrations.oauth
                .status({ integrationID: GeminiProvider.INTEGRATION_ID, attemptID: attempt.attemptID })
                .pipe(
                  Effect.repeat({ until: (v) => v.status !== "pending", schedule: Schedule.spaced("1 millis") }),
                  Effect.timeout("3 seconds"),
                )
              expect(status.status).toBe("complete")
            })

          const a1 = yield* integrations.oauth.connect({
            integrationID: GeminiProvider.INTEGRATION_ID,
            methodID: GeminiIntegration.METHOD_ID,
            answer: {},
          })
          yield* completeBrowserOAuth(a1)

          const a2 = yield* integrations.oauth.connect({
            integrationID: GeminiProvider.INTEGRATION_ID,
            methodID: GeminiIntegration.METHOD_ID,
            answer: {},
          })
          yield* completeBrowserOAuth(a2)

          const list = yield* credentials.list(GeminiProvider.INTEGRATION_ID)
          const first = list.find((c) => c.label === "first@gmail.com")
          const second = list.find((c) => c.label === "second@gmail.com")
          expect(first).toBeDefined()
          expect(second).toBeDefined()

          expect((yield* Effect.promise(GeminiRuntime.readLocalAuthState)).email).toBe("second@gmail.com")

          if (!first) throw new Error("Expected first credential")
          yield* credentials.activate(first.id)
          yield* Effect.sleep("40 millis")

          const synced = yield* Effect.promise(GeminiRuntime.readLocalAuthState)
          expect(synced.email).toBe("first@gmail.com")
          expect(synced.accessToken).toBe("access-1")
        }),
      ),
    ),
  )
})
