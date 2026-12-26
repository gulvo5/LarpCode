import type {
  BotGroupState,
  BotInfo,
  BotReactionEmoji,
  BotReactionEntry,
  SessionInfo,
  SessionMessageInfo,
} from "@opencode/client/promise"
import type { BotAvatarProfile } from "@opencode/session-ui/context"
import {
  BOT_AVATAR_MOODS,
  BOT_AVATAR_SHAPES,
  type BotAvatarMood,
  type BotAvatarShape,
  type BotAvatarState,
} from "@opencode/ui/bot-avatar"
import { createSignal } from "solid-js"

const VALID_AVATARS = new Set<string>(BOT_AVATAR_SHAPES)
const VALID_MOODS = new Set<string>(BOT_AVATAR_MOODS)

const [botsSignal, setBotsSignal] = createSignal<readonly BotInfo[]>([])
const subscribedServers = new WeakSet<object>()

export function cachedBots(): readonly BotInfo[] {
  return botsSignal()
}

export function setCachedBots(list: readonly BotInfo[]): void {
  setBotsSignal(list)
}

export async function refreshBots(sdk: {
  readonly api: { readonly experimental: { readonly bot: { readonly list: () => Promise<BotInfo[]> } } }
}): Promise<readonly BotInfo[]> {
  const list = await sdk.api.experimental.bot.list().catch(() => undefined)
  if (list) setBotsSignal(list)
  return botsSignal()
}

export function ensureBotStoreSubscribed(sdk: {
  readonly api: { readonly experimental: { readonly bot: { readonly list: () => Promise<BotInfo[]> } } }
  readonly event: { readonly on: (type: "bot.updated", handler: () => void) => () => void }
}): void {
  if (subscribedServers.has(sdk)) return
  subscribedServers.add(sdk)
  void refreshBots(sdk)
  sdk.event.on("bot.updated", () => {
    void refreshBots(sdk)
  })
}

export function resolveBotAvatarProfile(agentID: string): BotAvatarProfile | undefined {
  const clean = agentID.trim().toLowerCase()
  if (!clean) return undefined
  const bot = botsSignal().find((item) => item.id.toLowerCase() === clean || item.handle.toLowerCase() === clean)
  if (!bot) return undefined
  const shape = bot.avatar && VALID_AVATARS.has(bot.avatar) ? (bot.avatar as BotAvatarShape) : undefined
  const rawMood = "mood" in bot && typeof bot.mood === "string" ? bot.mood : undefined
  const mood = rawMood && VALID_MOODS.has(rawMood) ? (rawMood as BotAvatarMood) : undefined
  return {
    id: bot.id,
    name: bot.name,
    handle: bot.handle,
    role: bot.role,
    color: bot.color,
    avatar: shape,
    ...(mood ? { mood } : {}),
    chief: bot.chiefOfStaff,
  }
}

export function resolveBotInfo(agentID: string | undefined): BotInfo | undefined {
  if (!agentID) return undefined
  const clean = agentID.trim().toLowerCase()
  return botsSignal().find((item) => item.id.toLowerCase() === clean || item.handle.toLowerCase() === clean)
}

export function readSessionGroupState(session: SessionInfo | undefined): BotGroupState {
  const metadata = session?.metadata
  if (!metadata || typeof metadata !== "object") return { members: [], paused: [] }
  const raw = (metadata as Record<string, unknown>).botGroup
  if (!raw || typeof raw !== "object") return { members: [], paused: [] }
  const rec = raw as Record<string, unknown>
  const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : undefined
  const mode =
    rec.mode === "mentions" || rec.mode === "round-robin" || rec.mode === "chief" ? rec.mode : undefined
  return {
    ...(name ? { name } : {}),
    ...(mode ? { mode } : {}),
    members: Array.isArray(rec.members)
      ? rec.members.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [],
    paused: Array.isArray(rec.paused)
      ? rec.paused.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [],
  }
}

export function readMessageReactions(
  session: SessionInfo | undefined,
  messageID: string,
): readonly BotReactionEntry[] {
  const metadata = session?.metadata
  if (!metadata || typeof metadata !== "object") return []
  const raw = (metadata as Record<string, unknown>).reactions
  if (!raw || typeof raw !== "object") return []
  const entries = (raw as Record<string, unknown>)[messageID]
  if (!Array.isArray(entries)) return []
  return entries.filter(
    (entry): entry is BotReactionEntry =>
      !!entry &&
      typeof entry === "object" &&
      typeof (entry as { emoji?: unknown }).emoji === "string" &&
      typeof (entry as { author?: unknown }).author === "string" &&
      typeof (entry as { time?: unknown }).time === "number",
  )
}

export const ALL_REACTION_EMOJIS: readonly BotReactionEmoji[] = ["👍", "👎", "❤️", "😂", "🎉", "👀"]

const RECENT_DONE_MS = 10_000
const STATE_RANK: Readonly<Record<BotAvatarState, number>> = {
  idle: 0,
  done: 1,
  waiting: 2,
  blocked: 3,
  thinking: 4,
  working: 5,
}

export type LiveBotSessionSummary = {
  readonly id: string
  readonly parentID?: string
  readonly agent?: string
  readonly time: { readonly created: number; readonly updated: number; readonly idle?: number }
}

export type LiveBotMessageSummary =
  | {
      readonly type: "assistant"
      readonly agent?: string
      readonly content: readonly unknown[]
      readonly time: { readonly created: number; readonly completed?: number }
    }
  | {
      readonly type: Exclude<SessionMessageInfo["type"], "assistant">
    }

export function resolveLiveBotStates(input: {
  readonly bots: readonly BotInfo[]
  readonly sessionID?: string
  readonly sessions: readonly LiveBotSessionSummary[]
  readonly getStatus: (sessionID: string) => "idle" | "running"
  readonly getMessages: (sessionID: string) => readonly LiveBotMessageSummary[]
  readonly activeAgentID?: string
  readonly now?: number
}): { readonly states: Readonly<Record<string, BotAvatarState>>; readonly nextExpiryMs?: number } {
  if (input.bots.length === 0) return { states: {} }

  const byKey = new Map<string, BotInfo>()
  for (const bot of input.bots) {
    byKey.set(bot.id.toLowerCase(), bot)
    byKey.set(bot.handle.toLowerCase(), bot)
    byKey.set(bot.name.toLowerCase(), bot)
  }

  const findBot = (raw: string | undefined) => {
    if (!raw) return undefined
    const clean = raw.trim().replace(/^@+/, "").toLowerCase()
    return clean ? byKey.get(clean) : undefined
  }

  const sessionMap = new Map(input.sessions.map((item) => [item.id, item]))
  const targets = collectTargetSessionIDs(input.sessionID, input.sessions, input.getStatus)
  const states: Record<string, BotAvatarState> = {}
  const now = input.now ?? Date.now()
  let nextExpiryMs: number | undefined

  const assign = (botID: string, next: BotAvatarState) => {
    const prev = states[botID]
    if (!prev || STATE_RANK[next] > STATE_RANK[prev]) states[botID] = next
  }

  for (const sid of targets) {
    const info = sessionMap.get(sid)
    const status = input.getStatus(sid)
    const messages = input.getMessages(sid)
    const lastAssistant = messages.findLast((item) => item.type === "assistant")

    if (status === "running") {
      const streaming =
        lastAssistant && lastAssistant.type === "assistant" && lastAssistant.time.completed === undefined
          ? lastAssistant
          : undefined
      const bot = findBot(streaming?.agent ?? info?.agent ?? (sid === input.sessionID ? input.activeAgentID : undefined))
      if (!bot) continue
      const hasOutput = streaming !== undefined && streaming.content.length > 0
      assign(bot.id, hasOutput ? "working" : "thinking")
      continue
    }

    const completedAt =
      lastAssistant && lastAssistant.type === "assistant" ? lastAssistant.time.completed : undefined
    const finishedAt = completedAt ?? info?.time.idle ?? (sid !== input.sessionID ? info?.time.updated : undefined)
    if (!finishedAt) continue

    const age = now - finishedAt
    if (age < 0 || age > RECENT_DONE_MS) continue

    const bot = findBot(
      (lastAssistant?.type === "assistant" ? lastAssistant.agent : undefined) ?? info?.agent,
    )
    if (!bot) continue

    assign(bot.id, "done")
    const remaining = RECENT_DONE_MS - age
    if (nextExpiryMs === undefined || remaining < nextExpiryMs) nextExpiryMs = remaining
  }

  return { states, nextExpiryMs }
}

function collectTargetSessionIDs(
  sessionID: string | undefined,
  sessions: readonly LiveBotSessionSummary[],
  getStatus: (sessionID: string) => "idle" | "running",
): string[] {
  if (!sessionID) {
    return sessions.filter((item) => getStatus(item.id) === "running").map((item) => item.id)
  }

  const seen = new Set<string>([sessionID])
  let expanded = true
  while (expanded) {
    expanded = false
    for (const item of sessions) {
      if (item.parentID && seen.has(item.parentID) && !seen.has(item.id)) {
        seen.add(item.id)
        expanded = true
      }
    }
  }
  return [...seen]
}
