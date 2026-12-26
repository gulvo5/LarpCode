import { randomBytes } from "node:crypto"
import { Bus } from "@opencode/core/bus"
import { KeyedMutex } from "@opencode/core/effect/keyed-mutex"
import { Session } from "@opencode/core/session"
import { InvalidRequestError, SessionNotFoundError } from "@opencode/protocol/errors"
import { Collab } from "@opencode/schema/collab"
import { Effect } from "effect"
import { ServerPairing } from "../pairing"

const PARTICIPANT_COLORS = ["#3b82f6", "#ec4899", "#10b981", "#f59e0b", "#8b5cf6", "#06b6d4"]

function readRoom(metadata: unknown): Collab.Room | undefined {
  if (!metadata || typeof metadata !== "object") return undefined
  const raw = (metadata as Record<string, unknown>).collab
  if (!raw || typeof raw !== "object") return undefined
  const rec = raw as Record<string, unknown>
  if (typeof rec.roomId !== "string" || typeof rec.sessionID !== "string" || typeof rec.hostID !== "string") {
    return undefined
  }
  const participants: Collab.Participant[] = Array.isArray(rec.participants)
    ? rec.participants
        .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object")
        .filter(
          (entry) =>
            typeof entry.id === "string" &&
            typeof entry.name === "string" &&
            (entry.role === "host" || entry.role === "guest"),
        )
        .map((entry) => ({
          id: entry.id as string,
          name: entry.name as string,
          color: typeof entry.color === "string" ? entry.color : "#3b82f6",
          role: entry.role as Collab.Role,
          ...(typeof entry.typing === "boolean" ? { typing: entry.typing } : {}),
          joinedAt: typeof entry.joinedAt === "number" ? entry.joinedAt : Date.now(),
          lastSeen: typeof entry.lastSeen === "number" ? entry.lastSeen : Date.now(),
        }))
    : []
  return {
    roomId: rec.roomId,
    sessionID: rec.sessionID,
    hostID: rec.hostID,
    hostName: typeof rec.hostName === "string" ? rec.hostName : "Host",
    active: rec.active !== false,
    participants,
    createdAt: typeof rec.createdAt === "number" ? rec.createdAt : Date.now(),
  }
}

/** `collab.*` 2-user collaborative session room handlers. */
export const makeCollab = Effect.gen(function* () {
  const sessions = yield* Session.Service
  const pairing = yield* ServerPairing.Service
  const bus = yield* Bus.Service
  const roomLocks = KeyedMutex.makeUnsafe<string>()

  const requireSession = (sessionID: Session.ID) =>
    sessions.get(sessionID).pipe(
      Effect.mapError(
        () => new SessionNotFoundError({ sessionID, message: `Session not found: ${sessionID}` }),
      ),
    )

  const persistRoom = Effect.fn("CollabHandler.persistRoom")(function* (
    sessionID: Session.ID,
    currentMeta: Record<string, unknown>,
    room: Collab.Room,
  ) {
    yield* sessions
      .setMetadata({
        sessionID,
        metadata: { ...currentMeta, collab: room },
      })
      .pipe(
        Effect.mapError(
          () => new SessionNotFoundError({ sessionID, message: `Session not found: ${sessionID}` }),
        ),
      )
    yield* bus.publish(Collab.Event.Updated, { sessionID, room }).pipe(Effect.ignore)
    return room
  })

  return {
    state: Effect.fn("CollabHandler.state")(function* (sessionID: Session.ID) {
      const info = yield* requireSession(sessionID)
      return { data: readRoom(info.metadata) }
    }),
    create: Effect.fn("CollabHandler.create")(function* (payload: {
      readonly sessionID: Session.ID
      readonly hostName?: string
      readonly hostColor?: string
    }) {
      return yield* roomLocks.withLock(payload.sessionID)(
        Effect.gen(function* () {
          const info = yield* requireSession(payload.sessionID)
          const now = Date.now()
          const existing = readRoom(info.metadata)
          const hostName = payload.hostName?.trim() || existing?.hostName || "Host"
          const hostColor = payload.hostColor?.trim() || PARTICIPANT_COLORS[0]
          const hostID = existing?.hostID || `host_${randomBytes(4).toString("hex")}`
          const roomId = existing?.roomId || `room_${randomBytes(6).toString("hex")}`
          const otherParticipants = (existing?.participants ?? []).filter((p) => p.id !== hostID)
          const hostEntry: Collab.Participant = {
            id: hostID,
            name: hostName,
            color: hostColor,
            role: "host",
            typing: false,
            joinedAt: existing?.createdAt ?? now,
            lastSeen: now,
          }
          const room: Collab.Room = {
            roomId,
            sessionID: payload.sessionID,
            hostID,
            hostName,
            active: true,
            participants: [hostEntry, ...otherParticipants],
            createdAt: existing?.createdAt ?? now,
          }
          yield* persistRoom(payload.sessionID, info.metadata ?? {}, room)
          const issued = yield* pairing.issue()
          const redirect = `/join?session=${encodeURIComponent(payload.sessionID)}&room=${encodeURIComponent(roomId)}`
          const sharePath = `/auth/connect/${encodeURIComponent(issued.code)}?redirect=${encodeURIComponent(redirect)}`
          return {
            data: {
              room,
              code: issued.code,
              expires_in: issued.expires_in,
              sharePaths: [sharePath],
            },
          }
        }),
      )
    }),
    join: Effect.fn("CollabHandler.join")(function* (payload: {
      readonly sessionID: Session.ID
      readonly roomId?: string
      readonly name: string
      readonly color?: string
    }) {
      const cleanName = payload.name.trim()
      if (!cleanName) {
        return yield* new InvalidRequestError({ message: "Participant name is required", field: "name" })
      }
      return yield* roomLocks.withLock(payload.sessionID)(
        Effect.gen(function* () {
          const info = yield* requireSession(payload.sessionID)
          const room = readRoom(info.metadata)
          if (!room || !room.active) {
            return yield* new InvalidRequestError({
              message: "This collaborative room is not active or has been closed by the host.",
            })
          }
          if (payload.roomId && payload.roomId !== room.roomId) {
            return yield* new InvalidRequestError({
              message: "Invite link does not match the active room for this session.",
            })
          }
          const now = Date.now()
          const color =
            payload.color?.trim() ||
            PARTICIPANT_COLORS[room.participants.length % PARTICIPANT_COLORS.length]
          const existing = room.participants.find(
            (p) => p.role === "guest" && p.name.toLowerCase() === cleanName.toLowerCase(),
          )
          const participant: Collab.Participant = existing
            ? { ...existing, name: cleanName, color, typing: false, lastSeen: now }
            : {
                id: `guest_${randomBytes(6).toString("hex")}`,
                name: cleanName,
                color,
                role: "guest",
                typing: false,
                joinedAt: now,
                lastSeen: now,
              }
          const nextParticipants = existing
            ? room.participants.map((p) => (p.id === existing.id ? participant : p))
            : [...room.participants, participant]
          const nextRoom: Collab.Room = { ...room, participants: nextParticipants }
          yield* persistRoom(payload.sessionID, info.metadata ?? {}, nextRoom)
          return { data: { room: nextRoom, participant } }
        }),
      )
    }),
    presence: Effect.fn("CollabHandler.presence")(function* (payload: {
      readonly sessionID: Session.ID
      readonly participantId: string
      readonly typing?: boolean
      readonly name?: string
      readonly color?: string
    }) {
      return yield* roomLocks.withLock(payload.sessionID)(
        Effect.gen(function* () {
          const info = yield* requireSession(payload.sessionID)
          const room = readRoom(info.metadata)
          if (!room) {
            const fallback: Collab.Room = {
              roomId: `room_${randomBytes(4).toString("hex")}`,
              sessionID: payload.sessionID,
              hostID: payload.participantId,
              hostName: payload.name?.trim() || "Host",
              active: false,
              participants: [],
              createdAt: Date.now(),
            }
            return { data: fallback }
          }
          const now = Date.now()
          const nextParticipants = room.participants.map((p) =>
            p.id !== payload.participantId
              ? p
              : {
                  ...p,
                  ...(payload.name?.trim() ? { name: payload.name.trim() } : {}),
                  ...(payload.color?.trim() ? { color: payload.color.trim() } : {}),
                  ...(payload.typing !== undefined ? { typing: payload.typing } : {}),
                  lastSeen: now,
                },
          )
          const nextRoom: Collab.Room = { ...room, participants: nextParticipants }
          yield* persistRoom(payload.sessionID, info.metadata ?? {}, nextRoom)
          return { data: nextRoom }
        }),
      )
    }),
    leave: Effect.fn("CollabHandler.leave")(function* (payload: {
      readonly sessionID: Session.ID
      readonly participantId: string
    }) {
      return yield* roomLocks.withLock(payload.sessionID)(
        Effect.gen(function* () {
          const info = yield* requireSession(payload.sessionID)
          const room = readRoom(info.metadata)
          if (!room) {
            const empty: Collab.Room = {
              roomId: "closed",
              sessionID: payload.sessionID,
              hostID: payload.participantId,
              hostName: "Host",
              active: false,
              participants: [],
              createdAt: Date.now(),
            }
            return { data: empty }
          }
          const isHost = payload.participantId === room.hostID
          const nextRoom: Collab.Room = isHost
            ? { ...room, active: false, participants: [] }
            : { ...room, participants: room.participants.filter((p) => p.id !== payload.participantId) }
          yield* persistRoom(payload.sessionID, info.metadata ?? {}, nextRoom)
          return { data: nextRoom }
        }),
      )
    }),
  }
})
