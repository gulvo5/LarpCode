export * as BotYaml from "./bot-yaml.js"

import { Bot } from "@opencode/schema/bot"
import { Model } from "@opencode/schema/model"
import { PositiveInt } from "@opencode/schema/schema"
import { Data, Option, Schema } from "effect"

export class ParseError extends Data.TaggedError("BotYaml.ParseError")<{
  readonly message: string
}> {}

export interface TeamDocument {
  readonly version: 1
  readonly teamMemory?: string
  readonly bots: readonly Bot.CreateInput[]
}

const AVATAR_SET = new Set<string>([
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
])
const MOOD_SET = new Set<string>(["neutral", "happy", "curious", "cool", "hyped", "love", "sleepy"])
const VOICE_SET = new Set<string>(["system", "local", "openai", "elevenlabs", "fish", "grok", "chatterbox"])
const PERMISSION_SET = new Set<string>(["supervised", "edits", "auto", "full"])
const MODE_SET = new Set<string>(["all", "subagent", "primary"])

function quoteYaml(value: string): string {
  if (!value.includes("\n") && !/[:#[\]{}&*!|>'"%@`,?]|^\s|\s$/u.test(value) && value !== "") {
    return value
  }
  return JSON.stringify(value)
}

function writeField(lines: string[], indent: string, key: string, value: string | undefined) {
  if (value === undefined || value === "") return
  if (value.includes("\n")) {
    lines.push(`${indent}${key}: |`)
    for (const line of value.split(/\r?\n/)) {
      lines.push(`${indent}  ${line}`)
    }
    return
  }
  lines.push(`${indent}${key}: ${quoteYaml(value)}`)
}

/** Serializes the bot team and shared team memory into a clean, shareable `team.yaml` document. */
export function serializeTeamYaml(input: {
  readonly bots: readonly Bot.Info[]
  readonly teamMemory?: string
}): string {
  const lines: string[] = ["version: 1"]
  if (input.teamMemory?.trim()) {
    writeField(lines, "", "teamMemory", input.teamMemory.trim())
  }
  lines.push("bots:")
  for (const bot of input.bots) {
    lines.push(`  - name: ${quoteYaml(bot.name)}`)
    lines.push(`    handle: ${quoteYaml(bot.handle)}`)
    if (bot.id) lines.push(`    id: ${quoteYaml(String(bot.id))}`)
    lines.push(`    role: ${quoteYaml(bot.role)}`)
    writeField(lines, "    ", "description", bot.description)
    writeField(lines, "    ", "instructions", bot.instructions)
    lines.push(`    color: ${quoteYaml(bot.color)}`)
    if (bot.avatar) lines.push(`    avatar: ${bot.avatar}`)
    if (bot.mood) lines.push(`    mood: ${bot.mood}`)
    lines.push(`    permissionMode: ${bot.permissionMode}`)
    lines.push(`    mode: ${bot.mode}`)
    if (bot.chiefOfStaff) lines.push("    chiefOfStaff: true")
    if (bot.presetID) lines.push(`    presetID: ${quoteYaml(bot.presetID)}`)
    if (bot.steps !== undefined) lines.push(`    steps: ${bot.steps}`)
    if (bot.model) {
      lines.push("    model:")
      lines.push(`      providerID: ${quoteYaml(String(bot.model.providerID))}`)
      lines.push(`      id: ${quoteYaml(String(bot.model.id))}`)
      if (bot.model.variant) lines.push(`      variant: ${quoteYaml(String(bot.model.variant))}`)
    }
    if (bot.voice) {
      lines.push("    voice:")
      lines.push(`      engine: ${bot.voice.engine}`)
      if (bot.voice.voice) lines.push(`      voice: ${quoteYaml(bot.voice.voice)}`)
      if (bot.voice.rate !== undefined) lines.push(`      rate: ${bot.voice.rate}`)
      if (bot.voice.autoSpeak !== undefined) lines.push(`      autoSpeak: ${bot.voice.autoSpeak}`)
      if (bot.voice.endpoint) lines.push(`      endpoint: ${quoteYaml(bot.voice.endpoint)}`)
    }
    writeField(lines, "    ", "memory", bot.memory)
  }
  return `${lines.join("\n")}\n`
}

function unquoteYaml(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const parsed = Option.getOrUndefined(Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String))(trimmed))
    if (parsed !== undefined) return parsed
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replaceAll("''", "'")
  }
  return trimmed
}

function splitKeyValue(line: string): { readonly key: string; readonly value: string } | undefined {
  const colon = line.indexOf(":")
  if (colon <= 0) return undefined
  return {
    key: line.slice(0, colon).trim(),
    value: line.slice(colon + 1).trim(),
  }
}

function indentWidth(line: string): number {
  let count = 0
  while (count < line.length && line[count] === " ") count++
  return count
}

function consumeBlockScalar(lines: string[], startIndex: number, minIndent: number): {
  readonly text: string
  readonly nextIndex: number
} {
  const collected: string[] = []
  let idx = startIndex
  let blockIndent: number | undefined
  while (idx < lines.length) {
    const line = lines[idx] ?? ""
    if (!line.trim()) {
      collected.push("")
      idx++
      continue
    }
    const width = indentWidth(line)
    if (width < minIndent) break
    if (blockIndent === undefined) blockIndent = width
    if (width < blockIndent) break
    collected.push(line.slice(blockIndent))
    idx++
  }
  while (collected.length > 0 && collected[collected.length - 1] === "") collected.pop()
  return { text: collected.join("\n"), nextIndex: idx - 1 }
}

function buildBotInput(raw: Record<string, unknown>): Bot.CreateInput {
  const name = typeof raw.name === "string" ? raw.name.trim() : ""
  if (!name) throw new ParseError({ message: "Every bot entry in team.yaml requires a non-empty `name`." })

  const rawModel = raw.model && typeof raw.model === "object" ? (raw.model as Record<string, unknown>) : undefined
  const model =
    rawModel && typeof rawModel.providerID === "string" && typeof rawModel.id === "string"
      ? Model.Ref.make({
          providerID: rawModel.providerID as Model.Ref["providerID"],
          id: rawModel.id as Model.Ref["id"],
          ...(typeof rawModel.variant === "string" && rawModel.variant.trim()
            ? { variant: rawModel.variant.trim() as Model.Ref["variant"] }
            : {}),
        })
      : undefined

  const rawVoice = raw.voice && typeof raw.voice === "object" ? (raw.voice as Record<string, unknown>) : undefined
  const engine = rawVoice && typeof rawVoice.engine === "string" && VOICE_SET.has(rawVoice.engine)
    ? (rawVoice.engine as Bot.VoiceEngine)
    : undefined
  const voice = engine
    ? {
        engine,
        ...(typeof rawVoice?.voice === "string" && rawVoice.voice.trim() ? { voice: rawVoice.voice.trim() } : {}),
        ...(typeof rawVoice?.rate === "number" && Number.isFinite(rawVoice.rate) ? { rate: rawVoice.rate } : {}),
        ...(typeof rawVoice?.autoSpeak === "boolean" ? { autoSpeak: rawVoice.autoSpeak } : {}),
        ...(typeof rawVoice?.endpoint === "string" && rawVoice.endpoint.trim()
          ? { endpoint: rawVoice.endpoint.trim() }
          : {}),
      }
    : undefined

  const stepsNum = typeof raw.steps === "number" && Number.isInteger(raw.steps) && raw.steps > 0
    ? PositiveInt.make(raw.steps)
    : undefined

  return Bot.CreateInput.make({
    name,
    ...(typeof raw.id === "string" && raw.id.trim() ? { id: raw.id.trim() } : {}),
    ...(typeof raw.handle === "string" && raw.handle.trim() ? { handle: raw.handle.trim() } : {}),
    ...(typeof raw.role === "string" && raw.role.trim() ? { role: raw.role.trim() } : {}),
    ...(typeof raw.description === "string" ? { description: raw.description } : {}),
    ...(typeof raw.instructions === "string" ? { instructions: raw.instructions } : {}),
    ...(typeof raw.color === "string" && raw.color.trim() ? { color: raw.color.trim() } : {}),
    ...(typeof raw.avatar === "string" && AVATAR_SET.has(raw.avatar) ? { avatar: raw.avatar as Bot.AvatarShape } : {}),
    ...(typeof raw.mood === "string" && MOOD_SET.has(raw.mood) ? { mood: raw.mood as Bot.AvatarMood } : {}),
    ...(typeof raw.permissionMode === "string" && PERMISSION_SET.has(raw.permissionMode)
      ? { permissionMode: raw.permissionMode as Bot.PermissionPreset }
      : {}),
    ...(typeof raw.mode === "string" && MODE_SET.has(raw.mode) ? { mode: raw.mode as Bot.Mode } : {}),
    ...(typeof raw.chiefOfStaff === "boolean" ? { chiefOfStaff: raw.chiefOfStaff } : {}),
    ...(typeof raw.memory === "string" ? { memory: raw.memory } : {}),
    ...(typeof raw.presetID === "string" && raw.presetID.trim() ? { presetID: raw.presetID.trim() } : {}),
    ...(stepsNum !== undefined ? { steps: stepsNum } : {}),
    ...(model ? { model } : {}),
    ...(voice ? { voice } : {}),
  })
}

function parseScalar(raw: string): unknown {
  const val = unquoteYaml(raw)
  if (val === "true") return true
  if (val === "false") return false
  if (/^-?\d+(?:\.\d+)?$/u.test(val)) return Number(val)
  return val
}

/** Parses a `team.yaml` string into bot definitions and optional shared `teamMemory`. */
export function parseTeamYaml(input: string): TeamDocument {
  const text = input.trim()
  if (!text) throw new ParseError({ message: "team.yaml is empty." })

  const lines = input.split(/\r?\n/)
  let teamMemory: string | undefined
  let inBots = false
  const rawBots: Array<Record<string, unknown>> = []
  let currentBot: Record<string, unknown> | undefined
  let nestedKey: "model" | "voice" | undefined

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] ?? ""
    const stripped = rawLine.trim()
    if (!stripped || stripped.startsWith("#")) continue
    const indent = indentWidth(rawLine)

    if (indent === 0) {
      nestedKey = undefined
      if (stripped === "bots:") {
        inBots = true
        continue
      }
      inBots = false
      const kv = splitKeyValue(stripped)
      if (!kv) continue
      if (kv.key === "teamMemory") {
        if (kv.value === "|") {
          const block = consumeBlockScalar(lines, i + 1, 2)
          teamMemory = block.text
          i = block.nextIndex
        } else {
          teamMemory = unquoteYaml(kv.value)
        }
      }
      continue
    }

    if (!inBots) continue

    if (/^\s*-\s+/u.test(rawLine)) {
      nestedKey = undefined
      currentBot = {}
      rawBots.push(currentBot)
      const afterDash = rawLine.replace(/^\s*-\s+/u, "")
      const kv = splitKeyValue(afterDash)
      if (kv) {
        if (kv.value === "|") {
          const block = consumeBlockScalar(lines, i + 1, indent + 4)
          currentBot[kv.key] = block.text
          i = block.nextIndex
        } else {
          currentBot[kv.key] = parseScalar(kv.value)
        }
      }
      continue
    }

    if (!currentBot) continue
    const kv = splitKeyValue(stripped)
    if (!kv) continue

    if (indent >= 6 && nestedKey) {
      const target =
        currentBot[nestedKey] && typeof currentBot[nestedKey] === "object"
          ? (currentBot[nestedKey] as Record<string, unknown>)
          : ((currentBot[nestedKey] = {}), currentBot[nestedKey] as Record<string, unknown>)
      target[kv.key] = parseScalar(kv.value)
      continue
    }

    nestedKey = undefined
    if ((kv.key === "model" || kv.key === "voice") && kv.value === "") {
      nestedKey = kv.key
      currentBot[kv.key] = {}
      continue
    }

    if (kv.value === "|") {
      const block = consumeBlockScalar(lines, i + 1, indent + 2)
      currentBot[kv.key] = block.text
      i = block.nextIndex
      continue
    }

    currentBot[kv.key] = parseScalar(kv.value)
  }

  return {
    version: 1,
    ...(teamMemory !== undefined ? { teamMemory } : {}),
    bots: rawBots.map(buildBotInput),
  }
}
