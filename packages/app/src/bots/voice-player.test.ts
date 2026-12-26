import { afterEach, describe, expect, test } from "bun:test"
import type { BotInfo, SessionInfo } from "@opencode/client/promise"
import {
  readMessageReactions,
  readSessionGroupState,
  resolveBotAvatarProfile,
  resolveLiveBotStates,
  setCachedBots,
  type LiveBotMessageSummary,
  type LiveBotSessionSummary,
} from "./store"
import {
  DEFAULT_PANEL_LAYOUT,
  resolvedChatContainerWidth,
} from "@/shell/panel-layout-editor"
import {
  endBotVoiceCall,
  extractCompletedSentences,
  isBotVoiceCallActive,
  sendBotSessionVoiceTurn,
  speakableClientText,
  startBotVoiceCall,
  type BotVoiceData,
} from "./voice-player"
import {
  isAntigravityOrGoogleProvider,
  isDeprecatedGeminiFallback,
  isRecoveryLimitError,
  pickFallbackModel,
} from "@/session/composer/limit-recovery-tray"
import type { ServerSDK } from "@/runtime/server/client"

const sampleBot = (overrides: Partial<BotInfo> = {}): BotInfo => ({
  id: "bot_vera",
  name: "Vera",
  handle: "vera",
  role: "Code Reviewer",
  description: "Reviews edge cases",
  instructions: "Check invariants first.",
  color: "#14b8a6",
  avatar: "sprout",
  permissionMode: "auto",
  mode: "all",
  chiefOfStaff: false,
  time: { created: 1, updated: 1 },
  ...overrides,
})

describe("bots/voice-player & store helpers", () => {
  afterEach(() => {
    setCachedBots([])
  })

  test("speakableClientText strips markdown, URLs, and code fences cleanly", () => {
    const cleaned = speakableClientText(
      [
        "## Deploy Ready 🚀",
        "Inspect [changelog](https://example.com/log) and check `status === 200`.",
        "```python",
        "print('ok')",
        "```",
        "- All checks passed.",
      ].join("\n"),
    )

    expect(cleaned).not.toContain("https://")
    expect(cleaned).not.toContain("```")
    expect(cleaned).toContain("Deploy Ready")
    expect(cleaned).toContain("Code block in python.")
    expect(cleaned).toContain("All checks passed.")
  })

  test("resolveBotAvatarProfile resolves by id or handle and validates shape and mood", () => {
    setCachedBots([
      sampleBot({ id: "bot_vera", handle: "vera", name: "Vera", avatar: "sprout", color: "#14b8a6" }),
      sampleBot({ id: "bot_dev", handle: "dev", name: "Dev", avatar: "fox", mood: "hyped", color: "#06b6d4" }),
    ])

    expect(resolveBotAvatarProfile("VERA")).toEqual({
      id: "bot_vera",
      name: "Vera",
      handle: "vera",
      role: "Code Reviewer",
      color: "#14b8a6",
      avatar: "sprout",
      chief: false,
    })
    expect(resolveBotAvatarProfile("bot_dev")).toEqual({
      id: "bot_dev",
      name: "Dev",
      handle: "dev",
      role: "Code Reviewer",
      color: "#06b6d4",
      avatar: "fox",
      mood: "hyped",
      chief: false,
    })
    expect(resolveBotAvatarProfile("missing")).toBeUndefined()
  })

  test("readSessionGroupState & readMessageReactions decode metadata safely", () => {
    const session = {
      id: "ses_group_1",
      metadata: {
        botGroup: {
          members: ["bot_chief", "bot_vera", ""],
          paused: ["bot_vera"],
        },
        reactions: {
          msg_42: [
            { emoji: "👍", author: "user", time: 10 },
            { emoji: "👎", author: "user", time: 11 },
            { invalid: true },
          ],
        },
      },
    } as unknown as SessionInfo

    expect(readSessionGroupState(session)).toEqual({
      members: ["bot_chief", "bot_vera"],
      paused: ["bot_vera"],
    })
    expect(readMessageReactions(session, "msg_42")).toEqual([
      { emoji: "👍", author: "user", time: 10 },
      { emoji: "👎", author: "user", time: 11 },
    ])
    expect(readMessageReactions(undefined, "msg_42")).toEqual([])
  })

  test("resolveLiveBotStates tracks thinking, working, and recently done bots across parent and child sessions", () => {
    const bots = [
      sampleBot({ id: "bot_chief", handle: "chief", name: "Chief" }),
      sampleBot({ id: "bot_dev", handle: "dev", name: "Dev" }),
      sampleBot({ id: "bot_vera", handle: "vera", name: "Vera" }),
    ]

    const now = 50_000

    const sessions: readonly LiveBotSessionSummary[] = [
      { id: "ses_main", agent: "bot_chief", time: { created: 1000, updated: 49_500 } },
      { id: "ses_child_dev", parentID: "ses_main", agent: "bot_dev", time: { created: 2000, updated: 49_000 } },
      { id: "ses_child_vera", parentID: "ses_main", agent: "bot_vera", time: { created: 2000, updated: 45_000, idle: 45_000 } },
    ]

    const messages: Record<string, readonly LiveBotMessageSummary[]> = {
      ses_main: [
        {
          type: "assistant",
          agent: "bot_chief",
          content: [],
          time: { created: 49_500 },
        },
      ],
      ses_child_dev: [
        {
          type: "assistant",
          agent: "bot_dev",
          content: [{ type: "text", text: "Working..." }],
          time: { created: 49_000 },
        },
      ],
      ses_child_vera: [
        {
          type: "assistant",
          agent: "bot_vera",
          content: [{ type: "text", text: "pass" }],
          time: { created: 44_000, completed: 45_000 },
        },
      ],
    }

    const result = resolveLiveBotStates({
      bots,
      sessionID: "ses_main",
      sessions,
      getStatus: (id) => (id === "ses_child_vera" ? "idle" : "running"),
      getMessages: (id) => messages[id] ?? [],
      now,
    })

    expect(result.states).toEqual({
      bot_chief: "thinking",
      bot_dev: "working",
      bot_vera: "done",
    })
    expect(result.nextExpiryMs).toBe(5_000)

    const expired = resolveLiveBotStates({
      bots,
      sessionID: "ses_main",
      sessions,
      getStatus: () => "idle",
      getMessages: () => [],
      now: now + 20_000,
    })

    expect(expired.states).toEqual({})
    expect(expired.nextExpiryMs).toBeUndefined()
  })

  test("Telegram-style bot call lifecycle activates and tears down cleanly", () => {
    const bot = sampleBot({ id: "bot_chief", handle: "chief", name: "Chief" })
    expect(isBotVoiceCallActive()).toBe(false)
    startBotVoiceCall({
      bot,
      groupBots: [bot],
      agentName: "Chief",
      // SAFETY: lifecycle test only inspects client call state transitions and never invokes SDK network methods.
      sdk: {} as ServerSDK,
      onSendPrompt: async () => undefined,
    })
    expect(isBotVoiceCallActive()).toBe(true)
    endBotVoiceCall()
    expect(isBotVoiceCallActive()).toBe(false)
  })

  test("sendBotSessionVoiceTurn syncs thread, surfaces assistant errors immediately, and emits replies", async () => {
    const bot = sampleBot({ id: "bot_chief", handle: "chief", name: "Chief" })
    let synced = 0
    const messages: Array<Record<string, unknown>> = []
    let status: "idle" | "running" = "idle"
    const errors: string[] = []
    const replies: string[] = []

    // SAFETY: minimal session data stub testing sync-before-prompt and assistant error handling in isolation.
    const data = {
      session: {
        sync: async () => {
          synced += 1
        },
        get: () => undefined,
        status: () => status,
        message: {
          list: () => messages,
        },
        prompt: async () => {
          status = "running"
          queueMicrotask(() => {
            messages.push({
              id: "msg_err",
              type: "assistant",
              agent: "bot_chief",
              content: [],
              error: { name: "ProviderError", data: { message: "Model quota exhausted" } },
              time: { created: 1, completed: 2 },
            })
            status = "idle"
          })
        },
      },
    } as unknown as BotVoiceData

    // SAFETY: minimal SDK stub supplying only `api.session.switchAgent` required by `sendBotSessionVoiceTurn`.
    const sdk = {
      api: {
        session: {
          switchAgent: async () => undefined,
        },
      },
    } as unknown as ServerSDK

    startBotVoiceCall({
      bot,
      groupBots: [bot],
      agentName: "Chief",
      sdk,
      onSendPrompt: async () => undefined,
    })

    try {
      await sendBotSessionVoiceTurn({
        sdk,
        data,
        sessionID: "ses_test_err",
        transcript: "Привет",
        bot,
        onError: (msg) => errors.push(msg),
        onReply: (r) => {
          if (r.text) replies.push(r.text)
        },
      })
      expect(synced).toBe(1)
      expect(errors).toEqual(["Model quota exhausted"])
      expect(replies).toEqual([])
    } finally {
      endBotVoiceCall()
    }
  })

  test("limit recovery detects quota/429 errors, Antigravity providers, and filters deprecated Gemini fallbacks", () => {
    expect(isRecoveryLimitError({ type: "provider.rate-limit", message: "Too many requests" })).toBe(true)
    expect(isRecoveryLimitError({ type: "unknown", status: 429, message: "RESOURCE_EXHAUSTED" })).toBe(true)
    expect(isRecoveryLimitError({ type: "provider.go-limit", message: "Go limit" })).toBe(false)
    expect(isAntigravityOrGoogleProvider("gemini-cli")).toBe(true)
    expect(isAntigravityOrGoogleProvider("openai")).toBe(false)
    expect(isDeprecatedGeminiFallback("gemini-3.8-flash")).toBe(true)
    expect(isDeprecatedGeminiFallback("gemini-4-hydrogen")).toBe(false)

    // SAFETY: minimal stub implementing only `.list()` required by `pickFallbackModel`.
    const selection = {
      list: () => [
        { id: "gpt-5", name: "GPT-5", provider: { id: "openai", name: "OpenAI" } },
        { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", provider: { id: "opencode", name: "OpenCode" }, cost: { input: 0 } },
        { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", provider: { id: "opencode", name: "OpenCode" }, cost: { input: 0 } },
      ],
    } as Parameters<typeof pickFallbackModel>[0]

    const fallback = pickFallbackModel(selection, "openai", "gpt-5")
    expect(fallback?.id).toBe("gemini-4-hydrogen")
  })

  test("resolvedChatContainerWidth stretches chat automatically when bots panel floats", () => {
    expect(resolvedChatContainerWidth(DEFAULT_PANEL_LAYOUT)).toBeUndefined()
    expect(resolvedChatContainerWidth({ ...DEFAULT_PANEL_LAYOUT, botsSide: "floating" })).toBe("100%")
    expect(resolvedChatContainerWidth({ ...DEFAULT_PANEL_LAYOUT, chatWidthMode: "full" })).toBe("100%")
    expect(
      resolvedChatContainerWidth({
        ...DEFAULT_PANEL_LAYOUT,
        botsSide: "floating",
        chatWidthMode: "custom",
        chatWidth: 960,
      }),
    ).toBe("960px")
  })

  test("extractCompletedSentences incrementally extracts speakable chunks without breaking decimals, lists, or fences", () => {
    const partial = "Checked version v2.5 in the repository now.\n1. config file pending"
    const res1 = extractCompletedSentences(partial)
    expect(res1.sentences).toEqual(["Checked version v2.5 in the repository now."])
    expect(partial.slice(res1.consumedChars)).toBe("\n1. config file pending")

    const fenced = "First complete sentence is ready.\n```ts\nconst x = 1. Do not split here.\n```\nTrailing partial"
    const res2 = extractCompletedSentences(fenced)
    expect(res2.sentences).toEqual(["First complete sentence is ready."])
    expect(fenced.slice(res2.consumedChars)).toContain("Trailing partial")
  })

  test("sendBotSessionVoiceTurn streams completed sentence chunks before message completion", async () => {
    const bot = sampleBot({ id: "bot_chief", handle: "chief", name: "Chief" })
    const messages: Array<Record<string, unknown>> = []
    let status: "idle" | "running" = "idle"
    const chunks: Array<{ text: string; isFinal: boolean }> = []
    const replies: string[] = []

    // SAFETY: minimal session data stub testing incremental voice chunk emission before message completion.
    const data = {
      session: {
        sync: async () => undefined,
        get: () => undefined,
        status: () => status,
        message: { list: () => messages },
        prompt: async () => {
          status = "running"
          const assistantMsg: Record<string, unknown> = {
            id: "msg_stream",
            type: "assistant",
            agent: "bot_chief",
            content: [{ type: "text", text: "Scanning workspace files carefully now. Found three modules" }],
            time: { created: 10 },
          }
          messages.push(assistantMsg)
          setTimeout(() => {
            assistantMsg.content = [
              {
                type: "text",
                text: "Scanning workspace files carefully now. Found three modules ready to ship cleanly.",
              },
            ]
            assistantMsg.time = { created: 10, completed: 240 }
            status = "idle"
          }, 240)
        },
      },
    } as unknown as BotVoiceData

    // SAFETY: minimal SDK stub supplying only `api.session.switchAgent` required by `sendBotSessionVoiceTurn`.
    const sdk = {
      api: { session: { switchAgent: async () => undefined } },
    } as unknown as ServerSDK

    startBotVoiceCall({
      bot,
      groupBots: [bot],
      agentName: "Chief",
      sdk,
      onSendPrompt: async () => undefined,
    })

    try {
      await sendBotSessionVoiceTurn({
        sdk,
        data,
        sessionID: "ses_stream_1",
        transcript: "Status check",
        bot,
        onChunk: (chunk) => chunks.push({ text: chunk.text, isFinal: chunk.isFinal }),
        onReply: (reply) => {
          if (reply.text) replies.push(reply.text)
        },
      })

      expect(chunks.length).toBe(2)
      expect(chunks[0]).toEqual({ text: "Scanning workspace files carefully now.", isFinal: false })
      expect(chunks[1]).toEqual({ text: "Found three modules ready to ship cleanly.", isFinal: true })
      expect(replies).toEqual(["Scanning workspace files carefully now. Found three modules ready to ship cleanly."])
    } finally {
      endBotVoiceCall()
    }
  })
})
