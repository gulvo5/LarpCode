import { Bot } from "@opencode/schema/bot"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiSchema, OpenApi } from "effect/http-api"
import { AgentNotFoundError, InvalidRequestError, SessionNotFoundError } from "../errors.js"

const GroupSetPayload = Schema.Struct({
  sessionID: Session.ID,
  name: Schema.String.pipe(Schema.optional),
  mode: Bot.GroupMode.pipe(Schema.optional),
  members: Schema.Array(Schema.String).pipe(Schema.optional),
  paused: Schema.Array(Schema.String).pipe(Schema.optional),
  addMember: Schema.String.pipe(Schema.optional),
  removeMember: Schema.String.pipe(Schema.optional),
  pauseBot: Schema.String.pipe(Schema.optional),
  resumeBot: Schema.String.pipe(Schema.optional),
})

const GroupCreatePayload = Schema.Struct({
  directory: Schema.String.pipe(Schema.optional),
  name: Schema.String.pipe(Schema.optional),
  mode: Bot.GroupMode.pipe(Schema.optional),
  members: Schema.Array(Schema.String),
})

const GroupPromptPayload = Schema.Struct({
  sessionID: Session.ID,
  text: Schema.String,
  bots: Schema.Array(Schema.String).pipe(Schema.optional),
  author: Schema.Record(Schema.String, Schema.Unknown).pipe(Schema.optional),
})

const BotThreadPayload = Schema.Struct({
  parentSessionID: Session.ID,
  botID: Schema.String,
  createIfMissing: Schema.Boolean.pipe(Schema.optional),
})

const ReactPayload = Schema.Struct({
  sessionID: Session.ID,
  messageID: SessionMessage.ID,
  emoji: Bot.ReactionEmoji,
  author: Schema.String.pipe(Schema.optional),
})

const TtsPayload = Schema.Struct({
  text: Schema.String,
  botID: Bot.ID.pipe(Schema.optional),
  voiceConfig: Bot.VoiceConfig.pipe(Schema.optional),
})

const TtsVoicesPayload = Schema.Struct({
  engine: Bot.VoiceEngine,
  botID: Bot.ID.pipe(Schema.optional),
  endpoint: Schema.String.pipe(Schema.optional),
  apiKey: Schema.String.pipe(Schema.optional),
})

const LocalTtsInstallPayload = Schema.Struct({
  mode: Schema.Literals(["best", "runtime", "model"]),
  modelID: Schema.String.pipe(Schema.optional),
  autoConfigureBots: Schema.Boolean.pipe(Schema.optional),
  overwriteCloudBots: Schema.Boolean.pipe(Schema.optional),
})

const LocalTtsConfigPayload = Schema.Struct({
  autoDownload: Schema.Boolean.pipe(Schema.optional),
  defaultVoice: Schema.String.pipe(Schema.optional),
  applyToBots: Schema.Boolean.pipe(Schema.optional),
  overwriteCloudBots: Schema.Boolean.pipe(Schema.optional),
})

const LocalTtsRemovePayload = Schema.Struct({
  modelID: Schema.String,
})

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). */
export const BotEndpoints = [
  HttpApiEndpoint.get("bot.list", "/api/experimental/bot", {
    success: Schema.Struct({ data: Schema.Array(Bot.Info) }),
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.list",
      summary: "List custom bots",
      description:
        "Retrieve all persistent specialist bots in the workspace roster. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.get("bot.presets", "/api/experimental/bot/preset", {
    success: Schema.Struct({ data: Schema.Array(Bot.Preset) }),
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.presets",
      summary: "List built-in bot presets",
      description:
        "Retrieve built-in specialist bot presets (Ready Bots) ready for 1-click installation. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.create", "/api/experimental/bot", {
    payload: Bot.CreateInput,
    success: Schema.Struct({ data: Bot.Info }),
    error: InvalidRequestError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.create",
      summary: "Create custom bot",
      description:
        "Create a new persistent specialist bot in the roster and register it as a runnable agent. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.patch("bot.update", "/api/experimental/bot/:botID", {
    params: { botID: Bot.ID },
    payload: Bot.UpdateInput,
    success: Schema.Struct({ data: Bot.Info }),
    error: [AgentNotFoundError, InvalidRequestError],
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.update",
      summary: "Update custom bot",
      description:
        "Update a persistent specialist bot's identity, role, instructions, model, avatar, voice, or memory. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.delete("bot.remove", "/api/experimental/bot/:botID", {
    params: { botID: Bot.ID },
    success: HttpApiSchema.NoContent,
    error: AgentNotFoundError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.remove",
      summary: "Delete custom bot",
      description:
        "Remove a persistent specialist bot from the roster. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.installPreset", "/api/experimental/bot/preset/:presetID", {
    params: { presetID: Schema.String },
    success: Schema.Struct({ data: Bot.Info }),
    error: InvalidRequestError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.installPreset",
      summary: "Install bot preset",
      description:
        "Install a built-in specialist bot preset into the workspace roster. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.installTeam", "/api/experimental/bot/team", {
    success: Schema.Struct({ data: Schema.Array(Bot.Info) }),
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.installTeam",
      summary: "Install default bot team",
      description:
        "Install the starter team of specialist bots (Chief, Scout, Dev, Vera, Quill). Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.get("bot.teamMemoryGet", "/api/experimental/bot/team-memory", {
    success: Schema.Struct({ data: Schema.Struct({ content: Schema.String }) }),
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.teamMemoryGet",
      summary: "Read shared team memory",
      description:
        "Read the shared workspace team memory markdown shared across all bots. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.put("bot.teamMemorySet", "/api/experimental/bot/team-memory", {
    payload: Schema.Struct({ content: Schema.String }),
    success: Schema.Struct({ data: Schema.Struct({ content: Schema.String }) }),
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.teamMemorySet",
      summary: "Save shared team memory",
      description:
        "Replace shared workspace team memory markdown visible to all bots. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.get("bot.exportYaml", "/api/experimental/bot/yaml", {
    success: Schema.Struct({ data: Schema.Struct({ yaml: Schema.String }) }),
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.exportYaml",
      summary: "Export bot team as team.yaml",
      description:
        "Serialize the workspace bot roster and team memory into team.yaml format. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.importYaml", "/api/experimental/bot/yaml", {
    payload: Schema.Struct({
      yaml: Schema.String,
      mode: Schema.Literals(["merge", "replace"]).pipe(Schema.optional),
    }),
    success: Schema.Struct({ data: Schema.Array(Bot.Info) }),
    error: InvalidRequestError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.importYaml",
      summary: "Import bot team from team.yaml",
      description:
        "Parse a team.yaml document and merge or replace workspace bots and team memory. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.put("bot.groupSet", "/api/experimental/bot/group", {
    payload: GroupSetPayload,
    success: Schema.Struct({ data: Bot.GroupState }),
    error: SessionNotFoundError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.groupSet",
      summary: "Update group room participants or pause state",
      description:
        "Configure multi-bot group membership or pause/resume individual bots within a session. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.react", "/api/experimental/bot/react", {
    payload: ReactPayload,
    success: Schema.Struct({
      data: Schema.Struct({
        messageID: SessionMessage.ID,
        reactions: Schema.Array(Bot.ReactionEntry),
      }),
    }),
    error: SessionNotFoundError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.react",
      summary: "Toggle reaction on message",
      description:
        "Toggle an emoji reaction on a session message and persist it to session metadata. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.tts", "/api/experimental/bot/tts", {
    payload: TtsPayload,
    success: Schema.Struct({
      data: Schema.Struct({
        mimeType: Schema.String,
        audioBase64: Schema.String,
        speakable: Schema.String,
      }),
    }),
    error: InvalidRequestError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.tts",
      summary: "Synthesize speech for bot message",
      description:
        "Convert bot message text into speech audio using OS synthesis or configured TTS engine. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.ttsVoices", "/api/experimental/bot/tts/voices", {
    payload: TtsVoicesPayload,
    success: Schema.Struct({
      data: Schema.Struct({
        voices: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            name: Schema.String,
            hint: Schema.String.pipe(Schema.optional),
          }),
        ),
        detectedEndpoint: Schema.String.pipe(Schema.optional),
        models: Schema.Array(Schema.String).pipe(Schema.optional),
      }),
    }),
    error: InvalidRequestError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.ttsVoices",
      summary: "List or probe available TTS voices for a bot voice engine",
      description:
        "Fetch ElevenLabs voices, probe local neural TTS endpoints (Kokoro, Chatterbox, Piper), or list OS voices. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.get("bot.localTtsStatus", "/api/experimental/bot/tts/local/status", {
    query: {
      extended: Schema.String.pipe(Schema.optional),
    },
    success: Schema.Struct({ data: Bot.LocalTtsStatus }),
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.localTtsStatus",
      summary: "Get local Piper ONNX TTS runtime and model inventory",
      description:
        "Inspect installed local voice synthesis runtime, downloaded models, and live download progress. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.localTtsInstall", "/api/experimental/bot/tts/local/install", {
    payload: LocalTtsInstallPayload,
    success: Schema.Struct({ data: Bot.LocalTtsStatus }),
    error: InvalidRequestError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.localTtsInstall",
      summary: "Download local neural TTS runtime and best voice models",
      description:
        "Install standalone Piper ONNX runtime and selected or best starter voice models, optionally auto-configuring bots. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.localTtsConfig", "/api/experimental/bot/tts/local/config", {
    payload: LocalTtsConfigPayload,
    success: Schema.Struct({
      data: Schema.Struct({
        status: Bot.LocalTtsStatus,
        configuredBots: Schema.Finite,
      }),
    }),
    error: InvalidRequestError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.localTtsConfig",
      summary: "Configure local neural TTS defaults and auto-assign bots",
      description:
        "Toggle automatic local TTS downloading, set default local voice, and assign local neural voices across roster bots. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.localTtsRemove", "/api/experimental/bot/tts/local/remove", {
    payload: LocalTtsRemovePayload,
    success: Schema.Struct({ data: Bot.LocalTtsStatus }),
    error: InvalidRequestError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.localTtsRemove",
      summary: "Remove an installed local voice model",
      description:
        "Delete an installed local Piper ONNX voice model from disk. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.groupCreate", "/api/experimental/bot/group/create", {
    payload: GroupCreatePayload,
    success: Schema.Struct({
      data: Schema.Struct({
        session: Session.Info,
        group: Bot.GroupState,
      }),
    }),
    error: InvalidRequestError,
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.groupCreate",
      summary: "Create a dedicated multi-bot group chat session",
      description:
        "Create a new session pre-configured with selected bot group participants and discussion mode. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.groupPrompt", "/api/experimental/bot/group/prompt", {
    payload: GroupPromptPayload,
    success: Schema.Struct({
      data: Schema.Struct({
        dispatchedBots: Schema.Array(Schema.String),
      }),
    }),
    error: [SessionNotFoundError, InvalidRequestError],
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.groupPrompt",
      summary: "Send a message to multiple bots in a group chat room",
      description:
        "Record user prompt and run sequential bot turns directly inside the group room timeline. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
  HttpApiEndpoint.post("bot.thread", "/api/experimental/bot/thread", {
    payload: BotThreadPayload,
    success: Schema.Struct({ data: Session.Info }),
    error: [SessionNotFoundError, AgentNotFoundError, InvalidRequestError],
  }).annotateMerge(
    OpenApi.annotations({
      identifier: "experimental.bot.thread",
      summary: "Open or create a dedicated per-bot chat inside a session",
      description:
        "Get or create a dedicated persistent child chat session for a specific bot under a parent session. Experimental: may change without compatibility guarantees.",
      transform: (operation) => ({ ...operation, tags: ["experimental"] }),
    }),
  ),
] as const
