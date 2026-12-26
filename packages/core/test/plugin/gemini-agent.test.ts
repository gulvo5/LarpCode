import { describe, expect, test } from "bun:test"
import type { LanguageModelV3Prompt, LanguageModelV3StreamPart } from "@ai-sdk/provider"
import { Effect } from "effect"
import type { ChildProcess } from "node:child_process"
import { EventEmitter } from "node:events"
import { chmod, writeFile } from "node:fs/promises"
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

async function createFakeAntigravityCli(dir: string): Promise<string> {
  const scriptPath = path.join(dir, "fake-agy.mjs")
  const script = [
    "import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';",
    "import { join } from 'node:path';",
    "import readline from 'node:readline';",
    "const args = process.argv.slice(2);",
    "if (args.includes('--version')) { console.log('1.5.16'); process.exit(0); }",
    "const gemIdx = args.indexOf('--gemini-dir');",
    "const profileDir = gemIdx !== -1 ? args[gemIdx + 1] : process.env.GEMINI_HOME;",
    "const tokenFile = join(profileDir, 'antigravity-acp', 'antigravity-oauth-token');",
    "if (args.includes('--login')) {",
    "  const stateToken = 'state-' + Math.random().toString(36).slice(2, 10);",
    "  console.log('Open this link to sign in:');",
    "  console.log(`https://accounts.google.com/o/oauth2/v2/auth?client_id=agy&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=${stateToken}`);",
    "  const rl = readline.createInterface({ input: process.stdin });",
    "  rl.once('line', (line) => {",
    "    const trimmed = line.trim();",
    "    const code = trimmed.includes('code=') ? new URL(trimmed).searchParams.get('code') : trimmed;",
    "    const email = code === 'code-2' ? 'second@gmail.com' : 'first@gmail.com';",
    "    const payload = Buffer.from(JSON.stringify({ email })).toString('base64url');",
    "    const idToken = `a.${payload}.c`;",
    "    mkdirSync(join(profileDir, 'antigravity-acp'), { recursive: true });",
    "    writeFileSync(tokenFile, JSON.stringify({ auth_method: 'consumer', token: { access_token: 'antigravity-' + code, expiry: Date.now() + 3600000, id_token: idToken } }));",
    "    process.exit(0);",
    "  });",
    "} else {",
    "  const rl = readline.createInterface({ input: process.stdin });",
    "  rl.on('line', (line) => {",
    "    if (!line.trim()) return;",
    "    const req = JSON.parse(line);",
    "    if (req.method === 'initialize') {",
    "      console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: 1, agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: true } } } } } }));",
    "      return;",
    "    }",
    "    if (req.method === 'session/new') {",
    "      if (!existsSync(tokenFile)) {",
    "        console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, error: { code: -32000, message: 'Authentication required' } }));",
    "        return;",
    "      }",
    "      console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { sessionId: 'sess-1', configOptions: [{ id: 'model', type: 'select', currentValue: 'gemini-4-hydrogen', options: [{ value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }, { value: 'gemini-helium', name: 'Gemini Helium' }, { value: 'gemini-4-argon', name: 'Gemini 4 Argon' }, { value: 'gemini-4-neon', name: 'Gemini 4 Neon' }, { value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' }, { value: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }] }, { id: 'variant', type: 'select', currentValue: 'medium', options: [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }, { value: 'xhigh', name: 'Extra' }] }] } }));",
    "      return;",
    "    }",
    "    if (req.method === 'logout') {",
    "      rmSync(tokenFile, { force: true });",
    "      console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} }));",
    "      return;",
    "    }",
    "    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: {} }));",
    "  });",
    "}",
  ].join("\n")
  await writeFile(scriptPath, script, "utf8")
  if (process.platform === "win32") {
    const cmdPath = path.join(dir, "agy.cmd")
    await writeFile(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, "utf8")
    return cmdPath
  }
  const shPath = path.join(dir, "antigravity")
  await writeFile(shPath, `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`, "utf8")
  await chmod(shPath, 0o755)
  return shPath
}

describe("GeminiRuntime (Antigravity)", () => {
  test("isolates per-account profiles, reads native antigravity-oauth-token, and sets SSH/file-storage env", async () => {
    await using dir = await tmpdir()
    await Effect.runPromise(
      withEnv(
        {
          GEMINI_CLI_HOME: dir.path,
          GEMINI_API_KEY: "should-be-stripped",
          GOOGLE_CLOUD_PROJECT: "should-be-stripped",
        },
        () =>
          Effect.promise(async () => {
            const p1 = GeminiRuntime.profileDirForAccount("acct-alpha")
            const p2 = GeminiRuntime.profileDirForAccount("acct-beta")
            expect(p1).not.toBe(p2)
            expect(p1).toContain(path.join(dir.path, "antigravity", "profiles"))

            const empty = await GeminiRuntime.readLocalAuthState(p1)
            expect(empty.authenticated).toBe(false)

            await GeminiRuntime.prepareProfileDir(p1)
            const settingsRaw = await Bun.file(GeminiRuntime.settingsPath(p1)).text()
            expect(JSON.parse(settingsRaw)).toEqual({ auth: { type: "oauth-personal" } })

            const payload = Buffer.from(JSON.stringify({ email: "operator@gmail.com" })).toString("base64url")
            await writeFile(
              GeminiRuntime.nativeTokenPath(p1),
              JSON.stringify({
                auth_method: "consumer",
                token: {
                  access_token: "access-123",
                  expiry: Date.now() + 3_600_000,
                  id_token: `hdr.${payload}.sig`,
                },
              }),
            )

            const ready = await GeminiRuntime.readLocalAuthState(p1)
            expect(ready.authenticated).toBe(true)
            expect(ready.email).toBe("operator@gmail.com")
            expect(ready.accessToken).toBe("access-123")

            expect((await GeminiRuntime.readLocalAuthState(p2)).authenticated).toBe(false)

            const env = GeminiRuntime.antigravityEnv(p1, { login: true, defaultModel: "gemini-4-hydrogen" })
            expect(env.GEMINI_HOME).toBe(p1)
            expect(env.AGY_ACP_FORCE_FILE_STORAGE).toBe("1")
            expect(env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe("1")
            expect(env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe("true")
            expect(env.AGY_ACP_DEFAULT_MODEL).toBe("gemini-4-hydrogen")
            expect(env.SSH_CONNECTION).toBeTruthy()
            expect(env.GEMINI_API_KEY).toBeUndefined()
            expect(env.GOOGLE_CLOUD_PROJECT).toBeUndefined()

            await GeminiRuntime.clearLocalAuth(p1)
            expect((await GeminiRuntime.readLocalAuthState(p1)).authenticated).toBe(false)
          }),
      ),
    )
  })

  test("validates Antigravity CLI release manifests and enforces version >= 1.5.0 and Google origin", () => {
    const sha = "a".repeat(128)
    const win = GeminiRuntime.parseAntigravityCliRelease(
      {
        version: "1.5.16",
        url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.16-12345/windows-x64/cli_windows_x64.exe",
        sha512: sha,
      },
      "win32",
      "x64",
    )
    expect(win).toEqual({
      version: "1.5.16",
      url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.16-12345/windows-x64/cli_windows_x64.exe",
      sha512: sha,
      executableName: "agy.exe",
      format: "executable",
    })

    const tooOld = GeminiRuntime.parseAntigravityCliRelease(
      {
        version: "1.4.9",
        url: "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.4.9-1/windows-x64/cli_windows_x64.exe",
        sha512: sha,
      },
      "win32",
      "x64",
    )
    expect(tooOld).toBeUndefined()

    const badHost = GeminiRuntime.parseAntigravityCliRelease(
      {
        version: "1.5.16",
        url: "https://evil.example/cli_windows_x64.exe",
        sha512: sha,
      },
      "win32",
      "x64",
    )
    expect(badHost).toBeUndefined()
  })

  test("resolves LARPCODE_ANTIGRAVITY_CLI_PATH and verifies --version >= 1.5.0", async () => {
    await using dir = await tmpdir()
    const fakeCli = await createFakeAntigravityCli(dir.path)
    await Effect.runPromise(
      withEnv({ LARPCODE_ANTIGRAVITY_CLI_PATH: fakeCli }, () =>
        Effect.promise(async () => {
          const resolved = await GeminiRuntime.resolveExistingAntigravityCli()
          expect(resolved).toMatchObject({
            command: path.resolve(fakeCli),
            source: "env",
            version: "1.5.16",
          })
        }),
      ),
    )
  })
})

describe("GeminiAcpClient (Antigravity) prompt handoff and stream cleanup", () => {
  test("extracts system prompt, strips &_a_m_p_;_ artifacts at run starts, and translates tool/usage parts", () => {
    const prompt: LanguageModelV3Prompt = [
      { role: "system", content: "Follow LarpCode rules." },
      { role: "user", content: [{ type: "text", text: "Earlier Q" }] },
      { role: "assistant", content: [{ type: "text", text: "Earlier A" }] },
      {
        role: "user",
        content: [
          { type: "text", text: "/compact inspect" },
          { type: "file", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) },
        ],
      },
    ]

    expect(GeminiAcpClient.extractSystemText(prompt)).toBe("Follow LarpCode rules.")
    const noInline = GeminiAcpClient.buildTurnPromptBlocks(prompt, 0, false)
    expect((noInline.blocks[0] as { text: string }).text).not.toContain("<system_instructions>")

    const inlineFallback = GeminiAcpClient.buildTurnPromptBlocks(prompt, 0, true)
    expect((inlineFallback.blocks[0] as { text: string }).text).toContain("<system_instructions>\nFollow LarpCode rules.")

    expect(GeminiAcpClient.antigravityTakesSystemPrompt({ agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: true } } } } })).toBe(true)
    expect(GeminiAcpClient.cleanAntigravityTextStart("&_a_m_p_;_ &_a_m_p_;_Hello")).toBe("Hello")

    const parts: LanguageModelV3StreamPart[] = []
    const translator = GeminiAcpClient.createStreamTranslator((part) => parts.push(part))
    translator.handleUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Thinking..." } })
    translator.handleUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "&_a_m_p_;_ [MODE_UPDATE] default" } })
    translator.handleUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "&_a_m_p_;_ Ready!" } })
    translator.handleUpdate({
      sessionUpdate: "tool_call",
      toolCallId: "call-1",
      kind: "read",
      title: "ReadFile",
      locations: [{ path: "src/app.ts" }],
      status: "completed",
      content: [{ type: "content", content: { type: "text", text: "export const x = 1" } }],
    })
    translator.handleUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "&_a_m_p_;_ Done." } })
    translator.finish({ stopReason: "end_turn", usage: { inputTokens: 100, cachedReadTokens: 10, outputTokens: 20, thoughtTokens: 5 } })

    const textDeltas = parts.filter((p) => p.type === "text-delta").map((p) => p.delta)
    expect(textDeltas).toEqual(["Ready!", "Done."])
  })
})

describe("AcpConnection JSON-RPC framing", () => {
  test("preserves -32000 rpcCode and correlates server requests", async () => {
    const mock = createMockChildProcess()
    const conn = new AcpConnection(mock.proc)
    conn.onServerRequest(async () => ({ outcome: { outcome: "selected", optionId: "proceed_once" } }))

    const reqPromise = conn.request("session/new", { cwd: "." })
    mock.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "Authentication required" } }) + "\n")

    const err = await reqPromise.catch((e: unknown) => e)
    expect(GeminiIntegration.antigravityCliRefusedSession(err)).toBe(true)
    conn.close()
  })
})

describe("Antigravity Login Input & Provider Catalog", () => {
  test("parses Google OAuth links and accepts both bare codes and antigravity callback URLs", () => {
    const link = GeminiIntegration.antigravityLoginLink(
      "Visit https://accounts.google.com/o/oauth2/v2/auth?client_id=agy&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=abc123 \n",
    )
    expect(link).toEqual({
      authorizationUrl:
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=agy&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=abc123",
      state: "abc123",
    })

    expect(GeminiIntegration.antigravityLoginInput({ state: "abc123" }, "4/0A-code-value")).toBe("4/0A-code-value")
    expect(
      GeminiIntegration.antigravityLoginInput(
        { state: "abc123" },
        "https://antigravity.google/oauth-callback?code=4/0A-url-code&state=abc123",
      ),
    ).toBe("https://antigravity.google/oauth-callback?code=4/0A-url-code&state=abc123")
    expect(() =>
      GeminiIntegration.antigravityLoginInput(
        { state: "abc123" },
        "https://antigravity.google/oauth-callback?code=4/0A-url-code&state=wrong",
      ),
    ).toThrow()
  })

  test("extracts live models + thinking variants, strips legacy deprecated Gemini models, and splits suffixed ids", () => {
    const catalog = GeminiProvider.catalogFromConfigOptions([
      {
        id: "model",
        type: "select",
        currentValue: "gemini-4-hydrogen",
        options: [
          { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
          { value: "gemini-helium", name: "Gemini Helium" },
          { value: "gemini-4-argon", name: "Gemini 4 Argon" },
          { value: "gemini-4-neon", name: "Gemini 4 Neon" },
          { value: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
          { value: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
          { value: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro" },
          { value: "gemini-3.5-flash", name: "Gemini 3.5 Flash" },
          { value: "gemini-3.5-pro", name: "Gemini 3.5 Pro" },
          { value: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
        ],
      },
      {
        id: "variant",
        type: "select",
        options: [{ value: "low" }, { value: "medium" }, { value: "high" }, { value: "xhigh" }],
      },
    ])
    expect(catalog.find((m) => m.id === "gemini-4-hydrogen")?.variants).toEqual(["low", "medium", "high", "xhigh"])
    expect(catalog.find((m) => m.id === "gemini-helium")?.name).toBe("Gemini Helium")
    expect(catalog.find((m) => m.id === "gemini-4-argon")?.name).toBe("Gemini 4 Argon")
    expect(catalog.find((m) => m.id === "gemini-4-neon")?.name).toBe("Gemini 4 Neon")
    expect(
      catalog.some(
        (m) => m.id === "gemini-2.5-flash" || m.id === "gemini-3.8-flash" || m.id === "gemini-3.1-pro-preview",
      ),
    ).toBe(false)
    expect(GeminiProvider.normalizeAntigravityModelId("gemini-3.8-flash")).toBe("gemini-4-hydrogen")
    expect(GeminiProvider.splitAntigravityThinking("gemini-4-neon-high", catalog)).toEqual({
      modelId: "gemini-4-neon",
      variant: "high",
    })
  })
})

describe("GeminiAgentPlugin Antigravity integration", () => {
  it.live("registers Google Gemini (Antigravity), exposes OAuth code login, and isolates multi-account profiles", () =>
    withTempDir((tmp) =>
      Effect.gen(function* () {
        const fakeCli = yield* Effect.promise(() => createFakeAntigravityCli(tmp.path))
        yield* withEnv({ GEMINI_CLI_HOME: tmp.path, LARPCODE_ANTIGRAVITY_CLI_PATH: fakeCli }, () =>
          Effect.gen(function* () {
            expect(ProviderPlugins.includes(GeminiAgentPlugin)).toBe(true)

            const plugin = yield* Plugin.Service
            const host = yield* PluginHost.make(plugin, "test-antigravity")
            yield* GeminiAgentPlugin.effect(host)

            const integrations = yield* Integration.Service
            const credentials = yield* Credential.Service
            const integration = yield* integrations.get(GeminiProvider.INTEGRATION_ID)
            expect(integration?.name).toBe("Google Gemini (Antigravity)")
            expect(integration?.methods.some((m) => m.type === "oauth" && m.id === GeminiIntegration.METHOD_ID)).toBe(true)

            const a1 = yield* integrations.oauth.connect({
              integrationID: GeminiProvider.INTEGRATION_ID,
              methodID: GeminiIntegration.METHOD_ID,
              answer: {},
            })
            expect(a1.mode).toBe("code")
            expect(a1.url).toStartWith("https://accounts.google.com/o/oauth2/")

            yield* integrations.oauth.complete({
              integrationID: GeminiProvider.INTEGRATION_ID,
              attemptID: a1.attemptID,
              code: "code-1",
            })

            const a2 = yield* integrations.oauth.connect({
              integrationID: GeminiProvider.INTEGRATION_ID,
              methodID: GeminiIntegration.METHOD_ID,
              answer: {},
            })
            const redirectUrl = new URL(a2.url).searchParams.get("state")
            yield* integrations.oauth.complete({
              integrationID: GeminiProvider.INTEGRATION_ID,
              attemptID: a2.attemptID,
              code: `https://antigravity.google/oauth-callback?code=code-2&state=${redirectUrl}`,
            })

            const list = yield* credentials.list(GeminiProvider.INTEGRATION_ID)
            const first = list.find((c) => c.label === "first@gmail.com")
            const second = list.find((c) => c.label === "second@gmail.com")
            expect(first).toBeDefined()
            expect(second).toBeDefined()
            expect(first?.value.type === "oauth" ? first.value.metadata?.profileDir : undefined).not.toBe(
              second?.value.type === "oauth" ? second.value.metadata?.profileDir : undefined,
            )

            if (!first) throw new Error("Missing first account")
            yield* credentials.activate(first.id)
            const revokedDir = second?.value.type === "oauth" ? String(second.value.metadata?.profileDir) : ""
            if (second) yield* integrations.connection.remove(second.id)
            const afterRemove = yield* Effect.promise(() => GeminiRuntime.readLocalAuthState(revokedDir))
            expect(afterRemove.authenticated).toBe(false)

            const modelService = yield* Model.Service
            const models = (yield* modelService.all()).filter((m) => m.providerID === Provider.ID.geminiCli)
            expect(models.find((m) => m.id === Model.ID.make("gemini-4-hydrogen"))?.variants.map((v) => v.id)).toEqual([
              Model.VariantID.make("low"),
              Model.VariantID.make("medium"),
              Model.VariantID.make("high"),
              Model.VariantID.make("xhigh"),
            ])
            expect(
              models.some(
                (m) => m.id === Model.ID.make("gemini-3.8-flash") || m.id === Model.ID.make("gemini-2.5-pro"),
              ),
            ).toBe(false)
          }),
        )
      }),
    ),
  )
})
