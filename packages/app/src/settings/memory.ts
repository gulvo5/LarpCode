import { Option, Schema } from "effect"

export const MEMORY_CATEGORIES = ["preference", "fact", "rule", "decision"] as const
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number]

export const MEMORY_SCOPES = ["global", "project"] as const
export type MemoryScope = (typeof MEMORY_SCOPES)[number]

export const MEMORY_SOURCES = ["auto", "manual", "assistant", "digest"] as const
export type MemorySource = (typeof MEMORY_SOURCES)[number]

export const MEMORY_MAX_ITEMS = 120
export const MEMORY_MAX_ITEM_CHARS = 500
export const MEMORY_DEFAULT_INJECT_CHARS = 6000
export const MEMORY_MIN_INJECT_CHARS = 1000
export const MEMORY_MAX_INJECT_CHARS = 16000

export type MemoryItem = {
  readonly id: string
  readonly content: string
  readonly category: MemoryCategory
  readonly scope: MemoryScope
  readonly projectKey?: string
  readonly projectDirectory?: string
  readonly projectName?: string
  readonly enabled: boolean
  readonly pinned?: boolean
  readonly source: MemorySource
  readonly sourceModel?: string
  readonly sourceSessionId?: string
  readonly hits: number
  readonly createdAt: number
  readonly updatedAt: number
}

export type MemorySettings = {
  readonly enabled: boolean
  readonly autoCapture: boolean
  readonly maxInjectedChars: number
  readonly prompted?: boolean
  readonly items: readonly MemoryItem[]
}

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  enabled: false,
  autoCapture: true,
  maxInjectedChars: MEMORY_DEFAULT_INJECT_CHARS,
  prompted: false,
  items: [],
}

export type MemoryCandidate = {
  readonly content: string
  readonly category: MemoryCategory
  readonly scope: MemoryScope
}

const ExtractedEntrySchema = Schema.Struct({
  content: Schema.String,
  category: Schema.optional(Schema.Literals(["preference", "fact", "rule", "decision"])),
  scope: Schema.optional(Schema.Literals(["global", "project"])),
})

const ExtractedListSchema = Schema.Array(ExtractedEntrySchema)
const decodeExtractedJson = Schema.decodeUnknownOption(Schema.fromJsonString(ExtractedListSchema))

const EXPLICIT_PROJECT_PATTERNS: readonly RegExp[] = [
  /^(?:запомни\s+(?:для|по)\s+(?:этого\s+)?проекта|в\s+этом\s+проекте|для\s+этого\s+проекта|правило\s+проекта)\s*[:,—-]?\s+(.+)$/i,
  /^(?:remember\s+(?:for|in)\s+(?:this\s+)?project|in\s+this\s+project|for\s+this\s+project|project\s+rule)\s*[:,—-]?\s+(.+)$/i,
]

const EXPLICIT_GLOBAL_PATTERNS: readonly RegExp[] = [
  /^(?:запомни(?:\s+(?:что|на\s+будущее))?|на\s+будущее|отныне(?:\s+всегда)?)\s*[:,—-]?\s+(.+)$/i,
  /^(?:remember(?:\s+that)?|from\s+now\s+on|for\s+future\s+sessions?)\s*[:,—-]?\s+(.+)$/i,
]

const IMPLICIT_GLOBAL_PATTERNS: readonly RegExp[] = [
  /^(всегда\s+(?:отвечай|пиши|используй|делай|делайте|проверяй|объясняй|предпочитай|придерживайся)\b.+)$/i,
  /^(always\s+(?:reply|respond|write|use|check|keep|answer|prefer|follow|speak)\b.+)$/i,
  /^(никогда\s+не\s+.+|не\s+(?:делай|используй|трогай|меняй|собирай|запускай)\b.+)$/i,
  /^(never\s+.+|don't\s+ever\s+.+)$/i,
]

/** Normalize text to a comparison key for duplicate detection. */
export function normalizeMemoryKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s\r\n]+/g, " ")
    .replace(/[.,!?;:]+$/g, "")
}

/** Normalize project directory paths for cross-session matching on Windows and POSIX. */
export function normalizeProjectPath(directory: string | undefined): string | undefined {
  if (!directory) return undefined
  const trimmed = directory.trim().replaceAll("\\", "/").replace(/\/+$/, "")

  if (!trimmed) return undefined

  if (/^[A-Za-z]:/.test(trimmed)) return trimmed.toLowerCase()

  return trimmed
}

/** Extract clean, non-duplicate candidate text within the item character budget. */
function clampMemoryText(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim()

  if (clean.length <= MEMORY_MAX_ITEM_CHARS) return clean

  return `${clean.slice(0, MEMORY_MAX_ITEM_CHARS - 1).trimEnd()}…`
}

function classifyMemoryCategory(text: string): MemoryCategory {
  if (/^(?:никогда|не\s+(?:делай|используй|трогай|меняй|собирай|запускай)|never\b|don't\b)/i.test(text)) {
    return "rule"
  }

  if (/(?:отвечай|стиль|формат|язык|кратко|подробно|prefer|style|tone|format|reply|respond)/i.test(text)) {
    return "preference"
  }

  if (/(?:используем|стек|база|порт|окружен|stack|framework|database|architecture|decision|решили)/i.test(text)) {
    return "fact"
  }

  return "rule"
}

/**
 * Extract durable user instructions and preferences from a prompt for cross-session memory.
 * Ignores fenced code blocks and overly long unprefixed lines.
 */
export function extractMemoryCandidates(rawPrompt: string): MemoryCandidate[] {
  const cleanedPrompt = rawPrompt.replace(/```[\s\S]*?```/g, "\n")
  const seen = new Set<string>()
  const collected: MemoryCandidate[] = []

  for (const rawLine of cleanedPrompt.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-*•]\s+/, "")

    if (line.length < 6) continue

    const candidate = matchLineCandidate(line)

    if (!candidate) continue

    const key = normalizeMemoryKey(candidate.content)

    if (key.length < 5 || seen.has(key)) continue

    seen.add(key)
    collected.push(candidate)
  }

  return collected
}

function matchLineCandidate(line: string): MemoryCandidate | undefined {
  for (const pattern of EXPLICIT_PROJECT_PATTERNS) {
    const match = pattern.exec(line)
    const body = match?.[1]?.trim()

    if (!body || body.length < 4) continue

    return {
      content: clampMemoryText(body),
      category: classifyMemoryCategory(body),
      scope: "project",
    }
  }

  for (const pattern of EXPLICIT_GLOBAL_PATTERNS) {
    const match = pattern.exec(line)
    const body = match?.[1]?.trim()

    if (!body || body.length < 4) continue

    return {
      content: clampMemoryText(body),
      category: classifyMemoryCategory(body),
      scope: "global",
    }
  }

  if (line.length > 260) return undefined

  for (const pattern of IMPLICIT_GLOBAL_PATTERNS) {
    const match = pattern.exec(line)
    const body = match?.[1]?.trim()

    if (!body || body.length < 6) continue

    return {
      content: clampMemoryText(body),
      category: classifyMemoryCategory(body),
      scope: "global",
    }
  }

  return undefined
}

/** Check whether a memory item belongs to the given project context or global scope. */
export function memoryMatchesProject(
  item: Pick<MemoryItem, "scope" | "projectKey" | "projectDirectory">,
  options: { readonly projectKey?: string; readonly projectDirectory?: string },
): boolean {
  if (item.scope === "global") return true

  if (options.projectKey && item.projectKey && item.projectKey === options.projectKey) return true

  const normalizedTarget = normalizeProjectPath(options.projectDirectory)
  const normalizedItem = normalizeProjectPath(item.projectDirectory)

  return !!normalizedTarget && !!normalizedItem && normalizedTarget === normalizedItem
}

function extractQueryTerms(query: string | undefined): Set<string> {
  if (!query) return new Set()

  const tokens = query
    .toLowerCase()
    .split(/[^a-zа-яё0-9_-]+/i)
    .filter((token) => token.length >= 3)

  return new Set(tokens)
}

function scoreMemoryRelevance(
  item: MemoryItem,
  queryTerms: ReadonlySet<string>,
  now: number,
): number {
  const pinnedBonus = item.pinned ? 10_000 : 0
  const projectBonus = item.scope === "project" ? 30 : 10
  const ageDays = Math.max(0, (now - item.updatedAt) / 86_400_000)
  const recencyBonus = Math.max(0, 20 - ageDays)

  if (queryTerms.size === 0) return pinnedBonus + projectBonus + recencyBonus

  const haystack = item.content.toLowerCase()
  let matches = 0

  for (const term of queryTerms) {
    if (haystack.includes(term)) matches += 1
  }

  return pinnedBonus + projectBonus + matches * 25 + recencyBonus
}

/**
 * Select the most relevant enabled global and project memories within the character budget.
 */
export function selectMemoriesForPrompt(
  items: readonly MemoryItem[],
  options: {
    readonly projectKey?: string
    readonly projectDirectory?: string
    readonly query?: string
    readonly maxChars?: number
    readonly now?: number
  },
): MemoryItem[] {
  const budget = Math.max(MEMORY_MIN_INJECT_CHARS, options.maxChars ?? MEMORY_DEFAULT_INJECT_CHARS)
  const now = options.now ?? Date.now()
  const queryTerms = extractQueryTerms(options.query)

  const candidates = items
    .flatMap((item) =>
      item.enabled && memoryMatchesProject(item, options)
        ? [{ item, score: scoreMemoryRelevance(item, queryTerms, now) }]
        : [],
    )
    .toSorted((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt)

  const selected: MemoryItem[] = []
  let usedChars = 0

  for (const entry of candidates) {
    const lineCost = entry.item.content.length + 48

    if (selected.length > 0 && usedChars + lineCost > budget && !entry.item.pinned) continue

    if (selected.length > 0 && usedChars + lineCost > budget + 800) break

    selected.push(entry.item)
    usedChars += lineCost
  }

  return selected
}

/** Format selected cross-session memories into an explicit system block for any model. */
export function buildCrossSessionMemorySystem(
  items: readonly MemoryItem[],
  options: {
    readonly enabled?: boolean
    readonly projectKey?: string
    readonly projectDirectory?: string
    readonly projectName?: string
    readonly query?: string
    readonly maxChars?: number
  },
): { readonly text: string | undefined; readonly usedIds: readonly string[] } {
  if (options.enabled === false) return { text: undefined, usedIds: [] }

  const selected = selectMemoriesForPrompt(items, options)

  if (selected.length === 0) return { text: undefined, usedIds: [] }

  const globalItems = selected.filter((item) => item.scope === "global")
  const projectItems = selected.filter((item) => item.scope === "project")

  const lines: string[] = [
    "<cross_session_memory>",
    "Persistent user preferences, project facts, and prior decisions shared across sessions and models.",
    "Follow these automatically when applicable; direct instructions in the current user turn take precedence.",
  ]

  if (globalItems.length > 0) {
    lines.push("", "[Global / User]")
    for (const item of globalItems) {
      const tag = item.pinned ? `[${item.category}, pinned]` : `[${item.category}]`
      lines.push(`- ${tag} ${item.content}`)
    }
  }

  if (projectItems.length > 0) {
    const label = options.projectName ? `Project: ${options.projectName}` : "Current Project"
    lines.push("", `[${label}]`)
    for (const item of projectItems) {
      const tag = item.pinned ? `[${item.category}, pinned]` : `[${item.category}]`
      lines.push(`- ${tag} ${item.content}`)
    }
  }

  lines.push("</cross_session_memory>")

  return {
    text: lines.join("\n"),
    usedIds: selected.map((item) => item.id),
  }
}

/** Join multiple optional system prompt sections cleanly. */
export function combineSystemPrompts(...blocks: readonly (string | undefined)[]): string | undefined {
  const parts = blocks.flatMap((block) => {
    const trimmed = block?.trim()

    return trimmed ? [trimmed] : []
  })

  if (parts.length === 0) return undefined

  return parts.join("\n\n")
}

/** Heuristic fallback to pull concise takeaways from an assistant reply without an extra LLM call. */
export function extractAssistantMemoryDigest(replyText: string): Array<{
  readonly content: string
  readonly category: MemoryCategory
}> {
  const stripped = replyText.replace(/```[\s\S]*?```/g, "\n")
  const seen = new Set<string>()
  const output: Array<{ readonly content: string; readonly category: MemoryCategory }> = []

  for (const rawLine of stripped.split(/\r?\n/)) {
    const line = rawLine
      .trim()
      .replace(/^[-*•\d.)]+\s+/, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .trim()

    if (line.length < 18 || line.length > 240) continue

    if (line.endsWith(":")) continue

    const key = normalizeMemoryKey(line)

    if (seen.has(key)) continue

    seen.add(key)
    output.push({
      content: clampMemoryText(line),
      category: classifyMemoryCategory(line),
    })

    if (output.length >= 6) break
  }

  return output
}

/** Parse structured JSON or bullet-formatted memory items produced by an LLM extraction call. */
export function parseAiMemoryExtraction(rawText: string): MemoryCandidate[] {
  const fencedMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(rawText)
  const jsonSlice = fencedMatch ? fencedMatch[1].trim() : extractJsonArraySlice(rawText)

  if (jsonSlice) {
    const decoded = decodeExtractedJson(jsonSlice)

    if (Option.isSome(decoded)) {
      const seen = new Set<string>()
      const valid = decoded.value.flatMap((entry): MemoryCandidate[] => {
        const clean = clampMemoryText(entry.content)
        const key = normalizeMemoryKey(clean)

        if (clean.length < 6 || seen.has(key)) return []

        seen.add(key)

        return [
          {
            content: clean,
            category: entry.category ?? classifyMemoryCategory(clean),
            scope: entry.scope ?? "project",
          },
        ]
      })

      if (valid.length > 0) return valid
    }
  }

  return extractAssistantMemoryDigest(rawText).map((item) => ({
    content: item.content,
    category: item.category,
    scope: "project" as const,
  }))
}

function extractJsonArraySlice(rawText: string): string | undefined {
  const start = rawText.indexOf("[")
  const end = rawText.lastIndexOf("]")

  if (start === -1 || end <= start) return undefined

  return rawText.slice(start, end + 1)
}

/** Build the distillation prompt sent to `experimental.generate.text` to synthesize cross-session memory. */
export function buildMemoryExtractionPrompt(input: {
  readonly messagesText: string
  readonly existingMemories: readonly MemoryItem[]
  readonly localeLabel: string
}): string {
  const existingLines = input.existingMemories
    .slice(0, 30)
    .map((item) => `- (${item.scope}/${item.category}) ${item.content}`)
    .join("\n")

  return [
    `Analyze the conversation snippet below and extract 1 to 5 durable facts, user preferences, architectural decisions, or rules worth remembering across future sessions and models.`,
    `Write concise single-sentence entries in ${input.localeLabel}.`,
    `Skip temporary progress updates, file line numbers from one-off edits, or duplicates already listed under Existing Memories.`,
    `Return ONLY a valid JSON array matching: [{"content":"...","category":"preference|fact|rule|decision","scope":"global|project"}]`,
    "",
    existingLines ? `Existing Memories:\n${existingLines}\n` : "",
    "Conversation:",
    input.messagesText.slice(0, 10_000),
  ].join("\n")
}

/** Build a clean Markdown export document of stored cross-session memories. */
export function formatMemoryExportMarkdown(items: readonly MemoryItem[]): string {
  const globalItems = items.filter((item) => item.scope === "global")
  const projectItems = items.filter((item) => item.scope === "project")
  const lines: string[] = ["# LarpCode Cross-Session Memory", ""]

  if (globalItems.length > 0) {
    lines.push("## Global", "")
    for (const item of globalItems) {
      const state = item.enabled ? "x" : " "
      lines.push(`- [${state}] (${item.category}) ${item.content}`)
    }
    lines.push("")
  }

  if (projectItems.length > 0) {
    lines.push("## Projects", "")
    for (const item of projectItems) {
      const state = item.enabled ? "x" : " "
      const label = item.projectName || item.projectDirectory || item.projectKey || "project"
      lines.push(`- [${state}] [${label}] (${item.category}) ${item.content}`)
    }
    lines.push("")
  }

  if (items.length === 0) lines.push("_No memories saved yet._", "")

  return lines.join("\n")
}
