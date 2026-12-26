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

const CreateCodePayload = Schema.Struct({
  sessionID: Session.ID,
  hostName: Schema.String.pipe(Schema.optional),
  hostColor: Schema.String.pipe(Schema.optional),
  renew: Schema.Boolean.pipe(Schema.optional),
  hubUrl: Schema.String.pipe(Schema.optional),
  hubApiKey: Schema.String.pipe(Schema.optional),
})

const JoinByCodePayload = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  color: Schema.String.pipe(Schema.optional),
  hubUrl: Schema.String.pipe(Schema.optional),
  hubApiKey: Schema.String.pipe(Schema.optional),
})

const HubStatusPayload = Schema.Struct({
  hubUrl: Schema.String.pipe(Schema.optional),
  hubApiKey: Schema.String.pipe(Schema.optional),
})

const CreateSuccess = Schema.Struct({
  data: Schema.Struct({
    room: Collab.Room,
    code: Schema.String,
    expires_in: Schema.Int,
    sharePaths: Schema.Array(Schema.String),
  }),
})

const CreateCodeSuccess = Schema.Struct({
  data: Schema.Struct({
    room: Collab.Room,
    relay: Collab.RelayCodeInfo,
    tunnelConnected: Schema.Boolean,
  }),
})

const JoinByCodeSuccess = Schema.Struct({
  data: Schema.Struct({
    serverUrl: Schema.String,
    password: Schema.String,
    sessionID: Session.ID,
    room: Collab.Room,
    participant: Collab.Participant,
  }),
})

const HubStatusSuccess = Schema.Struct({
  data: Schema.Struct({
    ok: Schema.Boolean,
    hubUrl: Schema.String,
    publicUrl: Schema.String.pipe(Schema.UndefinedOr),
    activeTunnels: Schema.Int,
    activeRooms: Schema.Int,
    keyValid: Schema.Boolean,
    error: Schema.String.pipe(Schema.UndefinedOr),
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
  HttpApiEndpoint.post("collab.createCode", "/api/experimental/collab/code", {
    payload: CreateCodePayload,
    success: CreateCodeSuccess,
    error: [SessionNotFoundError, InvalidRequestError],
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.collab.createCode",
      summary: "Create or renew short relay connection code",
      description:
        "Register a collaborative room on the Pi relay hub, open a reverse tunnel, and return a short connection code. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("collab.joinByCode", "/api/experimental/collab/join-code", {
    payload: JoinByCodePayload,
    success: JoinByCodeSuccess,
    error: InvalidRequestError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.collab.joinByCode",
      summary: "Resolve connection code and join remote session",
      description:
        "Look up a connection code on the Pi relay hub, authenticate against the host server, and join its collaborative room. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("collab.hubStatus", "/api/experimental/collab/hub-status", {
    payload: HubStatusPayload,
    success: HubStatusSuccess,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.collab.hubStatus",
      summary: "Check Pi collab relay hub status",
      description:
        "Verify reachability and API key authentication against the configured Pi collab relay hub. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
] as const
