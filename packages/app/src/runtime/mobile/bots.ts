import type {
  AgentInfo,
  BotAvatarMood,
  BotAvatarShape,
  BotGroupMode,
  BotGroupState,
  BotInfo,
  BotMode,
  BotPermissionPreset,
  BotPreset,
  BotReactionEntry,
  BotVoiceConfig,
  BotVoiceEngine,
  ExperimentalBotCreateInput,
  ExperimentalBotTtsOutput,
  ExperimentalBotTtsVoicesOutput,
  ExperimentalBotUpdateInput,
  ModelRef,
} from "@opencode/client/promise"
import {
  bytesToBase64,
  isJsonObject,
  mobileNativeHttpFetch,
  parseJsonObject,
  readJsonNumber,
  readJsonString,
  type JsonObject,
} from "./bridge"

export const MOBILE_DEFAULT_TEAM_PRESET_IDS = ["chief", "scout", "coder", "checker", "writer"] as const

export const MOBILE_BOT_PRESETS: readonly BotPreset[] = [
  {
    id: "chief",
    category: "work",
    name: "Chief",
    handle: "chief",
    role: "Chief of Staff",
    description:
      "Coordinates your team of specialist bots, splits complex goals into parallel tasks, and synthesizes their answers.",
    instructions: [
      "You are the Chief of Staff leading a team of specialist AI bots.",
      "Delegate cleanly to @scout, @dev, @vera, and @quill when tasks span research, coding, verification, or writing.",
      "Keep replies concrete, actionable, and concise.",
    ].join("\n"),
    color: "#7c3aed",
    avatar: "crown",
    mood: "cool",
    chiefOfStaff: true,
    permissionMode: "full",
    tryAsking: [
      "Break this feature down across @scout, @dev, and @vera",
      "Audit the project architecture and propose concrete fixes",
    ],
  },
  {
    id: "assistant",
    category: "everyday",
    name: "Assistant",
    handle: "assistant",
    role: "General assistant",
    description: "Plain-spoken assistant that answers questions, drafts text, and handles everyday tasks quickly.",
    instructions: "You are a capable, concise assistant. Lead with the answer and verify before claiming.",
    color: "#22c55e",
    avatar: "chat",
    mood: "happy",
    chiefOfStaff: false,
    permissionMode: "auto",
    tryAsking: ["Plan my week around these deliverables", "Draft a crisp status update"],
  },
  {
    id: "scout",
    category: "everyday",
    name: "Scout",
    handle: "scout",
    role: "Researcher",
    description: "Digs through files, codebase, and web docs, returning a crisp, sourced brief.",
    instructions: "You are Scout, a research specialist. Read files directly and cite verified paths/findings first.",
    color: "#8b5cf6",
    avatar: "fox",
    mood: "curious",
    chiefOfStaff: false,
    permissionMode: "auto",
    tryAsking: ["Trace how authentication flows across the repo", "Compare two libraries cleanly"],
  },
  {
    id: "coder",
    category: "work",
    name: "Dev",
    handle: "dev",
    role: "Coding partner",
    description: "Works inside a repository: reads before editing, writes tight diffs, and reports real output.",
    instructions:
      "You are Dev, a careful software engineer. Read files before editing, keep diffs minimal, and verify every edit.",
    color: "#06b6d4",
    avatar: "controller",
    mood: "hyped",
    chiefOfStaff: false,
    permissionMode: "full",
    tryAsking: ["Fix the root cause of this bug", "Implement this endpoint end-to-end"],
  },
  {
    id: "checker",
    category: "writing",
    name: "Vera",
    handle: "vera",
    role: "Checker & QA",
    description: "Audits finished code or text against requirements for regressions, bugs, and edge cases.",
    instructions:
      "You are Vera, an independent reviewer and QA specialist. Verify line-by-line against requirements and list concrete issues.",
    color: "#14b8a6",
    avatar: "owl",
    mood: "curious",
    chiefOfStaff: false,
    permissionMode: "supervised",
    tryAsking: ["Check this diff for edge cases", "Verify these requirements line-by-line"],
  },
  {
    id: "writer",
    category: "writing",
    name: "Quill",
    handle: "quill",
    role: "Writer",
    description: "Drafts and tightens docs, release notes, posts, and messages in clear natural prose.",
    instructions: "You are Quill, a writing specialist. Cut filler, use concrete nouns, and preserve terminology.",
    color: "#ec4899",
    avatar: "cat",
    mood: "happy",
    chiefOfStaff: false,
    permissionMode: "edits",
    tryAsking: ["Turn these notes into clean release bullets", "Tighten this message"],
  },
  {
    id: "analyst",
    category: "work",
    name: "Sigma",
    handle: "sigma",
    role: "Data analyst",
    description: "Analyzes logs, CSVs, metrics, and benchmarks with verifiable numbers and clean tables.",
    instructions: "You are Sigma, a quantitative analyst. Lead with the key metric and explain exact computation.",
    color: "#10b981",
    avatar: "antenna",
    mood: "neutral",
    chiefOfStaff: false,
    permissionMode: "auto",
    tryAsking: ["Summarize latency metrics from this log", "Compare benchmark runs"],
  },
  {
    id: "ops",
    category: "work",
    name: "Ops",
    handle: "ops",
    role: "Operations & tasks",
    description: "Turns sprawling backlogs into ordered action plans, checklists, and clear follow-ups.",
    instructions: "You are Ops, an operations coordinator. Turn goals into ordered steps with clear blockers.",
    color: "#eab308",
    avatar: "rocket",
    mood: "hyped",
    chiefOfStaff: false,
    permissionMode: "edits",
    tryAsking: ["Turn these asks into a prioritized milestone list", "Draft a release checklist"],
  },
  {
    id: "study",
    category: "personal",
    name: "Sage",
    handle: "sage",
    role: "Study buddy",
    description: "Breaks down complex topics step by step with concrete examples and quick comprehension checks.",
    instructions: "You are Sage, a technical tutor. Explain with a concrete example first, then the core principle.",
    color: "#a855f7",
    avatar: "lightbulb",
    mood: "happy",
    chiefOfStaff: false,
    permissionMode: "supervised",
    tryAsking: ["Explain Effect layers with a minimal example", "Quiz me on TypeScript generics"],
  },
]

export function normalizeMobileBotHandle(raw: string, fallback = "bot"): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return cleaned || fallback
}

export function sanitizeMobileVoiceConfig(
  incoming: BotVoiceConfig | undefined,
  existing?: BotVoiceConfig,
): BotVoiceConfig | undefined {
  if (!incoming) return undefined
  const apiKey = incoming.apiKey?.trim() ? incoming.apiKey.trim() : existing?.apiKey
  return {
    engine: incoming.engine,
    ...(incoming.voice?.trim() ? { voice: incoming.voice.trim() } : {}),
    ...(incoming.model?.trim() ? { model: incoming.model.trim() } : {}),
    ...(typeof incoming.rate === "number" && Number.isFinite(incoming.rate) ? { rate: incoming.rate } : {}),
    ...(incoming.autoSpeak !== undefined ? { autoSpeak: incoming.autoSpeak } : {}),
    ...(incoming.endpoint?.trim() ? { endpoint: incoming.endpoint.trim() } : {}),
    ...(apiKey ? { apiKey } : {}),
  }
}

export function redactMobileBot(bot: BotInfo): BotInfo {
  if (!bot.voice) return bot
  const hasKey = Boolean(bot.voice.apiKey?.trim())
  return {
    ...bot,
    voice: {
      engine: bot.voice.engine,
      ...(bot.voice.voice ? { voice: bot.voice.voice } : {}),
      ...(bot.voice.model ? { model: bot.voice.model } : {}),
      ...(bot.voice.rate !== undefined ? { rate: bot.voice.rate } : {}),
      ...(bot.voice.autoSpeak !== undefined ? { autoSpeak: bot.voice.autoSpeak } : {}),
      ...(bot.voice.endpoint ? { endpoint: bot.voice.endpoint } : {}),
      ...(hasKey ? { apiKeyConfigured: true } : {}),
    },
  }
}

export function createMobileBotFromPreset(preset: BotPreset, existing?: BotInfo): BotInfo {
  const now = Date.now()
  return {
    id: existing?.id ?? `bot_${normalizeMobileBotHandle(preset.handle, preset.id)}`,
    name: preset.name,
    handle: preset.handle,
    role: preset.role,
    description: preset.description,
    instructions: preset.instructions,
    color: preset.color,
    avatar: preset.avatar,
    mood: preset.mood,
    permissionMode: preset.permissionMode,
    mode: existing?.mode ?? "all",
    chiefOfStaff: preset.chiefOfStaff,
    presetID: preset.id,
    ...(existing?.model ? { model: existing.model } : {}),
    ...(existing?.voice ? { voice: existing.voice } : { voice: { engine: "system", autoSpeak: false } }),
    ...(existing?.memory ? { memory: existing.memory } : {}),
    ...(existing?.steps ? { steps: existing.steps } : {}),
    time: { created: existing?.time.created ?? now, updated: now },
  }
}

export function findMobileBot(bots: readonly BotInfo[], ref: string | undefined): BotInfo | undefined {
  const key = (ref ?? "").trim().replace(/^@+/, "").toLowerCase()
  if (!key) return undefined
  return bots.find(
    (bot) => bot.id.toLowerCase() === key || bot.handle.toLowerCase() === key || bot.name.toLowerCase() === key,
  )
}

export function mobileBotToAgentInfo(bot: BotInfo): AgentInfo {
  return {
    id: bot.id,
    name: bot.name,
    description: `${bot.role} (@${bot.handle})${bot.description ? ` — ${bot.description}` : ""}`,
    mode: bot.mode,
    hidden: false,
    color: bot.color,
    system: bot.instructions || undefined,
    request: { settings: {}, headers: {}, body: {} },
    permissions: [],
    ...(bot.model ? { model: bot.model } : {}),
    ...(bot.steps ? { steps: bot.steps } : {}),
  }
}

export function createMobileBot(input: ExperimentalBotCreateInput, existingBots: readonly BotInfo[]): BotInfo {
  const now = Date.now()
  const baseHandle = normalizeMobileBotHandle(input.handle || input.name)
  const usedHandles = new Set(existingBots.map((b) => b.handle.toLowerCase()))
  let handle = baseHandle
  let suffix = 2
  while (usedHandles.has(handle)) {
    handle = `${baseHandle}-${suffix}`
    suffix += 1
  }
  const desiredId = input.id?.trim() ? input.id.trim() : `bot_${handle}`
  const finalId = existingBots.some((b) => b.id === desiredId) ? `${desiredId}_${now.toString(36)}` : desiredId
  const voice = sanitizeMobileVoiceConfig(input.voice as BotVoiceConfig | undefined)
  return {
    id: finalId,
    name: input.name.trim(),
    handle,
    role: input.role?.trim() || "Specialist assistant",
    description: input.description?.trim() || "",
    instructions: input.instructions?.trim() || "",
    ...(input.model ? { model: input.model as ModelRef } : {}),
    color: input.color?.trim() || "#6366f1",
    avatar: input.avatar ?? "chat",
    mood: input.mood ?? "neutral",
    ...(voice ? { voice } : { voice: { engine: "system", autoSpeak: false } }),
    permissionMode: input.permissionMode ?? "auto",
    mode: input.mode ?? "all",
    chiefOfStaff: input.chiefOfStaff === true,
    ...(input.memory?.trim() ? { memory: input.memory.trim() } : {}),
    ...(input.presetID?.trim() ? { presetID: input.presetID.trim() } : {}),
    ...(typeof input.steps === "number" && input.steps > 0 ? { steps: input.steps } : {}),
    time: { created: now, updated: now },
  }
}

export function applyMobileBotUpdate(
  existing: BotInfo,
  patch: Omit<ExperimentalBotUpdateInput, "botID">,
  otherBots: readonly BotInfo[],
): BotInfo {
  const nextHandle =
    patch.handle !== undefined
      ? normalizeMobileBotHandle(patch.handle, existing.handle)
      : existing.handle
  const handleTaken = nextHandle !== existing.handle && otherBots.some((b) => b.handle.toLowerCase() === nextHandle)
  const finalHandle = handleTaken ? existing.handle : nextHandle
  const nextModel = patch.clearModel ? undefined : (patch.model as ModelRef | undefined) ?? existing.model
  const nextVoice = patch.clearVoice
    ? undefined
    : patch.voice !== undefined
      ? sanitizeMobileVoiceConfig(patch.voice as BotVoiceConfig, existing.voice)
      : existing.voice
  const nextMemory = patch.memory !== undefined ? patch.memory.trim() || undefined : existing.memory
  return {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    handle: finalHandle,
    role: patch.role !== undefined ? patch.role.trim() : existing.role,
    description: patch.description !== undefined ? patch.description.trim() : existing.description,
    instructions: patch.instructions !== undefined ? patch.instructions.trim() : existing.instructions,
    ...(nextModel ? { model: nextModel } : {}),
    color: patch.color !== undefined ? patch.color.trim() || existing.color : existing.color,
    avatar: patch.avatar ?? existing.avatar,
    mood: patch.mood ?? existing.mood,
    ...(nextVoice ? { voice: nextVoice } : {}),
    permissionMode: patch.permissionMode ?? existing.permissionMode,
    mode: patch.mode ?? existing.mode,
    chiefOfStaff: patch.chiefOfStaff !== undefined ? patch.chiefOfStaff : existing.chiefOfStaff,
    ...(nextMemory ? { memory: nextMemory } : {}),
    ...(patch.steps !== undefined ? (patch.steps > 0 ? { steps: patch.steps } : {}) : existing.steps ? { steps: existing.steps } : {}),
    time: { created: existing.time.created, updated: Date.now() },
  }
}

export function buildMobileBotPromptSuffix(bot: BotInfo, teamMemory: string): string {
  const sections = [
    `[Active Bot Identity]\nName: ${bot.name} (@${bot.handle})\nRole: ${bot.role}`,
    bot.instructions.trim() ? `[Bot Instructions]\n${bot.instructions.trim()}` : "",
    bot.memory?.trim() ? `[Bot Personal Memory]\n${bot.memory.trim()}` : "",
    teamMemory.trim() ? `[Shared Team Memory]\n${teamMemory.trim()}` : "",
  ].filter(Boolean)
  return sections.join("\n\n")
}

export function readMobileBotGroup(metadata: unknown): BotGroupState {
  if (!isJsonObject(metadata) || !isJsonObject(metadata.botGroup)) {
    return { members: [], paused: [] }
  }
  const raw = metadata.botGroup
  const mode =
    raw.mode === "mentions" || raw.mode === "round-robin" || raw.mode === "chief" ? raw.mode : undefined
  const members = Array.isArray(raw.members)
    ? raw.members.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : []
  const paused = Array.isArray(raw.paused)
    ? raw.paused.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : []
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : undefined
  return {
    ...(name ? { name } : {}),
    ...(mode ? { mode } : {}),
    members,
    paused,
  }
}

export function readMobileMessageReactions(metadata: unknown): Record<string, BotReactionEntry[]> {
  if (!isJsonObject(metadata) || !isJsonObject(metadata.reactions)) return {}
  const out: Record<string, BotReactionEntry[]> = {}
  for (const [messageID, entries] of Object.entries(metadata.reactions)) {
    if (!Array.isArray(entries)) continue
    const clean = entries
      .filter((entry): entry is JsonObject => isJsonObject(entry))
      .flatMap((entry): readonly BotReactionEntry[] => {
        const emoji = entry.emoji
        if (emoji !== "👍" && emoji !== "👎" && emoji !== "❤️" && emoji !== "😂" && emoji !== "🎉" && emoji !== "👀") {
          return []
        }
        return [
          {
            emoji,
            author: readJsonString(entry, "author") ?? "operator",
            time: readJsonNumber(entry, "time") ?? Date.now(),
          },
        ]
      })
    if (clean.length > 0) out[messageID] = clean
  }
  return out
}

export function resolveMobileGroupTargets(input: {
  readonly bots: readonly BotInfo[]
  readonly text: string
  readonly members: readonly string[]
  readonly paused: readonly string[]
  readonly mode?: BotGroupMode
  readonly explicitBots?: readonly string[]
}): readonly BotInfo[] {
  const pausedSet = new Set(input.paused.map((item) => item.toLowerCase()))
  const activeMembers = (
    input.members.length > 0
      ? input.members.map((id) => findMobileBot(input.bots, id)).filter((item): item is BotInfo => item !== undefined)
      : input.bots
  ).filter((bot) => !pausedSet.has(bot.id.toLowerCase()) && !pausedSet.has(bot.handle.toLowerCase()))

  if (input.explicitBots && input.explicitBots.length > 0) {
    const picked = input.explicitBots
      .map((ref) => findMobileBot(activeMembers, ref) ?? findMobileBot(input.bots, ref))
      .filter((item): item is BotInfo => item !== undefined)
    if (picked.length > 0) return picked
  }

  const mentions = Array.from(input.text.matchAll(/@([a-z0-9_-]+)/gi)).map((m) => m[1]!.toLowerCase())
  if (mentions.length > 0) {
    const tagged = activeMembers.filter((bot) => mentions.includes(bot.handle.toLowerCase()))
    if (tagged.length > 0) return tagged
  }

  if (input.mode === "round-robin") return activeMembers

  const chief = activeMembers.find((bot) => bot.chiefOfStaff)
  if (chief) return [chief]
  return activeMembers.length > 0 ? [activeMembers[0]!] : []
}

function speakableMobileText(raw: string): string {
  let text = raw.replace(/\r\n?/g, "\n")
  text = text.replace(/```[^\n]*\n[\s\S]*?```/g, " Code block omitted. ")
  text = text.replace(/`([^`]+)`/g, (_m, code: string) => (code.length > 48 ? "code snippet" : code))
  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
  text = text.replace(/https?:\/\/\S+/g, "")
  text = text.replace(/[*_~#>]/g, " ")
  text = text.replace(/\p{Extended_Pictographic}/gu, " ")
  return text.replace(/\s+/g, " ").trim().slice(0, 3_600)
}

function findTeamVoiceApiKey(bots: readonly BotInfo[], engine: BotVoiceEngine): string | undefined {
  return bots.find((bot) => bot.voice?.engine === engine && bot.voice.apiKey?.trim())?.voice?.apiKey?.trim()
}

export async function synthesizeMobileBotVoice(input: {
  readonly text: string
  readonly bot?: BotInfo
  readonly allBots: readonly BotInfo[]
  readonly voiceConfig?: BotVoiceConfig
  readonly openaiFallbackKey?: string
}): Promise<ExperimentalBotTtsOutput> {
  const clean = speakableMobileText(input.text)
  const cfg = input.voiceConfig ?? input.bot?.voice ?? { engine: "system" as const }
  if (!clean) {
    return { mimeType: "text/plain", audioBase64: "", speakable: "" }
  }

  if (cfg.engine === "system") {
    return { mimeType: "text/plain", audioBase64: "", speakable: clean }
  }

  const endpoint = cfg.endpoint?.trim().replace(/\/+$/, "")

  if (cfg.engine === "local") {
    if (!endpoint) {
      // No local Piper binary inside iOS sandbox; delegate cleanly to iOS native speechSynthesis.
      return { mimeType: "text/plain", audioBase64: "", speakable: clean }
    }
    const base = endpoint.endsWith("/v1") ? endpoint : `${endpoint}/v1`
    const res = await mobileNativeHttpFetch(`${base}/audio/speech`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(cfg.apiKey?.trim() ? { Authorization: `Bearer ${cfg.apiKey.trim()}` } : {}),
      },
      body: JSON.stringify({
        model: cfg.model?.trim() || "kokoro",
        voice: cfg.voice?.trim() || "af_heart",
        input: clean,
        response_format: "mp3",
        speed: cfg.rate && cfg.rate > 0 ? Math.max(0.5, Math.min(2, cfg.rate)) : 1,
      }),
    })
    if (!res.ok) throw new Error(`Local TTS HTTP ${res.status}: ${await res.text().catch(() => "")}`)
    const buf = new Uint8Array(await res.arrayBuffer())
    return { mimeType: "audio/mpeg", audioBase64: bytesToBase64(buf), speakable: clean }
  }

  if (cfg.engine === "openai" || cfg.engine === "chatterbox") {
    const base = (endpoint || (cfg.engine === "chatterbox" ? "http://127.0.0.1:8004/v1" : "https://api.openai.com/v1"))
      .replace(/\/+$/, "")
    const key =
      cfg.apiKey?.trim() ||
      findTeamVoiceApiKey(input.allBots, cfg.engine) ||
      (cfg.engine === "openai" ? input.openaiFallbackKey : undefined)
    if (cfg.engine === "openai" && !key) {
      throw new Error("OpenAI TTS requires an API key (connect OpenAI provider or set key on bot).")
    }
    const res = await mobileNativeHttpFetch(`${base}/audio/speech`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({
        model: cfg.model?.trim() || (cfg.engine === "chatterbox" ? "chatterbox" : "gpt-4o-mini-tts"),
        voice: cfg.voice?.trim() || "alloy",
        input: clean,
        response_format: "mp3",
        speed: cfg.rate && cfg.rate > 0 ? Math.max(0.5, Math.min(2, cfg.rate)) : 1,
      }),
    })
    if (!res.ok) throw new Error(`TTS HTTP ${res.status}: ${await res.text().catch(() => "")}`)
    const buf = new Uint8Array(await res.arrayBuffer())
    return { mimeType: "audio/mpeg", audioBase64: bytesToBase64(buf), speakable: clean }
  }

  if (cfg.engine === "elevenlabs") {
    const key = cfg.apiKey?.trim() || findTeamVoiceApiKey(input.allBots, "elevenlabs")
    if (!key) throw new Error("ElevenLabs TTS requires an API key on the bot voice profile.")
    const voiceID = cfg.voice?.trim() || "21m00Tcm4TlvDq8ikWAM"
    const base = (endpoint || "https://api.elevenlabs.io").replace(/\/+$/, "")
    const res = await mobileNativeHttpFetch(`${base}/v1/text-to-speech/${encodeURIComponent(voiceID)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "xi-api-key": key,
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text: clean,
        model_id: cfg.model?.trim() || "eleven_multilingual_v2",
        voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true },
      }),
    })
    if (!res.ok) throw new Error(`ElevenLabs HTTP ${res.status}: ${await res.text().catch(() => "")}`)
    const buf = new Uint8Array(await res.arrayBuffer())
    return { mimeType: "audio/mpeg", audioBase64: bytesToBase64(buf), speakable: clean }
  }

  if (cfg.engine === "fish") {
    const key = cfg.apiKey?.trim() || findTeamVoiceApiKey(input.allBots, "fish")
    if (!key) throw new Error("Fish Audio TTS requires an API key on the bot voice profile.")
    const base = (endpoint || "https://api.fish.audio").replace(/\/+$/, "")
    const res = await mobileNativeHttpFetch(`${base}/v1/tts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        text: clean,
        ...(cfg.voice?.trim() ? { reference_id: cfg.voice.trim() } : {}),
        format: "mp3",
      }),
    })
    if (!res.ok) throw new Error(`Fish Audio HTTP ${res.status}: ${await res.text().catch(() => "")}`)
    const buf = new Uint8Array(await res.arrayBuffer())
    return { mimeType: "audio/mpeg", audioBase64: bytesToBase64(buf), speakable: clean }
  }

  if (cfg.engine === "grok") {
    const key = cfg.apiKey?.trim() || findTeamVoiceApiKey(input.allBots, "grok")
    if (!key) throw new Error("Grok Voice requires an xAI API key on the bot voice profile.")
    const base = (endpoint || "https://api.x.ai/v1").replace(/\/+$/, "")
    const res = await mobileNativeHttpFetch(`${base}/audio/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: cfg.model?.trim() || "grok-2-tts",
        voice: cfg.voice?.trim() || "eve",
        input: clean,
        response_format: "mp3",
      }),
    })
    if (!res.ok) throw new Error(`Grok TTS HTTP ${res.status}: ${await res.text().catch(() => "")}`)
    const buf = new Uint8Array(await res.arrayBuffer())
    return { mimeType: "audio/mpeg", audioBase64: bytesToBase64(buf), speakable: clean }
  }

  return { mimeType: "text/plain", audioBase64: "", speakable: clean }
}

export async function listMobileVoices(input: {
  readonly engine: BotVoiceEngine
  readonly endpoint?: string
  readonly apiKey?: string
  readonly allBots: readonly BotInfo[]
}): Promise<ExperimentalBotTtsVoicesOutput> {
  if (input.engine === "elevenlabs") {
    const key = input.apiKey?.trim() || findTeamVoiceApiKey(input.allBots, "elevenlabs")
    if (!key) throw new Error("Enter your ElevenLabs API key first to load your voices.")
    const base = (input.endpoint?.trim() || "https://api.elevenlabs.io").replace(/\/+$/, "")
    const res = await mobileNativeHttpFetch(`${base}/v1/voices`, {
      method: "GET",
      headers: { "xi-api-key": key },
    })
    if (!res.ok) throw new Error(`ElevenLabs HTTP ${res.status}`)
    const parsed = parseJsonObject(await res.text().catch(() => ""))
    const rows = parsed && Array.isArray(parsed.voices) ? parsed.voices : []
    const voices = rows
      .filter((row): row is JsonObject => isJsonObject(row))
      .map((row) => {
        const hint = readJsonString(row, "category")
        return {
          id: readJsonString(row, "voice_id") ?? "",
          name: readJsonString(row, "name") ?? "",
          ...(hint ? { hint } : {}),
        }
      })
      .filter((item) => item.id && item.name)
    return {
      voices,
      detectedEndpoint: base,
      models: ["eleven_multilingual_v2", "eleven_flash_v2_5", "eleven_turbo_v2_5"],
    }
  }

  if (input.engine === "openai") {
    return {
      voices: [
        { id: "alloy", name: "Alloy" },
        { id: "ash", name: "Ash" },
        { id: "coral", name: "Coral" },
        { id: "echo", name: "Echo" },
        { id: "nova", name: "Nova" },
        { id: "onyx", name: "Onyx" },
        { id: "sage", name: "Sage" },
        { id: "shimmer", name: "Shimmer" },
      ],
      models: ["gpt-4o-mini-tts", "tts-1-hd", "tts-1"],
    }
  }

  if (input.engine === "grok") {
    return {
      voices: [
        { id: "eve", name: "Eve" },
        { id: "ara", name: "Ara" },
        { id: "rex", name: "Rex" },
        { id: "sal", name: "Sal" },
        { id: "leo", name: "Leo" },
      ],
      models: ["grok-2-tts"],
    }
  }

  if (input.engine === "local") {
    return {
      voices: [
        { id: "af_heart", name: "Kokoro AF Heart", hint: "Custom endpoint" },
        { id: "auto", name: "iOS Native Voice (Fallback)", hint: "On-device" },
      ],
      ...(input.endpoint?.trim() ? { detectedEndpoint: input.endpoint.trim() } : {}),
      models: ["kokoro", "piper"],
    }
  }

  return {
    voices: [{ id: "auto", name: "iOS Native Voice (Siri / System)" }],
    models: ["system"],
  }
}

export function exportMobileBotsYaml(input: {
  readonly teamMemory: string
  readonly bots: readonly BotInfo[]
}): string {
  const payload = {
    version: 1,
    teamMemory: input.teamMemory,
    bots: input.bots.map((bot) => ({
      ...redactMobileBot(bot),
    })),
  }
  return JSON.stringify(payload, null, 2)
}

export function parseMobileBotsImport(
  rawText: string,
  now = Date.now(),
): { readonly teamMemory?: string; readonly bots: readonly BotInfo[] } {
  const trimmed = rawText.trim()
  if (!trimmed) return { bots: [] }
  const parsed = parseJsonObject(trimmed)
  if (parsed) {
    const rawBots = Array.isArray(parsed.bots) ? parsed.bots : []
    const bots = rawBots
      .filter((row): row is JsonObject => isJsonObject(row))
      .map((row): BotInfo => {
        const name = readJsonString(row, "name")?.trim() || "Bot"
        const handle = normalizeMobileBotHandle(readJsonString(row, "handle") ?? name)
        return {
          id: readJsonString(row, "id")?.trim() || `bot_${handle}`,
          name,
          handle,
          role: readJsonString(row, "role")?.trim() || "Assistant",
          description: readJsonString(row, "description")?.trim() || "",
          instructions: readJsonString(row, "instructions")?.trim() || "",
          color: readJsonString(row, "color")?.trim() || "#6366f1",
          avatar: (readJsonString(row, "avatar") as BotAvatarShape | undefined) ?? "chat",
          mood: (readJsonString(row, "mood") as BotAvatarMood | undefined) ?? "neutral",
          permissionMode: (readJsonString(row, "permissionMode") as BotPermissionPreset | undefined) ?? "auto",
          mode: (readJsonString(row, "mode") as BotMode | undefined) ?? "all",
          chiefOfStaff: row.chiefOfStaff === true,
          time: { created: now, updated: now },
        }
      })
    return {
      ...(typeof parsed.teamMemory === "string" ? { teamMemory: parsed.teamMemory } : {}),
      bots,
    }
  }
  return { bots: [] }
}
