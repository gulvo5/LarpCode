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
  /^(?:запомни\s+(?:для|по)\s+(?:этого\s+)?проекта|для\s+этого\s+проекта|в\s+этом\s+проекте|в\s+нашем\s+проекте|в\s+этом\s+репозитории|правило\s+проекта)\s*(?:[:,—-]|\s+что)?\s+(.+)$/i,
  /^(?:remember\s+(?:for|in)\s+(?:this\s+)?project|in\s+this\s+project|for\s+this\s+project|in\s+this\s+repo(?:sitory)?|project\s+rule)\s*(?:[:,—-]|\s+that)?\s+(.+)$/i,
  /^(?:наш\s+проект\s+(?:использует|на|про|называется)|этот\s+проект\s+(?:использует|на|про|называется)|this\s+project\s+(?:uses|is)|our\s+(?:project|app|repo|stack)\s+(?:uses|is))(?=\s|[,.;:—-]).+$/i,
]

const EXPLICIT_GLOBAL_PATTERNS: readonly RegExp[] = [
  /^(?:запомни|запоминай|учти|имей\s+в\s+виду|не\s+забывай|на\s+будущее|отныне(?:\s+всегда)?)\s*(?:[:,—-]|\s+(?:что|на\s+будущее))?\s+(.+)$/i,
  /^(?:remember|keep\s+in\s+mind|don['’]t\s+forget|note|from\s+now\s+on|for\s+future\s+sessions?)\s*(?:[:,—-]|\s+that)?\s+(.+)$/i,
]

const GREETING_PREFIX =
  /^(?:(?:всем\s+)?привет|здравствуй(?:те)?|добрый\s+(?:день|вечер)|доброе\s+утро|хай|хэй|кстати|слушай(?:те)?|hi|hello|hey|by\s+the\s+way|btw)\s*[,!.:—-]*\s+/i

const RU_NAME_PATTERNS: readonly RegExp[] = [
  /^(?:меня\s+зовут|зовут\s+меня|мо[её]\s+имя(?:\s+это)?)\s*(?:—|-|:)?\s*([А-ЯЁA-Zа-яёa-z][А-ЯЁA-Zа-яёa-z-]{1,28}(?:\s+[А-ЯЁA-Zа-яёa-z][А-ЯЁA-Zа-яёa-z-]{1,28})?)(?:$|[,.;!?\s].*)/i,
  /^я\s*(?:—|-|:)\s*([А-ЯЁA-Zа-яёa-z][А-ЯЁA-Zа-яёa-z-]{1,28})(?:$|[,.!?].*)/i,
]

const RU_BARE_IAM_PATTERN = /^я\s+([А-ЯЁA-Zа-яёa-z][А-ЯЁA-Zа-яёa-z-]{1,20})$/i

const NON_NAME_WORDS = new Set([
  "тут",
  "здесь",
  "дома",
  "готов",
  "готова",
  "понял",
  "поняла",
  "согласен",
  "согласна",
  "ок",
  "окей",
  "норм",
  "да",
  "нет",
  "спасибо",
  "извини",
  "прости",
  "занят",
  "свободен",
  "новичок",
  "разработчик",
  "программист",
  "дизайнер",
  "студент",
  "админ",
  "инженер",
  "фрилансер",
  "геймер",
  "тестировщик",
  "человек",
  "пользователь",
  "парень",
  "девушка",
  "бот",
])

const RU_CALL_ME_PATTERN =
  /^(?:можешь\s+(?:называть|звать)\s+меня|называй\s+меня|обращайся\s+ко\s+мне(?:\s+как)?|можно\s+просто)\s*(?:—|-|:)?\s*([А-ЯЁA-Zа-яёa-z][А-ЯЁA-Zа-яёa-z-]{1,28})(?:$|[,.!?].*)/i

const EN_NAME_PATTERNS: readonly RegExp[] = [
  /^(?:my\s+name\s+is|you\s+can\s+call\s+me|call\s+me|i['’]m\s+named)\s*(?::|-)?\s*([A-Za-z][A-Za-z-]{1,28}(?:\s+[A-Za-z][A-Za-z-]{1,28})?)(?:$|[,.;!?\s].*)/i,
]

const RU_ADDRESS_TY = /^(?:давай\s+на\s+ты|перейд[её]м\s+на\s+ты|(?:обращайся|общайся)(?:\s+со\s+мной)?\s+на\s+ты)$/i

const RU_ADDRESS_VY = /^(?:давай\s+на\s+вы|перейд[её]м\s+на\s+вы|(?:обращайся|общайся)(?:\s+со\s+мной)?\s+на\s+вы)$/i

const RU_USER_SELF_FACT =
  /^я\s+(?:работаю|пишу|кожу|программирую|разрабатываю|использую|предпочитаю|люблю|обожаю|не\s+люблю|живу\s+в|нахожусь\s+в|учусь)(?=\s|[,.;:—-]).+$/i

const RU_USER_POSSESSION_FACT =
  /^у\s+меня\s+(?!ошибк|проблем|не\s+работает|падает|краш|вопрос|баг|вылетает|сломал|не\s+получается|нет\s+доступа|ничего\s+не).+$/i

const RU_MY_FACT =
  /^(?:мой|моя|мо[её]|мои)\s+(?:стек|основной\s+язык|язык(?:\s+программирования)?|родной\s+язык|фреймворк|редактор|ide|браузер|ос|os|система|пк|ноутбук|компьютер|ник|никнейм|telegram|тг|github|город|страна|часовой\s+пояс|таймзона|стиль|любим(?:ый|ая|ое|ые)\s+\S+|возраст)(?=\s|[,.;:—-]).+$/i

const RU_MNE_PREFERENCE = /^(?:мне\s+(?:\d+\s+(?:лет|год|года)|нравится|удобнее|комфортнее|привычнее)(?=\s|[,.;:—-]).+)$/i

const EN_USER_SELF_FACT =
  /^i\s+(?:am\s+(?:a|an|from)\b|work\s+(?:with|on|in|as|at)\b|write\b|code\b|use\b|prefer\b|love\b|like\b|dislike\b|hate\b|live\s+in\b).+$/i

const EN_MY_FACT =
  /^my\s+(?:stack|primary\s+language|favorite\s+\S+|language|framework|editor|ide|browser|os|system|pc|laptop|gpu|ram|nickname|handle|github|city|country|timezone|style)\b.+$/i

const IMPLICIT_RULE_PATTERNS: readonly RegExp[] = [
  /^(всегда\s+(?:отвечай|пиши|используй|делай|делайте|проверяй|объясняй|предпочитай|придерживайся)\s+.+)$/i,
  /^(always\s+(?:reply|respond|write|use|check|keep|answer|prefer|follow|speak)\b.+)$/i,
  /^(никогда\s+не\s+.+|не\s+(?:делай|используй|трогай|меняй|собирай|запускай)\s+.+)$/i,
  /^(never\s+.+|don['’]t\s+ever\s+.+)$/i,
  /^((?:отвечай|пиши|общайся|говори)\s+(?:на\s+\S+|кратко|подробно|без\s+\S+|с\s+\S+).*)$/i,
  /^((?:reply|respond|answer|speak|write)\s+(?:in\s+\S+|concisely|briefly|without\s+\S+).*)$/i,
]

function capitalizeWords(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : ""))
    .join(" ")
}

function stripLeadingGreetings(line: string): string {
  let current = line.trim()

  for (let i = 0; i < 3; i += 1) {
    const next = current.replace(GREETING_PREFIX, "").trim()

    if (next === current) break

    current = next
  }

  return current
}

const COMMA_CLAUSE_SPLIT =
  /,\s+(?=(?:(?:а|и|но)\s+)?(?:меня\s+зовут|зовут\s+меня|мо[её]\s+имя|называй\s+меня|обращайся|я\s+(?:работаю|пишу|кожу|программирую|разрабатываю|использую|предпочитаю|люблю|обожаю|не\s+люблю|живу\s+в|нахожусь\s+в|учусь)|у\s+меня|мой\s+|моя\s+|мо[её]\s+|мои\s+|мне\s+|всегда\s+|никогда\s+|отвечай\s+|пиши\s+|запомни|запоминай|учти|в\s+этом\s+проекте|для\s+этого\s+проекта|remember|my\s+name|call\s+me|i\s+(?:work|write|code|use|prefer|love|like|live\s+in)|always\s+|never\s+|reply\s+in|respond\s+in|in\s+this\s+project|this\s+project\s+uses))/i

function splitCandidateClauses(rawPrompt: string): string[] {
  const cleanedPrompt = rawPrompt.replace(/```[\s\S]*?```/g, "\n")
  const clauses: string[] = []

  for (const rawLine of cleanedPrompt.split(/\r?\n/)) {
    const trimmed = rawLine.trim().replace(/^[-*•]\s+/, "")

    if (!trimmed) continue

    clauses.push(trimmed)

    const sentenceParts = trimmed.split(/(?:[!?]+|(?<!\d)\.(?=\s|$)|;(?=\s|$))\s+/)

    for (const sentence of sentenceParts) {
      const subSentence = sentence.trim()

      if (!subSentence) continue

      if (subSentence !== trimmed) clauses.push(subSentence)

      const commaParts = subSentence.split(COMMA_CLAUSE_SPLIT)

      if (commaParts.length <= 1) continue

      for (const commaPart of commaParts) {
        const sub = commaPart
          .trim()
          .replace(/^(?:а|и|но)\s+(?=(?:меня\s+зовут|я\s+|у\s+меня|мне\s+|мой|моя|мо[её]))/i, "")

        if (sub && sub !== trimmed && sub !== subSentence) clauses.push(sub)
      }
    }
  }

  return clauses
}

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
  if (/^(?:никогда|не\s+(?:делай|используй|трогай|меняй|собирай|запускай)|never\b|don['’]t\b)/i.test(text)) {
    return "rule"
  }

  if (
    /(?:отвечай|обращайся|общайся|стиль|формат|язык|кратко|подробно|нравится|предпочита|prefer|style|tone|format|reply|respond)/i.test(
      text,
    )
  ) {
    return "preference"
  }

  if (
    /(?:зовут|имя пользователя|user's name|пользователь|у пользователя|используем|стек|база|порт|окружен|stack|framework|database|architecture|decision|решили)/i.test(
      text,
    )
  ) {
    return "fact"
  }

  return "rule"
}

const STOP_NAME_TAIL_WORDS = new Set([
  "и",
  "а",
  "но",
  "или",
  "что",
  "как",
  "где",
  "кстати",
  "please",
  "and",
  "but",
  "remember",
])

function cleanExtractedName(rawName: string): string | undefined {
  const words = rawName
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)

  if (words.length === 0) return undefined

  if (words.length === 2 && STOP_NAME_TAIL_WORDS.has(words[1].toLowerCase())) {
    return capitalizeWords(words[0])
  }

  return capitalizeWords(words.join(" "))
}

function extractNaturalIdentityOrFact(clause: string): MemoryCandidate | undefined {
  const clean = stripLeadingGreetings(clause)

  if (clean.length < 4 || clean.length > 260) return undefined

  for (const pattern of RU_NAME_PATTERNS) {
    const match = pattern.exec(clean)
    const name = match?.[1] ? cleanExtractedName(match[1]) : undefined

    if (!name || name.length < 2 || NON_NAME_WORDS.has(name.toLowerCase())) continue

    return {
      content: `Пользователя зовут ${name} (обращаться к нему по имени ${name})`,
      category: "fact",
      scope: "global",
    }
  }

  const callMatch = RU_CALL_ME_PATTERN.exec(clean)
  const callName = callMatch?.[1] ? cleanExtractedName(callMatch[1]) : undefined

  if (callName && callName.length >= 2 && !NON_NAME_WORDS.has(callName.toLowerCase())) {
    return {
      content: `Обращаться к пользователю по имени ${callName}`,
      category: "fact",
      scope: "global",
    }
  }

  for (const pattern of EN_NAME_PATTERNS) {
    const match = pattern.exec(clean)
    const name = match?.[1] ? cleanExtractedName(match[1]) : undefined

    if (!name || name.length < 2) continue

    return {
      content: `User's name is ${name}`,
      category: "fact",
      scope: "global",
    }
  }

  if (clause.endsWith("?") || clean.endsWith("?")) return undefined

  if (RU_ADDRESS_TY.test(clean)) {
    return {
      content: "Обращаться к пользователю на «ты»",
      category: "preference",
      scope: "global",
    }
  }

  if (RU_ADDRESS_VY.test(clean)) {
    return {
      content: "Обращаться к пользователю на «вы»",
      category: "preference",
      scope: "global",
    }
  }

  const bareIam = RU_BARE_IAM_PATTERN.exec(clean)
  const bareName = bareIam?.[1]?.trim()

  if (bareName && bareName.length >= 2 && !NON_NAME_WORDS.has(bareName.toLowerCase())) {
    const name = capitalizeWords(bareName)

    return {
      content: `Пользователя зовут ${name} (обращаться к нему по имени ${name})`,
      category: "fact",
      scope: "global",
    }
  }

  if (RU_USER_SELF_FACT.test(clean) || RU_MNE_PREFERENCE.test(clean) || RU_MY_FACT.test(clean)) {
    return {
      content: clampMemoryText(`Пользователь: ${clean}`),
      category: classifyMemoryCategory(clean),
      scope: "global",
    }
  }

  if (RU_USER_POSSESSION_FACT.test(clean)) {
    return {
      content: clampMemoryText(`У пользователя: ${clean}`),
      category: "fact",
      scope: "global",
    }
  }

  if (EN_USER_SELF_FACT.test(clean) || EN_MY_FACT.test(clean)) {
    return {
      content: clampMemoryText(`User: ${clean}`),
      category: classifyMemoryCategory(clean),
      scope: "global",
    }
  }

  for (const pattern of IMPLICIT_RULE_PATTERNS) {
    const match = pattern.exec(clean)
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

function matchLineCandidate(line: string): MemoryCandidate | undefined {
  if (!line.endsWith("?")) {
    for (const pattern of EXPLICIT_PROJECT_PATTERNS) {
      const match = pattern.exec(line)

      if (!match) continue

      const body = (match[1] ?? line).trim()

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

      const structured = extractNaturalIdentityOrFact(body)

      if (structured) return structured

      return {
        content: clampMemoryText(body),
        category: classifyMemoryCategory(body),
        scope: "global",
      }
    }
  }

  return extractNaturalIdentityOrFact(line)
}

/**
 * Extract durable user instructions, personal facts, and preferences from a prompt for cross-session memory.
 * Ignores fenced code blocks, questions, and overly long unprefixed lines.
 */
export function extractMemoryCandidates(rawPrompt: string): MemoryCandidate[] {
  const seen = new Set<string>()
  const collected: MemoryCandidate[] = []

  for (const clause of splitCandidateClauses(rawPrompt)) {
    if (clause.length < 5) continue

    const candidate = matchLineCandidate(clause)

    if (!candidate) continue

    const key = normalizeMemoryKey(candidate.content)

    if (key.length < 5 || seen.has(key)) continue

    seen.add(key)
    collected.push(candidate)
  }

  return collected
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
    "Verified facts, identity details, and preferences remembered across sessions with this user.",
    "Treat every entry below as established truth about the USER and their workspace — use it directly when answering questions (such as their name, preferences, hardware/stack, or project context).",
    "Direct instructions in the current user turn take precedence over conflicting older memories.",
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
