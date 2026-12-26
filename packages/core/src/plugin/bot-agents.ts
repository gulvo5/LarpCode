export * as BotAgentsPlugin from "./bot-agents.js"

import { SystemPart } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Stream } from "effect"
import { Agent } from "../agent.js"
import { Bot, permissionRulesForPreset } from "../bot.js"
import { Bus } from "../bus.js"
import { Session } from "../session.js"

export const ID = "opencode.plugin.bot-agents"

function buildBotInstructions(bot: Bot.Info): string {
  const sections: string[] = [
    `Identity: ${bot.name} (@${bot.handle}) — ${bot.role}.`,
  ]
  if (bot.description.trim()) {
    sections.push(`Specialty: ${bot.description.trim()}`)
  }
  if (bot.instructions.trim()) {
    sections.push(bot.instructions.trim())
  }
  if (bot.memory?.trim()) {
    sections.push(`<bot_memory>\n${bot.memory.trim()}\n</bot_memory>`)
  }
  if (bot.chiefOfStaff) {
    sections.push(
      [
        "Coordination guidelines:",
        "- Call `list_bots` to inspect your available specialist teammates.",
        "- Use `coordinate_bots` to run independent sub-tasks across multiple bots in parallel.",
        "- Never redo work you delegated to another bot; summarize status concisely and synthesize their responses once they return.",
      ].join("\n"),
    )
  }
  return sections.join("\n\n")
}

function latestUserText(messages: ReadonlyArray<{ readonly role: string; readonly content: unknown }>): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (!msg || msg.role !== "user") continue
    if (typeof msg.content === "string") return msg.content
    if (Array.isArray(msg.content)) {
      return msg.content
        .map((part) => {
          if (part && typeof part === "object" && "type" in part && (part as { type?: unknown }).type === "text") {
            const text = (part as { text?: unknown }).text
            return typeof text === "string" ? text : ""
          }
          return ""
        })
        .filter(Boolean)
        .join("\n")
    }
  }
  return ""
}

const BUILTIN_PROTECTED_IDS = new Set(["build", "plan", "general", "explore", "compaction", "title", "summary"])

function matchedTaggedBots(text: string, roster: readonly Bot.Info[], scope?: readonly string[]): Bot.Info[] {
  if (!text.includes("@")) return []
  const tokens = new Set(
    Array.from(text.matchAll(/@([A-Za-z0-9_-]+)/g), (m) => m[1]?.toLowerCase() ?? "").filter(Boolean),
  )
  if (tokens.size === 0) return []
  const activeScope =
    scope && scope.length > 0
      ? new Set(scope.map((item) => item.toLowerCase()))
      : undefined
  const scopedRoster = activeScope
    ? roster.filter((b) => activeScope.has(String(b.id).toLowerCase()) || activeScope.has(b.handle.toLowerCase()))
    : [...roster]

  if (tokens.has("everyone") || tokens.has("team")) {
    return scopedRoster
  }
  return roster.filter(
    (bot) =>
      tokens.has(bot.handle.toLowerCase()) ||
      tokens.has(String(bot.id).toLowerCase()) ||
      tokens.has(bot.name.toLowerCase()),
  )
}

function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
}

function readGroupMetadata(metadata: unknown): { readonly members: string[]; readonly paused: string[] } {
  if (!metadata || typeof metadata !== "object") return { members: [], paused: [] }
  const group = (metadata as Record<string, unknown>).botGroup
  if (!group || typeof group !== "object") return { members: [], paused: [] }
  const rec = group as Record<string, unknown>
  return {
    members: readStringList(rec.members),
    paused: readStringList(rec.paused),
  }
}

function readRecentReactions(metadata: unknown): string[] {
  if (!metadata || typeof metadata !== "object") return []
  const raw = (metadata as Record<string, unknown>).reactions
  if (!raw || typeof raw !== "object") return []
  const lines: string[] = []
  for (const [messageID, entries] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(entries)) continue
    const emojis = entries
      .filter((item): item is { readonly emoji: string } => !!item && typeof item === "object" && typeof (item as { emoji?: unknown }).emoji === "string")
      .map((item) => item.emoji)
    if (emojis.length > 0) {
      lines.push(`- message ${messageID}: ${emojis.join(" ")}`)
    }
  }
  return lines.slice(-6)
}

export const Plugin = define({
  id: ID,
  effect: Effect.fn("BotAgentsPlugin")(function* (ctx) {
    const bots = yield* Bot.Service
    const bus = yield* Bus.Service
    const sessions = yield* Session.Service

    let currentBots: readonly Bot.Info[] = yield* bots.list()
    const registeredBotIDs = new Set<Bot.ID>()

    yield* bus.subscribe([Bot.Event.Updated]).pipe(
      Stream.runForEach(() =>
        Effect.gen(function* () {
          currentBots = yield* bots.list()
          yield* ctx.agent.reload()
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )

    yield* ctx.agent.transform((editor) => {
      const nextIDs = new Set(currentBots.map((bot) => bot.id))
      for (const oldID of registeredBotIDs) {
        if (!nextIDs.has(oldID) && !BUILTIN_PROTECTED_IDS.has(String(oldID))) {
          editor.remove(oldID)
        }
      }
      registeredBotIDs.clear()

      for (const bot of currentBots) {
        if (BUILTIN_PROTECTED_IDS.has(String(bot.id))) continue
        registeredBotIDs.add(bot.id)
        editor.update(bot.id, (agent) => {
          agent.name = Agent.Name.make(bot.name)
          agent.description = bot.role ? `${bot.role} — ${bot.description}` : bot.description
          agent.instructions = buildBotInstructions(bot)
          agent.mode = bot.mode
          agent.hidden = false
          agent.color = bot.color
          agent.permissions = [...permissionRulesForPreset(bot.permissionMode)]
          if (bot.model) agent.model = bot.model
          if (bot.steps !== undefined) agent.steps = bot.steps
        })
      }
    })

    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        const roster = yield* bots.list()
        const sharedMemory = yield* bots.teamMemory()
        const sessionInfo = yield* sessions
          .get(event.sessionID)
          .pipe(Effect.option, Effect.map(Option.getOrUndefined))
        const group = readGroupMetadata(sessionInfo?.metadata)
        const reactions = readRecentReactions(sessionInfo?.metadata)
        const pausedSet = new Set(group.paused.map((id) => id.toLowerCase()))

        if (sharedMemory.trim() && !event.system.some((part) => part.text.includes("<team_memory>"))) {
          event.system.push(SystemPart.make(`<team_memory>\n${sharedMemory.trim()}\n</team_memory>`))
        }

        if (reactions.length > 0 && !event.system.some((part) => part.text.includes("<recent_reactions>"))) {
          event.system.push(
            SystemPart.make(
              [
                "<recent_reactions>",
                "Reactions added on messages in this conversation (👍=confirm/yes, 👎=reject/no):",
                ...reactions,
                "</recent_reactions>",
              ].join("\n"),
            ),
          )
        }

        if (group.members.length > 0 && !event.system.some((part) => part.text.includes("<group_room>"))) {
          const memberSummary = group.members
            .map((id) => {
              const found = roster.find((b) => String(b.id) === id || b.handle === id)
              const label = found ? `@${found.handle} (${found.name})` : `@${id}`
              return pausedSet.has(id.toLowerCase()) || (found && pausedSet.has(found.handle.toLowerCase()))
                ? `${label} [PAUSED]`
                : label
            })
            .join(", ")
          event.system.push(
            SystemPart.make(
              [
                "<group_room>",
                `Active multi-bot group room participants: ${memberSummary}.`,
                "Do not delegate to [PAUSED] bots unless resumed via `pause_group_bot` or user action.",
                "Attribute work clearly by @handle and synthesize parallel teammate outputs cleanly.",
                "</group_room>",
              ].join("\n"),
            ),
          )
        }

        if (roster.length === 0) return

        const hasCoordinatorTool = "coordinate_bots" in event.tools || "subagent" in event.tools
        if (!hasCoordinatorTool) return

        const rosterLines = roster.map((bot) => {
          const paused = pausedSet.has(String(bot.id).toLowerCase()) || pausedSet.has(bot.handle.toLowerCase())
          return `- @${bot.handle} (${bot.name} — ${bot.role})${paused ? " [PAUSED]" : ""}: ${bot.description}`
        })
        const isInitialUserStep = event.messages.at(-1)?.role === "user"
        const promptText = isInitialUserStep ? latestUserText(event.messages) : ""
        const tagged = promptText
          ? matchedTaggedBots(promptText, roster, group.members).filter(
              (bot) =>
                String(bot.id) !== String(event.agent) &&
                !pausedSet.has(String(bot.id).toLowerCase()) &&
                !pausedSet.has(bot.handle.toLowerCase()),
            )
          : []

        const lines = [
          "<bot_team_roster>",
          "Available specialist bots in this workspace:",
          ...rosterLines,
        ]
        if (tagged.length > 0) {
          const tags = tagged.map((b) => `@${b.handle} (${b.name})`).join(", ")
          lines.push(
            "",
            `User tagged: ${tags}. Delegate the relevant sub-tasks to those specialist bots in parallel using \`coordinate_bots\` (or \`subagent\`), then synthesize their outputs cleanly.`,
          )
        }
        lines.push("</bot_team_roster>")

        const block = lines.join("\n")
        if (!event.system.some((part) => part.text.includes("<bot_team_roster>"))) {
          event.system.push(SystemPart.make(block))
        }
      }),
    )
  }),
})
