import type { CollabRoom, SessionMessageInfo } from "@opencode/client/promise"

export type CollabParticipantUsage = {
  readonly id: string
  readonly name: string
  readonly color: string
  readonly role: "host" | "guest"
  readonly online: boolean
  readonly typing: boolean
  readonly tokens: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly cost: number
  readonly prompts: number
}

export type CollabUsageSummary = {
  readonly totalTokens: number
  readonly totalCost: number
  readonly maxParticipantTokens: number
  readonly participants: readonly CollabParticipantUsage[]
}

type MutableRow = {
  id: string
  name: string
  color: string
  role: "host" | "guest"
  online: boolean
  typing: boolean
  tokens: number
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cost: number
  prompts: number
}

export function collabInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return Array.from(parts[0]!).slice(0, 2).join("").toUpperCase()
  return `${Array.from(parts[0]!)[0] ?? ""}${Array.from(parts[parts.length - 1]!)[0] ?? ""}`.toUpperCase()
}

export function formatCollabTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0"
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}k`
  return Math.round(value).toLocaleString("en-US")
}

function readMessageAuthor(metadata: unknown): {
  readonly id: string
  readonly name: string
  readonly color: string
  readonly role: "host" | "guest"
} | undefined {
  if (!metadata || typeof metadata !== "object") return undefined
  const raw = (metadata as Record<string, unknown>).author
  if (!raw || typeof raw !== "object") return undefined
  const rec = raw as Record<string, unknown>
  if (typeof rec.name !== "string" || !rec.name.trim()) return undefined
  const cleanName = rec.name.trim()
  const cleanId = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `name:${cleanName.toLowerCase()}`
  return {
    id: cleanId,
    name: cleanName,
    color: typeof rec.color === "string" && rec.color.trim() ? rec.color.trim() : "#3b82f6",
    role: rec.role === "guest" ? "guest" : "host",
  }
}

function assistantParentID(message: Extract<SessionMessageInfo, { type: "assistant" }>): string | undefined {
  const rec = message as unknown as Record<string, unknown>
  return typeof rec.parentID === "string" && rec.parentID.trim() ? rec.parentID : undefined
}

export function computeCollabParticipantUsage(
  room: CollabRoom | undefined,
  messages: readonly SessionMessageInfo[],
): CollabUsageSummary {
  const rowsByKey = new Map<string, MutableRow>()
  const keyByName = new Map<string, string>()

  const upsert = (input: {
    readonly id: string
    readonly name: string
    readonly color: string
    readonly role: "host" | "guest"
    readonly online: boolean
    readonly typing: boolean
  }): MutableRow => {
    const normalized = input.name.trim().toLowerCase()
    const key = rowsByKey.has(input.id) ? input.id : (keyByName.get(normalized) ?? input.id)
    const existing = rowsByKey.get(key)
    if (existing) {
      if (input.online) {
        existing.online = true
        existing.typing = input.typing
        existing.color = input.color
        existing.name = input.name
      }
      return existing
    }
    const created: MutableRow = {
      id: input.id,
      name: input.name,
      color: input.color,
      role: input.role,
      online: input.online,
      typing: input.typing,
      tokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cost: 0,
      prompts: 0,
    }
    rowsByKey.set(input.id, created)
    if (normalized) keyByName.set(normalized, input.id)
    return created
  }

  for (const participant of room?.participants ?? []) {
    upsert({
      id: participant.id,
      name: participant.name,
      color: participant.color,
      role: participant.role,
      online: Boolean(room?.active),
      typing: Boolean(participant.typing),
    })
  }

  const authorByUserMessageId = new Map<string, MutableRow>()
  let lastAuthor: MutableRow | undefined

  for (const msg of messages) {
    if (msg.type === "user") {
      const explicit = readMessageAuthor(msg.metadata)
      const fallbackHost =
        !explicit && room
          ? {
              id: room.hostID,
              name: room.hostName || "Host",
              color: room.participants.find((p) => p.id === room.hostID)?.color ?? "#3b82f6",
              role: "host" as const,
            }
          : undefined
      const resolved = explicit ?? fallbackHost
      if (!resolved) {
        lastAuthor = undefined
        continue
      }
      const row = upsert({
        ...resolved,
        online: false,
        typing: false,
      })
      row.prompts += 1
      authorByUserMessageId.set(msg.id, row)
      lastAuthor = row
      continue
    }

    if (msg.type !== "assistant") continue
    const parentId = assistantParentID(msg)
    const row = (parentId ? authorByUserMessageId.get(parentId) : undefined) ?? lastAuthor
    if (!row) continue

    const tokens = msg.tokens
    if (tokens) {
      const input = tokens.input ?? 0
      const output = tokens.output ?? 0
      const reasoning = tokens.reasoning ?? 0
      const cacheRead = tokens.cache?.read ?? 0
      const cacheWrite = tokens.cache?.write ?? 0
      row.inputTokens += input
      row.outputTokens += output
      row.reasoningTokens += reasoning
      row.tokens += input + output + reasoning + cacheRead + cacheWrite
    }
    if (typeof msg.cost === "number" && Number.isFinite(msg.cost)) {
      row.cost += msg.cost
    }
  }

  const participants = [...rowsByKey.values()].sort((a, b) => {
    if (b.tokens !== a.tokens) return b.tokens - a.tokens
    if (b.online !== a.online) return (b.online ? 1 : 0) - (a.online ? 1 : 0)
    return a.name.localeCompare(b.name)
  })

  const totalTokens = participants.reduce((acc, item) => acc + item.tokens, 0)
  const totalCost = participants.reduce((acc, item) => acc + item.cost, 0)
  const maxParticipantTokens = Math.max(1, ...participants.map((item) => item.tokens))

  return {
    totalTokens,
    totalCost,
    maxParticipantTokens,
    participants,
  }
}

export function readRoomFromMetadata(metadata: unknown): CollabRoom | undefined {
  if (!metadata || typeof metadata !== "object") return undefined
  const raw = (metadata as Record<string, unknown>).collab
  if (!raw || typeof raw !== "object") return undefined
  const rec = raw as Record<string, unknown>
  if (
    typeof rec.roomId !== "string" ||
    typeof rec.sessionID !== "string" ||
    typeof rec.hostID !== "string" ||
    rec.active === false
  ) {
    return undefined
  }
  const participants = Array.isArray(rec.participants)
    ? rec.participants.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return []
        const item = entry as Record<string, unknown>
        if (typeof item.id !== "string" || typeof item.name !== "string") return []
        return [
          {
            id: item.id,
            name: item.name,
            color: typeof item.color === "string" ? item.color : "#3b82f6",
            role: item.role === "guest" ? ("guest" as const) : ("host" as const),
            ...(typeof item.typing === "boolean" ? { typing: item.typing } : {}),
            joinedAt: typeof item.joinedAt === "number" ? item.joinedAt : Date.now(),
            lastSeen: typeof item.lastSeen === "number" ? item.lastSeen : Date.now(),
          },
        ]
      })
    : []
  if (participants.length === 0) return undefined
  return {
    roomId: rec.roomId,
    sessionID: rec.sessionID,
    hostID: rec.hostID,
    hostName: typeof rec.hostName === "string" ? rec.hostName : "Host",
    active: true,
    participants,
    createdAt: typeof rec.createdAt === "number" ? rec.createdAt : Date.now(),
  }
}
