import { describe, expect, test } from "bun:test"
import type { LanguageModelV3Prompt, LanguageModelV3StreamPart } from "@ai-sdk/provider"
import { Effect } from "effect"
import type { ChildProcess } from "node:child_process"
import { EventEmitter } from "node:events"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { PassThrough } from "node:stream"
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
import { tmpdir } from "../fixture/tmpdir"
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
      expect(models.some((m) => m.providerID === Provider.ID.geminiCli && m.id === Model.ID.make("gemini-2.5-pro"))).toBe(true)
    }),
  )
})
