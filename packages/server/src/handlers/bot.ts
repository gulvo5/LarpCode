import { Bot } from "@opencode/core/bot"
import { BotTts } from "@opencode/core/bot-tts"
import { LocalTts } from "@opencode/core/local-tts"
import { KeyedMutex } from "@opencode/core/effect/keyed-mutex"
import { Location } from "@opencode/core/location"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { AgentNotFoundError, InvalidRequestError, SessionNotFoundError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiSchema } from "effect/http-api"

function readGroup(metadata: unknown): {
  name?: string
  mode?: Bot.GroupMode
  members: string[]
  paused: string[]
} {
  if (!metadata || typeof metadata !== "object") return { members: [], paused: [] }
  const raw = (metadata as Record<string, unknown>).botGroup
  if (!raw || typeof raw !== "object") return { members: [], paused: [] }
  const rec = raw as Record<string, unknown>
  const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : undefined
  const mode =
    rec.mode === "mentions" || rec.mode === "round-robin" || rec.mode === "chief" ? rec.mode : undefined
  const members = Array.isArray(rec.members)
    ? rec.members.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : []
  const paused = Array.isArray(rec.paused)
    ? rec.paused.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : []
  return { ...(name ? { name } : {}), ...(mode ? { mode } : {}), members, paused }
}

function readReactions(metadata: unknown): Record<string, Bot.ReactionEntry[]> {
  if (!metadata || typeof metadata !== "object") return {}
  const raw = (metadata as Record<string, unknown>).reactions
  if (!raw || typeof raw !== "object") return {}
  const out: Record<string, Bot.ReactionEntry[]> = {}
  for (const [msgID, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    out[msgID] = list.filter(
      (entry): entry is Bot.ReactionEntry =>
        !!entry &&
        typeof entry === "object" &&
        typeof (entry as { emoji?: unknown }).emoji === "string" &&
        typeof (entry as { author?: unknown }).author === "string" &&
        typeof (entry as { time?: unknown }).time === "number",
    )
  }
  return out
}

function extractHandles(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const regex = /(?:^|\s)@([a-zA-Z0-9_-]{2,32})/g
  for (const match of text.matchAll(regex)) {
    const clean = match[1]?.toLowerCase()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

/** `bot.*` in the `server.experimental` group. */
export const makeBot = Effect.gen(function* () {
  const bots = yield* Bot.Service
  const sessions = yield* Session.Service
  const scope = yield* Effect.scope
  const sessionLocks = KeyedMutex.makeUnsafe<string>()

  const requireSession = (sessionID: Session.ID) =>
    sessions.get(sessionID).pipe(
      Effect.mapError(
        () => new SessionNotFoundError({ sessionID, message: `Session not found: ${sessionID}` }),
      ),
    )

  const canonicalID = Effect.fnUntraced(function* (query: string) {
    const found = yield* bots.resolve(query)
    return found ? String(found.id) : query.trim().replace(/^@+/, "")
  })

  return {
    list: Effect.fn("BotHandler.list")(function* () {
      return { data: yield* bots.list() }
    }),
    presets: Effect.fn("BotHandler.presets")(function* () {
      return { data: bots.presets() }
    }),
    create: Effect.fn("BotHandler.create")(function* (payload: Bot.CreateInput) {
      if (!payload.name.trim()) {
        return yield* new InvalidRequestError({ message: "Bot name is required", field: "name" })
      }
      const created = yield* bots.create(payload).pipe(Effect.orDie)
      return { data: created }
    }),
    update: Effect.fn("BotHandler.update")(function* (botID: Bot.ID, payload: Bot.UpdateInput) {
      if (payload.name !== undefined && !payload.name.trim()) {
        return yield* new InvalidRequestError({ message: "Bot name cannot be blank", field: "name" })
      }
      const updated = yield* bots.update(botID, payload).pipe(Effect.orDie)
      if (!updated) {
        return yield* new AgentNotFoundError({ agentID: botID, message: `Bot not found: ${botID}` })
      }
      return { data: updated }
    }),
    remove: Effect.fn("BotHandler.remove")(function* (botID: Bot.ID) {
      const removed = yield* bots.remove(botID).pipe(Effect.orDie)
      if (!removed) {
        return yield* new AgentNotFoundError({ agentID: botID, message: `Bot not found: ${botID}` })
      }
      return HttpApiSchema.NoContent.make()
    }),
    installPreset: Effect.fn("BotHandler.installPreset")(function* (presetID: string) {
      const installed = yield* bots.installPreset(presetID).pipe(Effect.orDie)
      if (!installed) {
        return yield* new InvalidRequestError({ message: `Unknown bot preset: ${presetID}`, field: "presetID" })
      }
      return { data: installed }
    }),
    installTeam: Effect.fn("BotHandler.installTeam")(function* () {
      return { data: yield* bots.installDefaultTeam().pipe(Effect.orDie) }
    }),
    teamMemoryGet: Effect.fn("BotHandler.teamMemoryGet")(function* () {
      return { data: { content: yield* bots.teamMemory() } }
    }),
    teamMemorySet: Effect.fn("BotHandler.teamMemorySet")(function* (payload: { readonly content: string }) {
      return { data: { content: yield* bots.setTeamMemory(payload.content).pipe(Effect.orDie) } }
    }),
    exportYaml: Effect.fn("BotHandler.exportYaml")(function* () {
      return { data: { yaml: yield* bots.exportYaml() } }
    }),
    importYaml: Effect.fn("BotHandler.importYaml")(function* (payload: {
      readonly yaml: string
      readonly mode?: "merge" | "replace"
    }) {
      const imported = yield* bots.importYaml(payload.yaml, payload.mode).pipe(
        Effect.catchTag("BotYaml.ParseError", (error) =>
          Effect.fail(new InvalidRequestError({ message: error.message, field: "yaml" })),
        ),
        Effect.orDie,
      )
      return { data: imported }
    }),
    groupSet: Effect.fn("BotHandler.groupSet")(function* (payload: {
      readonly sessionID: Session.ID
      readonly name?: string
      readonly mode?: Bot.GroupMode
      readonly members?: readonly string[]
      readonly paused?: readonly string[]
      readonly addMember?: string
      readonly removeMember?: string
      readonly pauseBot?: string
      readonly resumeBot?: string
    }) {
      return yield* sessionLocks.withLock(payload.sessionID)(
        Effect.gen(function* () {
          const info = yield* requireSession(payload.sessionID)
          const currentMeta = info.metadata ?? {}
          const group = readGroup(currentMeta)
          const memberSet = new Set<string>()
          for (const item of payload.members ?? group.members) {
            const key = yield* canonicalID(item)
            if (key) memberSet.add(key)
          }
          const pausedSet = new Set<string>()
          for (const item of payload.paused ?? group.paused) {
            const key = yield* canonicalID(item)
            if (key) pausedSet.add(key)
          }

          if (payload.addMember?.trim()) {
            const key = yield* canonicalID(payload.addMember)
            if (key) memberSet.add(key)
          }
          if (payload.removeMember?.trim()) {
            const key = yield* canonicalID(payload.removeMember)
            if (key) {
              memberSet.delete(key)
              pausedSet.delete(key)
            }
          }
          if (payload.pauseBot?.trim()) {
            const key = yield* canonicalID(payload.pauseBot)
            if (key) pausedSet.add(key)
          }
          if (payload.resumeBot?.trim()) {
            const raw = payload.resumeBot.trim()
            if (raw.toLowerCase() === "everyone" || raw.toLowerCase() === "all") {
              pausedSet.clear()
            }
            if (raw.toLowerCase() !== "everyone" && raw.toLowerCase() !== "all") {
              const key = yield* canonicalID(raw)
              if (key) pausedSet.delete(key)
            }
          }

          const nextName = payload.name !== undefined ? payload.name.trim() || undefined : group.name
          const nextMode = payload.mode ?? group.mode
          const nextGroup: Bot.GroupState = {
            ...(nextName ? { name: nextName } : {}),
            ...(nextMode ? { mode: nextMode } : {}),
            members: [...memberSet],
            paused: [...pausedSet],
          }
          yield* sessions
            .setMetadata({
              sessionID: payload.sessionID,
              metadata: { ...currentMeta, botGroup: nextGroup },
            })
            .pipe(
              Effect.mapError(
                () =>
                  new SessionNotFoundError({
                    sessionID: payload.sessionID,
                    message: `Session not found: ${payload.sessionID}`,
                  }),
              ),
            )
          return { data: nextGroup }
        }),
      )
    }),
    react: Effect.fn("BotHandler.react")(function* (payload: {
      readonly sessionID: Session.ID
      readonly messageID: SessionMessage.ID
      readonly emoji: Bot.ReactionEmoji
      readonly author?: string
    }) {
      return yield* sessionLocks.withLock(payload.sessionID)(
        Effect.gen(function* () {
          const info = yield* requireSession(payload.sessionID)
          const currentMeta = info.metadata ?? {}
          const reactions = readReactions(currentMeta)
          const author = payload.author?.trim() || "operator"
          const currentList = reactions[payload.messageID] ?? []
          const same = currentList.find((entry) => entry.author === author && entry.emoji === payload.emoji)
          const filtered = currentList.filter((entry) => entry.author !== author)
          const nextList = same
            ? filtered
            : [...filtered, { emoji: payload.emoji, author, time: Date.now() }]
          const nextReactions = { ...reactions, [payload.messageID]: nextList }
          if (nextList.length === 0) delete nextReactions[payload.messageID]

          yield* sessions
            .setMetadata({
              sessionID: payload.sessionID,
              metadata: { ...currentMeta, reactions: nextReactions },
            })
            .pipe(
              Effect.mapError(
                () =>
                  new SessionNotFoundError({
                    sessionID: payload.sessionID,
                    message: `Session not found: ${payload.sessionID}`,
                  }),
              ),
            )
          return { data: { messageID: payload.messageID, reactions: nextList } }
        }),
      )
    }),
    tts: Effect.fn("BotHandler.tts")(function* (payload: {
      readonly text: string
      readonly botID?: Bot.ID
      readonly voiceConfig?: Bot.VoiceConfig
    }) {
      const bot = payload.botID ? yield* bots.getWithSecrets(payload.botID) : undefined
      let effectiveVoice =
        payload.voiceConfig && bot?.voice
          ? {
              ...payload.voiceConfig,
              apiKey: payload.voiceConfig.apiKey?.trim() || bot.voice.apiKey,
            }
          : payload.voiceConfig ?? bot?.voice

      if (effectiveVoice && !effectiveVoice.apiKey?.trim() && effectiveVoice.engine !== "system") {
        const roster = yield* bots.list()
        for (const member of roster) {
          if (member.voice?.engine !== effectiveVoice.engine || !member.voice.apiKeyConfigured) continue
          const full = yield* bots.getWithSecrets(member.id)
          if (full?.voice?.apiKey?.trim()) {
            effectiveVoice = { ...effectiveVoice, apiKey: full.voice.apiKey.trim() }
            break
          }
        }
      }

      if (!effectiveVoice || (effectiveVoice.engine === "system" && !effectiveVoice.voice?.trim())) {
        const [installedLocal, localCfg] = yield* Effect.promise(() =>
          Promise.all([LocalTts.listInstalledVoiceIDs(), LocalTts.readConfig()]),
        )
        if (installedLocal.length > 0 || localCfg.autoDownload) {
          const pickedVoice = bot
            ? LocalTts.pickDiverseVoiceForBot({
                name: bot.name,
                handle: bot.handle,
                installedIDs: installedLocal,
                defaultVoice: localCfg.defaultVoice,
              })
            : localCfg.defaultVoice
          effectiveVoice = {
            engine: "local",
            ...(pickedVoice ? { voice: pickedVoice } : {}),
          }
        }
      }

      const synthesized = yield* Effect.tryPromise({
        try: () => BotTts.synthesize({ text: payload.text, voiceConfig: effectiveVoice }),
        catch: (error) =>
          new InvalidRequestError({
            message: error instanceof Error ? error.message : String(error),
          }),
      })
      return { data: synthesized }
    }),
    ttsVoices: Effect.fn("BotHandler.ttsVoices")(function* (payload: {
      readonly engine: Bot.VoiceEngine
      readonly botID?: Bot.ID
      readonly endpoint?: string
      readonly apiKey?: string
    }) {
      const bot = payload.botID ? yield* bots.getWithSecrets(payload.botID) : undefined
      let resolvedKey = payload.apiKey?.trim() || (bot?.voice?.engine === payload.engine ? bot.voice.apiKey?.trim() : "")
      if (!resolvedKey && payload.engine !== "system") {
        const roster = yield* bots.list()
        for (const member of roster) {
          if (member.voice?.engine !== payload.engine || !member.voice.apiKeyConfigured) continue
          const full = yield* bots.getWithSecrets(member.id)
          if (full?.voice?.apiKey?.trim()) {
            resolvedKey = full.voice.apiKey.trim()
            break
          }
        }
      }
      const listed = yield* Effect.tryPromise({
        try: () =>
          BotTts.listVoices({
            engine: payload.engine,
            endpoint: payload.endpoint?.trim() || (bot?.voice?.engine === payload.engine ? bot.voice.endpoint : undefined),
            apiKey: resolvedKey || undefined,
          }),
        catch: (error) =>
          new InvalidRequestError({
            message: error instanceof Error ? error.message : String(error),
          }),
      })
      return { data: listed }
    }),
    localTtsStatus: Effect.fn("BotHandler.localTtsStatus")(function* (query?: { readonly extended?: string }) {
      const status = yield* Effect.promise(() =>
        LocalTts.getStatus({ includeExtended: query?.extended === "true" }),
      )
      return { data: status }
    }),
    localTtsInstall: Effect.fn("BotHandler.localTtsInstall")(function* (payload: {
      readonly mode: "best" | "runtime" | "model"
      readonly modelID?: string
      readonly autoConfigureBots?: boolean
      readonly overwriteCloudBots?: boolean
    }) {
      const { statusPromise } = LocalTts.startInstall({
        mode: payload.mode,
        modelID: payload.modelID,
      })

      const applyAssigned = Effect.gen(function* () {
        const installedIDs = yield* Effect.promise(() => LocalTts.listInstalledVoiceIDs())
        const cfg = yield* Effect.promise(() => LocalTts.readConfig())
        const roster = yield* bots.list()
        for (const member of roster) {
          if (
            !payload.overwriteCloudBots &&
            member.voice?.engine &&
            member.voice.engine !== "system" &&
            member.voice.engine !== "local" &&
            member.voice.engine !== "chatterbox"
          ) {
            continue
          }
          const voiceID = LocalTts.pickDiverseVoiceForBot({
            name: member.name,
            handle: member.handle,
            installedIDs,
            defaultVoice: payload.modelID?.trim() || cfg.defaultVoice,
          })
          yield* bots
            .update(member.id, {
              voice: {
                engine: "local",
                ...(voiceID ? { voice: voiceID } : {}),
                ...(member.voice?.rate ? { rate: member.voice.rate } : {}),
                autoSpeak: member.voice?.autoSpeak ?? false,
              },
            })
            .pipe(Effect.ignore)
        }
      })

      yield* Effect.gen(function* () {
        yield* Effect.promise(() => statusPromise)
        if (payload.autoConfigureBots) {
          yield* applyAssigned
        }
      }).pipe(Effect.ignore, Effect.forkIn(scope, { startImmediately: true }))

      const immediate = yield* Effect.promise(() => LocalTts.getStatus())
      return { data: immediate }
    }),
    localTtsConfig: Effect.fn("BotHandler.localTtsConfig")(function* (payload: {
      readonly autoDownload?: boolean
      readonly defaultVoice?: string
      readonly applyToBots?: boolean
      readonly overwriteCloudBots?: boolean
    }) {
      if (payload.autoDownload !== undefined || payload.defaultVoice !== undefined) {
        yield* Effect.promise(() =>
          LocalTts.saveConfig({
            ...(payload.autoDownload !== undefined ? { autoDownload: payload.autoDownload } : {}),
            ...(payload.defaultVoice !== undefined ? { defaultVoice: payload.defaultVoice } : {}),
          }),
        )
      }

      let configuredBots = 0
      if (payload.applyToBots) {
        const installedIDs = yield* Effect.promise(() => LocalTts.listInstalledVoiceIDs())
        const cfg = yield* Effect.promise(() => LocalTts.readConfig())
        const roster = yield* bots.list()
        for (const member of roster) {
          if (
            !payload.overwriteCloudBots &&
            member.voice?.engine &&
            member.voice.engine !== "system" &&
            member.voice.engine !== "local" &&
            member.voice.engine !== "chatterbox"
          ) {
            continue
          }
          const voiceID = LocalTts.pickDiverseVoiceForBot({
            name: member.name,
            handle: member.handle,
            installedIDs,
            defaultVoice: payload.defaultVoice?.trim() || cfg.defaultVoice,
          })
          const updated = yield* bots
            .update(member.id, {
              voice: {
                engine: "local",
                ...(voiceID ? { voice: voiceID } : {}),
                ...(member.voice?.rate ? { rate: member.voice.rate } : {}),
                autoSpeak: member.voice?.autoSpeak ?? false,
              },
            })
            .pipe(Effect.orElseSucceed(() => undefined))
          if (updated) configuredBots += 1
        }
      }

      const status = yield* Effect.promise(() => LocalTts.getStatus())
      return { data: { status, configuredBots } }
    }),
    localTtsRemove: Effect.fn("BotHandler.localTtsRemove")(function* (payload: { readonly modelID: string }) {
      const status = yield* Effect.promise(() => LocalTts.removeVoiceModel(payload.modelID))
      return { data: status }
    }),
    groupCreate: Effect.fn("BotHandler.groupCreate")(function* (payload: {
      readonly directory?: string
      readonly name?: string
      readonly mode?: Bot.GroupMode
      readonly members: readonly string[]
    }) {
      const canonicalMembers: string[] = []
      let leadBot: Bot.Info | undefined
      for (const raw of payload.members) {
        const resolved = yield* bots.resolve(raw)
        if (!resolved) continue
        const key = String(resolved.id)
        if (canonicalMembers.includes(key)) continue
        canonicalMembers.push(key)
        if (!leadBot || resolved.chiefOfStaff) leadBot = resolved
      }
      if (canonicalMembers.length === 0) {
        return yield* new InvalidRequestError({
          message: "Select at least one bot to create a group chat.",
          field: "members",
        })
      }
      const mode: Bot.GroupMode = payload.mode ?? "mentions"
      const groupName = payload.name?.trim() || `Team (${canonicalMembers.map((id) => `@${id}`).slice(0, 3).join(", ")})`
      const botGroup: Bot.GroupState = {
        name: groupName,
        mode,
        members: canonicalMembers,
        paused: [],
      }
      const location = Location.Ref.make({
        directory: AbsolutePath.make(payload.directory?.trim() || process.cwd()),
      })
      const created = yield* sessions
        .create({
          location,
          title: groupName,
          ...(leadBot ? { agent: leadBot.id, ...(leadBot.model ? { model: leadBot.model } : {}) } : {}),
          metadata: { botGroup },
        })
        .pipe(
          Effect.mapError((error) => new InvalidRequestError({ message: String(error) })),
        )
      return { data: { session: created, group: botGroup } }
    }),
    groupPrompt: Effect.fn("BotHandler.groupPrompt")(function* (payload: {
      readonly sessionID: Session.ID
      readonly text: string
      readonly bots?: readonly string[]
      readonly author?: Record<string, unknown>
    }) {
      const text = payload.text.trim()
      if (!text) {
        return yield* new InvalidRequestError({ message: "Message text is required", field: "text" })
      }
      const info = yield* requireSession(payload.sessionID)
      const roster = yield* bots.list()
      const group = readGroup(info.metadata)
      const pausedSet = new Set(group.paused.map((item) => item.toLowerCase()))

      const resolveActiveBot = (query: string) => {
        const clean = query.trim().toLowerCase().replace(/^@+/, "")
        const found = roster.find(
          (b) =>
            String(b.id).toLowerCase() === clean ||
            b.handle.toLowerCase() === clean ||
            b.name.toLowerCase() === clean,
        )
        if (!found) return undefined
        if (pausedSet.has(String(found.id).toLowerCase()) || pausedSet.has(found.handle.toLowerCase())) {
          return undefined
        }
        return found
      }

      const poolIDs = group.members.length > 0 ? group.members : roster.map((b) => String(b.id))
      const poolBots = poolIDs.map(resolveActiveBot).filter((b): b is Bot.Info => b !== undefined)
      const selectedBots: Bot.Info[] = []
      const pushUnique = (bot: Bot.Info | undefined) => {
        if (!bot || selectedBots.some((item) => item.id === bot.id)) return
        selectedBots.push(bot)
      }

      if (payload.bots && payload.bots.length > 0) {
        payload.bots.forEach((id) => pushUnique(resolveActiveBot(id)))
      }
      if (selectedBots.length === 0) {
        const handles = extractHandles(text)
        const broadcast = handles.some((h) => h === "everyone" || h === "all" || h === "team")
        if (broadcast) poolBots.forEach(pushUnique)
        if (!broadcast) handles.forEach((h) => pushUnique(resolveActiveBot(h)))
      }
      if (selectedBots.length === 0 && group.mode === "round-robin") {
        poolBots.forEach(pushUnique)
      }
      if (selectedBots.length === 0 && group.mode === "chief") {
        pushUnique(poolBots.find((b) => b.chiefOfStaff) ?? poolBots[0])
      }
      if (selectedBots.length === 0) {
        const activeAgentBot = info.agent ? resolveActiveBot(String(info.agent)) : undefined
        pushUnique(activeAgentBot ?? poolBots[0])
      }

      if (selectedBots.length === 0) {
        return yield* new InvalidRequestError({
          message: "All selected group bots are currently paused or unavailable.",
        })
      }

      const [first, ...rest] = selectedBots
      if (!first) {
        return yield* new InvalidRequestError({ message: "No active bot available." })
      }

      yield* sessions.switchAgent({ sessionID: payload.sessionID, agent: first.id }).pipe(Effect.ignore)
      if (first.model) {
        yield* sessions.switchModel({ sessionID: payload.sessionID, model: first.model }).pipe(Effect.ignore)
      }

      const promptMeta = payload.author ? { author: payload.author } : undefined
      yield* sessions
        .prompt({
          sessionID: payload.sessionID,
          text,
          ...(promptMeta ? { metadata: promptMeta } : {}),
        })
        .pipe(
          Effect.mapError((error) => new InvalidRequestError({ message: String(error) })),
        )

      if (rest.length > 0) {
        yield* Effect.gen(function* () {
          yield* sessions.wait(payload.sessionID).pipe(Effect.ignore)
          for (const nextBot of rest) {
            const latest = yield* sessions.get(payload.sessionID).pipe(Effect.orElseSucceed(() => undefined))
            if (!latest) break
            const latestGroup = readGroup(latest.metadata)
            const nowPaused = new Set(latestGroup.paused.map((item) => item.toLowerCase()))
            if (
              nowPaused.has(String(nextBot.id).toLowerCase()) ||
              nowPaused.has(nextBot.handle.toLowerCase())
            ) {
              continue
            }
            yield* sessions.switchAgent({ sessionID: payload.sessionID, agent: nextBot.id }).pipe(Effect.ignore)
            if (nextBot.model) {
              yield* sessions.switchModel({ sessionID: payload.sessionID, model: nextBot.model }).pipe(Effect.ignore)
            }
            yield* sessions
              .synthetic({
                sessionID: payload.sessionID,
                text: `Group room turn for @${nextBot.handle} (${nextBot.name} — ${nextBot.role}). Respond concisely to the operator's request above and coordinate with prior teammates.`,
                description: `@${nextBot.handle} group turn`,
                metadata: {
                  source: "bot-group",
                  silent: true,
                  botID: String(nextBot.id),
                  handle: nextBot.handle,
                },
                delivery: "queue",
              })
              .pipe(Effect.ignore)
            yield* sessions.wait(payload.sessionID).pipe(Effect.ignore)
          }
        }).pipe(Effect.ignore, Effect.forkIn(scope, { startImmediately: true }))
      }

      return {
        data: {
          dispatchedBots: selectedBots.map((b) => String(b.id)),
        },
      }
    }),
    thread: Effect.fn("BotHandler.thread")(function* (payload: {
      readonly parentSessionID: Session.ID
      readonly botID: string
      readonly createIfMissing?: boolean
    }) {
      const parent = yield* requireSession(payload.parentSessionID)
      const bot = yield* bots.resolve(payload.botID)
      if (!bot) {
        return yield* new AgentNotFoundError({
          agentID: payload.botID,
          message: `Bot not found: ${payload.botID}`,
        })
      }
      const existingList = yield* sessions
        .list({ parentID: payload.parentSessionID, limit: 100 })
        .pipe(Effect.orElseSucceed(() => ({ data: [], cursor: {} })))
      const found = existingList.data.find(
        (child) =>
          !child.time.archived &&
          child.metadata?.threadKind === "bot-chat" &&
          (child.metadata?.botID === String(bot.id) || String(child.agent ?? "") === String(bot.id)),
      )
      const inheritedModel = bot.model ?? parent.model
      if (found) {
        if (!found.model && inheritedModel) {
          yield* sessions.switchModel({ sessionID: found.id, model: inheritedModel }).pipe(Effect.ignore)
        }
        return { data: found }
      }
      if (payload.createIfMissing === false) {
        return yield* new SessionNotFoundError({
          sessionID: payload.parentSessionID,
          message: `No direct chat thread found for @${bot.handle}`,
        })
      }
      const created = yield* sessions
        .create({
          parentID: payload.parentSessionID,
          title: `@${bot.handle} · ${bot.name}`,
          agent: bot.id,
          ...(inheritedModel ? { model: inheritedModel } : {}),
          metadata: {
            threadKind: "bot-chat",
            botID: String(bot.id),
            botHandle: bot.handle,
            botName: bot.name,
          },
        })
        .pipe(
          Effect.mapError((error) => new InvalidRequestError({ message: String(error) })),
        )
      return { data: created }
    }),
  }
})
