export * as Collab from "./collab.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { optional } from "./schema.js"

export const Role = Schema.Literals(["host", "guest"]).annotate({ identifier: "Collab.Role" })
export type Role = typeof Role.Type

export interface Participant extends Schema.Schema.Type<typeof Participant> {}
export const Participant = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  color: Schema.String,
  role: Role,
  typing: Schema.Boolean.pipe(optional),
  joinedAt: Schema.Finite,
  lastSeen: Schema.Finite,
}).annotate({ identifier: "Collab.Participant" })

export interface RelayCodeInfo extends Schema.Schema.Type<typeof RelayCodeInfo> {}
export const RelayCodeInfo = Schema.Struct({
  code: Schema.String,
  shareCode: Schema.String,
  relayUrl: Schema.String,
  publicRelayUrl: Schema.String.pipe(optional),
  publicUrl: Schema.String.pipe(optional),
  hubUrl: Schema.String,
  expiresAt: Schema.Finite,
}).annotate({ identifier: "Collab.RelayCodeInfo" })

export interface Room extends Schema.Schema.Type<typeof Room> {}
export const Room = Schema.Struct({
  roomId: Schema.String,
  sessionID: Schema.String,
  hostID: Schema.String,
  hostName: Schema.String,
  active: Schema.Boolean,
  participants: Schema.Array(Participant),
  createdAt: Schema.Finite,
  relay: RelayCodeInfo.pipe(optional),
}).annotate({ identifier: "Collab.Room" })

export interface MessageAuthor extends Schema.Schema.Type<typeof MessageAuthor> {}
export const MessageAuthor = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  color: Schema.String,
  role: Role,
}).annotate({ identifier: "Collab.MessageAuthor" })

const Updated = ephemeral({
  type: "collab.updated",
  schema: {
    sessionID: Schema.String,
    room: Room,
  },
})

export const Event = {
  Updated,
  Definitions: inventory(Updated),
}
