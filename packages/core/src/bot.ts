export * as Bot from "./bot.js"

import { Agent } from "@opencode/schema/agent"
import { Bot } from "@opencode/schema/bot"
import { Global } from "@opencode/util/global"
import { FSUtil } from "@opencode/util/fs-util"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Context, Effect, Layer, Option, Schema, Semaphore } from "effect"
import path from "path"
import { BOT_PRESETS, DEFAULT_TEAM_PRESET_IDS } from "./bot-presets.js"
import { BotYaml } from "./bot-yaml.js"
import { Bus } from "./bus.js"
import { Permission } from "./permission.js"

export {
  AvatarMood,
  AvatarShape,
  Category,
  CreateInput,
  Event,
  GroupMode,
  GroupState,
  ID,
  Info,
  Mode,
  PermissionPreset,
  Preset,
  ReactionEmoji,
  ReactionEntry,
  UpdateInput,
  VoiceConfig,
  VoiceEngine,
} from "@opencode/schema/bot"

const StoredFile = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(1),
    bots: Schema.Array(Bot.Info),
  }),
)

const DEFAULT_COLORS = ["#7c3aed", "#22c55e", "#06b6d4", "#f97316", "#ec4899", "#14b8a6", "#eab308", "#8b5cf6"] as const
const DEFAULT_AVATARS: readonly Bot.AvatarShape[] = [
  "crown",
  "antenna",
  "fox",
  "controller",
  "owl",
  "cat",
  "rocket",
  "lightbulb",
  "ghost",
  "mug",
  "sprout",
  "alien",
]

export interface Interface {
  readonly list: () => Effect.Effect<readonly Bot.Info[]>
  readonly get: (id: Bot.ID) => Effect.Effect<Bot.Info | undefined>
  readonly getWithSecrets: (id: Bot.ID) => Effect.Effect<Bot.Info | undefined>
  readonly resolve: (query: string) => Effect.Effect<Bot.Info | undefined>
  readonly presets: () => readonly Bot.Preset[]
  readonly create: (input: Bot.CreateInput) => Effect.Effect<Bot.Info, FSUtil.Error>
  readonly update: (id: Bot.ID, input: Bot.UpdateInput) => Effect.Effect<Bot.Info | undefined, FSUtil.Error>
  readonly appendMemory: (id: Bot.ID, note: string) => Effect.Effect<Bot.Info | undefined, FSUtil.Error>
  readonly remove: (id: Bot.ID) => Effect.Effect<boolean, FSUtil.Error>
  readonly installPreset: (presetID: string) => Effect.Effect<Bot.Info | undefined, FSUtil.Error>
  readonly installDefaultTeam: () => Effect.Effect<readonly Bot.Info[], FSUtil.Error>
  readonly teamMemory: () => Effect.Effect<string>
  readonly setTeamMemory: (content: string) => Effect.Effect<string, FSUtil.Error>
  readonly appendTeamMemory: (note: string) => Effect.Effect<string, FSUtil.Error>
  readonly exportYaml: () => Effect.Effect<string>
  readonly importYaml: (
    yamlText: string,
    mode?: "merge" | "replace",
  ) => Effect.Effect<readonly Bot.Info[], FSUtil.Error | BotYaml.ParseError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Bot") {}

function slugifyHandle(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return clean.slice(0, 32) || "bot"
}

function uniqueSlug(base: string, existing: ReadonlySet<string>): string {
  const root = slugifyHandle(base)
  if (!existing.has(root)) return root
  for (let i = 2; i < 1000; i++) {
    const candidate = `${root.slice(0, 27)}-${i}`
    if (!existing.has(candidate)) return candidate
  }
  return `${root.slice(0, 20)}-${Date.now().toString(36)}`
}

export function permissionRulesForPreset(preset: Bot.PermissionPreset): Permission.Ruleset {
  if (preset === "supervised") {
    return [
      { action: "*", resource: "*", effect: "ask" },
      { action: "read", resource: "*", effect: "allow" },
      { action: "glob", resource: "*", effect: "allow" },
      { action: "grep", resource: "*", effect: "allow" },
      { action: "list_bots", resource: "*", effect: "allow" },
      { action: "assignment_status", resource: "*", effect: "allow" },
      { action: "read", resource: "*.env", effect: "ask" },
      { action: "read", resource: "*.env.*", effect: "ask" },
    ]
  }
  if (preset === "edits") {
    return [
      { action: "*", resource: "*", effect: "allow" },
      { action: "shell", resource: "*", effect: "ask" },
      { action: "read", resource: "*.env", effect: "ask" },
      { action: "read", resource: "*.env.*", effect: "ask" },
      { action: "read", resource: "*.env.example", effect: "allow" },
    ]
  }
  if (preset === "auto") {
    return [
      { action: "*", resource: "*", effect: "allow" },
      { action: "external_directory", resource: "*", effect: "ask" },
      { action: "read", resource: "*.env", effect: "ask" },
      { action: "read", resource: "*.env.*", effect: "ask" },
      { action: "read", resource: "*.env.example", effect: "allow" },
    ]
  }
  return [
    { action: "*", resource: "*", effect: "allow" },
    { action: "read", resource: "*.env", effect: "ask" },
    { action: "read", resource: "*.env.*", effect: "ask" },
    { action: "read", resource: "*.env.example", effect: "allow" },
  ]
}

const RESERVED_HANDLES = new Set([
  "build",
  "plan",
  "general",
  "explore",
  "compaction",
  "title",
  "summary",
  "everyone",
  "team",
])

function redactBot(bot: Bot.Info): Bot.Info {
  if (!bot.voice?.apiKey) return bot
  return {
    ...bot,
    voice: {
      ...bot.voice,
      apiKey: undefined,
      apiKeyConfigured: true,
    },
  }
}

function sortBots(list: readonly Bot.Info[]): Bot.Info[] {
  return [...list].sort((a, b) => {
    if (a.chiefOfStaff !== b.chiefOfStaff) return a.chiefOfStaff ? -1 : 1
    return a.time.created - b.time.created || a.name.localeCompare(b.name)
  })
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const bus = yield* Bus.Service
    const lock = Semaphore.makeUnsafe(1)
    const filepath = path.join(global.data, "bots.json")
    const teamMemoryPath = path.join(global.data, "team-memory.md")

    const readStore = Effect.fnUntraced(function* () {
      const text = yield* fs.readFileStringSafe(filepath).pipe(Effect.orElseSucceed(() => undefined))
      if (!text?.trim()) return [] as Bot.Info[]
      const parsed = Option.getOrUndefined(Schema.decodeUnknownOption(StoredFile)(text))
      return sortBots(parsed?.bots ?? [])
    })

    const readTeamMemory = Effect.fnUntraced(function* () {
      const text = yield* fs.readFileStringSafe(teamMemoryPath).pipe(Effect.orElseSucceed(() => ""))
      return (text ?? "").trimEnd()
    })

    let cache: Bot.Info[] = yield* readStore()
    let teamMemoryCache: string = yield* readTeamMemory()

    const writeTeamMemory = Effect.fnUntraced(function* (next: string) {
      const normalized = next.trim()
      yield* fs.writeWithDirs(teamMemoryPath, normalized ? `${normalized}\n` : "")
      teamMemoryCache = normalized
      yield* bus.publish(Bot.Event.TeamMemoryUpdated, {})
      return normalized
    })

    const persist = Effect.fnUntraced(function* (next: Bot.Info[], botID?: Bot.ID) {
      const sorted = sortBots(next)
      yield* fs.writeWithDirs(filepath, JSON.stringify({ version: 1, bots: sorted }, null, 2) + "\n")
      cache = sorted
      yield* bus.publish(Bot.Event.Updated, { ...(botID ? { botID } : {}) })
      return sorted
    })

    const createLocked = Effect.fnUntraced(function* (input: Bot.CreateInput) {
      const current = yield* readStore()
      const usedIDs = new Set<string>([...RESERVED_HANDLES, ...current.map((item) => String(item.id))])
      const usedHandles = new Set<string>([...RESERVED_HANDLES, ...current.map((item) => item.handle)])
      const baseHandle = input.handle?.trim() || input.id?.trim() || input.name
      const handle = uniqueSlug(baseHandle, usedHandles)
      const idSlug = input.id?.trim() ? uniqueSlug(input.id, usedIDs) : uniqueSlug(handle, usedIDs)
      const id = Agent.ID.make(idSlug)
      const now = Date.now()
      const color = input.color?.trim() || DEFAULT_COLORS[current.length % DEFAULT_COLORS.length]
      const avatar = input.avatar ?? DEFAULT_AVATARS[current.length % DEFAULT_AVATARS.length]
      const info = Bot.Info.make({
        id,
        name: input.name.trim() || handle,
        handle,
        role: input.role?.trim() || "Specialist",
        description: input.description?.trim() || input.role?.trim() || "Specialist AI bot",
        instructions: input.instructions?.trim() || "",
        ...(input.model ? { model: input.model } : {}),
        color,
        avatar,
        ...(input.mood !== undefined ? { mood: input.mood } : {}),
        ...(input.voice ? { voice: input.voice } : {}),
        permissionMode: input.permissionMode ?? "full",
        mode: input.mode ?? "all",
        chiefOfStaff: input.chiefOfStaff ?? false,
        ...(input.memory !== undefined ? { memory: input.memory } : {}),
        ...(input.presetID ? { presetID: input.presetID } : {}),
        ...(input.steps !== undefined ? { steps: input.steps } : {}),
        time: { created: now, updated: now },
      })
      yield* persist([...current, info], id)
      return redactBot(info)
    })

    const installPresetLocked = Effect.fnUntraced(function* (presetID: string) {
      const preset = BOT_PRESETS.find((item) => item.id === presetID)
      if (!preset) return undefined
      const current = yield* readStore()
      const existing = current.find((bot) => bot.presetID === preset.id || String(bot.id) === preset.id)
      if (existing) return existing
      const usedIDs = new Set<string>([...RESERVED_HANDLES, ...current.map((item) => String(item.id))])
      const usedHandles = new Set<string>([...RESERVED_HANDLES, ...current.map((item) => item.handle)])
      const id = Agent.ID.make(uniqueSlug(preset.id, usedIDs))
      const handle = uniqueSlug(preset.handle, usedHandles)
      const now = Date.now()
      const created = Bot.Info.make({
        id,
        name: preset.name,
        handle,
        role: preset.role,
        description: preset.description,
        instructions: preset.instructions,
        color: preset.color,
        ...(preset.avatar ? { avatar: preset.avatar } : {}),
        ...(preset.mood ? { mood: preset.mood } : {}),
        permissionMode: preset.permissionMode,
        mode: "all",
        chiefOfStaff: preset.chiefOfStaff,
        presetID: preset.id,
        time: { created: now, updated: now },
      })
      yield* persist([...current, created], id)
      return redactBot(created)
    })

    return Service.of({
      list: () => Effect.sync(() => cache.map(redactBot)),
      get: (id) =>
        Effect.sync(() => {
          const found = cache.find((bot) => bot.id === id)
          return found ? redactBot(found) : undefined
        }),
      getWithSecrets: (id) => Effect.sync(() => cache.find((bot) => bot.id === id)),
      resolve: (query) =>
        Effect.sync(() => {
          const clean = query.trim().toLowerCase().replace(/^@+/, "")
          if (!clean) return undefined
          const found =
            cache.find((bot) => String(bot.id).toLowerCase() === clean) ??
            cache.find((bot) => bot.handle.toLowerCase() === clean) ??
            cache.find((bot) => bot.name.toLowerCase() === clean)
          return found ? redactBot(found) : undefined
        }),
      presets: () => BOT_PRESETS,
      create: (input) => lock.withPermit(createLocked(input)),
      update: (id, input) =>
        lock.withPermit(
          Effect.gen(function* () {
            const current = yield* readStore()
            const target = current.find((bot) => bot.id === id)
            if (!target) return undefined
            const usedHandles = new Set<string>([
              ...RESERVED_HANDLES,
              ...current.filter((bot) => bot.id !== id).map((bot) => bot.handle),
            ])
            const handle =
              input.handle !== undefined ? uniqueSlug(input.handle, usedHandles) : target.handle
            const nextModel = input.clearModel ? undefined : input.model ?? target.model
            const nextVoice = input.clearVoice
              ? undefined
              : input.voice
                ? {
                    ...input.voice,
                    apiKey:
                      input.voice.apiKey?.trim() ||
                      (input.voice.apiKeyConfigured !== false ? target.voice?.apiKey : undefined),
                  }
                : target.voice
            const updated = Bot.Info.make({
              ...target,
              ...(input.name !== undefined ? { name: input.name.trim() || target.name } : {}),
              handle,
              ...(input.role !== undefined ? { role: input.role.trim() || target.role } : {}),
              ...(input.description !== undefined ? { description: input.description.trim() } : {}),
              ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
              ...(nextModel !== undefined ? { model: nextModel } : {}),
              ...(input.color !== undefined ? { color: input.color.trim() || target.color } : {}),
              ...(input.avatar !== undefined ? { avatar: input.avatar } : {}),
              ...(input.mood !== undefined ? { mood: input.mood } : {}),
              ...(nextVoice !== undefined ? { voice: nextVoice } : {}),
              ...(input.permissionMode !== undefined ? { permissionMode: input.permissionMode } : {}),
              ...(input.mode !== undefined ? { mode: input.mode } : {}),
              ...(input.chiefOfStaff !== undefined ? { chiefOfStaff: input.chiefOfStaff } : {}),
              ...(input.memory !== undefined ? { memory: input.memory } : {}),
              ...(input.steps !== undefined ? { steps: input.steps } : {}),
              time: { created: target.time.created, updated: Date.now() },
            })
            yield* persist(
              current.map((bot) => (bot.id === id ? updated : bot)),
              id,
            )
            return redactBot(updated)
          }),
        ),
      appendMemory: (id, note) =>
        lock.withPermit(
          Effect.gen(function* () {
            const clean = note.trim()
            if (!clean) return undefined
            const current = yield* readStore()
            const target = current.find((bot) => bot.id === id)
            if (!target) return undefined
            const nextMemory = target.memory?.trim() ? `${target.memory.trim()}\n- ${clean}` : `- ${clean}`
            const updated = Bot.Info.make({
              ...target,
              memory: nextMemory,
              time: { created: target.time.created, updated: Date.now() },
            })
            yield* persist(
              current.map((bot) => (bot.id === id ? updated : bot)),
              id,
            )
            return redactBot(updated)
          }),
        ),
      remove: (id) =>
        lock.withPermit(
          Effect.gen(function* () {
            const current = yield* readStore()
            const next = current.filter((bot) => bot.id !== id)
            if (next.length === current.length) return false
            yield* persist(next, id)
            return true
          }),
        ),
      installPreset: (presetID) => lock.withPermit(installPresetLocked(presetID)),
      installDefaultTeam: () =>
        lock.withPermit(
          Effect.gen(function* () {
            const installed: Bot.Info[] = []
            for (const presetID of DEFAULT_TEAM_PRESET_IDS) {
              const bot = yield* installPresetLocked(presetID)
              if (bot) installed.push(bot)
            }
            return installed
          }),
        ),
      teamMemory: () => Effect.sync(() => teamMemoryCache),
      setTeamMemory: (content) => lock.withPermit(writeTeamMemory(content)),
      appendTeamMemory: (note) =>
        lock.withPermit(
          Effect.gen(function* () {
            const clean = note.trim()
            if (!clean) return yield* readTeamMemory()
            const existing = yield* readTeamMemory()
            const next = existing ? `${existing}\n- ${clean}` : `- ${clean}`
            return yield* writeTeamMemory(next)
          }),
        ),
      exportYaml: () => Effect.sync(() => BotYaml.serializeTeamYaml({ bots: cache, teamMemory: teamMemoryCache })),
      importYaml: (yamlText, mode = "merge") =>
        lock.withPermit(
          Effect.gen(function* () {
            const parsed = BotYaml.parseTeamYaml(yamlText)
            if (mode === "replace" && parsed.bots.length === 0) {
              return yield* Effect.fail(new BotYaml.ParseError({ message: "Cannot replace roster with an empty bots list" }))
            }
            const starting = mode === "replace" ? [] : yield* readStore()
            let nextList = [...starting]
            const resultBots: Bot.Info[] = []
            for (const entry of parsed.bots) {
              const matchHandle = (entry.handle ?? "").trim().toLowerCase().replace(/^@+/, "")
              const matchId = (entry.id ?? "").trim().toLowerCase()
              const existing = nextList.find(
                (item) =>
                  (matchId && String(item.id).toLowerCase() === matchId) ||
                  (matchHandle && item.handle.toLowerCase() === matchHandle),
              )
              if (existing && mode === "merge") {
                const updated = Bot.Info.make({
                  ...existing,
                  name: entry.name.trim() || existing.name,
                  role: entry.role?.trim() || existing.role,
                  description: entry.description?.trim() ?? existing.description,
                  instructions: entry.instructions ?? existing.instructions,
                  color: entry.color?.trim() || existing.color,
                  avatar: entry.avatar ?? existing.avatar,
                  ...(entry.mood !== undefined ? { mood: entry.mood } : existing.mood ? { mood: existing.mood } : {}),
                  permissionMode: entry.permissionMode ?? existing.permissionMode,
                  mode: entry.mode ?? existing.mode,
                  chiefOfStaff: entry.chiefOfStaff ?? existing.chiefOfStaff,
                  ...(entry.model !== undefined ? { model: entry.model } : existing.model ? { model: existing.model } : {}),
                  ...(entry.voice !== undefined ? { voice: entry.voice } : existing.voice ? { voice: existing.voice } : {}),
                  ...(entry.memory !== undefined ? { memory: entry.memory } : existing.memory ? { memory: existing.memory } : {}),
                  ...(entry.steps !== undefined ? { steps: entry.steps } : existing.steps ? { steps: existing.steps } : {}),
                  time: { created: existing.time.created, updated: Date.now() },
                })
                nextList = nextList.map((item) => (item.id === existing.id ? updated : item))
                resultBots.push(updated)
                continue
              }
              const usedIDs = new Set<string>([...RESERVED_HANDLES, ...nextList.map((item) => String(item.id))])
              const usedHandles = new Set<string>([...RESERVED_HANDLES, ...nextList.map((item) => item.handle)])
              const baseHandle = entry.handle?.trim() || entry.id?.trim() || entry.name
              const handle = uniqueSlug(baseHandle, usedHandles)
              const idSlug = entry.id?.trim() ? uniqueSlug(entry.id, usedIDs) : uniqueSlug(handle, usedIDs)
              const id = Agent.ID.make(idSlug)
              const now = Date.now()
              const created = Bot.Info.make({
                id,
                name: entry.name.trim() || handle,
                handle,
                role: entry.role?.trim() || "Specialist",
                description: entry.description?.trim() || entry.role?.trim() || "Specialist AI bot",
                instructions: entry.instructions?.trim() || "",
                ...(entry.model ? { model: entry.model } : {}),
                color: entry.color?.trim() || DEFAULT_COLORS[nextList.length % DEFAULT_COLORS.length],
                avatar: entry.avatar ?? DEFAULT_AVATARS[nextList.length % DEFAULT_AVATARS.length],
                ...(entry.mood !== undefined ? { mood: entry.mood } : {}),
                ...(entry.voice ? { voice: entry.voice } : {}),
                permissionMode: entry.permissionMode ?? "full",
                mode: entry.mode ?? "all",
                chiefOfStaff: entry.chiefOfStaff ?? false,
                ...(entry.memory !== undefined ? { memory: entry.memory } : {}),
                ...(entry.presetID ? { presetID: entry.presetID } : {}),
                ...(entry.steps !== undefined ? { steps: entry.steps } : {}),
                time: { created: now, updated: now },
              })
              nextList.push(created)
              resultBots.push(created)
            }
            yield* persist(nextList)
            if (parsed.teamMemory !== undefined) {
              yield* writeTeamMemory(parsed.teamMemory)
            }
            return resultBots.map(redactBot)
          }),
        ),
    })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [FSUtil.node, Global.node, Bus.node],
})
