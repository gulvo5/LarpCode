import { Collab } from "@opencode/schema/collab"
import { Session } from "@opencode/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, OpenApi } from "effect/http-api"
import { InvalidRequestError, SessionNotFoundError } from "../errors.js"

const CreatePayload = Schema.Struct({
  sessionID: Session.ID,
  hostName: Schema.String.pipe(Schema.optional),
  hostColor: Schema.String.pipe(Schema.optional),
})

const JoinPayload = Schema.Struct({
  sessionID: Session.ID,
  roomId: Schema.String.pipe(Schema.optional),
  name: Schema.String,
  color: Schema.String.pipe(Schema.optional),
})

const PresencePayload = Schema.Struct({
  sessionID: Session.ID,
  participantId: Schema.String,
  typing: Schema.Boolean.pipe(Schema.optional),
  name: Schema.String.pipe(Schema.optional),
  color: Schema.String.pipe(Schema.optional),
})

const LeavePayload = Schema.Struct({
  sessionID: Session.ID,
  participantId: Schema.String,
})

const CreateSuccess = Schema.Struct({
  data: Schema.Struct({
    room: Collab.Room,
    code: Schema.String,
    expires_in: Schema.Int,
    sharePaths: Schema.Array(Schema.String),
  }),
})

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). */
export const CollabEndpoints = [
  HttpApiEndpoint.get("collab.state", "/api/experimental/collab/:sessionID", {
    params: { sessionID: Session.ID },
    success: Schema.Struct({ data: Collab.Room.pipe(Schema.UndefinedOr) }),
    error: SessionNotFoundError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.collab.state",
      summary: "Get session collaboration room state",
      description:
        "Retrieve active 2-user collaboration room participants for a session. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("collab.create", "/api/experimental/collab/create", {
    payload: CreatePayload,
    success: CreateSuccess,
    error: [SessionNotFoundError, InvalidRequestError],
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.collab.create",
      summary: "Create or renew collaborative chat invite link",
      description:
        "Activate a collaborative room on a session and issue an invite code and join URL. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("collab.join", "/api/experimental/collab/join", {
    payload: JoinPayload,
    success: Schema.Struct({
      data: Schema.Struct({
        room: Collab.Room,
        participant: Collab.Participant,
      }),
    }),
    error: [SessionNotFoundError, InvalidRequestError],
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.collab.join",
      summary: "Join collaborative session room",
      description:
        "Register or update a participant in a collaborative project chat session. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("collab.presence", "/api/experimental/collab/presence", {
    payload: PresencePayload,
    success: Schema.Struct({ data: Collab.Room }),
    error: SessionNotFoundError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.collab.presence",
      summary: "Update participant presence and typing status",
      description:
        "Send heartbeat or typing state for a participant inside a collaborative chat room. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("collab.leave", "/api/experimental/collab/leave", {
    payload: LeavePayload,
    success: Schema.Struct({ data: Collab.Room }),
    error: SessionNotFoundError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.collab.leave",
      summary: "Leave or close collaborative chat room",
      description:
        "Remove a participant (or close the room if host leaves) in a collaborative session. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
] as const
