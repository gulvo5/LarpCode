import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import type { Plugin as PluginNamespace } from "@opencode/plugin/effect"
import { SystemPart } from "@opencode/ai/effect"
import { Money } from "@opencode/schema/money"
import { Agent } from "@opencode/core/agent"
import { Bot, permissionRulesForPreset } from "@opencode/core/bot"
import { DEFAULT_TEAM_PRESET_IDS } from "@opencode/core/bot-presets"
import { BotTts } from "@opencode/core/bot-tts"
import { LocalTts } from "@opencode/core/local-tts"
import { BotYaml } from "@opencode/core/bot-yaml"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Job } from "@opencode/core/job"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { Permission } from "@opencode/core/permission"
import { AgentPlugin } from "@opencode/core/plugin/agent"
import { BotAgentsPlugin } from "@opencode/core/plugin/bot-agents"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginSupervisor } from "@opencode/core/plugin/supervisor"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionStore } from "@opencode/core/session/store"
import { SubagentJob } from "@opencode/core/session/subagent-job"
import { Tool } from "@opencode/core/tool"
import { BotTools } from "@opencode/core/tool/plugin/bot"
import { makeGlobalNode, makeLocationNode } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { executeTool, registerToolPlugin } from "./lib/tool"
import { agentHost, host } from "./plugin/host"

const parentModel = Model.Ref.make({ id: Model.ID.make("parent"), providerID: ProviderID("test") })
const childModel = Model.Ref.make({ id: Model.ID.make("child"), providerID: ProviderID("test") })
const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

function ProviderID(id: string) {
  return Model.Ref.make({ id: Model.ID.make("x"), providerID: id as Model.Ref["providerID"] }).providerID
}

const botServiceIt = testEffect(
  AppNodeBuilder.build(LayerNode.group([Bot.node, FSUtil.node, Bus.node, Global.node]), [
    Global.node.replace(tempGlobalLayer),
  ]),
)

const executionNode = makeGlobalNode({
  service: SessionExecution.Service,
  layer: Layer.effect(
    SessionExecution.Service,
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const db = (yield* Database.Service).db
      const completedInbox = new Map<Session.ID, number>()
      const complete = Effect.fn("BotTest.complete")(function* (sessionID: Session.ID) {
        const admitted = (yield* SessionInbox.list(db, sessionID)).filter((item) => item.type === "user").length
        if (completedInbox.get(sessionID) === admitted) return
        completedInbox.set(sessionID, admitted)
        const assistantMessageID = SessionMessage.ID.create()
        yield* bus.publish(SessionEvent.Step.Started, {
          sessionID,
          assistantMessageID,
          agent: Agent.ID.make("scout"),
          model: childModel,
          started: 0,
        })
        yield* bus.publish(SessionEvent.Text.Started, {
          sessionID,
          assistantMessageID,
          ordinal: 0,
        })
        yield* bus.publish(SessionEvent.Text.Ended, {
          sessionID,
          assistantMessageID,
          ordinal: 0,
          text: "Specialist report complete",
        })
        yield* bus.publish(SessionEvent.Step.Ended, {
          sessionID,
          assistantMessageID,
          finish: "stop",
          cost: Money.USD.zero,
          tokens,
        })
      })
      return SessionExecution.Service.of({
        active: Effect.succeed(new Set()),
        isActive: () => Effect.succeed(false),
        resume: complete,
        wake: () => Effect.void,
        interrupt: () => Effect.succeed(false),
        awaitIdle: (sessionID) => complete(sessionID).pipe(Effect.exit, Effect.asVoid),
      })
    }),
  ),
  deps: [Bus.node, Database.node, SessionStore.node],
})

const botPluginSupervisor = makeLocationNode({
  name: "test/bot-plugins",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const agents = yield* Agent.Service
      const tools = yield* Tool.Service
      const hooks = yield* PluginHooks.Service
      const hook: PluginNamespace.Context["session"]["hook"] = (name, callback) =>
        hooks.register("session", name, callback)
      const context = host({
        agent: agentHost(agents),
        session: { hook },
        tool: {
          transform: tools.transform,
          reload: tools.reload,
          list: tools.list,
          hook: () => Effect.die("unused tool hook"),
        },
      })
      yield* AgentPlugin.Plugin.effect(context)
      yield* BotAgentsPlugin.Plugin.effect(context)
      yield* registerToolPlugin(BotTools.Plugin, context, (name, callback) => hooks.register("tool", name, callback))
    }),
  ),
  deps: [
    Agent.node,
    Bot.node,
    Bus.node,
    Config.node,
    Model.node,
    Permission.node,
    Session.node,
    Job.node,
    SubagentJob.node,
    Tool.node,
    PluginHooks.node,
  ],
})

const botRuntimeIt = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      Bot.node,
      Job.node,
      Session.node,
      SessionExecution.node,
      LocationServiceMap.node,
      SessionStore.node,
    ]),
    [
      SessionExecution.node.replace(executionNode),
      Global.node.replace(tempGlobalLayer),
      Watcher.node.replace(Watcher.configured({ enabled: false })),
      offlineModels,
      PluginSupervisor.node.replace(botPluginSupervisor),
    ],
  ),
)

describe("Bot.Service", () => {
  botServiceIt.live("creates, deduplicates handles, updates memory, persists bots.json, and resolves queries", () =>
    Effect.gen(function* () {
      const bots = yield* Bot.Service
      const global = yield* Global.Service
      const fs = yield* FSUtil.Service

      expect(bots.presets().length).toBe(9)
      expect(permissionRulesForPreset("supervised").some((r) => r.action === "*" && r.effect === "ask")).toBe(true)
      expect(permissionRulesForPreset("edits").some((r) => r.action === "shell" && r.effect === "ask")).toBe(true)
      expect(permissionRulesForPreset("full")[0]?.effect).toBe("allow")

      const first = yield* bots.create({
        name: "Research Fox",
        handle: "  @My Research Bot! ",
        role: "Researcher",
        description: "Finds answers quickly",
        instructions: "Always cite sources.",
        permissionMode: "supervised",
      })
      expect(first.handle).toBe("my-research-bot")
      expect(first.permissionMode).toBe("supervised")

      const second = yield* bots.create({
        name: "Research Fox Clone",
        handle: "my-research-bot",
      })
      expect(second.handle).toBe("my-research-bot-2")

      const reserved = yield* bots.create({
        name: "Reserved Name",
        handle: "build",
      })
      expect(reserved.handle).toBe("build-2")

      expect((yield* bots.resolve("@my-research-bot"))?.id).toBe(first.id)
      expect((yield* bots.resolve("Research Fox"))?.id).toBe(first.id)
      expect((yield* bots.resolve(first.id))?.id).toBe(first.id)

      const updated = yield* bots.update(first.id, {
        memory: "Remember API rate limits",
        chiefOfStaff: true,
        clearModel: true,
      })
      expect(updated?.memory).toBe("Remember API rate limits")
      expect(updated?.chiefOfStaff).toBe(true)

      // Chief-of-staff bots sort to the top of list() and persist on disk.
      const listed = yield* bots.list()
      expect(listed[0]?.id).toBe(first.id)
      const persisted = yield* fs.readFileString(path.join(global.data, "bots.json"))
      expect(persisted).toContain("Remember API rate limits")

      expect(yield* bots.remove(second.id)).toBe(true)
      expect(yield* bots.get(second.id)).toBeUndefined()
      expect(yield* bots.remove(second.id)).toBe(false)
    }),
  )

  botServiceIt.live("persists avatar, voice, teamMemory, and round-trips team.yaml export/import", () =>
    Effect.gen(function* () {
      const bots = yield* Bot.Service

      const created = yield* bots.create({
        name: "Voice Architect",
        handle: "architect",
        role: "System Designer",
        description: "Designs clean modular APIs",
        instructions: "Line one guidance.\nLine two guidance.",
        avatar: "cat",
        mood: "hyped",
        voice: {
          engine: "openai",
          voice: "nova",
          rate: 1.15,
          autoSpeak: true,
        },
        memory: "Always verify contracts.",
      })
      expect(created.avatar).toBe("cat")
      expect(created.mood).toBe("hyped")
      expect(created.voice).toEqual({
        engine: "openai",
        voice: "nova",
        rate: 1.15,
        autoSpeak: true,
      })

      const mem1 = yield* bots.setTeamMemory("Prefer bun over npm")
      expect(mem1).toBe("Prefer bun over npm")
      const mem2 = yield* bots.appendTeamMemory("Keep tests deterministic")
      expect(mem2).toBe("Prefer bun over npm\n- Keep tests deterministic")

      const yaml = yield* bots.exportYaml()
      expect(yaml).toContain("version: 1")
      expect(yaml).toContain("avatar: cat")
      expect(yaml).toContain("mood: hyped")
      expect(yaml).toContain("autoSpeak: true")
      expect(yaml).toContain("Line two guidance.")

      const parsed = BotYaml.parseTeamYaml(yaml)
      expect(parsed.version).toBe(1)
      expect(parsed.teamMemory).toContain("Keep tests deterministic")
      expect(parsed.bots[0]?.voice?.engine).toBe("openai")

      const replacedYaml = [
        "version: 1",
        "teamMemory: |",
        "  Shared YAML rule",
        "bots:",
        "  - name: Imported Scout",
        "    handle: imported-scout",
        "    role: Recon",
        "    avatar: controller",
        "    mood: curious",
        "    instructions: |",
        "      Follow recon protocol.",
      ].join("\n")

      const imported = yield* bots.importYaml(replacedYaml, "replace")
      expect(imported.length).toBe(1)
      expect(imported[0]?.handle).toBe("imported-scout")
      expect(imported[0]?.avatar).toBe("controller")
      expect(imported[0]?.mood).toBe("curious")
      expect(yield* bots.teamMemory()).toBe("Shared YAML rule")
    }),
  )

  botServiceIt.live("installs presets idempotently and installs the 5-bot starter team", () =>
    Effect.gen(function* () {
      const bots = yield* Bot.Service

      const coderOnce = yield* bots.installPreset("coder")
      const coderTwice = yield* bots.installPreset("coder")
      expect(coderOnce).toBeDefined()
      expect(coderTwice?.id).toBe(coderOnce?.id)
      expect(coderOnce?.handle).toBe("dev")

      const team = yield* bots.installDefaultTeam()
      expect(team).toHaveLength(DEFAULT_TEAM_PRESET_IDS.length)
      const all = yield* bots.list()
      expect(all.map((b) => String(b.id)).sort()).toEqual([...DEFAULT_TEAM_PRESET_IDS].sort())
    }),
  )
})

describe("BotAgentsPlugin + BotTools.Plugin", () => {
  botRuntimeIt.live("registers bots as agents, injects @mention context hints, delegates in parallel, and stores memory", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const bots = yield* Bot.Service
          const sessions = yield* Session.Service
          const locations = yield* LocationServiceMap.Service

          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          yield* bots.installDefaultTeam()

          const locContext = locations.get(location)
          const agentService = yield* Agent.Service.pipe(Effect.provide(locContext))
          const toolRegistry = yield* Tool.Service.pipe(Effect.provide(locContext))
          const hooks = yield* PluginHooks.Service.pipe(Effect.provide(locContext))
          const jobs = yield* Job.Service

          const chief = yield* agentService.get(Agent.ID.make("chief"))
          const scout = yield* agentService.get(Agent.ID.make("scout"))
          expect(chief?.mode).toBe("all")
          expect(chief?.instructions).toContain("Coordination guidelines:")
          expect(scout?.name).toBe(Agent.Name.make("Scout"))

          // Updating a bot triggers Bot.Event.Updated -> Agent.reload() automatically.
          yield* bots.update(Agent.ID.make("scout"), { memory: "Check docs/architecture.md first" })
          let scoutReloaded = yield* agentService.get(Agent.ID.make("scout"))
          for (let attempt = 0; attempt < 100; attempt++) {
            if (
              typeof scoutReloaded?.instructions === "string" &&
              scoutReloaded.instructions.includes("Check docs/architecture.md first")
            ) {
              break
            }
            yield* Effect.sleep("5 millis")
            scoutReloaded = yield* agentService.get(Agent.ID.make("scout"))
          }
          expect(scoutReloaded?.instructions).toContain("Check docs/architecture.md first")

          const parent = yield* sessions.create({
            location,
            model: parentModel,
            agent: Agent.ID.make("chief"),
            title: "Bot Orchestrator",
          })

          // Session context hook injects <bot_team_roster> and highlighted @tags.
          const toolsSnapshot = yield* toolRegistry.snapshot()
          const hookEvent = yield* hooks.trigger("session", "context", {
            sessionID: parent.id,
            agent: Agent.ID.make("chief"),
            model: parentModel,
            options: {},
            messages: [{ role: "user", content: [{ type: "text", text: "Hey @scout @vera check auth module" }] }],
            system: [] as SystemPart[],
            tools: Object.fromEntries(
              toolsSnapshot.definitions.map((def) => [
                def.name,
                { description: def.description ?? "", input: {} },
              ]),
            ),
          })
          expect(hookEvent.system.some((s) => s.text.includes("<bot_team_roster>"))).toBe(true)
          expect(hookEvent.system.some((s) => s.text.includes("User tagged: @scout (Scout), @vera (Vera)"))).toBe(true)

          // list_bots
          const listed = yield* executeTool(toolRegistry, {
            sessionID: parent.id,
            agent: Agent.ID.make("chief"),
            messageID: SessionMessage.ID.create(),
            call: {
              type: "tool-call",
              id: "call-list-bots",
              name: "list_bots",
              input: {},
            },
          })
          expect(listed.status).toBe("completed")
          expect(listed.output).toMatchObject({ count: expect.any(Number) })

          // Self-delegation must be blocked.
          const selfDelegation = yield* executeTool(toolRegistry, {
            sessionID: parent.id,
            agent: Agent.ID.make("chief"),
            messageID: SessionMessage.ID.create(),
            call: {
              type: "tool-call",
              id: "call-self-loop",
              name: "coordinate_bots",
              input: {
                assignments: [{ bot: "@chief", task: "Recursive call" }],
              },
            },
          })
          expect(selfDelegation).toMatchObject({
            status: "error",
            error: {
              type: "tool.execution",
              message: expect.stringContaining("active ancestor in this delegation chain"),
            },
          })

          // Parallel coordinate_bots delegation to @scout and @vera.
          const launched = yield* executeTool(toolRegistry, {
            sessionID: parent.id,
            agent: Agent.ID.make("chief"),
            messageID: SessionMessage.ID.create(),
            call: {
              type: "tool-call",
              id: "call-parallel-bots",
              name: "coordinate_bots",
              input: {
                assignments: [
                  { bot: "@scout", task: "Inspect auth files", title: "Scout auth" },
                  { bot: "@vera", task: "Review edge cases", title: "Vera review" },
                ],
              },
            },
          })
          expect(launched.status).toBe("completed")
          expect(launched.output).toMatchObject({
            launched: [
              { handle: "@scout", status: "running" },
              { handle: "@vera", status: "running" },
            ],
          })

          // Wait for both delegated child jobs to settle, then verify assignment_status.
          const childIDs = (
            launched.output as { readonly launched: ReadonlyArray<{ readonly sessionID: Session.ID }> }
          ).launched.map((row) => row.sessionID)
          for (let attempt = 0; attempt < 100; attempt++) {
            const statuses = yield* Effect.forEach(childIDs, (id) => jobs.get(id))
            if (statuses.every((job) => job !== undefined && job.status !== "running")) break
            yield* Effect.sleep("10 millis")
          }

          const statusResult = yield* executeTool(toolRegistry, {
            sessionID: parent.id,
            agent: Agent.ID.make("chief"),
            messageID: SessionMessage.ID.create(),
            call: {
              type: "tool-call",
              id: "call-assignment-status",
              name: "assignment_status",
              input: {},
            },
          })
          expect(statusResult.status).toBe("completed")
          expect(statusResult.output).toMatchObject({ count: 2 })

          // bot_memory append & read from inside @scout session.
          const scoutSession = yield* sessions.create({
            location,
            model: childModel,
            agent: Agent.ID.make("scout"),
            title: "Scout direct chat",
          })
          const memAppend = yield* executeTool(toolRegistry, {
            sessionID: scoutSession.id,
            agent: Agent.ID.make("scout"),
            messageID: SessionMessage.ID.create(),
            call: {
              type: "tool-call",
              id: "call-mem-append",
              name: "bot_memory",
              input: { action: "append", content: "Prefer bun test over raw node" },
            },
          })
          expect(memAppend.status).toBe("completed")

          const memRead = yield* executeTool(toolRegistry, {
            sessionID: scoutSession.id,
            agent: Agent.ID.make("scout"),
            messageID: SessionMessage.ID.create(),
            call: {
              type: "tool-call",
              id: "call-mem-read",
              name: "bot_memory",
              input: { action: "read" },
            },
          })
          expect(memRead.status).toBe("completed")
          expect(memRead.output).toEqual({
            output: "Check docs/architecture.md first\n- Prefer bun test over raw node",
          })
        }),
      ),
    ),
  )

  botRuntimeIt.live("handles team memory, pause/resume group bots, reactions context, and specialist management", () =>
    tmpdirScoped().pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const bots = yield* Bot.Service
          const sessions = yield* Session.Service
          const locations = yield* LocationServiceMap.Service
          const locContext = locations.get(location)
          const hooks = yield* PluginHooks.Service.pipe(Effect.provide(locContext))
          const toolRegistry = yield* Tool.Service.pipe(Effect.provide(locContext))

        const chief = yield* bots.create({
          name: "Chief",
          handle: "chief",
          role: "Coordinator",
          chiefOfStaff: true,
        })
        const scout = yield* bots.create({
          name: "Scout",
          handle: "scout",
          role: "Researcher",
        })
        const vera = yield* bots.create({
          name: "Vera",
          handle: "vera",
          role: "Reviewer",
        })

        // Create room session with group members and reactions metadata.
        const room = yield* sessions.create({
          location,
          model: parentModel,
          agent: chief.id,
          title: "Group Room",
        })
        yield* sessions.setMetadata({
          sessionID: room.id,
          metadata: {
            botGroup: { members: [chief.id, scout.id, vera.id], paused: [] },
            reactions: {
              msg_1: [{ emoji: "👍", author: "user", time: 1 }],
            },
          },
        })

        // team_memory append & read.
        const teamMemAppend = yield* executeTool(toolRegistry, {
          sessionID: room.id,
          agent: chief.id,
          messageID: SessionMessage.ID.create(),
          call: {
            type: "tool-call",
            id: "call-team-mem-append",
            name: "team_memory",
            input: { action: "append", content: "Ship small verified steps" },
          },
        })
        expect(teamMemAppend.status).toBe("completed")

        const teamMemRead = yield* executeTool(toolRegistry, {
          sessionID: room.id,
          agent: scout.id,
          messageID: SessionMessage.ID.create(),
          call: {
            type: "tool-call",
            id: "call-team-mem-read",
            name: "team_memory",
            input: { action: "read" },
          },
        })
        expect(teamMemRead.output).toEqual({ output: "- Ship small verified steps" })

        // Pause @scout via pause_group_bot -> coordinate_bots blocks paused bot -> context marks [PAUSED].
        const pausedRes = yield* executeTool(toolRegistry, {
          sessionID: room.id,
          agent: chief.id,
          messageID: SessionMessage.ID.create(),
          call: {
            type: "tool-call",
            id: "call-pause-scout",
            name: "pause_group_bot",
            input: { bot: "@scout", action: "pause" },
          },
        })
        expect(pausedRes.status).toBe("completed")

        const toolsSnapshot = yield* toolRegistry.snapshot()
        const hookEvent = yield* hooks.trigger("session", "context", {
          sessionID: room.id,
          agent: chief.id,
          model: parentModel,
          options: {},
          messages: [{ role: "user", content: [{ type: "text", text: "@everyone check status" }] }],
          system: [] as SystemPart[],
          tools: Object.fromEntries(
            toolsSnapshot.definitions.map((def) => [
              def.name,
              { description: def.description ?? "", input: {} },
            ]),
          ),
        })
        const joinedSystem = hookEvent.system.map((part) => part.text).join("\n")
        expect(joinedSystem).toContain("<team_memory>")
        expect(joinedSystem).toContain("Ship small verified steps")
        expect(joinedSystem).toContain("<recent_reactions>")
        expect(joinedSystem).toContain("👍")
        expect(joinedSystem).toContain("<group_room>")
        expect(joinedSystem).toContain("@scout (Scout) [PAUSED]")

        const blockedCall = yield* executeTool(toolRegistry, {
          sessionID: room.id,
          agent: chief.id,
          messageID: SessionMessage.ID.create(),
          call: {
            type: "tool-call",
            id: "call-deleg-paused",
            name: "coordinate_bots",
            input: { assignments: [{ bot: "@scout", task: "Check config" }] },
          },
        })
        expect(blockedCall.status).toBe("error")

        // Resume @scout.
        const resumedRes = yield* executeTool(toolRegistry, {
          sessionID: room.id,
          agent: chief.id,
          messageID: SessionMessage.ID.create(),
          call: {
            type: "tool-call",
            id: "call-resume-scout",
            name: "pause_group_bot",
            input: { bot: "@scout", action: "resume" },
          },
        })
        expect(resumedRes.status).toBe("completed")

        // create_specialist_bot: Chief allowed, non-Chief denied.
        const deniedCreate = yield* executeTool(toolRegistry, {
          sessionID: room.id,
          agent: scout.id,
          messageID: SessionMessage.ID.create(),
          call: {
            type: "tool-call",
            id: "call-deny-create",
            name: "create_specialist_bot",
            input: { name: "Unauthorized Bot" },
          },
        })
        expect(deniedCreate.status).toBe("error")

        const allowedCreate = yield* executeTool(toolRegistry, {
          sessionID: room.id,
          agent: chief.id,
          messageID: SessionMessage.ID.create(),
          call: {
            type: "tool-call",
            id: "call-allow-create",
            name: "create_specialist_bot",
            input: { name: "Docs Keeper", handle: "docs", role: "Technical Writer" },
          },
        })
        expect(allowedCreate.status).toBe("completed")
        expect((yield* bots.resolve("@docs"))?.name).toBe("Docs Keeper")

        // configure_bot: non-Chief cannot edit teammate, CAN edit self.
        const scoutRoom = yield* sessions.create({
          location,
          model: childModel,
          agent: scout.id,
          title: "Scout room",
        })
        const deniedConfigure = yield* executeTool(toolRegistry, {
          sessionID: scoutRoom.id,
          agent: scout.id,
          messageID: SessionMessage.ID.create(),
          call: {
            type: "tool-call",
            id: "call-deny-config",
            name: "configure_bot",
            input: { bot: "@vera", role: "Override" },
          },
        })
        expect(deniedConfigure.status).toBe("error")

        const selfConfigure = yield* executeTool(toolRegistry, {
          sessionID: scoutRoom.id,
          agent: scout.id,
          messageID: SessionMessage.ID.create(),
          call: {
            type: "tool-call",
            id: "call-self-config",
            name: "configure_bot",
            input: { role: "Lead Researcher", avatar: "sprout" },
          },
        })
        expect(selfConfigure.status).toBe("completed")
        expect((yield* bots.get(scout.id))?.role).toBe("Lead Researcher")
        expect((yield* bots.get(scout.id))?.avatar).toBe("sprout")
        }),
      ),
    ),
  )
})

describe("BotTts.speakableText", () => {
  botServiceIt.live("strips markdown syntax, code fences, links, and emoji clutter", () =>
    Effect.sync(() => {
      const cleaned = BotTts.speakableText(
        [
          "# Build Complete 🎉",
          "Check [docs](https://example.com) and run `bun test`.",
          "```ts",
          "export const answer = 42",
          "```",
          "- Status: **ready**",
        ].join("\n"),
      )
      expect(cleaned).not.toContain("```")
      expect(cleaned).not.toContain("https://")
      expect(cleaned).not.toContain("🎉")
      expect(cleaned).toContain("Build Complete")
      expect(cleaned).toContain("Code block in ts")
      expect(cleaned).toContain("Status: ready")
    }),
  )

  botServiceIt.live("lists built-in and fallback voice catalogs for openai, grok, and elevenlabs", () =>
    Effect.promise(async () => {
      const openai = await BotTts.listVoices({ engine: "openai" })
      expect(openai.voices.some((v) => v.id === "alloy")).toBe(true)
      expect(openai.models).toContain("gpt-4o-mini-tts")

      const grok = await BotTts.listVoices({ engine: "grok" })
      expect(grok.voices.some((v) => v.id === "eve")).toBe(true)

      const eleven = await BotTts.listVoices({ engine: "elevenlabs", apiKey: "" })
      expect(eleven.voices.length).toBeGreaterThan(0)
      expect(eleven.models).toContain("eleven_multilingual_v2")
    }),
  )

  botServiceIt.live("validates LocalTts catalog, trusted URLs, and diverse bot voice assignment", () =>
    Effect.promise(async () => {
      expect(LocalTts.BEST_LOCAL_VOICE_CATALOG.some((v) => v.id === "ru_RU-dmitri-medium")).toBe(true)
      expect(LocalTts.BEST_LOCAL_VOICE_CATALOG.some((v) => v.id === "ru_RU-irina-medium")).toBe(true)
      expect(LocalTts.BEST_LOCAL_VOICE_CATALOG.some((v) => v.id === "en_US-lessac-high")).toBe(true)
      for (const entry of LocalTts.BEST_LOCAL_VOICE_CATALOG) {
        expect(entry.onnxPath.endsWith(".onnx")).toBe(true)
        expect(entry.jsonPath.endsWith(".onnx.json")).toBe(true)
        expect(entry.sizeBytes).toBeGreaterThan(1_000_000)
      }

      expect(
        LocalTts.isAllowedTtsDownloadUrl(
          "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip",
        ),
      ).toBe(true)
      expect(
        LocalTts.isAllowedTtsDownloadUrl(
          "https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/irina/medium/ru_RU-irina-medium.onnx",
        ),
      ).toBe(true)
      expect(LocalTts.isAllowedTtsDownloadUrl("http://huggingface.co/test.onnx")).toBe(false)
      expect(LocalTts.isAllowedTtsDownloadUrl("https://evil.example.com/model.onnx")).toBe(false)

      const pool = ["ru_RU-dmitri-medium", "ru_RU-irina-medium", "en_US-lessac-high"]
      expect(
        LocalTts.pickDiverseVoiceForBot({ name: "Chief", handle: "chief", installedIDs: pool }),
      ).toBe("ru_RU-dmitri-medium")
      expect(
        LocalTts.pickDiverseVoiceForBot({ name: "Vera", handle: "vera", installedIDs: pool }),
      ).toBe("ru_RU-irina-medium")

      const status = await LocalTts.getStatus()
      expect(status.models.length).toBeGreaterThanOrEqual(LocalTts.BEST_LOCAL_VOICE_CATALOG.length)
      expect(status.modelsDir).toContain("tts")

      const sampleConfig = JSON.stringify({
        piper_version: "1.5.0",
        phoneme_id_map: {
          _: [0],
          a: [14],
          "̝": [157],
          ɪ: [74],
          "aɪ": [161],
          "aʊ": [162],
          "ɔɪ": [163],
          "eɪ": [164],
          "oʊ": [165],
        },
      })
      const cleaned = LocalTts.sanitizePiperConfigJson(sampleConfig)
      expect(cleaned.removedKeys).toEqual(["aɪ", "aʊ", "ɔɪ", "eɪ", "oʊ"])
      const reparsed = JSON.parse(cleaned.json) as { phoneme_id_map: Record<string, number[]> }
      expect(Object.keys(reparsed.phoneme_id_map)).toEqual(["_", "a", "̝", "ɪ"])
      expect(LocalTts.sanitizePiperConfigJson(cleaned.json).removedKeys).toEqual([])
    }),
  )
})
