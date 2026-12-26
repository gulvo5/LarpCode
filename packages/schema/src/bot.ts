export * as Bot from "./bot.js"

import { Schema } from "effect"
import { Agent } from "./agent.js"
import { ephemeral, inventory } from "./event.js"
import { Model } from "./model.js"
import { optional, PositiveInt } from "./schema.js"

export const ID = Agent.ID
export type ID = typeof ID.Type

export const Category = Schema.Literals(["everyday", "work", "writing", "personal"]).annotate({
  identifier: "Bot.Category",
})
export type Category = typeof Category.Type

export const AvatarShape = Schema.Literals([
  "controller",
  "barbell",
  "mug",
  "lightbulb",
  "chat",
  "sprout",
  "watering-can",
  "antenna",
  "cat",
  "owl",
  "rocket",
  "crown",
  "ghost",
  "fox",
  "alien",
  "knight",
]).annotate({
  identifier: "Bot.AvatarShape",
})
export type AvatarShape = typeof AvatarShape.Type

export const AvatarMood = Schema.Literals([
  "neutral",
  "happy",
  "curious",
  "cool",
  "hyped",
  "love",
  "sleepy",
]).annotate({
  identifier: "Bot.AvatarMood",
})
export type AvatarMood = typeof AvatarMood.Type

export const VoiceEngine = Schema.Literals(["system", "local", "openai", "elevenlabs", "fish", "grok", "chatterbox"]).annotate({
  identifier: "Bot.VoiceEngine",
})
export type VoiceEngine = typeof VoiceEngine.Type

export const LocalTtsInstallPhase = Schema.Literals([
  "idle",
  "downloading_runtime",
  "extracting_runtime",
  "downloading_model",
  "configuring_bots",
  "ready",
  "error",
]).annotate({ identifier: "Bot.LocalTtsInstallPhase" })
export type LocalTtsInstallPhase = typeof LocalTtsInstallPhase.Type

export const LocalVoiceModel = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  language: Schema.String,
  languageLabel: Schema.String,
  gender: Schema.Literals(["female", "male", "multi"]),
  quality: Schema.Literals(["high", "medium", "low"]),
  sizeBytes: Schema.Finite,
  onnxPath: Schema.String,
  jsonPath: Schema.String,
  recommended: Schema.Boolean,
  speakers: Schema.Finite,
  description: Schema.String,
  installed: Schema.Boolean,
}).annotate({ identifier: "Bot.LocalVoiceModel" })
export type LocalVoiceModel = typeof LocalVoiceModel.Type

export const LocalTtsTask = Schema.Struct({
  phase: LocalTtsInstallPhase,
  percent: Schema.Finite.pipe(optional),
  detail: Schema.String.pipe(optional),
  modelID: Schema.String.pipe(optional),
  downloadedBytes: Schema.Finite.pipe(optional),
  totalBytes: Schema.Finite.pipe(optional),
  error: Schema.String.pipe(optional),
  updatedAt: Schema.Finite,
}).annotate({ identifier: "Bot.LocalTtsTask" })
export type LocalTtsTask = typeof LocalTtsTask.Type

export const LocalTtsStatus = Schema.Struct({
  runtimeInstalled: Schema.Boolean,
  runtimePath: Schema.String.pipe(optional),
  modelsDir: Schema.String,
  autoDownload: Schema.Boolean,
  defaultVoice: Schema.String.pipe(optional),
  task: LocalTtsTask,
  models: Schema.Array(LocalVoiceModel),
}).annotate({ identifier: "Bot.LocalTtsStatus" })
export type LocalTtsStatus = typeof LocalTtsStatus.Type

export const VoiceConfig = Schema.Struct({
  engine: VoiceEngine,
  voice: Schema.String.pipe(optional),
  model: Schema.String.pipe(optional),
  rate: Schema.Finite.pipe(optional),
  autoSpeak: Schema.Boolean.pipe(optional),
  endpoint: Schema.String.pipe(optional),
  apiKey: Schema.String.pipe(optional),
  apiKeyConfigured: Schema.Boolean.pipe(optional),
}).annotate({ identifier: "Bot.VoiceConfig" })
export type VoiceConfig = typeof VoiceConfig.Type

export const ReactionEmoji = Schema.Literals(["👍", "👎", "❤️", "😂", "🎉", "👀"]).annotate({
  identifier: "Bot.ReactionEmoji",
})
export type ReactionEmoji = typeof ReactionEmoji.Type

export const ReactionEntry = Schema.Struct({
  emoji: ReactionEmoji,
  author: Schema.String,
  time: Schema.Finite,
}).annotate({ identifier: "Bot.ReactionEntry" })
export type ReactionEntry = typeof ReactionEntry.Type

export const GroupMode = Schema.Literals(["mentions", "round-robin", "chief"]).annotate({
  identifier: "Bot.GroupMode",
})
export type GroupMode = typeof GroupMode.Type

export const GroupState = Schema.Struct({
  name: Schema.String.pipe(optional),
  mode: GroupMode.pipe(optional),
  members: Schema.Array(Schema.String),
  paused: Schema.Array(Schema.String),
}).annotate({ identifier: "Bot.GroupState" })
export type GroupState = typeof GroupState.Type

export const PermissionPreset = Schema.Literals(["supervised", "edits", "auto", "full"]).annotate({
  identifier: "Bot.PermissionPreset",
})
export type PermissionPreset = typeof PermissionPreset.Type

export const Mode = Schema.Literals(["all", "subagent", "primary"]).annotate({
  identifier: "Bot.Mode",
})
export type Mode = typeof Mode.Type

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  name: Schema.String,
  handle: Schema.String,
  role: Schema.String,
  description: Schema.String,
  instructions: Schema.String,
  model: Model.Ref.pipe(optional),
  color: Schema.String,
  avatar: AvatarShape.pipe(optional),
  mood: AvatarMood.pipe(optional),
  voice: VoiceConfig.pipe(optional),
  permissionMode: PermissionPreset,
  mode: Mode,
  chiefOfStaff: Schema.Boolean,
  memory: Schema.String.pipe(optional),
  presetID: Schema.String.pipe(optional),
  steps: PositiveInt.pipe(optional),
  time: Schema.Struct({
    created: Schema.Finite,
    updated: Schema.Finite,
  }),
}).annotate({ identifier: "Bot.Info" })

export interface Preset extends Schema.Schema.Type<typeof Preset> {}
export const Preset = Schema.Struct({
  id: Schema.String,
  category: Category,
  name: Schema.String,
  handle: Schema.String,
  role: Schema.String,
  description: Schema.String,
  instructions: Schema.String,
  color: Schema.String,
  avatar: AvatarShape.pipe(optional),
  mood: AvatarMood.pipe(optional),
  chiefOfStaff: Schema.Boolean,
  permissionMode: PermissionPreset,
  tryAsking: Schema.Array(Schema.String),
}).annotate({ identifier: "Bot.Preset" })

export interface CreateInput extends Schema.Schema.Type<typeof CreateInput> {}
export const CreateInput = Schema.Struct({
  id: Schema.String.pipe(optional),
  name: Schema.String,
  handle: Schema.String.pipe(optional),
  role: Schema.String.pipe(optional),
  description: Schema.String.pipe(optional),
  instructions: Schema.String.pipe(optional),
  model: Model.Ref.pipe(optional),
  color: Schema.String.pipe(optional),
  avatar: AvatarShape.pipe(optional),
  mood: AvatarMood.pipe(optional),
  voice: VoiceConfig.pipe(optional),
  permissionMode: PermissionPreset.pipe(optional),
  mode: Mode.pipe(optional),
  chiefOfStaff: Schema.Boolean.pipe(optional),
  memory: Schema.String.pipe(optional),
  presetID: Schema.String.pipe(optional),
  steps: PositiveInt.pipe(optional),
}).annotate({ identifier: "Bot.CreateInput" })

export interface UpdateInput extends Schema.Schema.Type<typeof UpdateInput> {}
export const UpdateInput = Schema.Struct({
  name: Schema.String.pipe(optional),
  handle: Schema.String.pipe(optional),
  role: Schema.String.pipe(optional),
  description: Schema.String.pipe(optional),
  instructions: Schema.String.pipe(optional),
  model: Model.Ref.pipe(optional),
  clearModel: Schema.Boolean.pipe(optional),
  color: Schema.String.pipe(optional),
  avatar: AvatarShape.pipe(optional),
  mood: AvatarMood.pipe(optional),
  voice: VoiceConfig.pipe(optional),
  clearVoice: Schema.Boolean.pipe(optional),
  permissionMode: PermissionPreset.pipe(optional),
  mode: Mode.pipe(optional),
  chiefOfStaff: Schema.Boolean.pipe(optional),
  memory: Schema.String.pipe(optional),
  steps: PositiveInt.pipe(optional),
}).annotate({ identifier: "Bot.UpdateInput" })

const Updated = ephemeral({
  type: "bot.updated",
  schema: {
    botID: ID.pipe(optional),
  },
})

const TeamMemoryUpdated = ephemeral({
  type: "bot.teamMemoryUpdated",
  schema: {},
})

export const Event = {
  Updated,
  TeamMemoryUpdated,
  Definitions: inventory(Updated, TeamMemoryUpdated),
}
