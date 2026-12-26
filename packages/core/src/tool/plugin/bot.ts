export * as BotTools from "./bot.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Schema } from "effect"
import { Agent } from "../../agent.js"
import { Bot } from "../../bot.js"
import { Config } from "../../config.js"
import { Job } from "../../job.js"
import { Model } from "../../model.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { SessionMessage } from "../../session/message.js"
import { SessionSchema } from "../../session/schema.js"
import { SubagentDepth } from "../../session/subagent-depth.js"
import { SubagentJob } from "../../session/subagent-job.js"

const MAX_PARALLEL_ASSIGNMENTS = 8

const ListBotsInput = Schema.Struct({})
const ListBotsOutput = Schema.Struct({
  count: Schema.Number,
  output: Schema.String,
})

const CoordinateItem = Schema.Struct({
  bot: Schema.String.annotate({
    description: "Target bot @handle, ID, name, or built-in subagent ID (e.g. scout, dev, vera, explore).",
  }),
  task: Schema.String.annotate({
    description: "Clear, self-contained task assignment for this bot.",
  }),
  title: Schema.optionalKey(Schema.String).annotate({
    description: "Short 3-5 word label shown for the child thread.",
  }),
  sessionID: Schema.optionalKey(SessionSchema.ID).annotate({
    description: "Optional existing child session ID to continue an earlier bot conversation.",
  }),
  model: Schema.optionalKey(Schema.String).annotate({
    description: 'Optional "providerID/modelID" or "providerID/modelID#variant" override.',
  }),
})

const CoordinateInput = Schema.Struct({
  assignments: Schema.Array(CoordinateItem).annotate({
    description: "One or more bot assignments to launch in parallel (1 to 8).",
  }),
})

const CoordinateOutput = Schema.Struct({
  launched: Schema.Array(
    Schema.Struct({
      bot: Schema.String,
      handle: Schema.String,
      sessionID: SessionSchema.ID,
      status: Schema.Literal("running"),
    }),
  ),
  output: Schema.String,
})

const AssignmentStatusInput = Schema.Struct({
  sessionIDs: Schema.optionalKey(Schema.Array(SessionSchema.ID)).annotate({
    description: "Optional list of child bot session IDs to inspect. Omit to inspect all child sessions here.",
  }),
})

const AssignmentStatusOutput = Schema.Struct({
  count: Schema.Number,
  output: Schema.String,
})

const BotMemoryInput = Schema.Struct({
  action: Schema.Literals(["read", "append", "replace"]).annotate({
    description: "Read current persistent notes for this bot, append a note, or replace notes.",
  }),
  content: Schema.optionalKey(Schema.String).annotate({
    description: "Note text to append or write (required for append/replace).",
  }),
})

const BotMemoryOutput = Schema.Struct({
  output: Schema.String,
})

const TeamMemoryInput = Schema.Struct({
  action: Schema.Literals(["read", "append", "replace"]).annotate({
    description: "Read shared team memory seen by all bots, append a team note, or replace shared notes.",
  }),
  content: Schema.optionalKey(Schema.String).annotate({
    description: "Team knowledge text to append or replace.",
  }),
})

const PauseGroupBotInput = Schema.Struct({
  action: Schema.Literals(["pause", "resume"]).annotate({
    description: "Pause or resume a bot inside the current group room without stopping other bots.",
  }),
  bot: Schema.String.annotate({
    description: "Bot @handle, ID, or `everyone` to pause/resume all teammates.",
  }),
})

const CreateSpecialistBotInput = Schema.Struct({
  name: Schema.String.annotate({ description: "Display name for the new specialist bot." }),
  handle: Schema.optionalKey(Schema.String).annotate({ description: "Unique @handle slug." }),
  role: Schema.optionalKey(Schema.String).annotate({ description: "Short specialty title." }),
  description: Schema.optionalKey(Schema.String).annotate({ description: "When to delegate to this bot." }),
  instructions: Schema.optionalKey(Schema.String).annotate({ description: "System persona & rules (Soul)." }),
  color: Schema.optionalKey(Schema.String).annotate({ description: "Hex accent color." }),
  avatar: Schema.optionalKey(Bot.AvatarShape).annotate({ description: "Procedural bot avatar shape." }),
  permissionMode: Schema.optionalKey(Bot.PermissionPreset).annotate({ description: "Permission preset." }),
  model: Schema.optionalKey(Schema.String).annotate({ description: 'Optional "providerID/modelID" override.' }),
})

const ConfigureBotInput = Schema.Struct({
  bot: Schema.optionalKey(Schema.String).annotate({
    description: "Target bot @handle or ID (Chief can update teammates; any bot can omit or target itself during /setup).",
  }),
  name: Schema.optionalKey(Schema.String),
  handle: Schema.optionalKey(Schema.String),
  role: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  instructions: Schema.optionalKey(Schema.String),
  color: Schema.optionalKey(Schema.String),
  avatar: Schema.optionalKey(Bot.AvatarShape),
  permissionMode: Schema.optionalKey(Bot.PermissionPreset),
  model: Schema.optionalKey(Schema.String).annotate({ description: 'Optional "providerID/modelID" or "inherit".' }),
  memory: Schema.optionalKey(Schema.String),
  mood: Schema.optionalKey(Bot.AvatarMood),
  chiefOfStaff: Schema.optionalKey(Schema.Boolean),
  steps: Schema.optionalKey(Schema.Int),
  clearMemory: Schema.optionalKey(Schema.Boolean),
})

export const Plugin = {
  id: "opencode.tool.bot",
  effect: Effect.fn("BotTools.Plugin")(function* (ctx: Context) {
    const bots = yield* Bot.Service
    const agents = yield* Agent.Service
    const sessions = yield* Session.Service
    const jobs = yield* Job.Service
    const config = yield* Config.Service
    const permission = yield* Permission.Service
    const models = yield* Model.Service
    const subagents = yield* SubagentJob.Service

    const resolveTargetAgent = Effect.fnUntraced(function* (query: string) {
      const bot = yield* bots.resolve(query)
      if (bot) {
        const agent = yield* agents.get(bot.id)
        if (agent) return { bot, agent }
      }
      const fallback = yield* agents.resolve(query)
      if (!fallback) return undefined
      return { bot: undefined, agent: fallback }
    })

    const resolveOverrideModel = Effect.fnUntraced(function* (raw: string) {
      const ref = yield* Effect.try({
        try: () => Model.Ref.parse(raw),
        catch: () =>
          new ToolFailure({
            message: `Invalid model "${raw}". Expected "providerID/modelID" or "providerID/modelID#variant".`,
          }),
      })
      const model = (yield* models.available()).find(
        (m) => m.providerID === ref.providerID && m.id === ref.id,
      )
      if (!model) {
        const other = (yield* models.available(["image", "video", "decision"])).find(
          (m) => m.providerID === ref.providerID && m.id === ref.id,
        )
        return yield* new ToolFailure({
          message: other
            ? `Model "${ref.providerID}/${ref.id}" is ${other.type === "image" ? "an image" : other.type === "video" ? "a video" : "a decision"} model; bots need a chat model.`
            : `Model "${ref.providerID}/${ref.id}" is unavailable.`,
        })
      }
      if (ref.variant !== undefined && !model.variants.some((v) => v.id === ref.variant)) {
        return yield* new ToolFailure({
          message:
            model.variants.length === 0
              ? `Model "${ref.providerID}/${ref.id}" has no variants. Omit the variant.`
              : `Variant "${ref.variant}" is not available for "${ref.providerID}/${ref.id}". Available: ${model.variants.map((v) => v.id).join(", ")}.`,
        })
      }
      return ref
    })

    const ancestorAgentIDs = Effect.fnUntraced(function* (parent: SessionSchema.Info) {
      const seenAgents = new Set<string>(parent.agent ? [String(parent.agent)] : [])
      let cursor: SessionSchema.Info = parent
      for (let hop = 0; hop < 12; hop++) {
        if (!cursor.parentID) break
        const upper: SessionSchema.Info | undefined = yield* sessions
          .get(cursor.parentID)
          .pipe(Effect.option, Effect.map(Option.getOrUndefined))
        if (!upper) break
        if (upper.agent) seenAgents.add(String(upper.agent))
        cursor = upper
      }
      return seenAgents
    })

    yield* ctx.tool.transform((editor) => {
      editor.add({
        name: "list_bots",
        options: { codemode: false },
        description:
          "List configured specialist bots and built-in subagents (with @handles, roles, specialties, and models) available for `coordinate_bots`.",
        input: ListBotsInput,
        output: ListBotsOutput,
        execute: () =>
          Effect.gen(function* () {
            const roster = yield* bots.list()
            const allAgents = yield* agents.list()
            const builtIn = allAgents.filter(
              (a) => !a.hidden && a.mode === "subagent" && !roster.some((b) => String(b.id) === String(a.id)),
            )
            const rows = [
              ...roster.map((bot) => ({
                id: bot.id,
                handle: `@${bot.handle}`,
                name: bot.name,
                role: bot.role,
                chiefOfStaff: bot.chiefOfStaff,
                description: bot.description,
                model: bot.model ? `${bot.model.providerID}/${bot.model.id}` : "inherit",
              })),
              ...builtIn.map((agent) => ({
                id: agent.id,
                handle: `@${agent.id}`,
                name: agent.name,
                role: "Built-in subagent",
                chiefOfStaff: false,
                description: agent.description ?? "",
                model: agent.model ? `${agent.model.providerID}/${agent.model.id}` : "inherit",
              })),
            ]
            const text =
              rows.length === 0
                ? "No custom bots installed yet (use Settings → Bots to create or install Ready Bots), or delegate to built-in @explore / @general via subagent."
                : JSON.stringify(rows, null, 2)
            return {
              output: { count: rows.length, output: text },
              content: text,
            }
          }),
      })

      editor.add({
        name: "coordinate_bots",
        options: { codemode: false },
        description: [
          "Launch or follow up with one or more specialist bots in parallel (multi-agent bot orchestration).",
          "Each bot executes in its own isolated child session and reports back automatically as a `<background-result kind=\"subagent\">` message.",
          "Self-delegation and ping-pong ancestor loops are blocked automatically.",
        ].join("\n"),
        input: CoordinateInput,
        output: CoordinateOutput,
        execute: (input, context) =>
          Effect.gen(function* () {
            if (input.assignments.length === 0) {
              return yield* new ToolFailure({ message: "Provide at least one bot assignment." })
            }
            if (input.assignments.length > MAX_PARALLEL_ASSIGNMENTS) {
              return yield* new ToolFailure({
                message: `Too many parallel assignments (${input.assignments.length}). Max is ${MAX_PARALLEL_ASSIGNMENTS}.`,
              })
            }

            const parent = yield* sessions
              .get(context.sessionID)
              .pipe(
                Effect.mapError(
                  (error) => new ToolFailure({ message: `Parent session not found: ${context.sessionID}`, error }),
                ),
              )

            const limit = yield* SubagentDepth.reached(parent, sessions, config).pipe(
              Effect.mapError(
                (error) => new ToolFailure({ message: `Parent session not found: ${error.sessionID}`, error }),
              ),
            )
            if (limit !== undefined) {
              return yield* new ToolFailure({
                message: `Subagent depth limit reached (${limit}). Increase "experimental.subagent_depth" to allow deeper nesting.`,
              })
            }

            const ancestors = yield* ancestorAgentIDs(parent)
            const groupObj =
              parent.metadata && typeof parent.metadata.botGroup === "object" && parent.metadata.botGroup
                ? (parent.metadata.botGroup as Record<string, unknown>)
                : undefined
            const pausedHandles = new Set(
              Array.isArray(groupObj?.paused)
                ? groupObj.paused
                    .filter((item): item is string => typeof item === "string")
                    .map((item) => item.toLowerCase())
                : [],
            )
            const groupMembers = new Set(
              Array.isArray(groupObj?.members)
                ? groupObj.members
                    .filter((item): item is string => typeof item === "string")
                    .map((item) => item.toLowerCase())
                : [],
            )

            const prepared = yield* Effect.forEach(input.assignments, (item) =>
              Effect.gen(function* () {
                const resolved = yield* resolveTargetAgent(item.bot)
                if (!resolved) {
                  return yield* new ToolFailure({
                    message: `Unknown bot "${item.bot}". Call list_bots first to see valid handles and IDs.`,
                  })
                }
                const { bot, agent } = resolved
                if (groupMembers.size > 0) {
                  const inGroup =
                    groupMembers.has(String(agent.id).toLowerCase()) ||
                    (bot !== undefined &&
                      (groupMembers.has(String(bot.id).toLowerCase()) || groupMembers.has(bot.handle.toLowerCase())))
                  if (!inGroup) {
                    return yield* new ToolFailure({
                      message: `Bot "${agent.name}" (@${bot?.handle ?? agent.id}) is not a member of this group room.`,
                    })
                  }
                }
                if (
                  pausedHandles.has(String(agent.id).toLowerCase()) ||
                  (bot && pausedHandles.has(bot.handle.toLowerCase()))
                ) {
                  return yield* new ToolFailure({
                    message: `Bot "${agent.name}" (@${bot?.handle ?? agent.id}) is paused in this group. Resume it first before delegating.`,
                  })
                }
                if (agent.mode === "primary") {
                  return yield* new ToolFailure({ message: `Agent "${agent.name}" cannot run as a delegated bot.` })
                }
                if (String(agent.id) === String(parent.agent) || ancestors.has(String(agent.id))) {
                  return yield* new ToolFailure({
                    message: `Cannot delegate to "${agent.name}" (${agent.id}) because it is already an active ancestor in this delegation chain.`,
                  })
                }
                yield* permission
                  .assert({
                    action: "subagent",
                    resources: [agent.id],
                    save: [agent.id],
                    ...Permission.invocation(context),
                  })
                  .pipe(Effect.mapError((error) => new ToolFailure({ message: `Delegation denied: ${agent.id}`, error })))

                const existing =
                  item.sessionID === undefined
                    ? undefined
                    : yield* sessions
                        .get(item.sessionID)
                        .pipe(
                          Effect.mapError(
                            (error) => new ToolFailure({ message: `Bot thread not found: ${item.sessionID}`, error }),
                          ),
                        )
                if (existing !== undefined && existing.parentID !== context.sessionID) {
                  return yield* new ToolFailure({
                    message: `Session ${existing.id} is not a child thread of this session.`,
                  })
                }
                const overrideModel = item.model ? yield* resolveOverrideModel(item.model) : undefined
                return { item, bot, agent, existing, overrideModel }
              }),
            )

            const launched: Array<{
              readonly bot: string
              readonly handle: string
              readonly sessionID: SessionSchema.ID
              readonly status: "running"
            }> = []

            for (const entry of prepared) {
              const title = entry.item.title?.trim() || `${entry.agent.name}: ${entry.item.task.slice(0, 42)}`
              if (entry.existing) {
                const switched = entry.existing.agent !== entry.agent.id
                const model = entry.overrideModel ?? (switched ? entry.agent.model : undefined)
                yield* Effect.all([
                  switched ? sessions.switchAgent({ sessionID: entry.existing.id, agent: entry.agent.id }) : Effect.void,
                  model === undefined ? Effect.void : sessions.switchModel({ sessionID: entry.existing.id, model }),
                ]).pipe(
                  Effect.mapError(
                    (error) =>
                      new ToolFailure({ message: `Failed to update bot thread ${entry.existing!.id}`, error }),
                  ),
                )
              }

              const child =
                entry.existing ??
                (yield* sessions
                  .create({
                    parentID: context.sessionID,
                    title,
                    agent: entry.agent.id,
                    model: entry.overrideModel ?? entry.agent.model ?? parent.model,
                  })
                  .pipe(
                    Effect.mapError(
                      (error) => new ToolFailure({ message: `Failed creating bot thread: ${context.sessionID}`, error }),
                    ),
                  ))

              const running =
                entry.existing !== undefined &&
                ((yield* sessions.active).has(entry.existing.id) || (yield* jobs.get(entry.existing.id))?.status === "running")

              yield* context.progress({ sessionID: child.id, status: "running" })

              yield* sessions
                .prompt({
                  sessionID: child.id,
                  text:
                    entry.existing === undefined
                      ? `Assigned by coordinator:\n${entry.item.task}`
                      : entry.item.task,
                  ...(running ? {} : { resume: false }),
                })
                .pipe(
                  Effect.mapError(
                    (error) => new ToolFailure({ message: `Failed prompting bot ${entry.agent.name}`, error }),
                  ),
                )

              if (!running) {
                yield* subagents.start({
                  kind: "subagent",
                  parentSessionID: context.sessionID,
                  childSessionID: child.id,
                  agent: entry.agent.name,
                  description: title,
                })
              }

              launched.push({
                bot: entry.agent.name,
                handle: entry.bot ? `@${entry.bot.handle}` : `@${entry.agent.id}`,
                sessionID: child.id,
                status: "running",
              })
            }

            const summary = [
              `Launched ${launched.length} bot assignment(s) in parallel:`,
              ...launched.map((row) => `- ${row.handle} (${row.bot}) -> sessionID: ${row.sessionID}`),
              "",
              'Each bot runs in the background and returns a `<background-result kind="subagent">` message automatically when done. End your turn or continue non-overlapping work without sleeping.',
            ].join("\n")

            return {
              output: { launched, output: summary },
              content: summary,
              metadata: { assignments: launched, count: launched.length },
            }
          }),
      })

      editor.add({
        name: "assignment_status",
        options: { codemode: false },
        description:
          "Inspect live status and latest output snippets for delegated bot threads launched from this session.",
        input: AssignmentStatusInput,
        output: AssignmentStatusOutput,
        execute: (input, context) =>
          Effect.gen(function* () {
            const activeSet = yield* sessions.active
            const targets: SessionSchema.Info[] = input.sessionIDs?.length
              ? (
                  yield* Effect.forEach(input.sessionIDs, (id) =>
                    sessions.get(id).pipe(Effect.option, Effect.map(Option.getOrUndefined)),
                  )
                ).filter(
                  (s): s is SessionSchema.Info => s !== undefined && s.parentID === context.sessionID,
                )
              : yield* sessions
                  .list({ parentID: context.sessionID })
                  .pipe(
                    Effect.map((page) => page.data),
                    Effect.orElseSucceed(() => [] as SessionSchema.Info[]),
                  )

            const rows = yield* Effect.forEach(targets, (child) =>
              Effect.gen(function* () {
                const job = yield* jobs.get(child.id)
                const history = yield* sessions
                  .messages({ sessionID: child.id, type: "assistant", limit: 1, order: "desc" })
                  .pipe(Effect.orElseSucceed(() => [] as SessionMessage.Info[]))
                const last = history.find((item): item is SessionMessage.Assistant => item.type === "assistant")
                const snippet = last?.content
                  .map((item) => (item.type === "text" ? item.text : ""))
                  .filter(Boolean)
                  .join("\n")
                  .trim()
                const status = activeSet.has(child.id) ? "running" : (job?.status ?? "idle")
                return {
                  sessionID: child.id,
                  agent: child.agent,
                  title: child.title,
                  status,
                  ...(snippet ? { preview: snippet.slice(0, 600) } : {}),
                }
              }),
            )

            const text =
              rows.length === 0 ? "No delegated bot threads found for this session." : JSON.stringify(rows, null, 2)
            return {
              output: { count: rows.length, output: text },
              content: text,
            }
          }),
      })

      editor.add({
        name: "bot_memory",
        options: { codemode: false },
        description: "Read or update persistent memory notes stored for the active roster bot.",
        input: BotMemoryInput,
        output: BotMemoryOutput,
        execute: (input, context) =>
          Effect.gen(function* () {
            const currentBot = yield* bots.get(context.agent)
            if (!currentBot) {
              const msg = `Agent "${context.agent}" is not a persistent roster bot with stored memory.`
              return { output: { output: msg }, content: msg }
            }
            if (input.action === "read") {
              const msg = currentBot.memory?.trim() || "(empty)"
              return { output: { output: msg }, content: msg }
            }
            const text = input.content?.trim() ?? ""
            if (!text) {
              return yield* new ToolFailure({ message: "Provide `content` when appending or replacing bot memory." })
            }
            yield* permission
              .assert({
                action: "bot",
                resources: [`memory:${currentBot.id}`],
                save: [`memory:${currentBot.id}`],
                ...Permission.invocation(context),
              })
              .pipe(
                Effect.mapError((error) => new ToolFailure({ message: `Memory write denied: ${currentBot.id}`, error })),
              )
            const mapErr = (error: unknown) => new ToolFailure({ message: "Failed saving bot memory", error })
            if (input.action === "append") {
              yield* bots.appendMemory(currentBot.id, text).pipe(Effect.mapError(mapErr))
              const msg = `Appended memory note for @${currentBot.handle}.`
              return { output: { output: msg }, content: msg }
            }
            yield* bots.update(currentBot.id, { memory: text }).pipe(Effect.mapError(mapErr))
            const msg = `Updated memory for @${currentBot.handle}.`
            return { output: { output: msg }, content: msg }
          }),
      })

      editor.add({
        name: "team_memory",
        options: { codemode: false },
        description: "Read or update shared team memory notes visible to every bot in the workspace.",
        input: TeamMemoryInput,
        output: BotMemoryOutput,
        execute: (input, context) =>
          Effect.gen(function* () {
            if (input.action === "read") {
              const current = yield* bots.teamMemory()
              const msg = current.trim() || "(empty team memory)"
              return { output: { output: msg }, content: msg }
            }
            const text = input.content?.trim() ?? ""
            if (!text) {
              return yield* new ToolFailure({ message: "Provide `content` when appending or replacing team memory." })
            }
            yield* permission
              .assert({
                action: "bot",
                resources: ["team_memory"],
                save: ["team_memory"],
                ...Permission.invocation(context),
              })
              .pipe(
                Effect.mapError((error) => new ToolFailure({ message: "Team memory write denied", error })),
              )
            const mapErr = (error: unknown) => new ToolFailure({ message: "Failed saving team memory", error })
            if (input.action === "append") {
              yield* bots.appendTeamMemory(text).pipe(Effect.mapError(mapErr))
              const msg = "Appended note to shared team memory."
              return { output: { output: msg }, content: msg }
            }
            yield* bots.setTeamMemory(text).pipe(Effect.mapError(mapErr))
            const msg = "Replaced shared team memory."
            return { output: { output: msg }, content: msg }
          }),
      })

      editor.add({
        name: "pause_group_bot",
        options: { codemode: false },
        description: "Pause or resume a bot inside the current group room without stopping other participants.",
        input: PauseGroupBotInput,
        output: BotMemoryOutput,
        execute: (input, context) =>
          Effect.gen(function* () {
            yield* permission
              .assert({
                action: "bot",
                resources: [`group:${input.bot}`],
                save: ["group:*"],
                ...Permission.invocation(context),
              })
              .pipe(
                Effect.mapError((error) => new ToolFailure({ message: "Group pause update denied", error })),
              )
            const session = yield* sessions.get(context.sessionID).pipe(
              Effect.mapError(
                (error) => new ToolFailure({ message: `Session not found: ${context.sessionID}`, error }),
              ),
            )
            const currentMeta = session.metadata ?? {}
            const rawGroup =
              currentMeta.botGroup && typeof currentMeta.botGroup === "object"
                ? (currentMeta.botGroup as Record<string, unknown>)
                : {}
            const rawMembers = Array.isArray(rawGroup.members)
              ? rawGroup.members.filter((item): item is string => typeof item === "string")
              : []
            const members: string[] = []
            for (const entry of rawMembers) {
              const resolved = yield* bots.resolve(entry)
              const canonical = resolved ? String(resolved.id) : entry
              if (!members.includes(canonical)) members.push(canonical)
            }
            const paused = new Set<string>()
            if (Array.isArray(rawGroup.paused)) {
              for (const entry of rawGroup.paused) {
                if (typeof entry !== "string") continue
                const resolved = yield* bots.resolve(entry)
                paused.add(resolved ? String(resolved.id) : entry)
              }
            }

            const cleanTarget = input.bot.trim().replace(/^@+/, "")
            if (cleanTarget.toLowerCase() === "everyone" || cleanTarget.toLowerCase() === "all") {
              if (input.action === "pause") {
                const roster = yield* bots.list()
                const allIDs = members.length > 0 ? members : roster.map((item) => String(item.id))
                allIDs.forEach((id) => paused.add(id))
              }
              if (input.action === "resume") paused.clear()
            }
            if (cleanTarget.toLowerCase() !== "everyone" && cleanTarget.toLowerCase() !== "all") {
              const foundBot = yield* bots.resolve(cleanTarget)
              const targetKey = foundBot ? String(foundBot.id) : cleanTarget
              if (input.action === "pause") paused.add(targetKey)
              if (input.action === "resume") {
                paused.delete(targetKey)
                paused.delete(cleanTarget)
                if (foundBot) paused.delete(foundBot.handle)
              }
            }

            const nextGroup = { ...rawGroup, members, paused: [...paused] }
            yield* sessions
              .setMetadata({
                sessionID: context.sessionID,
                metadata: { ...currentMeta, botGroup: nextGroup },
              })
              .pipe(Effect.mapError((error) => new ToolFailure({ message: "Failed updating group state", error })))

            const msg = `${input.action === "pause" ? "Paused" : "Resumed"} ${cleanTarget} in this session.`
            return { output: { output: msg }, content: msg }
          }),
      })

      editor.add({
        name: "create_specialist_bot",
        options: { codemode: false },
        description:
          "Create a new persistent specialist bot in the workspace roster (Chief of Staff / Build only).",
        input: CreateSpecialistBotInput,
        output: BotMemoryOutput,
        execute: (input, context) =>
          Effect.gen(function* () {
            const callerBot = yield* bots.get(context.agent)
            const canCreate = context.agent === Agent.defaultID || callerBot?.chiefOfStaff === true
            if (!canCreate) {
              return yield* new ToolFailure({
                message: "Only Chief of Staff or primary coordinator agents can create new specialist bots.",
              })
            }
            yield* permission
              .assert({
                action: "bot",
                resources: [`create:${input.handle ?? input.name}`],
                save: ["create:*"],
                ...Permission.invocation(context),
              })
              .pipe(
                Effect.mapError((error) => new ToolFailure({ message: "Bot creation denied", error })),
              )
            const overrideModel = input.model?.trim() ? yield* resolveOverrideModel(input.model.trim()) : undefined
            const created = yield* bots
              .create({
                name: input.name,
                ...(input.handle !== undefined ? { handle: input.handle } : {}),
                ...(input.role !== undefined ? { role: input.role } : {}),
                ...(input.description !== undefined ? { description: input.description } : {}),
                ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
                ...(input.color !== undefined ? { color: input.color } : {}),
                ...(input.avatar !== undefined ? { avatar: input.avatar } : {}),
                ...(input.permissionMode !== undefined ? { permissionMode: input.permissionMode } : {}),
                ...(overrideModel ? { model: overrideModel } : {}),
              })
              .pipe(Effect.mapError((error) => new ToolFailure({ message: "Failed creating specialist bot", error })))

            const msg = `Created specialist bot ${created.name} (@${created.handle}) with ID "${created.id}".`
            return {
              output: { output: msg },
              content: msg,
              metadata: { botID: created.id, handle: created.handle },
            }
          }),
      })

      editor.add({
        name: "configure_bot",
        options: { codemode: false },
        description:
          "Update a bot's name, @handle, role, instructions (Soul), permissions, model, or memory (Chief can edit teammates; any bot can edit itself during /setup).",
        input: ConfigureBotInput,
        output: BotMemoryOutput,
        execute: (input, context) =>
          Effect.gen(function* () {
            const callerBot = yield* bots.get(context.agent)
            const target = input.bot?.trim() ? yield* bots.resolve(input.bot.trim()) : callerBot
            if (!target) {
              return yield* new ToolFailure({
                message: input.bot
                  ? `Unknown bot "${input.bot}". Call list_bots first.`
                  : "Current session agent is not a roster bot; specify `bot`.",
              })
            }
            const isSelf = callerBot !== undefined && String(callerBot.id) === String(target.id)
            const canEdit = isSelf || context.agent === Agent.defaultID || callerBot?.chiefOfStaff === true
            if (!canEdit) {
              return yield* new ToolFailure({
                message: `Bot "${context.agent}" cannot edit another bot's configuration.`,
              })
            }
            yield* permission
              .assert({
                action: "bot",
                resources: [`configure:${target.id}`],
                save: [`configure:${target.id}`],
                ...Permission.invocation(context),
              })
              .pipe(
                Effect.mapError((error) => new ToolFailure({ message: `Bot update denied: ${target.id}`, error })),
              )

            const clearModel = input.model?.trim().toLowerCase() === "inherit"
            const parsedModel =
              input.model?.trim() && !clearModel ? yield* resolveOverrideModel(input.model.trim()) : undefined
            const memoryValue = input.clearMemory ? "" : input.memory

            const updated = yield* bots
              .update(target.id, {
                ...(input.name !== undefined ? { name: input.name } : {}),
                ...(input.handle !== undefined ? { handle: input.handle } : {}),
                ...(input.role !== undefined ? { role: input.role } : {}),
                ...(input.description !== undefined ? { description: input.description } : {}),
                ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
                ...(input.color !== undefined ? { color: input.color } : {}),
                ...(input.avatar !== undefined ? { avatar: input.avatar } : {}),
                ...(input.mood !== undefined ? { mood: input.mood } : {}),
                ...(input.permissionMode !== undefined ? { permissionMode: input.permissionMode } : {}),
                ...(input.chiefOfStaff !== undefined ? { chiefOfStaff: input.chiefOfStaff } : {}),
                ...(input.steps !== undefined ? { steps: input.steps } : {}),
                ...(memoryValue !== undefined ? { memory: memoryValue } : {}),
                ...(parsedModel ? { model: parsedModel } : {}),
                ...(clearModel ? { clearModel: true } : {}),
              })
              .pipe(Effect.mapError((error) => new ToolFailure({ message: "Failed updating bot profile", error })))

            if (!updated) {
              return yield* new ToolFailure({ message: `Bot "${target.id}" no longer exists.` })
            }
            const msg = `Updated @${updated.handle} (${updated.name} — ${updated.role}).`
            return {
              output: { output: msg },
              content: msg,
              metadata: { botID: updated.id, handle: updated.handle },
            }
          }),
      })
    })
  }),
}
