import type { CollabRoom } from "@opencode/client/promise"
import { createEffect, createMemo, createSignal, on, onCleanup, type Accessor } from "solid-js"
import type { ServerSDK } from "@/runtime/server/client"

const IDENTITY_KEY = "opencode:collab:identity:v1"
const HUB_KEY = "opencode:collab:hub:v1"
const COLORS = ["#3b82f6", "#ec4899", "#10b981", "#f59e0b", "#8b5cf6", "#06b6d4"] as const

export type CollabLocalIdentity = {
  readonly name: string
  readonly color: string
  readonly participantsBySession: Record<string, string>
}

export type CollabHubSettings = {
  readonly hubUrl: string
  readonly hubApiKey: string
}

function readStoredHubSettings(): CollabHubSettings {
  if (typeof localStorage === "undefined") {
    return { hubUrl: "", hubApiKey: "" }
  }
  try {
    const raw = localStorage.getItem(HUB_KEY)
    if (!raw) return { hubUrl: "", hubApiKey: "" }
    const parsed = JSON.parse(raw) as Partial<CollabHubSettings>
    return {
      hubUrl: typeof parsed.hubUrl === "string" ? parsed.hubUrl.trim() : "",
      hubApiKey: typeof parsed.hubApiKey === "string" ? parsed.hubApiKey.trim() : "",
    }
  } catch {
    return { hubUrl: "", hubApiKey: "" }
  }
}

function readStoredIdentity(): CollabLocalIdentity {
  if (typeof localStorage === "undefined") {
    return { name: "Operator", color: COLORS[0], participantsBySession: {} }
  }
  try {
    const raw = localStorage.getItem(IDENTITY_KEY)
    if (!raw) return { name: "Operator", color: COLORS[0], participantsBySession: {} }
    const parsed = JSON.parse(raw) as Partial<CollabLocalIdentity>
    return {
      name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : "Operator",
      color: typeof parsed.color === "string" && parsed.color.trim() ? parsed.color.trim() : COLORS[0],
      participantsBySession:
        parsed.participantsBySession && typeof parsed.participantsBySession === "object"
          ? { ...parsed.participantsBySession }
          : {},
    }
  } catch {
    return { name: "Operator", color: COLORS[0], participantsBySession: {} }
  }
}

const [identitySignal, setIdentitySignal] = createSignal<CollabLocalIdentity>(readStoredIdentity())
const [hubSignal, setHubSignal] = createSignal<CollabHubSettings>(readStoredHubSettings())
const [roomsBySession, setRoomsBySession] = createSignal<Record<string, CollabRoom | undefined>>({})

function persistHubSettings(next: CollabHubSettings) {
  setHubSignal(next)
  if (typeof localStorage === "undefined") return
  try {
    localStorage.setItem(HUB_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota restrictions cleanly.
  }
}

export function collabHubSettings(): CollabHubSettings {
  return hubSignal()
}

export function updateCollabHubSettings(patch: Partial<CollabHubSettings>) {
  const prev = hubSignal()
  persistHubSettings({
    hubUrl: patch.hubUrl !== undefined ? patch.hubUrl.trim() : prev.hubUrl,
    hubApiKey: patch.hubApiKey !== undefined ? patch.hubApiKey.trim() : prev.hubApiKey,
  })
}

function persistIdentity(next: CollabLocalIdentity) {
  setIdentitySignal(next)
  if (typeof localStorage === "undefined") return
  try {
    localStorage.setItem(IDENTITY_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota restrictions cleanly.
  }
}

export function collabIdentity(): CollabLocalIdentity {
  return identitySignal()
}

export function updateCollabProfile(input: { readonly name?: string; readonly color?: string }) {
  const prev = identitySignal()
  persistIdentity({
    ...prev,
    ...(input.name !== undefined && input.name.trim() ? { name: input.name.trim() } : {}),
    ...(input.color !== undefined && input.color.trim() ? { color: input.color.trim() } : {}),
  })
}

export function setSessionParticipantID(sessionID: string, participantID: string) {
  const prev = identitySignal()
  persistIdentity({
    ...prev,
    participantsBySession: { ...prev.participantsBySession, [sessionID]: participantID },
  })
}

export function setCachedCollabRoom(sessionID: string, room: CollabRoom | undefined) {
  setRoomsBySession((prev) => ({ ...prev, [sessionID]: room }))
}

export function collabRoomFor(sessionID: string | undefined): CollabRoom | undefined {
  if (!sessionID) return undefined
  return roomsBySession()[sessionID]
}

export function collabAuthorFor(sessionID: string | undefined) {
  if (!sessionID) return undefined
  const room = roomsBySession()[sessionID]
  if (!room || !room.active) return undefined
  const id = identitySignal().participantsBySession[sessionID]
  const match =
    (id ? room.participants.find((p) => p.id === id) : undefined) ??
    room.participants.find((p) => p.name.toLowerCase() === identitySignal().name.toLowerCase())
  if (match) {
    return { id: match.id, name: match.name, color: match.color, role: match.role }
  }
  return {
    id: id || identitySignal().name,
    name: identitySignal().name,
    color: identitySignal().color,
    role: "host" as const,
  }
}

export function useCollabRoom(sessionID: Accessor<string | undefined>, sdk: ServerSDK) {
  const [loading, setLoading] = createSignal(false)
  const room = createMemo(() => collabRoomFor(sessionID()))

  const refresh = async () => {
    const id = sessionID()
    if (!id) return
    setLoading(true)
    const state = await sdk.api.experimental.collab.state({ sessionID: id }).catch(() => undefined)
    setCachedCollabRoom(id, state ?? undefined)
    setLoading(false)
  }

  createEffect(
    on(
      sessionID,
      (id) => {
        if (!id) return
        void refresh()
      },
      { defer: false },
    ),
  )

  onCleanup(
    sdk.event.on("collab.updated", (event) => {
      if (event.data.sessionID !== sessionID()) return
      setCachedCollabRoom(event.data.sessionID, event.data.room)
    }),
  )

  const createInvite = async (hostName?: string) => {
    const id = sessionID()
    if (!id) return undefined
    const name = hostName?.trim() || identitySignal().name
    const res = await sdk.api.experimental.collab.create({
      sessionID: id,
      hostName: name,
      hostColor: identitySignal().color,
    })
    setCachedCollabRoom(id, res.room)
    setSessionParticipantID(id, res.room.hostID)
    return res
  }

  const joinRoom = async (input: { readonly roomId?: string; readonly name: string; readonly color?: string }) => {
    const id = sessionID()
    if (!id) return undefined
    const res = await sdk.api.experimental.collab.join({
      sessionID: id,
      roomId: input.roomId,
      name: input.name,
      color: input.color ?? identitySignal().color,
    })
    setCachedCollabRoom(id, res.room)
    setSessionParticipantID(id, res.participant.id)
    updateCollabProfile({ name: input.name, color: input.color })
    return res
  }

  const setTyping = (typing: boolean) => {
    const id = sessionID()
    if (!id) return
    const current = room()
    if (!current || !current.active) return
    const participantId = identitySignal().participantsBySession[id]
    if (!participantId) return
    void sdk.api.experimental.collab
      .presence({ sessionID: id, participantId, typing })
      .then((next) => setCachedCollabRoom(id, next))
      .catch(() => undefined)
  }

  const createCode = async (input?: { readonly hostName?: string; readonly renew?: boolean }) => {
    const id = sessionID()
    if (!id) return undefined
    const name = input?.hostName?.trim() || identitySignal().name
    const hub = hubSignal()
    const res = await sdk.api.experimental.collab.createCode({
      sessionID: id,
      hostName: name,
      hostColor: identitySignal().color,
      ...(input?.renew ? { renew: true } : {}),
      ...(hub.hubUrl ? { hubUrl: hub.hubUrl } : {}),
      ...(hub.hubApiKey ? { hubApiKey: hub.hubApiKey } : {}),
    })
    setCachedCollabRoom(id, res.room)
    setSessionParticipantID(id, res.room.hostID)
    return res
  }

  const removeParticipant = async (participantId: string) => {
    const id = sessionID()
    if (!id) return undefined
    const next = await sdk.api.experimental.collab.leave({ sessionID: id, participantId })
    setCachedCollabRoom(id, next)
    return next
  }

  const leave = async () => {
    const id = sessionID()
    if (!id) return undefined
    const participantId = identitySignal().participantsBySession[id] ?? room()?.hostID
    if (!participantId) return undefined
    const next = await sdk.api.experimental.collab.leave({ sessionID: id, participantId })
    setCachedCollabRoom(id, next)
    return next
  }

  return {
    room,
    loading,
    refresh,
    createInvite,
    createCode,
    joinRoom,
    setTyping,
    removeParticipant,
    leave,
  }
}
