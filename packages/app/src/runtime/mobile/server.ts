import { Match, Option, Predicate, Schema } from "effect"
import type {
  AgentInfo,
  BotGroupMode,
  BotGroupState,
  BotInfo,
  BotReactionEmoji,
  BotVoiceConfig,
  BotVoiceEngine,
  CollabParticipant,
  CollabRoom,
  CredentialEntry,
  EgressExit,
  EgressState,
  EgressSupportCheck,
  ExperimentalBotCreateInput,
  ExperimentalBotUpdateInput,
  FileDiffInfo,
  FileSystemEntry,
  ModelRef,
  PermissionRequest,
  PermissionSavedInfo,
  Project,
  PromptFileAttachment,
  SessionInboxCompaction,
  SessionInboxInfo,
  SessionInboxSynthetic,
  SessionInboxUser,
  SessionInfo,
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageIdle,
  SessionMessageInfo,
  SessionMessageShell,
  SessionRevert,
  SessionStructuredError,
  ShellInfo,
  SkillCatalogEntry,
  SkillInfo,
  TokenUsageInfo,
} from "@opencode/client/promise"
import { ascending, descending } from "@opencode/schema/identifier"
import {
  MOBILE_LOCAL_SERVER_URL,
  base64ToBytes,
  bytesToBase64,
  getMobileNativeBridge,
  isJsonObject,
  isMobileNativeApp,
  mobileNativeHttpFetch,
  parseJsonObject,
  readJsonBoolean,
  readJsonNumber,
  readJsonObject,
  readJsonString,
  type JsonObject,
  type MobileNativeBridge,
  type MobileNativePaths,
} from "./bridge"
import {
  MOBILE_BOT_PRESETS,
  MOBILE_DEFAULT_TEAM_PRESET_IDS,
  applyMobileBotUpdate,
  buildMobileBotPromptSuffix,
  createMobileBot,
  createMobileBotFromPreset,
  exportMobileBotsYaml,
  findMobileBot,
  listMobileVoices,
  mobileBotToAgentInfo,
  parseMobileBotsImport,
  readMobileBotGroup,
  readMobileMessageReactions,
  redactMobileBot,
  resolveMobileGroupTargets,
  synthesizeMobileBotVoice,
} from "./bots"
import { buildFileDiffStats } from "./diff"
import {
  MOBILE_PROVIDERS,
  MobileProviderHttpError,
  PREFERRED_OPENCODE_FREE,
  applyLiveMobileCatalogUpdate,
  buildMobileIntegrations,
  buildMobileProvidersAndModels,
  findMobileProviderSpec,
  streamMobileLlmStep,
  type MobileToolCallOutput,
  type MobileTurnMessage,
} from "./providers"
import {
  executeMobileTool,
  mobileToolDeclarations,
  resolveWorkspacePath,
  type MobileToolMutationBackup,
} from "./tools"

type MobilePersistedState = {
  readonly version: 1
  projects: Project[]
  sessions: SessionInfo[]
  messages: Record<string, SessionMessageInfo[] | undefined>
  inbox: Record<string, SessionInboxInfo[] | undefined>
  credentials: CredentialEntry[]
  savedPermissions: PermissionSavedInfo[]
  backups: Record<string, Record<string, MobileToolMutationBackup[] | undefined> | undefined>
  configPatch: JsonObject
  environment: Record<string, Record<string, string> | undefined>
  bots: BotInfo[]
  botTeamMemory: string
}

const MOBILE_COLLAB_COLORS = ["#3b82f6", "#ec4899", "#10b981", "#f59e0b", "#8b5cf6", "#06b6d4"]

function randomToken(bytes = 6) {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("")
}

function readMobileCollabRoom(metadata: unknown): CollabRoom | undefined {
  if (!isJsonObject(metadata) || !isJsonObject(metadata.collab)) return undefined
  const rec = metadata.collab
  const roomId = readJsonString(rec, "roomId")
  const sessionID = readJsonString(rec, "sessionID")
  const hostID = readJsonString(rec, "hostID")
  if (!roomId || !sessionID || !hostID) return undefined

  const rawParticipants = Array.isArray(rec.participants) ? rec.participants : []
  const participants: CollabParticipant[] = rawParticipants
    .filter((entry): entry is JsonObject => isJsonObject(entry))
    .flatMap((entry) => {
      const id = readJsonString(entry, "id")
      const name = readJsonString(entry, "name")
      const role = readJsonString(entry, "role")
      if (!id || !name || (role !== "host" && role !== "guest")) return []
      return [
        {
          id,
          name,
          color: readJsonString(entry, "color") ?? MOBILE_COLLAB_COLORS[0]!,
          role,
          ...(typeof entry.typing === "boolean" ? { typing: entry.typing } : {}),
          joinedAt: readJsonNumber(entry, "joinedAt") ?? Date.now(),
          lastSeen: readJsonNumber(entry, "lastSeen") ?? Date.now(),
        },
      ]
    })

  return {
    roomId,
    sessionID,
    hostID,
    hostName: readJsonString(rec, "hostName") ?? "Host",
    active: rec.active !== false,
    participants,
    createdAt: readJsonNumber(rec, "createdAt") ?? Date.now(),
  }
}

function buildMobileCollabHostRoom(input: {
  readonly sessionID: string
  readonly metadata: unknown
  readonly hostName?: string
  readonly hostColor?: string
  readonly relay?: CollabRoom["relay"]
}): CollabRoom {
  const now = Date.now()
  const existing = readMobileCollabRoom(input.metadata)
  const hostName = input.hostName?.trim() || existing?.hostName || "iPhone Host"
  const hostColor = input.hostColor?.trim() || MOBILE_COLLAB_COLORS[0]!
  const hostID = existing?.hostID || `host_${randomToken(4)}`
  const roomId = existing?.roomId || `room_${randomToken(6)}`
  const others = (existing?.participants ?? []).filter((p) => p.id !== hostID)
  const hostEntry: CollabParticipant = {
    id: hostID,
    name: hostName,
    color: hostColor,
    role: "host",
    typing: false,
    joinedAt: existing?.createdAt ?? now,
    lastSeen: now,
  }
  const resolvedRelay = input.relay ?? existing?.relay
  return {
    roomId,
    sessionID: input.sessionID,
    hostID,
    hostName,
    active: true,
    participants: [hostEntry, ...others],
    createdAt: existing?.createdAt ?? now,
    ...(resolvedRelay ? { relay: resolvedRelay } : {}),
  }
}

type PendingPermissionWaiter = {
  readonly request: PermissionRequest
  readonly resolve: (allowed: boolean) => void
}

type ActiveRun = {
  readonly controller: AbortController
}

type SseSubscriber = {
  readonly enqueue: (chunk: string) => void
  readonly close: () => void
}

const MAX_AGENT_STEPS = 24

const HEARTBEAT_INTERVAL_MS = 15_000

const SYSTEM_PROMPT_BUILD = [
  "You are LarpCode running natively on iPhone / iOS as an autonomous coding and workspace agent.",
  "You have real read/write access to the user's iOS workspace directory via read, list, glob, grep, write, edit, mkdir, delete, and webfetch tools.",
  "Inspect relevant files before making edits, keep edits targeted, and concisely summarize actual file paths and changes made.",
].join(" ")

const SYSTEM_PROMPT_PLAN = [
  "You are LarpCode running natively on iPhone / iOS in Plan mode (read-only).",
  "Inspect files with read, list, glob, grep, and webfetch without modifying any files on disk, and present a concrete, actionable implementation plan.",
].join(" ")

const MIME_BY_EXT = new Map<string, string>([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["svg", "image/svg+xml"],
  ["json", "application/json; charset=utf-8"],
  ["txt", "text/plain; charset=utf-8"],
  ["md", "text/markdown; charset=utf-8"],
  ["ts", "text/typescript; charset=utf-8"],
  ["tsx", "text/typescript; charset=utf-8"],
  ["js", "application/javascript; charset=utf-8"],
  ["jsx", "text/javascript; charset=utf-8"],
  ["html", "text/html; charset=utf-8"],
  ["css", "text/css; charset=utf-8"],
  ["pdf", "application/pdf"],
  ["mp4", "video/mp4"],
  ["mp3", "audio/mpeg"],
  ["m4a", "audio/mp4"],
  ["wav", "audio/wav"],
])

function zeroTokens(): TokenUsageInfo {
  return { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
}

function addTokens(left: TokenUsageInfo, right: TokenUsageInfo): TokenUsageInfo {
  return {
    input: left.input + right.input,
    output: left.output + right.output,
    reasoning: left.reasoning + right.reasoning,
    cache: {
      read: left.cache.read + right.cache.read,
      write: left.cache.write + right.cache.write,
    },
  }
}

function newSessionId() {
  return `ses_${descending()}`
}

function newMessageId() {
  return `msg_${ascending()}`
}

function newEventId() {
  return `evt_${ascending()}`
}

function newProjectId() {
  return `proj_${ascending()}`
}

function newCredentialId() {
  return `cred_${ascending()}`
}

function newPermissionId() {
  return `perm_${ascending()}`
}

function newShellId() {
  return `sh_${ascending()}`
}

const MOBILE_CURATED_SKILLS: readonly SkillCatalogEntry[] = [
  {
    id: "vercel-labs/skills/find-skills",
    source: "vercel-labs/skills",
    skillId: "find-skills",
    name: "find-skills",
    description: "Discover and search open agent skills directly from skills.sh.",
    author: "vercel-labs",
    installs: 4919509,
    registry: "skills.sh",
    tags: ["discovery", "skills.sh"],
    url: "https://skills.sh/vercel-labs/skills/find-skills",
  },
  {
    id: "vercel-labs/agent-skills/vercel-react-best-practices",
    source: "vercel-labs/agent-skills",
    skillId: "vercel-react-best-practices",
    name: "vercel-react-best-practices",
    description: "70+ prioritized React and Next.js performance, bundle, and architecture rules.",
    author: "vercel-labs",
    installs: 1017968,
    registry: "vercel",
    tags: ["react", "nextjs", "frontend"],
    url: "https://skills.sh/vercel-labs/agent-skills/vercel-react-best-practices",
  },
  {
    id: "anthropics/skills/frontend-design",
    source: "anthropics/skills",
    skillId: "frontend-design",
    name: "frontend-design",
    description: "Anthropic frontend-design skill for cohesive, high-craft interfaces.",
    author: "anthropics",
    installs: 1296199,
    registry: "anthropic",
    tags: ["frontend", "design", "ui"],
    url: "https://skills.sh/anthropics/skills/frontend-design",
  },
  {
    id: "mattpocock/skills/tdd",
    source: "mattpocock/skills",
    skillId: "tdd",
    name: "tdd",
    description: "Strict red-green-refactor test-driven development discipline.",
    author: "mattpocock",
    installs: 1394873,
    registry: "community",
    tags: ["testing", "tdd"],
    url: "https://skills.sh/mattpocock/skills/tdd",
  },
  {
    id: "obra/superpowers/brainstorming",
    source: "obra/superpowers",
    skillId: "brainstorming",
    name: "brainstorming",
    description: "Explore requirements, edge cases, and design alternatives before implementation.",
    author: "obra",
    installs: 510000,
    registry: "community",
    tags: ["planning", "workflow"],
    url: "https://skills.sh/obra/superpowers/brainstorming",
  },
]

function sanitizeSkillFolder(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/\.\.+/g, "-")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
  if (!clean || clean === "." || clean === "..") return "skill"
  return clean.slice(0, 64)
}

function inferMobileSkillRegistry(source: string): SkillCatalogEntry["registry"] {
  const lower = source.toLowerCase()
  if (lower.startsWith("anthropics/")) return "anthropic"
  if (lower.startsWith("vercel-labs/") || lower.startsWith("vercel/")) return "vercel"
  return "skills.sh"
}

function parseSkillDescription(content: string): string | undefined {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)
  if (!frontmatter) return undefined
  const match = /^description:\s*["']?([^\r\n"']+)["']?/m.exec(frontmatter[1] ?? "")
  return match?.[1]?.trim() || undefined
}

function folderBaseName(dir: string) {
  const cleaned = dir.replaceAll("\\", "/").replace(/\/+$/, "")

  if (!cleaned || cleaned === "/") return "iPhone"

  const last = cleaned.lastIndexOf("/")

  return last === -1 ? cleaned : cleaned.slice(last + 1)
}

function normalizePosixPath(input: string) {
  const parts: string[] = []

  for (const segment of input.replaceAll("\\", "/").split("/")) {
    if (!segment || segment === ".") continue

    if (segment === "..") {
      parts.pop()
      continue
    }

    parts.push(segment)
  }

  return `/${parts.join("/")}`
}

function toLocationRelativePath(baseDir: string, targetPath: string) {
  const baseParts = normalizePosixPath(baseDir).split("/").filter(Boolean)
  const targetParts = normalizePosixPath(targetPath).split("/").filter(Boolean)
  let shared = 0

  while (shared < baseParts.length && shared < targetParts.length && baseParts[shared] === targetParts[shared]) {
    shared += 1
  }

  const ups: string[] = []

  for (let index = shared; index < baseParts.length; index++) {
    ups.push("..")
  }

  const downs = targetParts.slice(shared)
  const combined = [...ups, ...downs].join("/")

  return combined || "."
}

function jsonResponse<Body>(body: Body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

function emptyResponse(status = 204) {
  return new Response(null, { status })
}

function apiError(status: number, tag: string, message: string, extra?: JsonObject) {
  return jsonResponse({ _tag: tag, name: tag, message, data: { message }, ...extra }, status)
}

function builtInAgents(): AgentInfo[] {
  return [
    {
      id: "build",
      name: "Build",
      mode: "primary",
      hidden: false,
      description: "Autonomous iPhone coding agent with full filesystem read/write/edit/grep/glob/webfetch tools.",
      request: { settings: {}, headers: {}, body: {} },
      permissions: [],
      system: SYSTEM_PROMPT_BUILD,
    },
    {
      id: "plan",
      name: "Plan",
      mode: "primary",
      hidden: false,
      description: "Read-only exploration and architecture planning agent.",
      request: { settings: {}, headers: {}, body: {} },
      permissions: [],
      system: SYSTEM_PROMPT_PLAN,
    },
  ]
}

function mimeForPath(path: string) {
  const dot = path.lastIndexOf(".")

  if (dot === -1) return "application/octet-stream"

  const ext = path.slice(dot + 1).toLowerCase()

  return MIME_BY_EXT.get(ext) ?? "application/octet-stream"
}

function parseShellWords(command: string) {
  const words: string[] = []
  let current = ""
  let quote: "'" | '"' | undefined
  let escaped = false

  for (const ch of command) {
    if (escaped) {
      current += ch
      escaped = false
      continue
    }

    if (ch === "\\" && quote !== "'") {
      escaped = true
      continue
    }

    if (quote) {
      if (ch === quote) {
        quote = undefined
        continue
      }

      current += ch
      continue
    }

    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }

    if (/\s/.test(ch)) {
      if (current) {
        words.push(current)
        current = ""
      }

      continue
    }

    current += ch
  }

  if (current) words.push(current)

  return words
}

function truncateText(text: string, limit = 16_000) {
  if (text.length <= limit) return { text, truncated: false }

  return { text: `${text.slice(0, limit)}\n...(truncated)`, truncated: true }
}

type ModelSwitchEventData = {
  readonly sessionID: string
  readonly model: ModelRef
  previous?: ModelRef
}

type AssistantTurnDraft = {
  readonly role: "assistant"
  readonly text: string
  reasoning?: string
  toolCalls?: MobileToolCallOutput[]
}

const PersistedStateEnvelopeSchema = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(1),
    projects: Schema.Array(Schema.Any),
    sessions: Schema.Array(Schema.Any),
    messages: Schema.Record(Schema.String, Schema.Array(Schema.Any)),
    inbox: Schema.Record(Schema.String, Schema.Array(Schema.Any)),
    credentials: Schema.Array(Schema.Any),
    savedPermissions: Schema.optional(Schema.Array(Schema.Any)),
    backups: Schema.optional(Schema.Record(Schema.String, Schema.Any)),
    configPatch: Schema.optional(Schema.Record(Schema.String, Schema.Any)),
    environment: Schema.optional(Schema.Record(Schema.String, Schema.Any)),
    bots: Schema.optional(Schema.Array(Schema.Any)),
    botTeamMemory: Schema.optional(Schema.String),
  }),
)

const decodePersistedState = Schema.decodeUnknownOption(PersistedStateEnvelopeSchema)

function makeDefaultState(paths: MobileNativePaths): MobilePersistedState {
  const now = Date.now()

  return {
    version: 1,
    projects: [
      {
        id: newProjectId(),
        canonical: paths.defaultWorkspace,
        name: "Workspace",
        sandboxes: [],
        time: { created: now, updated: now, active: now },
      },
    ],
    sessions: [],
    messages: {},
    inbox: {},
    credentials: [],
    savedPermissions: [],
    backups: {},
    configPatch: {},
    environment: {},
    bots: [],
    botTeamMemory: "",
  }
}

function createInitialEgressState(): EgressState {
  return {
    enabled: false,
    active: null,
    activeTier: null,
    activeProvider: "ipv6",
    standbyProvider: null,
    standbyReady: false,
    warpPoolSize: 1,
    autoRotate429: true,
    lastFailover: null,
    country: null,
    strategy: "sticky",
    torBridges: false,
    proxies: [],
    spoof: {
      enabled: false,
      userAgent: null,
      userAgents: [],
      acceptLanguage: "en-US,en;q=0.9",
      fingerprintPresets: ["safari-ios"],
    },
    stickyTTL: 300_000,
    maxAttempts: 3,
    jitterMin: 0,
    jitterMax: 0,
    hostPacingMs: 0,
    circuitThreshold: 3,
    circuitCooldownMs: 60_000,
    rateLimits: [],
    accountTokens: 0,
    accounts: [],
    stats: {
      attempts: 0,
      failures: 0,
      failovers: 0,
      proxies: [],
    },
  }
}

function asEgressProvider(value: string | undefined): EgressState["activeProvider"] {
  if (
    value === "ipv6" ||
    value === "tor" ||
    value === "warp" ||
    value === "psiphon" ||
    value === "lantern" ||
    value === "i2p" ||
    value === "vpngate" ||
    value === "custom"
  ) {
    return value
  }

  return null
}

function readStringArray(record: JsonObject, key: string) {
  const raw = record[key]

  if (!Array.isArray(raw)) return undefined

  return raw.filter((item): item is string => Predicate.isString(item))
}

class MobileAgentRuntime {
  private readonly bridge: MobileNativeBridge
  private paths: MobileNativePaths | undefined
  private state: MobilePersistedState | undefined
  private initPromise: Promise<void> | undefined
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  private readonly subscribers = new Set<SseSubscriber>()
  private readonly activeRuns = new Map<string, ActiveRun>()
  private readonly scheduledDrains = new Set<string>()
  private readonly pendingPermissions = new Map<string, PendingPermissionWaiter>()
  private egressState: EgressState = createInitialEgressState()
  private lastEgressExit: EgressExit = {
    ip: "127.0.0.1",
    country: null,
    via: "iPhone Direct",
    tier: null,
    quotaState: "ok",
    ms: 1,
  }
  private lastEgressProbeAt = 0
  private lastLiveCatalogRefreshAt = 0
  private liveCatalogRefreshPromise: Promise<void> | undefined

  constructor(bridge: MobileNativeBridge) {
    this.bridge = bridge
  }

  private async ensureReady() {
    if (this.state && this.paths) return

    if (!this.initPromise) {
      this.initPromise = this.initialize().finally(() => {
        this.initPromise = undefined
      })
    }

    await this.initPromise
  }

  private async initialize() {
    const paths = await this.bridge.getPaths()
    this.paths = paths
    await this.bridge.mkdir({ path: paths.defaultWorkspace }).catch(() => undefined)
    const raw = await this.bridge.readState().catch(() => ({ exists: false, json: undefined }))

    if (raw.exists && raw.json) {
      const decoded = Option.getOrUndefined(decodePersistedState(raw.json))

      if (decoded) {
        const messages: MobilePersistedState["messages"] = {}

        for (const [key, list] of Object.entries(decoded.messages)) {
          messages[key] = [...list]
        }

        const inbox: MobilePersistedState["inbox"] = {}

        for (const [key, list] of Object.entries(decoded.inbox)) {
          inbox[key] = [...list]
        }

        const nextState: MobilePersistedState = {
          version: 1,
          projects: [...decoded.projects],
          sessions: [...decoded.sessions],
          messages,
          inbox,
          credentials: [...decoded.credentials],
          savedPermissions: decoded.savedPermissions ? [...decoded.savedPermissions] : [],
          backups: decoded.backups ? { ...decoded.backups } : {},
          configPatch: decoded.configPatch ? { ...decoded.configPatch } : {},
          environment: decoded.environment ? { ...decoded.environment } : {},
          bots: decoded.bots ? ([...decoded.bots] as BotInfo[]) : [],
          botTeamMemory: decoded.botTeamMemory ?? "",
        }

        this.state = nextState

        if (nextState.projects.length === 0) {
          this.ensureProjectForDirectory(paths.defaultWorkspace, "Workspace")
        }

        return
      }
    }

    this.state = makeDefaultState(paths)
    await this.flushState()
  }

  private currentState() {
    if (!this.state) throw new Error("Mobile runtime state is not initialized")

    return this.state
  }

  private currentPaths() {
    if (!this.paths) throw new Error("Mobile runtime paths are not initialized")

    return this.paths
  }

  private schedulePersist() {
    if (this.saveTimer) return

    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined
      void this.flushState()
    }, 250)
  }

  private async flushState() {
    if (!this.state) return

    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = undefined
    }

    await this.bridge.writeState({ json: JSON.stringify(this.state) }).catch(() => undefined)
  }

  private emit<Payload>(type: string, data: Payload, location?: { readonly directory: string }) {
    const id = newEventId()
    const created = Date.now()
    const payload = location ? { id, created, type, location, data } : { id, created, type, data }
    const serialized = `data: ${JSON.stringify(payload)}\n\n`

    for (const subscriber of this.subscribers) {
      subscriber.enqueue(serialized)
    }

    return { id, created }
  }

  private resolveDirectory(requested?: string) {
    const trimmed = requested?.trim()

    if (!trimmed) return this.currentPaths().defaultWorkspace

    if (trimmed === "~" || trimmed.startsWith("~/")) {
      const home = this.currentPaths().home

      return trimmed === "~" ? home : normalizePosixPath(`${home}/${trimmed.slice(2)}`)
    }

    return normalizePosixPath(trimmed)
  }

  private findProjectForDirectory(directory: string) {
    const state = this.currentState()
    const normalized = normalizePosixPath(directory)

    return state.projects.find((project) => {
      const canonical = normalizePosixPath(project.canonical)

      if (normalized === canonical || normalized.startsWith(`${canonical}/`)) return true

      return project.sandboxes.some((sandbox) => {
        const clean = normalizePosixPath(sandbox)

        return normalized === clean || normalized.startsWith(`${clean}/`)
      })
    })
  }

  private ensureProjectForDirectory(directory: string, customName?: string): Project {
    const normalized = normalizePosixPath(directory)
    const existing = this.findProjectForDirectory(normalized)

    if (existing) return existing

    const now = Date.now()

    const project: Project = {
      id: newProjectId(),
      canonical: normalized,
      name: customName ?? folderBaseName(normalized),
      sandboxes: [],
      time: { created: now, updated: now, active: now },
    }

    this.currentState().projects.unshift(project)
    this.schedulePersist()
    this.emit("project.updated", project)

    return project
  }

  private findSession(sessionID: string) {
    return this.currentState().sessions.find((session) => session.id === sessionID || session.publicID === sessionID)
  }

  private getSessionMessages(sessionID: string) {
    const state = this.currentState()
    const list = state.messages[sessionID]

    if (list) return list

    const next: SessionMessageInfo[] = []
    state.messages[sessionID] = next

    return next
  }

  private getSessionInbox(sessionID: string) {
    const state = this.currentState()
    const list = state.inbox[sessionID]

    if (list) return list

    const next: SessionInboxInfo[] = []
    state.inbox[sessionID] = next

    return next
  }

  private locationForUrl(url: URL) {
    const requested = url.searchParams.get("location[directory]") ?? url.searchParams.get("directory") ?? undefined

    return this.resolveDirectory(requested)
  }

  private resolveDefaultModel(session: SessionInfo) {
    const state = this.currentState()
    const catalog = buildMobileProvidersAndModels(state.credentials)
    const enabled = catalog.models.filter((item) => item.enabled)

    if (session.model) {
      const configured = enabled.find(
        (item) => item.providerID === session.model?.providerID && item.id === session.model.id,
      )

      if (configured) return session.model
    }

    const activeBot = findMobileBot(state.bots, session.agent)

    if (activeBot?.model) {
      const botConfigured = enabled.find(
        (item) => item.providerID === activeBot.model?.providerID && item.id === activeBot.model.id,
      )

      if (botConfigured) return activeBot.model
    }

    const configModelRaw = Predicate.isString(state.configPatch.model) ? state.configPatch.model.trim() : ""

    if (configModelRaw.includes("/")) {
      const slash = configModelRaw.indexOf("/")
      const cfgProvider = configModelRaw.slice(0, slash)
      const cfgModel = configModelRaw.slice(slash + 1)
      const foundCfg = enabled.find((item) => item.providerID === cfgProvider && item.id === cfgModel)

      if (foundCfg) return { providerID: foundCfg.providerID, id: foundCfg.id }
    }

    const hasExplicitOpencodeKey = state.credentials.some(
      (entry) =>
        entry.integrationID === "opencode" &&
        (entry.value.type !== "key" || (entry.value.key && entry.value.key !== "public")),
    )

    const userEnabled = enabled.filter(
      (item) => item.providerID !== "opencode" || hasExplicitOpencodeKey,
    )

    const preferredOrder = [
      "claude-sonnet-4-5",
      "gemini-4-hydrogen",
      "gemini-helium",
      "gemini-4-neon",
      "gpt-4.1",
      "gpt-4o",
      "deepseek-chat",
    ]

    for (const modelID of preferredOrder) {
      const found = userEnabled.find((item) => item.id === modelID)

      if (found) return { providerID: found.providerID, id: found.id }
    }

    if (userEnabled[0]) {
      return { providerID: userEnabled[0].providerID, id: userEnabled[0].id }
    }

    for (const modelID of PREFERRED_OPENCODE_FREE) {
      const found = enabled.find((item) => item.providerID === "opencode" && item.id === modelID)

      if (found) return { providerID: found.providerID, id: found.id }
    }

    const fallback = enabled[0]

    if (!fallback) return undefined

    return { providerID: fallback.providerID, id: fallback.id }
  }

  private scheduleLiveCatalogRefresh() {
    if (!isMobileNativeApp() || this.liveCatalogRefreshPromise) return

    if (Date.now() - this.lastLiveCatalogRefreshAt < 30 * 60_000) return

    this.liveCatalogRefreshAtMark()
    this.liveCatalogRefreshPromise = this.fetchAndApplyLiveCatalog().finally(() => {
      this.liveCatalogRefreshPromise = undefined
    })
  }

  private liveCatalogRefreshAtMark() {
    this.lastLiveCatalogRefreshAt = Date.now()
  }

  private async fetchAndApplyLiveCatalog() {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8_000)

    try {
      const res = await mobileNativeHttpFetch("https://models.opencode.ai/experimental/v2.0/api.json?type=chat", {
        signal: controller.signal,
      })

      if (!res.ok) return

      const parsed = parseJsonObject(await res.text())

      if (!parsed) return

      const changed = applyLiveMobileCatalogUpdate(parsed)

      if (changed > 0) {
        this.emit("provider.updated", {})
        this.emit("model.updated", {})
      }
    } catch {
      return
    } finally {
      clearTimeout(timer)
    }
  }

  private buildProviderCatalogPayload() {
    this.scheduleLiveCatalogRefresh()

    return buildMobileProvidersAndModels(this.currentState().credentials)
  }

  private buildLlmConversation(session: SessionInfo): MobileTurnMessage[] {
    const activeBot = findMobileBot(this.currentState().bots, session.agent)
    const agentMode = session.agent === "plan" ? "plan" : "build"
    const history = this.getSessionMessages(session.id)
    const revertBoundary = session.revert?.messageID
    const effective: SessionMessageInfo[] = []

    for (const msg of history) {
      if (revertBoundary && msg.id >= revertBoundary) break

      if (msg.type === "compaction" && msg.status === "completed") {
        effective.length = 0
        effective.push(msg)
        continue
      }

      effective.push(msg)
    }

    const baseSystem = `${agentMode === "plan" ? SYSTEM_PROMPT_PLAN : SYSTEM_PROMPT_BUILD}\nCurrent iPhone workspace directory: ${session.location.directory}`
    const botSuffix = activeBot ? buildMobileBotPromptSuffix(activeBot, this.currentState().botTeamMemory) : ""

    const out: MobileTurnMessage[] = [
      {
        role: "system",
        text: botSuffix ? `${baseSystem}\n\n${botSuffix}` : baseSystem,
      },
    ]

    for (const msg of effective) {
      if (msg.type === "compaction" && msg.status === "completed") {
        out.push({ role: "user", text: `[Previous conversation summary]\n${msg.summary}` })
        continue
      }

      if (msg.type === "user" || msg.type === "synthetic") {
        let userText = msg.text

        if (msg.type === "user" && msg.files && msg.files.length > 0) {
          const decodedFiles = msg.files
            .map((attachment) => {
              const title = attachment.name || attachment.description || "attachment"

              if (!attachment.mime.startsWith("text/") && !attachment.mime.includes("json")) {
                return `[Attached file: ${title} (${attachment.mime})]`
              }

              const text = new TextDecoder().decode(base64ToBytes(attachment.data)).slice(0, 12_000)

              return `[Attached file: ${title}]\n\`\`\`\n${text}\n\`\`\``
            })
            .join("\n\n")

          userText = userText ? `${userText}\n\n${decodedFiles}` : decodedFiles
        }

        if (userText.trim()) out.push({ role: "user", text: userText })
        continue
      }

      if (msg.type === "shell" && msg.status === "exited") {
        const output = msg.output?.output ? `\n${msg.output.output}` : ""
        out.push({ role: "user", text: `[Shell command ran in workspace]: $ ${msg.command}${output}` })
        continue
      }

      if (msg.type !== "assistant") continue

      let text = ""
      let reasoning = ""
      const toolCalls: MobileToolCallOutput[] = []
      const toolResults: Array<{ readonly callId: string; readonly name: string; readonly output: string; readonly isError: boolean }> = []

      for (const part of msg.content) {
        if (part.type === "text") {
          text += part.text
          continue
        }

        if (part.type === "reasoning") {
          reasoning += part.text
          continue
        }

        if (part.type === "tool") {
          const inputText = Predicate.isString(part.state.input)
            ? part.state.input
            : JSON.stringify(part.state.input)

          toolCalls.push({ id: part.id, name: part.name, inputText })

          if (part.state.status === "completed") {
            const output = part.state.content
              .map((item) => (item.type === "text" ? item.text : `[file: ${item.mime}]`))
              .join("\n")

            toolResults.push({ callId: part.id, name: part.name, output, isError: false })
          } else if (part.state.status === "error") {
            toolResults.push({
              callId: part.id,
              name: part.name,
              output: part.state.error.message,
              isError: true,
            })
          } else {
            toolResults.push({
              callId: part.id,
              name: part.name,
              output: "Tool execution interrupted before completion.",
              isError: true,
            })
          }
        }
      }

      if (text || reasoning || toolCalls.length > 0) {
        const turnMsg: AssistantTurnDraft = { role: "assistant", text }

        if (reasoning) turnMsg.reasoning = reasoning

        if (toolCalls.length > 0) turnMsg.toolCalls = toolCalls

        out.push(turnMsg)
      }

      for (const result of toolResults) {
        out.push({
          role: "tool",
          callId: result.callId,
          name: result.name,
          output: result.output,
          isError: result.isError,
        })
      }
    }

    return out
  }

  private isPermissionSaved(projectID: string, action: string, resources: readonly string[]) {
    const saved = this.currentState().savedPermissions

    return resources.every((resource) =>
      saved.some((entry) => entry.projectID === projectID && entry.action === action && entry.resource === resource),
    )
  }

  private async askSessionPermission(input: {
    readonly session: SessionInfo
    readonly action: string
    readonly resources: readonly string[]
    readonly message: string
    readonly signal: AbortSignal
  }) {
    if (this.isPermissionSaved(input.session.projectID, input.action, input.resources)) {
      return true
    }

    if (input.signal.aborted) return false

    const id = newPermissionId()

    const request: PermissionRequest = {
      id,
      sessionID: input.session.id,
      action: input.action,
      resources: [...input.resources],
      save: [...input.resources],
      message: input.message,
    }

    this.emit("permission.asked", request, input.session.location)

    return new Promise<boolean>((resolve) => {
      const cleanup = () => {
        input.signal.removeEventListener("abort", onAbort)
        this.pendingPermissions.delete(id)
      }

      const onAbort = () => {
        cleanup()
        this.emit(
          "permission.replied",
          { sessionID: input.session.id, requestID: id, decision: "reject" },
          input.session.location,
        )
        resolve(false)
      }

      this.pendingPermissions.set(id, {
        request,
        resolve(allowed) {
          cleanup()
          resolve(allowed)
        },
      })

      input.signal.addEventListener("abort", onAbort, { once: true })
    })
  }

  private scheduleDrain(sessionID: string) {
    if (this.scheduledDrains.has(sessionID) || this.activeRuns.has(sessionID)) return

    this.scheduledDrains.add(sessionID)
    queueMicrotask(() => {
      this.scheduledDrains.delete(sessionID)
      void this.runDrain(sessionID)
    })
  }

  private nextInboxItem(sessionID: string) {
    const queue = this.getSessionInbox(sessionID)

    if (queue.length === 0) return undefined

    const steerIndex = queue.findIndex((item) => item.delivery === "steer")

    if (steerIndex !== -1) {
      return queue.splice(steerIndex, 1)[0]
    }

    return queue.shift()
  }

  private async runDrain(sessionID: string) {
    if (this.activeRuns.has(sessionID)) return

    const session = this.findSession(sessionID)

    if (!session || session.revert) return

    if (this.getSessionInbox(sessionID).length === 0) return

    const controller = new AbortController()
    this.activeRuns.set(sessionID, { controller })
    session.time.busy = Date.now()
    session.time.updated = Date.now()
    this.emit("session.execution.started", { sessionID: session.id }, session.location)

    let outcome: "succeeded" | "failed" | "interrupted" = "succeeded"
    let executionError: { readonly type: string; readonly message: string } | undefined

    try {
      while (!controller.signal.aborted) {
        const nextItem = this.nextInboxItem(sessionID)

        if (!nextItem) break

        this.emit("session.inbox.delivered", { sessionID: session.id, inboxID: nextItem.id }, session.location)

        if (nextItem.type === "move") {
          const prevLocation = { ...session.location }
          const nextProj = this.ensureProjectForDirectory(nextItem.payload.location.directory)
          session.location = { directory: nextProj.canonical }
          session.projectID = nextProj.id
          this.emit(
            "session.moved",
            {
              sessionID: session.id,
              location: session.location,
              previous: prevLocation,
              projectID: nextProj.id,
            },
            session.location,
          )
          continue
        }

        if (nextItem.type === "compaction") {
          await this.runCompactionStep(session, nextItem, controller.signal)
          continue
        }

        const itemBotID = isJsonObject(nextItem.payload.metadata)
          ? readJsonString(nextItem.payload.metadata, "botID")
          : undefined

        if (itemBotID) {
          const pausedBots = readMobileBotGroup(session.metadata).paused
          if (pausedBots.some((entry) => entry.toLowerCase() === itemBotID.toLowerCase())) {
            continue
          }

          const targetBot = findMobileBot(this.currentState().bots, itemBotID)

          if (targetBot) {
            if (session.agent !== targetBot.id) {
              session.agent = targetBot.id
              this.emit("session.agent.selected", { sessionID: session.id, agent: targetBot.id }, session.location)
            }

            if (targetBot.model) {
              const previousModel = session.model
              session.model = targetBot.model
              this.emit(
                "session.model.selected",
                { sessionID: session.id, model: targetBot.model, previous: previousModel },
                session.location,
              )
            }
          }
        }

        const deliveredMsg: SessionMessageInfo =
          nextItem.type === "user"
            ? {
                id: nextItem.id,
                type: "user",
                text: nextItem.payload.text,
                system: nextItem.payload.system,
                files: nextItem.payload.files,
                agents: nextItem.payload.agents,
                skills: nextItem.payload.skills,
                metadata: nextItem.payload.metadata,
                time: { created: Date.now() },
              }
            : {
                id: nextItem.id,
                type: "synthetic",
                text: nextItem.payload.text,
                description: nextItem.payload.description,
                metadata: nextItem.payload.metadata,
                time: { created: Date.now() },
              }

        this.getSessionMessages(session.id).push(deliveredMsg)

        if (!session.title && nextItem.type === "user" && nextItem.payload.text.trim()) {
          const firstLine = nextItem.payload.text.trim().split(/\r?\n/)[0] ?? ""
          const clean = firstLine.length > 52 ? `${firstLine.slice(0, 49).trimEnd()}…` : firstLine

          if (clean) {
            session.title = clean
            this.emit("session.renamed", { sessionID: session.id, title: clean }, session.location)
          }
        }

        this.schedulePersist()

        const stepOutcome = await this.runAgentStepsForTurn(session, nextItem.id, controller.signal)

        if (stepOutcome.status === "interrupted") {
          outcome = "interrupted"
          break
        }

        if (stepOutcome.status === "failed") {
          outcome = "failed"
          executionError = stepOutcome.error
          break
        }
      }

      if (controller.signal.aborted) outcome = "interrupted"
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        outcome = "interrupted"
      } else {
        outcome = "failed"
        executionError = {
          type: "session.error",
          message: error instanceof Error ? error.message : String(error),
        }
      }
    } finally {
      this.activeRuns.delete(sessionID)
      const now = Date.now()
      session.time.busy = undefined
      session.time.idle = now
      session.time.updated = now
      session.outcome = outcome

      const endEventType = Match.value(outcome).pipe(
        Match.when("succeeded", () => "session.execution.succeeded"),
        Match.when("interrupted", () => "session.execution.interrupted"),
        Match.when("failed", () => "session.execution.failed"),
        Match.exhaustive,
      )

      const endEventData = Match.value(outcome).pipe(
        Match.when("failed", () => ({
          sessionID: session.id,
          error: executionError ?? { type: "session.error", message: "Execution failed" },
        })),
        Match.when("interrupted", () => ({ sessionID: session.id, reason: "user" })),
        Match.when("succeeded", () => ({ sessionID: session.id })),
        Match.exhaustive,
      )

      const emitted = this.emit(endEventType, endEventData, session.location)

      const idleMessage: SessionMessageIdle = {
        id: emitted.id.replace(/^evt_/, "msg_"),
        type: "idle",
        outcome,
        time: { created: emitted.created },
      }

      if (executionError) idleMessage.error = executionError

      this.getSessionMessages(session.id).push(idleMessage)
      await this.flushState()
    }
  }

  private async runCompactionStep(
    session: SessionInfo,
    item: SessionInboxCompaction,
    signal: AbortSignal,
  ) {
    this.emit(
      "session.compaction.started",
      { sessionID: session.id, reason: "manual", inputID: item.id },
      session.location,
    )
    const modelRef = this.resolveDefaultModel(session)
    const spec = modelRef ? findMobileProviderSpec(modelRef.providerID) : undefined

    if (!modelRef || !spec) {
      this.emit(
        "session.compaction.failed",
        {
          sessionID: session.id,
          reason: "manual",
          inputID: item.id,
          error: { type: "provider.missing", message: "Connect a provider API key before compacting." },
        },
        session.location,
      )

      return
    }

    const conversation = this.buildLlmConversation(session)
    conversation.push({
      role: "user",
      text: "Summarize our work in this iPhone workspace concisely so another agent step can continue seamlessly with full context of changed files, decisions, and pending items.",
    })

    try {
      const result = await streamMobileLlmStep({
        spec,
        credentials: this.currentState().credentials,
        modelID: modelRef.id,
        sessionID: session.id,
        projectID: session.projectID,
        messages: conversation,
        tools: [],
        signal,
        callbacks: {
          onFirstToken: () => undefined,
          onTextStart: () => undefined,
          onTextDelta: (delta) => {
            this.emit("session.compaction.delta", { sessionID: session.id, text: delta }, session.location)
          },
          onTextEnd: () => undefined,
          onReasoningStart: () => undefined,
          onReasoningDelta: () => undefined,
          onReasoningEnd: () => undefined,
          onToolInputStart: () => undefined,
          onToolInputDelta: () => undefined,
          onToolInputEnd: () => undefined,
        },
      })

      const emitted = this.emit(
        "session.compaction.ended",
        {
          sessionID: session.id,
          reason: "manual",
          model: modelRef,
          text: result.text || "Session compacted.",
          cost: 0,
          tokens: result.tokens,
        },
        session.location,
      )

      this.getSessionMessages(session.id).push({
        id: emitted.id.replace(/^evt_/, "msg_"),
        type: "compaction",
        status: "completed",
        reason: "manual",
        model: modelRef,
        summary: result.text || "Session compacted.",
        cost: 0,
        tokens: result.tokens,
        time: { created: emitted.created },
      })
      session.tokens = addTokens(session.tokens, result.tokens)
      this.emit("session.usage.updated", { sessionID: session.id, cost: session.cost, tokens: session.tokens }, session.location)
    } catch (error) {
      this.emit(
        "session.compaction.failed",
        {
          sessionID: session.id,
          reason: "manual",
          inputID: item.id,
          error: {
            type: "provider.error",
            message: error instanceof Error ? error.message : String(error),
          },
        },
        session.location,
      )
    }
  }

  private async runAgentStepsForTurn(session: SessionInfo, turnAnchorMessageID: string, signal: AbortSignal) {
    const activeAgentID = session.agent || "build"
    const agentMode = session.agent === "plan" ? "plan" : "build"
    const modelRef = this.resolveDefaultModel(session)
    const spec = modelRef ? findMobileProviderSpec(modelRef.providerID) : undefined

    if (!modelRef || !spec) {
      const assistantMessageID = newMessageId()

      const missingError = {
        type: "provider.missing",
        message: "Подключите API-ключ провайдера (OpenAI, Anthropic, Google Gemini и др.) в разделе Провайдеры.",
      }

      this.emit(
        "session.step.started",
        {
          sessionID: session.id,
          assistantMessageID,
          agent: activeAgentID,
          model: { providerID: "google", id: "gemini-4-hydrogen" },
          started: Date.now(),
        },
        session.location,
      )
      this.emit(
        "session.step.failed",
        {
          sessionID: session.id,
          assistantMessageID,
          error: missingError,
        },
        session.location,
      )
      this.getSessionMessages(session.id).push({
        id: assistantMessageID,
        type: "assistant",
        agent: activeAgentID,
        model: { providerID: "google", id: "gemini-4-hydrogen" },
        content: [],
        finish: "error",
        error: missingError,
        time: { created: Date.now(), completed: Date.now() },
      })

      return { status: "failed" as const, error: missingError }
    }

    const tools = mobileToolDeclarations(agentMode)

    for (let step = 0; step < MAX_AGENT_STEPS; step++) {
      if (signal.aborted) return { status: "interrupted" as const }

      // Stop tool loop immediately when user steered new priority input.
      if (step > 0 && this.getSessionInbox(session.id).some((item) => item.delivery === "steer")) {
        return { status: "done" as const }
      }

      const assistantMessageID = newMessageId()
      const stepStarted = Date.now()

      const assistantRecord: SessionMessageAssistant = {
        id: assistantMessageID,
        type: "assistant",
        agent: activeAgentID,
        model: modelRef,
        content: [],
        time: { created: stepStarted },
      }

      this.getSessionMessages(session.id).push(assistantRecord)

      this.emit(
        "session.step.started",
        {
          sessionID: session.id,
          assistantMessageID,
          agent: activeAgentID,
          model: modelRef,
          started: stepStarted,
        },
        session.location,
      )

      let textOrdinal = 0
      let reasoningOrdinal = 0

      try {
        const result = await streamMobileLlmStep({
          spec,
          credentials: this.currentState().credentials,
          modelID: modelRef.id,
          sessionID: session.id,
          projectID: session.projectID,
          messages: this.buildLlmConversation(session),
          tools,
          signal,
          callbacks: {
            onFirstToken: () => {
              assistantRecord.time.firstToken = Date.now()
              this.emit("session.step.first-token", { sessionID: session.id, assistantMessageID }, session.location)
            },
            onTextStart: () => {
              assistantRecord.content.push({ type: "text", text: "" })
              this.emit(
                "session.text.started",
                { sessionID: session.id, assistantMessageID, ordinal: textOrdinal },
                session.location,
              )
            },
            onTextDelta: (delta) => {
              const last = assistantRecord.content.findLast((part) => part.type === "text")

              if (last) last.text += delta

              this.emit(
                "session.text.delta",
                { sessionID: session.id, assistantMessageID, ordinal: textOrdinal, delta },
                session.location,
              )
            },
            onTextEnd: (fullText) => {
              const last = assistantRecord.content.findLast((part) => part.type === "text")

              if (last) last.text = fullText

              this.emit(
                "session.text.ended",
                { sessionID: session.id, assistantMessageID, ordinal: textOrdinal, text: fullText },
                session.location,
              )
              textOrdinal += 1
            },
            onReasoningStart: () => {
              assistantRecord.content.push({ type: "reasoning", text: "", time: { created: Date.now() } })
              this.emit(
                "session.reasoning.started",
                { sessionID: session.id, assistantMessageID, ordinal: reasoningOrdinal },
                session.location,
              )
            },
            onReasoningDelta: (delta) => {
              const last = assistantRecord.content.findLast((part) => part.type === "reasoning")

              if (last) last.text += delta

              this.emit(
                "session.reasoning.delta",
                { sessionID: session.id, assistantMessageID, ordinal: reasoningOrdinal, delta },
                session.location,
              )
            },
            onReasoningEnd: (fullText) => {
              const last = assistantRecord.content.findLast((part) => part.type === "reasoning")

              if (last) {
                last.text = fullText
                last.time = { created: last.time?.created ?? Date.now(), completed: Date.now() }
              }

              this.emit(
                "session.reasoning.ended",
                { sessionID: session.id, assistantMessageID, ordinal: reasoningOrdinal, text: fullText },
                session.location,
              )
              reasoningOrdinal += 1
            },
            onToolInputStart: (id, name) => {
              const toolPart: SessionMessageAssistantTool = {
                type: "tool",
                id,
                name,
                state: { status: "streaming", input: "" },
                time: { created: Date.now() },
              }

              assistantRecord.content.push(toolPart)
              this.emit(
                "session.tool.input.started",
                { sessionID: session.id, assistantMessageID, id, name },
                session.location,
              )
            },
            onToolInputDelta: (id, delta) => {
              const found = assistantRecord.content.find(
                (part): part is SessionMessageAssistantTool => part.type === "tool" && part.id === id,
              )

              if (found && found.state.status === "streaming") found.state.input += delta

              this.emit(
                "session.tool.input.delta",
                { sessionID: session.id, assistantMessageID, id, delta },
                session.location,
              )
            },
            onToolInputEnd: (id, fullArgsText) => {
              const found = assistantRecord.content.find(
                (part): part is SessionMessageAssistantTool => part.type === "tool" && part.id === id,
              )

              if (found && found.state.status === "streaming") found.state.input = fullArgsText

              this.emit(
                "session.tool.input.ended",
                { sessionID: session.id, assistantMessageID, id, text: fullArgsText },
                session.location,
              )
            },
          },
        })

        assistantRecord.time.streamed = Date.now()
        this.emit("session.step.streamed", { sessionID: session.id, assistantMessageID }, session.location)
        assistantRecord.time.completed = Date.now()
        assistantRecord.finish = result.finishReason
        assistantRecord.cost = 0
        assistantRecord.tokens = result.tokens
        this.emit(
          "session.step.ended",
          {
            sessionID: session.id,
            assistantMessageID,
            finish: result.finishReason,
            cost: 0,
            tokens: result.tokens,
          },
          session.location,
        )
        session.tokens = addTokens(session.tokens, result.tokens)
        this.emit(
          "session.usage.updated",
          { sessionID: session.id, cost: session.cost, tokens: session.tokens },
          session.location,
        )

        if (result.toolCalls.length === 0 || result.finishReason !== "tool-calls") {
          return { status: "done" as const }
        }

        for (const call of result.toolCalls) {
          if (signal.aborted) return { status: "interrupted" as const }

          const parsedArgs = parseJsonObject(call.inputText) ?? {}

          const toolPart = assistantRecord.content.find(
            (part): part is SessionMessageAssistantTool => part.type === "tool" && part.id === call.id,
          )

          if (toolPart) {
            toolPart.time.ran = Date.now()
            toolPart.executed = true
            toolPart.state = { status: "running", input: parsedArgs, metadata: {} }
          }

          this.emit(
            "session.tool.called",
            {
              sessionID: session.id,
              assistantMessageID,
              id: call.id,
              input: parsedArgs,
              executed: true,
            },
            session.location,
          )

          const toolResult = await executeMobileTool(call.name, call.inputText, {
            directory: session.location.directory,
            agent: agentMode,
            bridge: this.bridge,
            requestPermission: (permission) =>
              this.askSessionPermission({
                session,
                action: permission.action,
                resources: permission.resources,
                message: permission.message,
                signal,
              }),
            recordBackup: (backup) => {
              const state = this.currentState()
              const sessionMap = state.backups[session.id] ?? {}
              const list = sessionMap[turnAnchorMessageID] ?? []
              list.push(backup)
              sessionMap[turnAnchorMessageID] = list
              state.backups[session.id] = sessionMap
            },
          })

          if (toolResult.ok) {
            const safeContent: [typeof toolResult.content[number], ...typeof toolResult.content] =
              toolResult.content.length > 0
                ? [toolResult.content[0]!, ...toolResult.content.slice(1)]
                : [{ type: "text", text: toolResult.outputText || "ok" }]

            if (toolPart) {
              toolPart.time.completed = Date.now()
              toolPart.state = {
                status: "completed",
                input: parsedArgs,
                metadata: toolResult.metadata,
                content: safeContent,
              }
            }

            this.emit(
              "session.tool.success",
              {
                sessionID: session.id,
                assistantMessageID,
                id: call.id,
                content: safeContent,
                metadata: toolResult.metadata,
                executed: true,
              },
              session.location,
            )
          } else {
            const err = toolResult.error ?? { type: "tool.error", message: toolResult.outputText }

            if (toolPart) {
              toolPart.time.completed = Date.now()
              toolPart.state = {
                status: "error",
                input: parsedArgs,
                error: err,
                metadata: toolResult.metadata,
              }
            }

            this.emit(
              "session.tool.failed",
              {
                sessionID: session.id,
                assistantMessageID,
                id: call.id,
                error: err,
                metadata: toolResult.metadata,
                executed: true,
              },
              session.location,
            )
          }

          this.schedulePersist()
        }
      } catch (error) {
        if (signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
          assistantRecord.time.completed = Date.now()
          assistantRecord.finish = "unknown"

          return { status: "interrupted" as const }
        }

        const rawMsg = error instanceof Error ? error.message : String(error)

        const isFreeLimit =
          error instanceof MobileProviderHttpError &&
          error.status === 429 &&
          /бесплатный лимит|FreeUsageLimitError|Free usage limit/i.test(rawMsg)

        const activeCred = this.currentState().credentials.find(
          (entry) => entry.integrationID === modelRef.providerID && entry.active,
        )

        const activeBase =
          activeCred && activeCred.value.metadata && isJsonObject(activeCred.value.metadata)
            ? readJsonString(activeCred.value.metadata, "baseUrl")
            : undefined

        const resolvedEndpoint = activeBase ?? spec.defaultBaseUrl
        const isLoopback = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(resolvedEndpoint)

        const isConnectError =
          /could not connect|cannot connect|connection refused|network connection was lost|ended before headers/i.test(
            rawMsg,
          )

        const message =
          isLoopback && isConnectError
            ? `${rawMsg}\nНа iPhone адрес localhost/127.0.0.1 указывает на сам телефон. Укажите LAN IP вашего ПК (например http://192.168.x.x:1234) в Настройках → Локальный ИИ.`
            : rawMsg

        const err: SessionStructuredError = {
          type: isFreeLimit
            ? "provider.free-limit"
            : error instanceof MobileProviderHttpError
              ? `provider.http_${error.status}`
              : "provider.error",
          message,
        }

        if (error instanceof MobileProviderHttpError) err.status = error.status

        assistantRecord.time.completed = Date.now()
        assistantRecord.finish = "error"
        assistantRecord.error = err
        this.emit(
          "session.step.failed",
          {
            sessionID: session.id,
            assistantMessageID,
            error: err,
          },
          session.location,
        )

        return { status: "failed" as const, error: err }
      }
    }

    return { status: "done" as const }
  }

  private async runShellCommand(session: SessionInfo, command: string) {
    const shellID = newShellId()
    const startedAt = Date.now()

    const shellInfo: ShellInfo = {
      id: shellID,
      status: "running",
      command,
      cwd: session.location.directory,
      shell: "mobile-sh",
      file: "",
      metadata: {},
      time: { started: startedAt },
    }

    const startEmitted = this.emit(
      "session.shell.started",
      { sessionID: session.id, shell: shellInfo },
      session.location,
    )

    const messageRecord: SessionMessageShell = {
      id: startEmitted.id.replace(/^evt_/, "msg_"),
      type: "shell",
      shellID,
      command,
      status: "running",
      time: { created: startEmitted.created },
    }

    this.getSessionMessages(session.id).push(messageRecord)

    const result = await this.executeBuiltinShell(session.location.directory, command, session.id)

    const endedInfo: ShellInfo = {
      ...shellInfo,
      status: "exited",
      exit: result.exitCode,
      time: { started: startedAt, completed: Date.now() },
    }

    const bounded = truncateText(result.output)

    const shellOutput = {
      output: bounded.text,
      cursor: bounded.text.length,
      size: result.output.length,
      truncated: bounded.truncated,
    }

    messageRecord.status = "exited"
    messageRecord.exit = result.exitCode
    messageRecord.output = shellOutput
    messageRecord.time.completed = Date.now()
    this.emit(
      "session.shell.ended",
      {
        sessionID: session.id,
        shell: endedInfo,
        output: shellOutput,
      },
      session.location,
    )
    this.schedulePersist()
  }

  private async executeBuiltinShell(directory: string, rawCommand: string, sessionID: string) {
    const words = parseShellWords(rawCommand.trim())
    const cmd = words[0]?.toLowerCase() ?? ""
    const args = words.slice(1)

    if (!cmd) return { exitCode: 0, output: "" }

    if (cmd === "help") {
      return {
        exitCode: 0,
        output:
          "iPhone built-in shell commands:\npwd, ls [dir], cat <file>, head <file>, tail <file>, find [query], grep <pattern> [dir], mkdir <dir>, touch <file>, rm <path>, wc <file>, tree [dir], env, echo ...",
      }
    }

    if (cmd === "pwd") return { exitCode: 0, output: directory }

    if (cmd === "echo") return { exitCode: 0, output: args.join(" ") }

    if (cmd === "env") {
      const envMap = this.currentState().environment[sessionID] ?? {}
      const lines = Object.entries(envMap).map(([key, val]) => `${key}=${val}`)

      return { exitCode: 0, output: lines.join("\n") }
    }

    try {
      if (cmd === "ls") {
        const target = resolveWorkspacePath(directory, args.find((item) => !item.startsWith("-")) ?? ".")
        const listed = await this.bridge.listDir({ path: target })

        return {
          exitCode: 0,
          output: listed.entries.map((entry) => (entry.type === "directory" ? `${entry.name}/` : entry.name)).join("\n"),
        }
      }

      if (cmd === "cat") {
        const targetPath = args[0]

        if (!targetPath) return { exitCode: 1, output: "cat: missing file operand" }

        const file = await this.bridge.readFile({ path: resolveWorkspacePath(directory, targetPath), encoding: "utf8" })

        return { exitCode: 0, output: file.content ?? "(binary file)" }
      }

      if (cmd === "head" || cmd === "tail") {
        let count = 20
        const fileArgs: string[] = []

        for (let idx = 0; idx < args.length; idx++) {
          const item = args[idx]!

          if (item === "-n" && args[idx + 1]) {
            count = Math.max(1, Number.parseInt(args[idx + 1]!, 10) || 20)
            idx += 1
            continue
          }

          if (!item.startsWith("-")) fileArgs.push(item)
        }

        const fileArg = fileArgs[0]

        if (!fileArg) return { exitCode: 1, output: `${cmd}: missing file operand` }

        const file = await this.bridge.readFile({ path: resolveWorkspacePath(directory, fileArg), encoding: "utf8" })
        const lines = (file.content ?? "").replaceAll("\r\n", "\n").split("\n")

        return {
          exitCode: 0,
          output: (cmd === "head" ? lines.slice(0, count) : lines.slice(-count)).join("\n"),
        }
      }

      if (cmd === "wc") {
        const fileArg = args.find((item) => !item.startsWith("-"))

        if (!fileArg) return { exitCode: 1, output: "wc: missing file operand" }

        const file = await this.bridge.readFile({ path: resolveWorkspacePath(directory, fileArg), encoding: "utf8" })
        const content = file.content ?? ""
        const lineCount = content === "" ? 0 : content.split("\n").length
        const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0

        return { exitCode: 0, output: `${lineCount} lines, ${wordCount} words, ${file.size} bytes` }
      }

      if (cmd === "find" || cmd === "tree") {
        const target = resolveWorkspacePath(directory, cmd === "tree" ? (args[0] ?? ".") : ".")
        const filter = cmd === "find" ? args[0]?.toLowerCase() : undefined
        const listed = await this.bridge.findFiles({ root: target, type: "all", limit: 300 })

        const lines = listed.entries.flatMap((entry) => {
          const label = entry.type === "directory" ? `${entry.path}/` : entry.path

          if (filter && !label.toLowerCase().includes(filter)) return []

          return [label]
        })

        return { exitCode: 0, output: lines.join("\n") }
      }

      if (cmd === "grep") {
        const pattern = args[0]

        if (!pattern) return { exitCode: 1, output: "grep: missing pattern" }

        const root = resolveWorkspacePath(directory, args[1] ?? ".")
        const found = await this.bridge.grepFiles({ root, pattern, limit: 150 })

        return {
          exitCode: 0,
          output: found.matches.map((item) => `${toLocationRelativePath(directory, item.path)}:${item.line}: ${item.text}`).join("\n"),
        }
      }

      if (cmd === "mkdir") {
        const dirArg = args.find((item) => !item.startsWith("-"))

        if (!dirArg) return { exitCode: 1, output: "mkdir: missing directory operand" }

        await this.bridge.mkdir({ path: resolveWorkspacePath(directory, dirArg) })

        return { exitCode: 0, output: "" }
      }

      if (cmd === "touch") {
        const fileArg = args[0]

        if (!fileArg) return { exitCode: 1, output: "touch: missing file operand" }

        const target = resolveWorkspacePath(directory, fileArg)
        const existing = await this.bridge.stat({ path: target })

        if (!existing.exists) await this.bridge.writeFile({ path: target, content: "" })

        return { exitCode: 0, output: "" }
      }

      if (cmd === "rm") {
        const targetArg = args.find((item) => !item.startsWith("-"))

        if (!targetArg) return { exitCode: 1, output: "rm: missing path operand" }

        await this.bridge.deletePath({ path: resolveWorkspacePath(directory, targetArg) })

        return { exitCode: 0, output: "" }
      }

      return {
        exitCode: 127,
        output: `iOS sandbox does not provide POSIX process execution for "${cmd}". Type "help" for built-in filesystem commands.`,
      }
    } catch (error) {
      return { exitCode: 1, output: error instanceof Error ? error.message : String(error) }
    }
  }

  private computeSessionDiffs(session: SessionInfo, from?: string, to?: string): FileDiffInfo[] {
    const state = this.currentState()
    const sessionBackups = state.backups[session.id]

    if (!sessionBackups) return []

    const entries = Object.entries(sessionBackups).sort(([a], [b]) => a.localeCompare(b))
    const selected: MobileToolMutationBackup[] = []

    for (const [anchorID, items] of entries) {
      if (!items) continue

      if (from && anchorID < from) continue

      if (to && anchorID > to) continue

      selected.push(...items)
    }

    if (selected.length === 0 && !from && !to && entries.length > 0) {
      const latest = entries[entries.length - 1]?.[1] ?? []
      selected.push(...latest)
    }

    const byFile = new Map<string, { before: string; after: string }>()

    for (const item of selected) {
      const existing = byFile.get(item.relativePath)

      if (!existing) {
        byFile.set(item.relativePath, { before: item.content, after: item.after })
        continue
      }

      existing.after = item.after
    }

    return Array.from(byFile.entries()).map(([file, pair]) => {
      const stats = buildFileDiffStats(file, pair.before, pair.after)

      return {
        file: stats.file,
        patch: stats.patch,
        additions: stats.additions,
        deletions: stats.deletions,
        status: stats.status,
      }
    })
  }

  async handle(request: Request): Promise<Response> {
    await this.ensureReady()

    const url = new URL(request.url)
    const method = request.method.toUpperCase()
    const pathname = url.pathname.replace(/\/+$/, "") || "/"
    const directory = this.locationForUrl(url)

    if (method === "GET" && pathname === "/api/info") {
      const version = import.meta.env.VITE_OPENCODE_VERSION ?? "1.3.18"

      return jsonResponse({
        version,
        pid: 1,
        hostname: "iPhone",
        urls: [MOBILE_LOCAL_SERVER_URL],
        paths: { tmp: `${this.currentPaths().root}/tmp` },
        capabilities: { persistentPty: false },
      })
    }

    if (method === "GET" && pathname === "/api/event") {
      let subscriber: SseSubscriber | undefined
      let heartbeat: ReturnType<typeof setInterval> | undefined

      const cleanup = () => {
        if (heartbeat) {
          clearInterval(heartbeat)
          heartbeat = undefined
        }

        if (subscriber) {
          this.subscribers.delete(subscriber)
          subscriber = undefined
        }
      }

      const stream = new ReadableStream<Uint8Array>({
        start: (controller) => {
          const encoder = new TextEncoder()

          const write = (chunk: string) => {
            controller.enqueue(encoder.encode(chunk))
          }

          subscriber = {
            enqueue: write,
            close: () => {
              cleanup()
              controller.close()
            },
          }
          this.subscribers.add(subscriber)

          const initial = {
            id: newEventId(),
            created: Date.now(),
            type: "server.connected",
            data: {},
          }

          write(`data: ${JSON.stringify(initial)}\n\n`)
          heartbeat = setInterval(() => {
            write(": heartbeat\n\n")
          }, HEARTBEAT_INTERVAL_MS)

          request.signal.addEventListener("abort", cleanup, { once: true })
        },
        cancel: () => {
          cleanup()
        },
      })

      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        },
      })
    }

    if (method === "GET" && pathname === "/api/location") {
      const project = this.ensureProjectForDirectory(directory)

      return jsonResponse({
        directory,
        project: { id: project.id, directory: project.canonical, canonical: project.canonical },
      })
    }

    if (method === "POST" && pathname === "/api/location/reload") {
      return emptyResponse()
    }

    if (method === "GET" && pathname === "/api/project") {
      const archived = url.searchParams.get("archived") === "true"

      const projects = archived
        ? this.currentState().projects
        : this.currentState().projects.filter((project) => !project.time.archived)

      return jsonResponse(projects)
    }

    const projectPatchMatch = /^\/api\/project\/([^/]+)$/.exec(pathname)

    if (method === "PATCH" && projectPatchMatch) {
      const projectID = decodeURIComponent(projectPatchMatch[1]!)
      const project = this.currentState().projects.find((item) => item.id === projectID)

      if (!project) return apiError(404, "ProjectNotFoundError", `Project not found: ${projectID}`)

      const body = parseJsonObject(await request.text()) ?? {}
      const name = readJsonString(body, "name")
      const canonical = readJsonString(body, "canonical")

      if (name !== undefined) project.name = name

      if (canonical !== undefined) project.canonical = normalizePosixPath(canonical)

      project.time.updated = Date.now()
      this.schedulePersist()
      this.emit("project.updated", project)

      return jsonResponse(project)
    }

    if (method === "GET" && pathname === "/api/config") {
      return jsonResponse([
        {
          type: "document",
          path: `${this.currentPaths().root}/opencode.json`,
          info: this.currentState().configPatch,
        },
      ])
    }

    if (method === "PATCH" && pathname === "/api/experimental/config") {
      const body = parseJsonObject(await request.text()) ?? {}
      Object.assign(this.currentState().configPatch, body)
      this.schedulePersist()
      this.emit("config.updated", {}, { directory })

      return emptyResponse()
    }

    if (method === "GET" && pathname === "/api/config/shell") {
      return jsonResponse([{ id: "mobile-sh", name: "iPhone Built-in Shell" }])
    }

    if (method === "GET" && pathname === "/api/agent") {
      return jsonResponse({
        location: { directory },
        data: [...builtInAgents(), ...this.currentState().bots.map(mobileBotToAgentInfo)],
      })
    }

    const agentGetMatch = /^\/api\/agent\/([^/]+)$/.exec(pathname)

    if (method === "GET" && agentGetMatch) {
      const id = decodeURIComponent(agentGetMatch[1]!)
      const all = [...builtInAgents(), ...this.currentState().bots.map(mobileBotToAgentInfo)]
      const agent = all.find((item) => item.id === id)

      if (!agent) return apiError(404, "AgentNotFoundError", `Agent not found: ${id}`)

      return jsonResponse({ location: { directory }, data: agent })
    }

    if (method === "GET" && pathname === "/api/integration") {
      return jsonResponse({
        location: { directory },
        data: buildMobileIntegrations(this.currentState().credentials),
      })
    }

    const integrationGetMatch = /^\/api\/integration\/([^/]+)$/.exec(pathname)

    if (method === "GET" && integrationGetMatch) {
      const id = decodeURIComponent(integrationGetMatch[1]!)
      const found = buildMobileIntegrations(this.currentState().credentials).find((item) => item.id === id)

      if (!found) return apiError(404, "IntegrationNotFoundError", `Integration not found: ${id}`)

      return jsonResponse({ location: { directory }, data: found })
    }

    const integrationKeyMatch = /^\/api\/integration\/([^/]+)\/connect\/key$/.exec(pathname)

    if (method === "POST" && integrationKeyMatch) {
      const integrationID = decodeURIComponent(integrationKeyMatch[1]!)
      const spec = findMobileProviderSpec(integrationID)

      if (!spec) {
        return apiError(404, "IntegrationNotFoundError", `Integration not found: ${integrationID}`)
      }

      const body = parseJsonObject(await request.text()) ?? {}
      const key = readJsonString(body, "key")?.trim() ?? ""
      const label = readJsonString(body, "label")?.trim()
      const rawMeta = readJsonObject(body, "answer") ?? readJsonObject(body, "metadata")
      const meta: JsonObject | undefined = rawMeta ? { ...rawMeta } : undefined

      if (meta) {
        const rawBase = readJsonString(meta, "baseUrl")?.trim()

        if (rawBase) {
          const clean = rawBase.replace(/\/+$/, "")
          const withScheme = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`
          const parsedUrl = URL.canParse(withScheme) ? new URL(withScheme) : undefined

          const needsV1 =
            parsedUrl && (parsedUrl.pathname === "" || parsedUrl.pathname === "/") && spec.defaultBaseUrl.endsWith("/v1")

          meta.baseUrl = needsV1 ? `${withScheme}/v1` : withScheme
        }
      }

      const keyValue: CredentialEntry["value"] = { type: "key", key }

      if (meta) keyValue.metadata = meta

      const entry: CredentialEntry = {
        id: newCredentialId(),
        integrationID,
        label: label || (key ? `Key (${key.slice(-4)})` : "Endpoint"),
        active: true,
        value: keyValue,
      }

      this.currentState().credentials.push(entry)
      await this.flushState()
      this.emit("credential.updated", { integrationID, credentialID: entry.id })
      this.emit("integration.updated", {}, { directory })
      this.emit("provider.updated", {}, { directory })
      this.emit("model.updated", {}, { directory })

      return emptyResponse()
    }

    if (method === "GET" && pathname === "/api/credential") {
      return jsonResponse({ data: this.currentState().credentials })
    }

    if (method === "POST" && pathname === "/api/credential") {
      const body = parseJsonObject(await request.text()) ?? {}
      const integrationID = readJsonString(body, "integrationID") ?? ""
      const rawValue = readJsonObject(body, "value")
      const keyValue = rawValue ? (readJsonString(rawValue, "key") ?? "") : ""
      const credValue: CredentialEntry["value"] = { type: "key", key: keyValue }

      if (rawValue) {
        const meta = readJsonObject(rawValue, "metadata")

        if (meta) credValue.metadata = meta
      }

      const entry: CredentialEntry = {
        id: readJsonString(body, "id") ?? newCredentialId(),
        integrationID,
        label: readJsonString(body, "label") ?? "API Key",
        active: readJsonBoolean(body, "activate") ?? true,
        value: credValue,
      }

      this.currentState().credentials.push(entry)
      await this.flushState()
      this.emit("credential.updated", { integrationID, credentialID: entry.id })
      this.emit("integration.updated", {}, { directory })
      this.emit("provider.updated", {}, { directory })
      this.emit("model.updated", {}, { directory })

      return jsonResponse({ data: entry })
    }

    const credentialActivateMatch = /^\/api\/credential\/([^/]+)\/activate$/.exec(pathname)

    if (method === "POST" && credentialActivateMatch) {
      const credentialID = decodeURIComponent(credentialActivateMatch[1]!)
      const creds = this.currentState().credentials
      const target = creds.find((item) => item.id === credentialID)

      if (target) {
        for (const item of creds) {
          if (item.integrationID === target.integrationID) {
            item.active = item.id === target.id
          }
        }

        await this.flushState()
        this.emit("credential.switched", { integrationID: target.integrationID, credentialID: target.id })
        this.emit("integration.updated", {}, { directory })
      }

      return emptyResponse()
    }

    const credentialItemMatch = /^\/api\/credential\/([^/]+)$/.exec(pathname)

    if (method === "PATCH" && credentialItemMatch) {
      const credentialID = decodeURIComponent(credentialItemMatch[1]!)
      const body = parseJsonObject(await request.text()) ?? {}
      const target = this.currentState().credentials.find((item) => item.id === credentialID)

      if (target) {
        target.label = readJsonString(body, "label") ?? target.label
        await this.flushState()
        this.emit("credential.updated", { integrationID: target.integrationID, credentialID: target.id })
      }

      return emptyResponse()
    }

    if (method === "DELETE" && credentialItemMatch) {
      const credentialID = decodeURIComponent(credentialItemMatch[1]!)
      const creds = this.currentState().credentials
      const index = creds.findIndex((item) => item.id === credentialID)

      if (index !== -1) {
        const removed = creds.splice(index, 1)[0]!
        await this.flushState()
        this.emit("credential.updated", { integrationID: removed.integrationID, credentialID: removed.id })
        this.emit("integration.updated", {}, { directory })
        this.emit("provider.updated", {}, { directory })
        this.emit("model.updated", {}, { directory })
      }

      return emptyResponse()
    }

    if (method === "GET" && pathname === "/api/provider") {
      const catalog = this.buildProviderCatalogPayload()

      return jsonResponse({ location: { directory }, data: catalog.providers })
    }

    if (method === "GET" && pathname === "/api/model") {
      const catalog = this.buildProviderCatalogPayload()

      return jsonResponse({ location: { directory }, data: catalog.models })
    }

    if (method === "GET" && pathname === "/api/fs/list") {
      const requestedPath = url.searchParams.get("path") ?? "."
      const absTarget = resolveWorkspacePath(directory, requestedPath)

      try {
        const listed = await this.bridge.listDir({ path: absTarget })

        const data: FileSystemEntry[] = listed.entries.map((entry) => ({
          path: toLocationRelativePath(directory, entry.path),
          type: entry.type,
        }))

        return jsonResponse({ location: { directory }, data })
      } catch (error) {
        return apiError(404, "FileNotFoundError", error instanceof Error ? error.message : `Not found: ${absTarget}`, {
          path: absTarget,
        })
      }
    }

    if (method === "GET" && pathname === "/api/fs/find") {
      const query = (url.searchParams.get("query") ?? "").toLowerCase()
      const type = url.searchParams.get("type")
      const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "100", 10)
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 100

      try {
        const found = await this.bridge.findFiles({
          root: directory,
          type: type === "file" || type === "directory" ? type : "all",
          limit: 400,
        })

        const data: FileSystemEntry[] = []

        for (const entry of found.entries) {
          if (query && !entry.path.toLowerCase().includes(query)) continue

          data.push({ path: entry.path, type: entry.type })

          if (data.length >= limit) break
        }

        return jsonResponse({ location: { directory }, data })
      } catch {
        return jsonResponse({ location: { directory }, data: [] })
      }
    }

    if (method === "GET" && pathname.startsWith("/api/fs/read/")) {
      const encodedRel = pathname.slice("/api/fs/read/".length)

      const decodedRel = encodedRel
        .split("/")
        .map((segment) => decodeURIComponent(segment))
        .join("/")

      const absTarget = resolveWorkspacePath(directory, decodedRel)

      try {
        const file = await this.bridge.readFile({ path: absTarget, encoding: "base64" })
        const bytes = base64ToBytes(file.dataBase64 ?? "")

        return new Response(bytes, {
          status: 200,
          headers: { "content-type": mimeForPath(absTarget) },
        })
      } catch {
        return apiError(404, "FileNotFoundError", `File not found: ${decodedRel}`, { path: decodedRel })
      }
    }

    if (method === "POST" && pathname === "/api/experimental/fs/write") {
      const targetPath = url.searchParams.get("path") ?? ""

      if (!targetPath) return apiError(400, "InvalidRequestError", "Missing query param path")

      const absTarget = resolveWorkspacePath(directory, targetPath)
      const bytes = new Uint8Array(await request.arrayBuffer())
      const written = await this.bridge.writeFile({ path: absTarget, dataBase64: bytesToBase64(bytes) })

      return jsonResponse({ location: { directory }, data: { path: written.path } })
    }

    if ((method === "POST" || method === "DELETE") && pathname === "/api/experimental/fs/watch") {
      return emptyResponse()
    }

    if (method === "GET" && pathname === "/api/command") return jsonResponse({ location: { directory }, data: [] })

    if (method === "GET" && pathname === "/api/skill") {
      const skills = await this.listMobileSkills(directory)
      return jsonResponse({ location: { directory }, data: skills })
    }

    if (method === "GET" && pathname === "/api/experimental/skill/catalog") {
      const query = url.searchParams.get("q")?.trim() ?? ""
      const registry = url.searchParams.get("registry")?.trim() ?? "all"
      const installed = await this.listMobileSkills(directory)
      const byName = new Map(installed.map((item) => [item.name.toLowerCase(), item.path]))
      let items: SkillCatalogEntry[] = [...MOBILE_CURATED_SKILLS]

      if (query.length >= 2) {
        const res = await mobileNativeHttpFetch(`https://skills.sh/api/search?q=${encodeURIComponent(query)}`, {
          headers: { Accept: "application/json" },
        }).catch(() => undefined)
        if (res?.ok) {
          const parsed = parseJsonObject(await res.text().catch(() => ""))
          const rows = parsed && Array.isArray(parsed.skills) ? parsed.skills : []
          const seen = new Set(items.map((item) => item.id))
          for (const row of rows) {
            if (!isJsonObject(row)) continue
            const source = readJsonString(row, "source")
            const skillId = readJsonString(row, "skillId")
            const name = readJsonString(row, "name")
            if (!source || !skillId || !name) continue
            const id = readJsonString(row, "id") ?? `${source}/${skillId}`
            if (seen.has(id)) continue
            seen.add(id)
            const installs = readJsonNumber(row, "installs")
            items.unshift({
              id,
              source,
              skillId,
              name,
              author: source.split("/")[0] || undefined,
              ...(installs !== undefined ? { installs } : {}),
              registry: inferMobileSkillRegistry(source),
              url: `https://skills.sh/${source}/${skillId}`,
            })
          }
        }
      }

      if (query) {
        const needle = query.toLowerCase()
        items = items.filter(
          (entry) =>
            entry.name.toLowerCase().includes(needle) ||
            entry.source.toLowerCase().includes(needle) ||
            (entry.description?.toLowerCase().includes(needle) ?? false),
        )
      }

      if (registry !== "all") {
        items = items.filter((entry) => entry.registry === registry)
      }

      const enriched = items.slice(0, 80).map((entry) => {
        const matchPath = byName.get(entry.name.toLowerCase()) ?? byName.get(entry.skillId.toLowerCase())
        return matchPath ? { ...entry, installed: true, installedPath: matchPath } : entry
      })

      return jsonResponse({ data: enriched, registries: ["skills.sh", "anthropic", "vercel", "community"] })
    }

    if (method === "POST" && pathname === "/api/experimental/skill/install") {
      const body = parseJsonObject(await request.text()) ?? {}
      const source = readJsonString(body, "source")?.trim() ?? ""
      const skillId = readJsonString(body, "skillId")?.trim() ?? ""
      const name = readJsonString(body, "name")?.trim() || skillId
      const rawUrl = readJsonString(body, "rawUrl")?.trim()
      const scope = readJsonString(body, "scope") === "project" ? "project" : "global"
      if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(source) || !skillId) {
        return apiError(400, "InvalidRequestError", "Invalid skill source")
      }

      const folder = sanitizeSkillFolder(name)
      const candidates = [
        ...(rawUrl?.startsWith("https://raw.githubusercontent.com/") ? [rawUrl] : []),
        `https://raw.githubusercontent.com/${source}/main/skills/${skillId}/SKILL.md`,
        `https://raw.githubusercontent.com/${source}/main/${skillId}/SKILL.md`,
        `https://raw.githubusercontent.com/${source}/master/skills/${skillId}/SKILL.md`,
        `https://raw.githubusercontent.com/${source}/main/SKILL.md`,
      ]
      let content: string | undefined
      for (const candidate of candidates) {
        const res = await mobileNativeHttpFetch(candidate).catch(() => undefined)
        if (res?.ok) {
          const text = await res.text().catch(() => "")
          if (text.trim()) {
            content = text
            break
          }
        }
      }
      if (!content) {
        return apiError(400, "InvalidRequestError", `Unable to fetch SKILL.md for ${source}/${skillId}`)
      }

      const baseRoot =
        scope === "project" ? `${normalizePosixPath(directory)}/.opencode/skills` : `${this.currentPaths().root}/skills`
      const skillDir = `${baseRoot}/${folder}`
      const skillFile = `${skillDir}/SKILL.md`
      await this.bridge.mkdir({ path: skillDir })
      await this.bridge.writeFile({ path: skillFile, content })
      this.emit("skill.updated", {}, { directory })
      const installed: SkillInfo = {
        id: folder,
        name,
        description: parseSkillDescription(content),
        autoinvoke: false,
        path: skillFile,
        content,
      }
      return jsonResponse({ data: { installed, path: skillDir, files: 1 } })
    }

    if (method === "POST" && pathname === "/api/experimental/skill/remove") {
      const body = parseJsonObject(await request.text()) ?? {}
      const rawPath = normalizePosixPath(readJsonString(body, "path") ?? "")
      const projectRoot = `${normalizePosixPath(directory)}/.opencode/skills/`
      const globalRoot = `${normalizePosixPath(this.currentPaths().root)}/skills/`
      const target = rawPath.endsWith("/SKILL.md") ? rawPath.slice(0, -"/SKILL.md".length) : rawPath
      if (!rawPath.startsWith(projectRoot) && !rawPath.startsWith(globalRoot)) {
        return apiError(400, "InvalidRequestError", "Invalid skill removal path")
      }
      await this.bridge.deletePath({ path: rawPath }).catch(() => undefined)
      await this.bridge.deletePath({ path: target }).catch(() => undefined)
      this.emit("skill.updated", {}, { directory })
      return emptyResponse()
    }

    if (method === "GET" && pathname === "/api/experimental/bot") {
      return jsonResponse({ data: this.currentState().bots.map(redactMobileBot) })
    }

    if (method === "POST" && pathname === "/api/experimental/bot") {
      const body = parseJsonObject(await request.text()) ?? {}
      const name = readJsonString(body, "name")?.trim() ?? ""
      if (!name) return apiError(400, "InvalidRequestError", "Bot name is required")
      const created = createMobileBot(body as unknown as ExperimentalBotCreateInput, this.currentState().bots)
      this.currentState().bots.push(created)
      await this.flushState()
      this.emit("bot.updated", { botID: created.id })
      return jsonResponse({ data: redactMobileBot(created) })
    }

    if (method === "GET" && pathname === "/api/experimental/bot/preset") {
      return jsonResponse({ data: MOBILE_BOT_PRESETS })
    }

    const presetInstallMatch = /^\/api\/experimental\/bot\/preset\/([^/]+)$/.exec(pathname)

    if (method === "POST" && presetInstallMatch) {
      const presetID = decodeURIComponent(presetInstallMatch[1]!)
      const preset = MOBILE_BOT_PRESETS.find((item) => item.id === presetID)
      if (!preset) return apiError(400, "InvalidRequestError", `Unknown bot preset: ${presetID}`)
      const bots = this.currentState().bots
      const existingIdx = bots.findIndex(
        (b) => b.presetID === preset.id || b.handle.toLowerCase() === preset.handle.toLowerCase(),
      )
      const installed = createMobileBotFromPreset(preset, existingIdx === -1 ? undefined : bots[existingIdx])
      if (existingIdx === -1) {
        bots.push(installed)
      }
      if (existingIdx !== -1) {
        bots[existingIdx] = installed
      }
      await this.flushState()
      this.emit("bot.updated", { botID: installed.id })
      return jsonResponse({ data: redactMobileBot(installed) })
    }

    if (method === "POST" && pathname === "/api/experimental/bot/team") {
      const bots = this.currentState().bots
      for (const presetID of MOBILE_DEFAULT_TEAM_PRESET_IDS) {
        const preset = MOBILE_BOT_PRESETS.find((item) => item.id === presetID)
        if (!preset) continue
        const idx = bots.findIndex(
          (b) => b.presetID === preset.id || b.handle.toLowerCase() === preset.handle.toLowerCase(),
        )
        const installed = createMobileBotFromPreset(preset, idx === -1 ? undefined : bots[idx])
        if (idx === -1) {
          bots.push(installed)
          continue
        }
        bots[idx] = installed
      }
      await this.flushState()
      this.emit("bot.updated", {})
      return jsonResponse({ data: bots.map(redactMobileBot) })
    }

    if (method === "GET" && pathname === "/api/experimental/bot/team-memory") {
      return jsonResponse({ data: { content: this.currentState().botTeamMemory } })
    }

    if (method === "PUT" && pathname === "/api/experimental/bot/team-memory") {
      const body = parseJsonObject(await request.text()) ?? {}
      const content = typeof body.content === "string" ? body.content : ""
      this.currentState().botTeamMemory = content
      await this.flushState()
      this.emit("bot.teamMemoryUpdated", {})
      return jsonResponse({ data: { content } })
    }

    if (method === "GET" && pathname === "/api/experimental/bot/yaml") {
      return jsonResponse({
        data: {
          yaml: exportMobileBotsYaml({
            teamMemory: this.currentState().botTeamMemory,
            bots: this.currentState().bots,
          }),
        },
      })
    }

    if (method === "POST" && pathname === "/api/experimental/bot/yaml") {
      const body = parseJsonObject(await request.text()) ?? {}
      const rawYaml = readJsonString(body, "yaml") ?? ""
      if (!rawYaml.trim()) return apiError(400, "InvalidRequestError", "Import payload is empty")
      const mode = readJsonString(body, "mode") === "replace" ? "replace" : "merge"
      const imported = parseMobileBotsImport(rawYaml)
      if (imported.bots.length === 0 && imported.teamMemory === undefined) {
        return apiError(400, "InvalidRequestError", "Could not parse any bots from the imported JSON/YAML payload")
      }
      const state = this.currentState()
      if (mode === "replace") {
        state.bots = [...imported.bots]
      }
      if (mode === "merge") {
        for (const nextBot of imported.bots) {
          const idx = state.bots.findIndex(
            (b) => b.id === nextBot.id || b.handle.toLowerCase() === nextBot.handle.toLowerCase(),
          )
          if (idx === -1) {
            state.bots.push(nextBot)
            continue
          }
          state.bots[idx] = { ...nextBot, time: { created: state.bots[idx]!.time.created, updated: Date.now() } }
        }
      }
      if (imported.teamMemory !== undefined) {
        state.botTeamMemory = imported.teamMemory
        this.emit("bot.teamMemoryUpdated", {})
      }
      await this.flushState()
      this.emit("bot.updated", {})
      return jsonResponse({ data: state.bots.map(redactMobileBot) })
    }

    if (method === "PUT" && pathname === "/api/experimental/bot/group") {
      const body = parseJsonObject(await request.text()) ?? {}
      const sessionID = readJsonString(body, "sessionID") ?? ""
      const session = this.findSession(sessionID)
      if (!session) return apiError(404, "SessionNotFoundError", `Session not found: ${sessionID}`)
      const bots = this.currentState().bots
      const canonical = (q: string) => findMobileBot(bots, q)?.id ?? q.trim().replace(/^@+/, "")
      const currentMeta = session.metadata ?? {}
      const group = readMobileBotGroup(currentMeta)
      const incomingMembers = Array.isArray(body.members)
        ? body.members.filter((v): v is string => typeof v === "string")
        : group.members
      const incomingPaused = Array.isArray(body.paused)
        ? body.paused.filter((v): v is string => typeof v === "string")
        : group.paused
      const memberSet = new Set(incomingMembers.map(canonical).filter(Boolean))
      const pausedSet = new Set(incomingPaused.map(canonical).filter(Boolean))

      const addMember = readJsonString(body, "addMember")?.trim()
      if (addMember) memberSet.add(canonical(addMember))
      const removeMember = readJsonString(body, "removeMember")?.trim()
      if (removeMember) {
        const key = canonical(removeMember)
        memberSet.delete(key)
        pausedSet.delete(key)
      }
      const pauseBot = readJsonString(body, "pauseBot")?.trim()
      if (pauseBot) pausedSet.add(canonical(pauseBot))
      const resumeBot = readJsonString(body, "resumeBot")?.trim()
      if (resumeBot) {
        const low = resumeBot.toLowerCase()
        if (low === "everyone" || low === "all") pausedSet.clear()
        if (low !== "everyone" && low !== "all") pausedSet.delete(canonical(resumeBot))
      }

      const rawName = readJsonString(body, "name")
      const nextName = rawName !== undefined ? rawName.trim() || undefined : group.name
      const rawMode = readJsonString(body, "mode")
      const nextMode: BotGroupMode | undefined =
        rawMode === "mentions" || rawMode === "round-robin" || rawMode === "chief" ? rawMode : group.mode
      const nextGroup: BotGroupState = {
        ...(nextName ? { name: nextName } : {}),
        ...(nextMode ? { mode: nextMode } : {}),
        members: [...memberSet],
        paused: [...pausedSet],
      }
      session.metadata = { ...currentMeta, botGroup: nextGroup }
      session.time.updated = Date.now()
      await this.flushState()
      this.emit("session.metadata.updated", { sessionID: session.id, metadata: session.metadata }, session.location)
      return jsonResponse({ data: nextGroup })
    }

    if (method === "POST" && pathname === "/api/experimental/bot/group/create") {
      const body = parseJsonObject(await request.text()) ?? {}
      const rawMembers = Array.isArray(body.members)
        ? body.members.filter((v): v is string => typeof v === "string")
        : []
      const bots = this.currentState().bots
      const canonicalMembers = [
        ...new Set(rawMembers.map((q) => findMobileBot(bots, q)?.id ?? q.trim().replace(/^@+/, "")).filter(Boolean)),
      ]
      if (canonicalMembers.length === 0) {
        return apiError(400, "InvalidRequestError", "Select at least one bot for the group.")
      }
      const modeRaw = readJsonString(body, "mode")
      const mode: BotGroupMode = modeRaw === "round-robin" || modeRaw === "chief" ? modeRaw : "mentions"
      const resolvedBots = canonicalMembers
        .map((id) => findMobileBot(bots, id))
        .filter((b): b is BotInfo => b !== undefined)
      const leadBot = resolvedBots.find((b) => b.chiefOfStaff) ?? resolvedBots[0]
      const groupName =
        readJsonString(body, "name")?.trim() ||
        `Team (${canonicalMembers.map((id) => `@${id}`).slice(0, 3).join(", ")})`
      const botGroup: BotGroupState = {
        name: groupName,
        mode,
        members: canonicalMembers,
        paused: [],
      }
      const dir = this.resolveDirectory(readJsonString(body, "directory"))
      const project = this.ensureProjectForDirectory(dir)
      const now = Date.now()
      const created: SessionInfo = {
        id: newSessionId(),
        projectID: project.id,
        agent: leadBot?.id ?? "build",
        ...(leadBot?.model ? { model: leadBot.model } : {}),
        title: groupName,
        cost: 0,
        tokens: zeroTokens(),
        time: { created: now, updated: now },
        location: { directory: dir },
        metadata: { botGroup },
      }
      this.currentState().sessions.unshift(created)
      await this.flushState()
      this.emit(
        "session.created",
        {
          sessionID: created.id,
          projectID: created.projectID,
          location: created.location,
          slug: created.id,
          title: created.title,
          agent: created.agent,
          model: created.model,
          version: import.meta.env.VITE_OPENCODE_VERSION ?? "1.3.18",
        },
        created.location,
      )
      this.emit("session.metadata.updated", { sessionID: created.id, metadata: created.metadata ?? {} }, created.location)
      return jsonResponse({ data: { session: created, group: botGroup } })
    }

    if (method === "POST" && pathname === "/api/experimental/bot/group/prompt") {
      const body = parseJsonObject(await request.text()) ?? {}
      const sessionID = readJsonString(body, "sessionID") ?? ""
      const text = readJsonString(body, "text")?.trim() ?? ""
      if (!text) return apiError(400, "InvalidRequestError", "Message text is required")
      const session = this.findSession(sessionID)
      if (!session) return apiError(404, "SessionNotFoundError", `Session not found: ${sessionID}`)

      const explicitBots = Array.isArray(body.bots)
        ? body.bots.filter((v): v is string => typeof v === "string")
        : undefined
      const bots = this.currentState().bots
      const group = readMobileBotGroup(session.metadata)
      const broadcastAll = /@(everyone|all|team)\b/i.test(text)
      const activePool = (
        group.members.length > 0
          ? group.members.map((id) => findMobileBot(bots, id)).filter((b): b is BotInfo => b !== undefined)
          : bots
      ).filter(
        (b) => !group.paused.some((p) => p.toLowerCase() === b.id.toLowerCase() || p.toLowerCase() === b.handle.toLowerCase()),
      )

      const targets = broadcastAll
        ? activePool
        : resolveMobileGroupTargets({
            bots,
            text,
            members: group.members,
            paused: group.paused,
            mode: group.mode,
            explicitBots,
          })

      if (targets.length === 0) {
        return apiError(400, "InvalidRequestError", "All selected group bots are currently paused or unavailable.")
      }

      const [first, ...rest] = targets
      if (!first) return apiError(400, "InvalidRequestError", "No active bot available.")

      session.agent = first.id
      if (first.model) session.model = first.model
      const authorMeta = readJsonObject(body, "author")

      const firstItem: SessionInboxUser = {
        id: newMessageId(),
        sessionID: session.id,
        time: { created: Date.now() },
        type: "user",
        payload: {
          text,
          metadata: {
            ...(authorMeta ? { author: authorMeta } : {}),
            botID: first.id,
            handle: first.handle,
          },
        },
        delivery: "steer",
      }
      const inbox = this.getSessionInbox(session.id)
      inbox.push(firstItem)
      this.emit(
        "session.inbox.enqueued",
        {
          sessionID: session.id,
          inboxID: firstItem.id,
          item: { type: "user", payload: firstItem.payload, delivery: firstItem.delivery },
        },
        session.location,
      )

      for (const nextBot of rest) {
        const synItem: SessionInboxSynthetic = {
          id: newMessageId(),
          sessionID: session.id,
          time: { created: Date.now() },
          type: "synthetic",
          payload: {
            text: `Group room turn for @${nextBot.handle} (${nextBot.name} — ${nextBot.role}). Respond concisely to the operator's request above and coordinate with prior teammates.`,
            description: `@${nextBot.handle} group turn`,
            metadata: {
              source: "bot-group",
              silent: true,
              botID: nextBot.id,
              handle: nextBot.handle,
            },
          },
          delivery: "queue",
        }
        inbox.push(synItem)
        this.emit(
          "session.inbox.enqueued",
          {
            sessionID: session.id,
            inboxID: synItem.id,
            item: { type: "synthetic", payload: synItem.payload, delivery: synItem.delivery },
          },
          session.location,
        )
      }

      this.schedulePersist()
      if (!session.revert) this.scheduleDrain(session.id)
      return jsonResponse({ data: { dispatchedBots: targets.map((b) => b.id) } })
    }

    if (method === "POST" && pathname === "/api/experimental/bot/thread") {
      const body = parseJsonObject(await request.text()) ?? {}
      const parentSessionID = readJsonString(body, "parentSessionID") ?? ""
      const botID = readJsonString(body, "botID") ?? ""
      const createIfMissing = readJsonBoolean(body, "createIfMissing") !== false
      const parent = this.findSession(parentSessionID)
      if (!parent) return apiError(404, "SessionNotFoundError", `Session not found: ${parentSessionID}`)
      const bot = findMobileBot(this.currentState().bots, botID)
      if (!bot) return apiError(404, "AgentNotFoundError", `Bot not found: ${botID}`)

      const existing = this.currentState().sessions.find(
        (child) =>
          child.parentID === parent.id &&
          !child.time.archived &&
          isJsonObject(child.metadata) &&
          child.metadata.threadKind === "bot-chat" &&
          (child.metadata.botID === bot.id || child.agent === bot.id),
      )
      if (existing) {
        return jsonResponse({ data: existing })
      }
      if (!createIfMissing) {
        return apiError(404, "SessionNotFoundError", `No direct chat thread found for @${bot.handle}`)
      }
      const now = Date.now()
      const inheritedModel = bot.model ?? parent.model
      const created: SessionInfo = {
        id: newSessionId(),
        projectID: parent.projectID,
        parentID: parent.id,
        agent: bot.id,
        ...(inheritedModel ? { model: inheritedModel } : {}),
        title: `@${bot.handle} · ${bot.name}`,
        cost: 0,
        tokens: zeroTokens(),
        time: { created: now, updated: now },
        location: parent.location,
        metadata: {
          threadKind: "bot-chat",
          botID: bot.id,
          botHandle: bot.handle,
          botName: bot.name,
        },
      }
      this.currentState().sessions.unshift(created)
      await this.flushState()
      this.emit(
        "session.created",
        {
          sessionID: created.id,
          projectID: created.projectID,
          location: created.location,
          slug: created.id,
          title: created.title,
          agent: created.agent,
          model: created.model,
          version: import.meta.env.VITE_OPENCODE_VERSION ?? "1.3.18",
        },
        created.location,
      )
      return jsonResponse({ data: created })
    }

    if (method === "POST" && pathname === "/api/experimental/bot/react") {
      const body = parseJsonObject(await request.text()) ?? {}
      const sessionID = readJsonString(body, "sessionID") ?? ""
      const messageID = readJsonString(body, "messageID") ?? ""
      const emoji = readJsonString(body, "emoji") as BotReactionEmoji | undefined
      if (!emoji) return apiError(400, "InvalidRequestError", "Reaction emoji is required")
      const session = this.findSession(sessionID)
      if (!session) return apiError(404, "SessionNotFoundError", `Session not found: ${sessionID}`)

      const author = readJsonString(body, "author")?.trim() || "operator"
      const currentMeta = session.metadata ?? {}
      const reactions = readMobileMessageReactions(currentMeta)
      const currentList = reactions[messageID] ?? []
      const same = currentList.find((entry) => entry.author === author && entry.emoji === emoji)
      const filtered = currentList.filter((entry) => entry.author !== author)
      const nextList = same ? filtered : [...filtered, { emoji, author, time: Date.now() }]
      const nextReactions = { ...reactions, [messageID]: nextList }
      if (nextList.length === 0) delete nextReactions[messageID]

      session.metadata = { ...currentMeta, reactions: nextReactions }
      session.time.updated = Date.now()
      await this.flushState()
      this.emit("session.metadata.updated", { sessionID: session.id, metadata: session.metadata }, session.location)
      return jsonResponse({ data: { messageID, reactions: nextList } })
    }

    if (method === "POST" && pathname === "/api/experimental/bot/tts") {
      const body = parseJsonObject(await request.text()) ?? {}
      const text = readJsonString(body, "text") ?? ""
      const botID = readJsonString(body, "botID") ?? undefined
      const bots = this.currentState().bots
      const bot = findMobileBot(bots, botID)
      const incomingVoice = readJsonObject(body, "voiceConfig") as BotVoiceConfig | undefined
      const mergedVoice: BotVoiceConfig | undefined =
        incomingVoice && bot?.voice
          ? {
              ...incomingVoice,
              apiKey: incomingVoice.apiKey?.trim() || bot.voice.apiKey,
            }
          : incomingVoice ?? bot?.voice
      const openaiCred = this.currentState().credentials.find(
        (entry) => entry.integrationID === "openai" && entry.value.type === "key",
      )
      const openaiFallbackKey = openaiCred?.value.type === "key" ? openaiCred.value.key : undefined

      try {
        const synthesized = await synthesizeMobileBotVoice({
          text,
          bot,
          allBots: bots,
          voiceConfig: mergedVoice,
          openaiFallbackKey,
        })
        return jsonResponse({ data: synthesized })
      } catch (err) {
        return apiError(400, "InvalidRequestError", err instanceof Error ? err.message : String(err))
      }
    }

    if (method === "POST" && pathname === "/api/experimental/bot/tts/voices") {
      const body = parseJsonObject(await request.text()) ?? {}
      const engine = (readJsonString(body, "engine") ?? "system") as BotVoiceEngine
      const botID = readJsonString(body, "botID") ?? undefined
      const bots = this.currentState().bots
      const bot = findMobileBot(bots, botID)
      const endpoint = readJsonString(body, "endpoint")?.trim() || (bot?.voice?.engine === engine ? bot.voice.endpoint : undefined)
      const apiKey = readJsonString(body, "apiKey")?.trim() || (bot?.voice?.engine === engine ? bot.voice.apiKey : undefined)
      try {
        const listed = await listMobileVoices({ engine, endpoint, apiKey, allBots: bots })
        return jsonResponse({ data: listed })
      } catch (err) {
        return apiError(400, "InvalidRequestError", err instanceof Error ? err.message : String(err))
      }
    }

    if (method === "GET" && pathname === "/api/experimental/bot/tts/local/status") {
      return jsonResponse({
        data: {
          runtimeInstalled: false,
          modelsDir: `${this.currentPaths().root}/tts`,
          autoDownload: false,
          task: { phase: "idle", updatedAt: Date.now() },
          models: [],
        },
      })
    }

    if (method === "POST" && pathname === "/api/experimental/bot/tts/local/config") {
      const body = parseJsonObject(await request.text()) ?? {}
      const applyToBots = readJsonBoolean(body, "applyToBots") === true
      const overwriteCloudBots = readJsonBoolean(body, "overwriteCloudBots") === true
      let configuredBots = 0
      if (applyToBots) {
        const state = this.currentState()
        state.bots = state.bots.map((bot) => {
          const engine = bot.voice?.engine ?? "system"
          if (engine !== "system" && engine !== "local" && !overwriteCloudBots) return bot
          configuredBots += 1
          return {
            ...bot,
            voice: { ...(bot.voice ?? {}), engine: "system", autoSpeak: true },
            time: { created: bot.time.created, updated: Date.now() },
          }
        })
        if (configuredBots > 0) {
          await this.flushState()
          this.emit("bot.updated", {})
        }
      }
      return jsonResponse({
        data: {
          status: {
            runtimeInstalled: false,
            modelsDir: `${this.currentPaths().root}/tts`,
            autoDownload: false,
            task: { phase: "idle", updatedAt: Date.now() },
            models: [],
          },
          configuredBots,
        },
      })
    }

    if (method === "POST" && pathname === "/api/experimental/bot/tts/local/install") {
      return jsonResponse({
        data: {
          runtimeInstalled: false,
          modelsDir: `${this.currentPaths().root}/tts`,
          autoDownload: false,
          task: {
            phase: "error",
            error: "Desktop Piper voice binaries are not supported inside iOS; use System (Siri), ElevenLabs, OpenAI, or Grok TTS.",
            updatedAt: Date.now(),
          },
          models: [],
        },
      })
    }

    if (method === "POST" && pathname === "/api/experimental/bot/tts/local/remove") {
      return jsonResponse({
        data: {
          runtimeInstalled: false,
          modelsDir: `${this.currentPaths().root}/tts`,
          autoDownload: false,
          task: { phase: "idle", updatedAt: Date.now() },
          models: [],
        },
      })
    }

    const singleBotMatch = /^\/api\/experimental\/bot\/([^/]+)$/.exec(pathname)

    if (method === "PATCH" && singleBotMatch) {
      const botID = decodeURIComponent(singleBotMatch[1]!)
      const body = parseJsonObject(await request.text()) ?? {}
      const incomingName = readJsonString(body, "name")
      if (incomingName !== undefined && !incomingName.trim()) {
        return apiError(400, "InvalidRequestError", "Bot name cannot be blank")
      }
      const bots = this.currentState().bots
      const idx = bots.findIndex((b) => b.id === botID)
      if (idx === -1) return apiError(404, "AgentNotFoundError", `Bot not found: ${botID}`)
      const existing = bots[idx]!
      const otherBots = bots.filter((b) => b.id !== existing.id)
      const updated = applyMobileBotUpdate(
        existing,
        body as unknown as Omit<ExperimentalBotUpdateInput, "botID">,
        otherBots,
      )
      bots[idx] = updated
      await this.flushState()
      this.emit("bot.updated", { botID: updated.id })
      return jsonResponse({ data: redactMobileBot(updated) })
    }

    if (method === "DELETE" && singleBotMatch) {
      const botID = decodeURIComponent(singleBotMatch[1]!)
      const state = this.currentState()
      const idx = state.bots.findIndex((b) => b.id === botID)
      if (idx === -1) return apiError(404, "AgentNotFoundError", `Bot not found: ${botID}`)
      state.bots.splice(idx, 1)
      await this.flushState()
      this.emit("bot.updated", { botID })
      return emptyResponse(204)
    }

    if (method === "POST" && pathname === "/api/experimental/collab/create") {
      const body = parseJsonObject(await request.text()) ?? {}
      const sessionID = readJsonString(body, "sessionID") ?? ""
      const session = this.findSession(sessionID)
      if (!session) return apiError(404, "SessionNotFoundError", `Session not found: ${sessionID}`)

      const room = buildMobileCollabHostRoom({
        sessionID: session.id,
        metadata: session.metadata,
        hostName: readJsonString(body, "hostName"),
        hostColor: readJsonString(body, "hostColor"),
      })
      session.metadata = { ...(session.metadata ?? {}), collab: room }
      session.time.updated = Date.now()
      await this.flushState()
      this.emit("session.metadata.updated", { sessionID: session.id, metadata: session.metadata }, session.location)
      this.emit("collab.updated", { sessionID: session.id, room }, session.location)
      const code = randomToken(3).toUpperCase()
      return jsonResponse({
        data: {
          room,
          code,
          expires_in: 86_400,
          sharePaths: [`/join?session=${encodeURIComponent(session.id)}&room=${encodeURIComponent(room.roomId)}`],
        },
      })
    }

    if (method === "POST" && pathname === "/api/experimental/collab/join") {
      const body = parseJsonObject(await request.text()) ?? {}
      const sessionID = readJsonString(body, "sessionID") ?? ""
      const roomId = readJsonString(body, "roomId")
      const cleanName = readJsonString(body, "name")?.trim() ?? ""
      if (!cleanName) return apiError(400, "InvalidRequestError", "Participant name is required")
      const session = this.findSession(sessionID)
      if (!session) return apiError(404, "SessionNotFoundError", `Session not found: ${sessionID}`)
      const room = readMobileCollabRoom(session.metadata)
      if (!room || !room.active) {
        return apiError(400, "InvalidRequestError", "This collaborative room is not active or has been closed by the host.")
      }
      if (roomId && roomId !== room.roomId) {
        return apiError(400, "InvalidRequestError", "Invite link does not match the active room for this session.")
      }
      const now = Date.now()
      const color = readJsonString(body, "color")?.trim() || MOBILE_COLLAB_COLORS[room.participants.length % MOBILE_COLLAB_COLORS.length]!
      const existingGuest = room.participants.find(
        (p) => p.role === "guest" && p.name.toLowerCase() === cleanName.toLowerCase(),
      )
      const participant: CollabParticipant = existingGuest
        ? { ...existingGuest, name: cleanName, color, typing: false, lastSeen: now }
        : {
            id: `guest_${randomToken(6)}`,
            name: cleanName,
            color,
            role: "guest",
            typing: false,
            joinedAt: now,
            lastSeen: now,
          }
      const nextParticipants = existingGuest
        ? room.participants.map((p) => (p.id === existingGuest.id ? participant : p))
        : [...room.participants, participant]
      const nextRoom: CollabRoom = { ...room, participants: nextParticipants }
      session.metadata = { ...(session.metadata ?? {}), collab: nextRoom }
      session.time.updated = now
      await this.flushState()
      this.emit("session.metadata.updated", { sessionID: session.id, metadata: session.metadata }, session.location)
      this.emit("collab.updated", { sessionID: session.id, room: nextRoom }, session.location)
      return jsonResponse({ data: { room: nextRoom, participant } })
    }

    if (method === "POST" && pathname === "/api/experimental/collab/presence") {
      const body = parseJsonObject(await request.text()) ?? {}
      const sessionID = readJsonString(body, "sessionID") ?? ""
      const participantId = readJsonString(body, "participantId") ?? ""
      const session = this.findSession(sessionID)
      if (!session) return apiError(404, "SessionNotFoundError", `Session not found: ${sessionID}`)
      const room = readMobileCollabRoom(session.metadata)
      if (!room) {
        return jsonResponse({
          data: {
            roomId: `room_${randomToken(4)}`,
            sessionID: session.id,
            hostID: participantId,
            hostName: readJsonString(body, "name")?.trim() || "Host",
            active: false,
            participants: [],
            createdAt: Date.now(),
          },
        })
      }
      const now = Date.now()
      const typing = readJsonBoolean(body, "typing")
      const nextName = readJsonString(body, "name")?.trim()
      const nextColor = readJsonString(body, "color")?.trim()
      const nextParticipants = room.participants.map((p) =>
        p.id !== participantId
          ? p
          : {
              ...p,
              ...(nextName ? { name: nextName } : {}),
              ...(nextColor ? { color: nextColor } : {}),
              ...(typing !== undefined ? { typing } : {}),
              lastSeen: now,
            },
      )
      const nextRoom: CollabRoom = { ...room, participants: nextParticipants }
      session.metadata = { ...(session.metadata ?? {}), collab: nextRoom }
      await this.flushState()
      this.emit("session.metadata.updated", { sessionID: session.id, metadata: session.metadata }, session.location)
      this.emit("collab.updated", { sessionID: session.id, room: nextRoom }, session.location)
      return jsonResponse({ data: nextRoom })
    }

    if (method === "POST" && pathname === "/api/experimental/collab/leave") {
      const body = parseJsonObject(await request.text()) ?? {}
      const sessionID = readJsonString(body, "sessionID") ?? ""
      const participantId = readJsonString(body, "participantId") ?? ""
      const session = this.findSession(sessionID)
      if (!session) return apiError(404, "SessionNotFoundError", `Session not found: ${sessionID}`)
      const room = readMobileCollabRoom(session.metadata)
      if (!room) {
        return jsonResponse({
          data: {
            roomId: "closed",
            sessionID: session.id,
            hostID: participantId,
            hostName: "Host",
            active: false,
            participants: [],
            createdAt: Date.now(),
          },
        })
      }
      const isHost = participantId === room.hostID
      const nextRoom: CollabRoom = isHost
        ? { ...room, active: false, participants: [] }
        : { ...room, participants: room.participants.filter((p) => p.id !== participantId) }
      session.metadata = { ...(session.metadata ?? {}), collab: nextRoom }
      session.time.updated = Date.now()
      await this.flushState()
      this.emit("session.metadata.updated", { sessionID: session.id, metadata: session.metadata }, session.location)
      this.emit("collab.updated", { sessionID: session.id, room: nextRoom }, session.location)
      return jsonResponse({ data: nextRoom })
    }

    if (method === "POST" && pathname === "/api/experimental/collab/code") {
      const body = parseJsonObject(await request.text()) ?? {}
      const sessionID = readJsonString(body, "sessionID") ?? ""
      const session = this.findSession(sessionID)
      if (!session) return apiError(404, "SessionNotFoundError", `Session not found: ${sessionID}`)

      const existing = readMobileCollabRoom(session.metadata)
      const renew = readJsonBoolean(body, "renew") === true
      const hubUrl = readJsonString(body, "hubUrl")?.trim() || "http://192.168.1.159:8787"
      const code = (!renew && existing?.relay?.code) || randomToken(3).toUpperCase()
      const relay = {
        code,
        shareCode: code,
        relayUrl: MOBILE_LOCAL_SERVER_URL,
        hubUrl,
        expiresAt: Date.now() + 86_400_000,
      }
      const room = buildMobileCollabHostRoom({
        sessionID: session.id,
        metadata: session.metadata,
        hostName: readJsonString(body, "hostName"),
        hostColor: readJsonString(body, "hostColor"),
        relay,
      })
      session.metadata = { ...(session.metadata ?? {}), collab: room }
      session.time.updated = Date.now()
      await this.flushState()
      this.emit("session.metadata.updated", { sessionID: session.id, metadata: session.metadata }, session.location)
      this.emit("collab.updated", { sessionID: session.id, room }, session.location)
      return jsonResponse({ data: { room, relay, tunnelConnected: false } })
    }

    if (method === "POST" && pathname === "/api/experimental/collab/hub-status") {
      const body = parseJsonObject(await request.text()) ?? {}
      const explicitUrl = readJsonString(body, "hubUrl")?.trim().replace(/\/+$/, "")
      const apiKey = readJsonString(body, "hubApiKey")?.trim() || "lc_hub_UYl8GxPE84JJ-2D7-OwEgc9ffbaXJYqDjg6XzrHj16A"
      const candidates =
        explicitUrl && explicitUrl !== "http://192.168.1.159:8787"
          ? [explicitUrl]
          : ["http://192.168.1.159:8787", "https://lc-a4f01a5374.qvncszgxt7xj.opentunnel.xyz"]
      let lastError: string | undefined
      for (const hubUrl of candidates) {
        const res = await mobileNativeHttpFetch(`${hubUrl}/v1/info`, {
          method: "GET",
          headers: { "X-Collab-Key": apiKey },
        }).catch((err: unknown) => {
          lastError = err instanceof Error ? err.message : String(err)
          return undefined
        })
        if (!res) continue
        const info = parseJsonObject(await res.text().catch(() => ""))
        if (res.ok && info) {
          return jsonResponse({
            data: {
              ok: true,
              hubUrl,
              publicUrl: readJsonString(info, "publicUrl"),
              activeTunnels: readJsonNumber(info, "activeTunnels") ?? 0,
              activeRooms: readJsonNumber(info, "activeRooms") ?? 0,
              keyValid: true,
              error: undefined,
            },
          })
        }
        lastError = (info ? readJsonString(info, "error") : undefined) ?? `Hub HTTP ${res.status}`
        if (res.status === 401) {
          return jsonResponse({
            data: {
              ok: false,
              hubUrl,
              publicUrl: undefined,
              activeTunnels: 0,
              activeRooms: 0,
              keyValid: false,
              error: lastError,
            },
          })
        }
      }
      return jsonResponse({
        data: {
          ok: false,
          hubUrl: candidates[0] ?? "http://192.168.1.159:8787",
          publicUrl: undefined,
          activeTunnels: 0,
          activeRooms: 0,
          keyValid: false,
          error: lastError ?? "Hub unreachable",
        },
      })
    }

    if (method === "POST" && pathname === "/api/experimental/collab/join-code") {
      const body = parseJsonObject(await request.text()) ?? {}
      const rawCode = readJsonString(body, "code")?.trim() ?? ""
      const cleanName = readJsonString(body, "name")?.trim() ?? ""
      const color = readJsonString(body, "color")?.trim()
      if (!rawCode || !cleanName) {
        return jsonResponse({ message: "Connection code and name are required" }, 400)
      }
      const explicitUrl = readJsonString(body, "hubUrl")?.trim().replace(/\/+$/, "")
      const apiKey = readJsonString(body, "hubApiKey")?.trim() || "lc_hub_UYl8GxPE84JJ-2D7-OwEgc9ffbaXJYqDjg6XzrHj16A"
      const atIdx = rawCode.indexOf("@")
      const lookupCode = (atIdx === -1 ? rawCode : rawCode.slice(0, atIdx)).trim()
      const atHost = atIdx === -1 ? undefined : rawCode.slice(atIdx + 1).trim().replace(/\/+$/, "")
      const defaultHubs =
        explicitUrl && explicitUrl !== "http://192.168.1.159:8787"
          ? [explicitUrl]
          : ["http://192.168.1.159:8787", "https://lc-a4f01a5374.qvncszgxt7xj.opentunnel.xyz"]
      const atUrl = atHost
        ? /^https?:\/\//i.test(atHost)
          ? atHost
          : `${/^(localhost|127\.|192\.168\.|10\.)/.test(atHost) ? "http" : "https"}://${atHost}`
        : undefined
      const hubCandidates = atUrl ? [...new Set([atUrl, ...defaultHubs])] : defaultHubs

      let resolved: JsonObject | undefined
      let resolveErr = "Collab hub relay is unreachable"
      for (const hubUrl of hubCandidates) {
        const res = await mobileNativeHttpFetch(`${hubUrl}/v1/rooms/resolve`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Collab-Key": apiKey },
          body: JSON.stringify({ code: lookupCode }),
        }).catch((err: unknown) => {
          resolveErr = err instanceof Error ? err.message : String(err)
          return undefined
        })
        if (!res) continue
        const payload = parseJsonObject(await res.text().catch(() => ""))
        if (res.ok && payload) {
          resolved = payload
          break
        }
        resolveErr = (payload ? readJsonString(payload, "error") : undefined) ?? `Hub HTTP ${res.status}`
        if (res.status === 404 || res.status === 401) break
      }
      if (!resolved) {
        return jsonResponse({ message: resolveErr }, 400)
      }

      const sid = readJsonString(resolved, "sessionID") ?? ""
      const roomId = readJsonString(resolved, "roomId") ?? ""
      const authToken = readJsonString(resolved, "authToken") ?? ""
      const targets = Array.isArray(resolved.targetUrls)
        ? resolved.targetUrls.filter((item): item is string => typeof item === "string" && item.length > 0)
        : []
      if (!sid || targets.length === 0) {
        return jsonResponse({ message: "Host tunnel is offline" }, 400)
      }

      let lastJoinErr = "Could not reach host server"
      for (const target of targets) {
        const cleanBase = target.replace(/\/+$/, "")
        const headers: Record<string, string> = { "Content-Type": "application/json" }
        if (authToken) headers.Authorization = `Basic ${bytesToBase64(new TextEncoder().encode(`opencode:${authToken}`))}`
        const res = await mobileNativeHttpFetch(`${cleanBase}/api/experimental/collab/join`, {
          method: "POST",
          headers,
          body: JSON.stringify({ sessionID: sid, roomId, name: cleanName, ...(color ? { color } : {}) }),
        }).catch((err: unknown) => {
          lastJoinErr = err instanceof Error ? err.message : String(err)
          return undefined
        })
        if (!res) continue
        const parsed = parseJsonObject(await res.text().catch(() => ""))
        const inner = parsed ? readJsonObject(parsed, "data") ?? parsed : undefined
        const joinedRoom = inner ? readJsonObject(inner, "room") : undefined
        const joinedParticipant = inner ? readJsonObject(inner, "participant") : undefined
        if (res.ok && joinedRoom && joinedParticipant) {
          return jsonResponse({
            data: {
              serverUrl: cleanBase,
              password: authToken,
              sessionID: sid,
              room: joinedRoom,
              participant: joinedParticipant,
            },
          })
        }
        lastJoinErr = (parsed ? readJsonString(parsed, "message") : undefined) ?? `Remote server HTTP ${res.status}`
      }
      return jsonResponse({ message: lastJoinErr }, 400)
    }

    const collabGetMatch = /^\/api\/experimental\/collab\/([^/]+)$/.exec(pathname)

    if (method === "GET" && collabGetMatch) {
      const sessionID = decodeURIComponent(collabGetMatch[1]!)
      const session = this.findSession(sessionID)
      const room = session ? readMobileCollabRoom(session.metadata) : undefined
      return jsonResponse({ data: room })
    }

    if (method === "POST" && pathname === "/api/experimental/project/backup") {
      const body = parseJsonObject(await request.text()) ?? {}
      const requestedDir = normalizePosixPath(readJsonString(body, "directory")?.trim() || directory)
      const paths = this.currentPaths()
      const projectSlug =
        requestedDir
          .split(/[\\/]+/)
          .filter(Boolean)
          .at(-1)
          ?.replace(/[^a-zA-Z0-9._-]+/g, "-") || "project"
      const now = Date.now()
      const backupDir = `${paths.root}/backups/${projectSlug}-${now}`
      await this.bridge.mkdir({ path: backupDir })
      const listed = await this.bridge.findFiles({ root: requestedDir }).catch(() => ({ entries: [] }))
      let fileCount = 0
      let totalBytes = 0
      for (const entry of listed.entries) {
        if (entry.type !== "file") continue
        if (/^(?:\.git|node_modules|dist|build|\.turbo)\//.test(entry.path)) continue
        const target = `${backupDir}/${entry.path}`
        const parent = target.slice(0, target.lastIndexOf("/"))
        if (parent) await this.bridge.mkdir({ path: parent })
        const file = await this.bridge.readFile({ path: entry.absolute, encoding: "base64" }).catch(() => undefined)
        if (!file?.dataBase64) continue
        await this.bridge.writeFile({ path: target, dataBase64: file.dataBase64 })
        fileCount += 1
        totalBytes += file.size
      }
      return jsonResponse({
        data: {
          backupDir,
          projectDir: requestedDir,
          projectName: readJsonString(body, "label")?.trim() || projectSlug,
          fileCount,
          totalBytes,
          createdAt: now,
        },
      })
    }

    if (method === "GET" && pathname === "/api/mcp") return jsonResponse({ location: { directory }, data: [] })

    if (method === "GET" && pathname === "/api/reference") return jsonResponse({ location: { directory }, data: [] })

    if (method === "GET" && pathname === "/api/plugin") return jsonResponse({ location: { directory }, data: [] })

    if (method === "GET" && pathname === "/api/websearch/provider") {
      return jsonResponse({ location: { directory }, data: [] })
    }

    if (method === "GET" && pathname === "/api/experimental/usage/limits") {
      return jsonResponse({ location: { directory }, data: null })
    }

    if (method === "GET" && pathname === "/api/experimental/egress") {
      return jsonResponse(this.egressState)
    }

    if (method === "PATCH" && pathname === "/api/experimental/egress") {
      const body = parseJsonObject(await request.text()) ?? {}
      const strategy = readJsonString(body, "strategy")

      if (strategy === "sticky" || strategy === "rotate" || strategy === "random") {
        this.egressState.strategy = strategy
      }

      const stickyTTL = readJsonNumber(body, "stickyTTL")

      if (stickyTTL !== undefined) this.egressState.stickyTTL = Math.max(0, stickyTTL)

      const maxAttempts = readJsonNumber(body, "maxAttempts")

      if (maxAttempts !== undefined) this.egressState.maxAttempts = Math.max(1, Math.round(maxAttempts))

      const torBridges = readJsonBoolean(body, "torBridges")

      if (torBridges !== undefined) this.egressState.torBridges = torBridges

      if ("country" in body) {
        this.egressState.country = readJsonString(body, "country") ?? null
      }

      if ("standbyProvider" in body) {
        this.egressState.standbyProvider = asEgressProvider(readJsonString(body, "standbyProvider"))
      }

      const warpPoolSize = readJsonNumber(body, "warpPoolSize")

      if (warpPoolSize !== undefined) this.egressState.warpPoolSize = Math.max(1, Math.min(4, Math.round(warpPoolSize)))

      const autoRotate429 = readJsonBoolean(body, "autoRotate429")

      if (autoRotate429 !== undefined) this.egressState.autoRotate429 = autoRotate429

      const jitterMin = readJsonNumber(body, "jitterMin")

      if (jitterMin !== undefined) this.egressState.jitterMin = Math.max(0, jitterMin)

      const jitterMax = readJsonNumber(body, "jitterMax")

      if (jitterMax !== undefined) this.egressState.jitterMax = Math.max(0, jitterMax)

      const hostPacingMs = readJsonNumber(body, "hostPacingMs")

      if (hostPacingMs !== undefined) this.egressState.hostPacingMs = Math.max(0, hostPacingMs)

      const circuitThreshold = readJsonNumber(body, "circuitThreshold")

      if (circuitThreshold !== undefined) this.egressState.circuitThreshold = Math.max(1, Math.round(circuitThreshold))

      const circuitCooldownMs = readJsonNumber(body, "circuitCooldownMs")

      if (circuitCooldownMs !== undefined) this.egressState.circuitCooldownMs = Math.max(0, circuitCooldownMs)

      const tokens = readStringArray(body, "accountTokens")

      if (tokens !== undefined) this.egressState.accountTokens = tokens.length

      const spoof = readJsonObject(body, "spoof")

      if (spoof) {
        const enabled = readJsonBoolean(spoof, "enabled")

        if (enabled !== undefined) this.egressState.spoof.enabled = enabled

        if ("userAgent" in spoof) {
          this.egressState.spoof.userAgent = readJsonString(spoof, "userAgent") ?? null
        }

        const acceptLanguage = readJsonString(spoof, "acceptLanguage")

        if (acceptLanguage !== undefined) this.egressState.spoof.acceptLanguage = acceptLanguage

        const userAgents = readStringArray(spoof, "userAgents")

        if (userAgents !== undefined) this.egressState.spoof.userAgents = userAgents

        const presets = readStringArray(spoof, "fingerprintPresets")

        if (presets !== undefined) {
          const valid = presets.filter(
            (item): item is EgressState["spoof"]["fingerprintPresets"][number] =>
              item === "chrome" ||
              item === "firefox" ||
              item === "safari" ||
              item === "edge" ||
              item === "chrome-android" ||
              item === "safari-ios",
          )

          this.egressState.spoof.fingerprintPresets = valid
        }
      }

      return jsonResponse(this.egressState)
    }

    if (method === "POST" && pathname === "/api/experimental/egress/select") {
      const body = parseJsonObject(await request.text()) ?? {}
      const mode = asEgressProvider(readJsonString(body, "mode"))
      const proxyUrl = readJsonString(body, "url")?.trim()
      const bridges = readJsonBoolean(body, "bridges")

      if (bridges !== undefined) this.egressState.torBridges = bridges

      if ("country" in body) {
        this.egressState.country = readJsonString(body, "country") ?? null
      }

      if ("standby" in body) {
        this.egressState.standbyProvider = asEgressProvider(readJsonString(body, "standby"))
      }

      if (!mode || mode === "ipv6") {
        this.egressState.enabled = false
        this.egressState.active = null
        this.egressState.activeTier = null
        this.egressState.activeProvider = "ipv6"

        return jsonResponse(this.egressState)
      }

      if (mode === "custom") {
        if (proxyUrl) {
          if (!this.egressState.proxies.some((item) => item.url === proxyUrl)) {
            this.egressState.proxies.push({
              url: proxyUrl,
              label: proxyUrl,
              tier: "custom",
              provider: "custom",
              weight: 1,
              healthy: true,
            })
          }

          this.egressState.enabled = true
          this.egressState.active = proxyUrl
          this.egressState.activeTier = "custom"
          this.egressState.activeProvider = "custom"
        }

        return jsonResponse(this.egressState)
      }

      return apiError(
        400,
        "InvalidRequestError",
        "Встроенные туннели Tor/WARP/Psiphon недоступны в песочнице iOS; используйте Напрямую или Свой прокси.",
      )
    }

    if (method === "POST" && pathname === "/api/experimental/egress/proxy") {
      const body = parseJsonObject(await request.text()) ?? {}
      const proxyUrl = readJsonString(body, "url")?.trim()

      if (!proxyUrl) return apiError(400, "InvalidRequestError", "Missing proxy url")

      if (!this.egressState.proxies.some((item) => item.url === proxyUrl)) {
        this.egressState.proxies.push({
          url: proxyUrl,
          label: proxyUrl,
          tier: "custom",
          provider: "custom",
          weight: 1,
          healthy: true,
        })
      }

      return jsonResponse(this.egressState)
    }

    if (method === "DELETE" && pathname === "/api/experimental/egress/proxy") {
      const body = parseJsonObject(await request.text()) ?? {}
      const proxyUrl = readJsonString(body, "url")?.trim() ?? ""

      this.egressState.proxies = this.egressState.proxies.filter((item) => item.url !== proxyUrl)

      if (this.egressState.active === proxyUrl) {
        this.egressState.enabled = false
        this.egressState.active = null
        this.egressState.activeTier = null
        this.egressState.activeProvider = "ipv6"
      }

      return jsonResponse(this.egressState)
    }

    if (method === "POST" && pathname === "/api/experimental/egress/reset") {
      this.egressState.enabled = false
      this.egressState.active = null
      this.egressState.activeTier = null
      this.egressState.activeProvider = "ipv6"
      this.egressState.proxies = []

      return jsonResponse(this.egressState)
    }

    if (method === "POST" && pathname === "/api/experimental/egress/public-feed") {
      return jsonResponse(this.egressState)
    }

    if (method === "GET" && pathname === "/api/experimental/egress/ip") {
      const exit = await this.probeEgressExit(false)

      return jsonResponse(exit)
    }

    if (method === "POST" && pathname === "/api/experimental/egress/refresh") {
      const previousIp = this.lastEgressExit.ip
      const exit = await this.probeEgressExit(true)
      const changed = previousIp && exit.ip ? previousIp !== exit.ip : false

      return jsonResponse({
        changed,
        state: this.egressState,
        exit,
      })
    }

    if (
      (method === "GET" && pathname === "/api/experimental/egress/support") ||
      (method === "POST" && pathname === "/api/experimental/egress/enable-ipv6")
    ) {
      const support: EgressSupportCheck = {
        platform: "ios",
        supported: true,
        ipv6Enabled: true,
        ipv6Addresses: [],
        disabledAdapters: [],
        enableCommand: null,
        vpnDetected: false,
        vpnAdapters: [],
        exitIp: this.lastEgressExit.ip,
        exitIsp: null,
        exitAsn: null,
        exitIsHosting: false,
        exitIsProxy: false,
        reasons: [],
      }

      return jsonResponse(support)
    }

    if (method === "GET" && pathname === "/api/vcs") {
      return jsonResponse({ location: { directory }, data: { branch: {} } })
    }

    if (method === "GET" && pathname === "/api/vcs/base") {
      return jsonResponse({ location: { directory }, data: null })
    }

    if (method === "GET" && (pathname === "/api/vcs/status" || pathname === "/api/vcs/branch" || pathname === "/api/vcs/diff")) {
      return jsonResponse({ location: { directory }, data: [] })
    }

    if (method === "POST" && pathname === "/api/vcs/init") {
      return emptyResponse()
    }

    if (method === "GET" && pathname === "/api/worktree") {
      return jsonResponse([])
    }

    if (method === "GET" && pathname === "/api/form") {
      return jsonResponse({ location: { directory }, data: [] })
    }

    if (method === "GET" && pathname === "/api/permission/request") {
      const pending: PermissionRequest[] = []

      for (const waiter of this.pendingPermissions.values()) {
        const session = this.findSession(waiter.request.sessionID)

        if (!session || session.location.directory === directory) pending.push(waiter.request)
      }

      return jsonResponse({ location: { directory }, data: pending })
    }

    if (method === "GET" && pathname === "/api/permission/saved") {
      const projectID = url.searchParams.get("projectID") ?? this.findProjectForDirectory(directory)?.id

      const filtered = projectID
        ? this.currentState().savedPermissions.filter((item) => item.projectID === projectID)
        : this.currentState().savedPermissions

      return jsonResponse({ data: filtered })
    }

    const savedPermMatch = /^\/api\/permission\/saved\/([^/]+)$/.exec(pathname)

    if (method === "PATCH" && savedPermMatch) {
      const id = decodeURIComponent(savedPermMatch[1]!)
      const found = this.currentState().savedPermissions.find((item) => item.id === id)

      if (!found) return apiError(404, "PermissionSavedNotFoundError", `Saved permission not found: ${id}`)

      const body = parseJsonObject(await request.text()) ?? {}
      const action = readJsonString(body, "action")
      const resource = readJsonString(body, "resource")

      if (action) found.action = action

      if (resource) found.resource = resource

      found.time.updated = Date.now()
      this.schedulePersist()

      return jsonResponse({ data: found })
    }

    if (method === "DELETE" && savedPermMatch) {
      const id = decodeURIComponent(savedPermMatch[1]!)
      const list = this.currentState().savedPermissions
      const index = list.findIndex((item) => item.id === id)

      if (index !== -1) {
        list.splice(index, 1)
        this.schedulePersist()
      }

      return emptyResponse()
    }

    if (method === "GET" && pathname === "/api/session/active") {
      const data: Record<string, { readonly type: "running" }> = {}

      for (const id of this.activeRuns.keys()) {
        data[id] = { type: "running" }
      }

      return jsonResponse({ data })
    }

    if (method === "GET" && pathname === "/api/session") {
      const filterDir = url.searchParams.get("directory")
      const filterProject = url.searchParams.get("project")
      const archivedParam = url.searchParams.get("archived")
      const rootsOnly = url.searchParams.get("roots") === "true"
      const search = url.searchParams.get("search")?.toLowerCase()
      const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "100", 10)
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 100

      const list = this.currentState()
        .sessions.filter((session) => {
          if (filterDir && normalizePosixPath(session.location.directory) !== normalizePosixPath(filterDir)) return false

          if (filterProject && session.projectID !== filterProject) return false

          if (archivedParam === "true" && !session.time.archived) return false

          if (archivedParam === "false" && session.time.archived) return false

          if (rootsOnly && session.parentID) return false

          if (search && !(session.title ?? "").toLowerCase().includes(search)) return false

          return true
        })
        .sort((left, right) => right.time.updated - left.time.updated)
        .slice(0, limit)

      return jsonResponse({ data: list, cursor: {} })
    }

    if (method === "POST" && pathname === "/api/session") {
      const body = parseJsonObject(await request.text()) ?? {}
      const reqLoc = readJsonObject(body, "location")
      const dir = this.resolveDirectory((reqLoc ? readJsonString(reqLoc, "directory") : undefined) ?? directory)
      const project = this.ensureProjectForDirectory(dir)
      const reqModel = readJsonObject(body, "model")
      const modelProvider = reqModel ? readJsonString(reqModel, "providerID") : undefined
      const modelID = reqModel ? readJsonString(reqModel, "id") : undefined
      const modelVariant = reqModel ? readJsonString(reqModel, "variant") : undefined
      const now = Date.now()
      const id = readJsonString(body, "id") ?? newSessionId()
      const existing = this.findSession(id)

      if (existing) return jsonResponse({ data: existing })

      const session: SessionInfo = {
        id,
        projectID: project.id,
        parentID: readJsonString(body, "parentID"),
        agent: readJsonString(body, "agent") ?? "build",
        title: readJsonString(body, "title"),
        cost: 0,
        tokens: zeroTokens(),
        time: { created: now, updated: now },
        location: { directory: dir },
      }

      if (modelProvider && modelID) {
        const modelRef: NonNullable<SessionInfo["model"]> = { providerID: modelProvider, id: modelID }

        if (modelVariant) modelRef.variant = modelVariant

        session.model = modelRef
      }

      this.currentState().sessions.unshift(session)
      await this.flushState()
      this.emit(
        "session.created",
        {
          sessionID: session.id,
          projectID: session.projectID,
          location: session.location,
          slug: session.id,
          title: session.title,
          agent: session.agent,
          model: session.model,
          version: import.meta.env.VITE_OPENCODE_VERSION ?? "1.3.18",
        },
        session.location,
      )

      return jsonResponse({ data: session })
    }

    const sessionRouteMatch = /^\/api\/session\/([^/]+)(?:\/(.*))?$/.exec(pathname)

    if (sessionRouteMatch) {
      const sessionID = decodeURIComponent(sessionRouteMatch[1]!)
      const subroute = sessionRouteMatch[2] ?? ""

      return this.handleSessionRoute({ method, request, url, sessionID, subroute })
    }

    return jsonResponse({ error: `Unsupported route: ${method} ${pathname}` }, 404)
  }

  private async handleSessionRoute(input: {
    readonly method: string
    readonly request: Request
    readonly url: URL
    readonly sessionID: string
    readonly subroute: string
  }): Promise<Response> {
    const session = this.findSession(input.sessionID)

    if (!session) {
      return apiError(404, "SessionNotFoundError", `Session not found: ${input.sessionID}`)
    }

    if (input.method === "GET" && !input.subroute) {
      return jsonResponse({ data: session })
    }

    if (input.method === "DELETE" && !input.subroute) {
      this.activeRuns.get(session.id)?.controller.abort()
      const state = this.currentState()
      state.sessions = state.sessions.filter((item) => item.id !== session.id)
      delete state.messages[session.id]
      delete state.inbox[session.id]
      delete state.backups[session.id]
      delete state.environment[session.id]
      await this.flushState()
      this.emit("session.deleted", { sessionID: session.id }, session.location)

      return emptyResponse()
    }

    if (input.method === "PATCH" && !input.subroute) {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const title = readJsonString(body, "title")
      const archived = readJsonBoolean(body, "archived")
      const metadata = readJsonObject(body, "metadata")

      if (title !== undefined) {
        session.title = title
        this.emit("session.renamed", { sessionID: session.id, title }, session.location)
      }

      if (metadata !== undefined) {
        session.metadata = metadata
        this.emit("session.metadata.updated", { sessionID: session.id, metadata }, session.location)
      }

      if (archived === true && !session.time.archived) {
        session.time.archived = Date.now()
        this.emit("session.archived", { sessionID: session.id }, session.location)
      } else if (archived === false && session.time.archived) {
        session.time.archived = undefined
        this.emit("session.unarchived", { sessionID: session.id }, session.location)
      }

      session.time.updated = Date.now()
      this.schedulePersist()

      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "agent") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const agent = readJsonString(body, "agent") ?? "build"
      session.agent = agent
      session.time.updated = Date.now()
      const emitted = this.emit("session.agent.selected", { sessionID: session.id, agent }, session.location)
      this.getSessionMessages(session.id).push({
        id: emitted.id.replace(/^evt_/, "msg_"),
        type: "agent-switched",
        agent,
        time: { created: emitted.created },
      })
      this.schedulePersist()

      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "model") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const model = readJsonObject(body, "model")
      const providerID = model ? readJsonString(model, "providerID") : undefined
      const id = model ? readJsonString(model, "id") : undefined
      const variant = model ? readJsonString(model, "variant") : undefined

      if (providerID && id) {
        const previous = session.model
        const nextModel: NonNullable<SessionInfo["model"]> = { providerID, id }

        if (variant) nextModel.variant = variant

        session.model = nextModel
        session.time.updated = Date.now()

        const eventData: ModelSwitchEventData = { sessionID: session.id, model: session.model }

        if (previous) eventData.previous = previous

        const emitted = this.emit("session.model.selected", eventData, session.location)

        const switchedMsg: SessionMessageInfo = {
          id: emitted.id.replace(/^evt_/, "msg_"),
          type: "model-switched",
          model: session.model,
          time: { created: emitted.created },
        }

        if (previous) switchedMsg.previous = previous

        this.getSessionMessages(session.id).push(switchedMsg)
        this.schedulePersist()
      }

      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "view") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const idle = readJsonNumber(body, "idle")
      session.time.viewed = idle ?? Date.now()
      this.emit("session.viewed", { sessionID: session.id, idle: session.time.viewed }, session.location)
      this.schedulePersist()

      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "move") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const loc = readJsonObject(body, "location")
      const nextDir = this.resolveDirectory(loc ? readJsonString(loc, "directory") : undefined)
      const prev = { ...session.location }
      const nextProj = this.ensureProjectForDirectory(nextDir)
      session.location = { directory: nextProj.canonical }
      session.projectID = nextProj.id
      session.time.updated = Date.now()
      this.emit(
        "session.moved",
        { sessionID: session.id, location: session.location, previous: prev, projectID: nextProj.id },
        session.location,
      )
      this.schedulePersist()

      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "fork") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const beforeID = readJsonString(body, "before")
      const originalMessages = this.getSessionMessages(session.id)
      const cutIndex = beforeID ? originalMessages.findIndex((msg) => msg.id >= beforeID) : -1
      const copied = (cutIndex === -1 ? originalMessages : originalMessages.slice(0, cutIndex)).map((msg) => ({ ...msg }))
      const now = Date.now()

      const forked: SessionInfo = {
        ...session,
        id: newSessionId(),
        parentID: undefined,
        title: session.title ? `${session.title} (fork)` : undefined,
        revert: undefined,
        time: { created: now, updated: now },
      }

      if (beforeID) {
        forked.fork = { sessionID: session.id, boundary: { type: "before", messageID: beforeID } }
      }

      this.currentState().sessions.unshift(forked)
      this.currentState().messages[forked.id] = copied
      await this.flushState()
      this.emit(
        "session.created",
        {
          sessionID: forked.id,
          projectID: forked.projectID,
          location: forked.location,
          slug: forked.id,
          title: forked.title,
          agent: forked.agent,
          model: forked.model,
          version: import.meta.env.VITE_OPENCODE_VERSION ?? "1.3.18",
        },
        forked.location,
      )

      return jsonResponse({ data: forked })
    }

    if (input.method === "GET" && input.subroute === "message") {
      const limitRaw = Number.parseInt(input.url.searchParams.get("limit") ?? "200", 10)
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 200
      const messages = this.getSessionMessages(session.id)
      const slice = messages.length > limit ? messages.slice(messages.length - limit) : messages

      return jsonResponse({ data: slice, cursor: {} })
    }

    const singleMsgMatch = /^message\/([^/]+)$/.exec(input.subroute)

    if (input.method === "GET" && singleMsgMatch) {
      const messageID = decodeURIComponent(singleMsgMatch[1]!)
      const found = this.getSessionMessages(session.id).find((item) => item.id === messageID)

      if (!found) return apiError(404, "MessageNotFoundError", `Message not found: ${messageID}`)

      return jsonResponse({ data: found })
    }

    if (input.method === "GET" && input.subroute === "context") {
      const messages = this.getSessionMessages(session.id)
      const lastCompact = messages.findLastIndex((msg) => msg.type === "compaction" && msg.status === "completed")

      return jsonResponse({ data: lastCompact === -1 ? messages : messages.slice(lastCompact) })
    }

    if (input.method === "GET" && input.subroute === "diff") {
      const from = input.url.searchParams.get("from") ?? undefined
      const to = input.url.searchParams.get("to") ?? undefined

      return jsonResponse({ data: this.computeSessionDiffs(session, from, to) })
    }

    if (input.method === "GET" && input.subroute === "inbox") {
      return jsonResponse({ data: this.getSessionInbox(session.id) })
    }

    const inboxItemMatch = /^inbox\/([^/]+)$/.exec(input.subroute)

    if (input.method === "DELETE" && inboxItemMatch) {
      const inboxID = decodeURIComponent(inboxItemMatch[1]!)
      const list = this.getSessionInbox(session.id)
      const idx = list.findIndex((item) => item.id === inboxID)

      if (idx !== -1) {
        list.splice(idx, 1)
        this.emit("session.inbox.cancelled", { sessionID: session.id, inboxID }, session.location)
        this.schedulePersist()
      }

      return emptyResponse()
    }

    if (input.method === "PATCH" && inboxItemMatch) {
      const inboxID = decodeURIComponent(inboxItemMatch[1]!)
      const body = parseJsonObject(await input.request.text()) ?? {}
      const delivery = readJsonString(body, "delivery") === "queue" ? "queue" : "steer"
      const found = this.getSessionInbox(session.id).find((item) => item.id === inboxID)

      if (found) {
        found.delivery = delivery
        this.emit("session.inbox.delivery.changed", { sessionID: session.id, inboxID, delivery }, session.location)

        if (delivery === "steer") this.scheduleDrain(session.id)
      }

      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "prompt") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const id = readJsonString(body, "id") ?? newMessageId()
      const existingInbox = this.getSessionInbox(session.id).find((item) => item.id === id)

      if (existingInbox && existingInbox.type === "user") {
        return jsonResponse({ data: existingInbox })
      }

      const rawFiles = Array.isArray(body.files) ? body.files : []

      const parsedFiles: PromptFileAttachment[] = rawFiles.flatMap((entry) => {
        if (!isJsonObject(entry)) return []

        const data = readJsonString(entry, "data")
        const mime = readJsonString(entry, "mime")

        if (!data || !mime) return []

        const attachment: PromptFileAttachment = {
          data,
          mime,
          source: { type: "inline" },
        }

        const fileName = readJsonString(entry, "name")
        const fileDescription = readJsonString(entry, "description")

        if (fileName) attachment.name = fileName

        if (fileDescription) attachment.description = fileDescription

        return [attachment]
      })

      const delivery = readJsonString(body, "delivery") === "queue" ? "queue" : "steer"
      const resume = readJsonBoolean(body, "resume")

      const payload: SessionInboxUser["payload"] = {
        text: readJsonString(body, "text") ?? "",
      }

      const systemText = readJsonString(body, "system")
      const metaRecord = readJsonObject(body, "metadata")

      if (systemText) payload.system = systemText

      if (parsedFiles.length > 0) payload.files = parsedFiles

      if (metaRecord) payload.metadata = metaRecord

      const item: SessionInboxUser = {
        id,
        sessionID: session.id,
        time: { created: Date.now() },
        type: "user",
        payload,
        delivery,
      }

      this.getSessionInbox(session.id).push(item)
      this.emit(
        "session.inbox.enqueued",
        {
          sessionID: session.id,
          inboxID: item.id,
          item: { type: "user", payload: item.payload, delivery: item.delivery },
        },
        session.location,
      )
      this.schedulePersist()

      if (resume !== false && !session.revert) this.scheduleDrain(session.id)

      return jsonResponse({ data: item })
    }

    if (input.method === "POST" && input.subroute === "synthetic") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const id = readJsonString(body, "id") ?? newMessageId()
      const delivery = readJsonString(body, "delivery") === "queue" ? "queue" : "steer"
      const resume = readJsonBoolean(body, "resume")

      const payload: SessionInboxSynthetic["payload"] = {
        text: readJsonString(body, "text") ?? "",
      }

      const description = readJsonString(body, "description")
      const metaRecord = readJsonObject(body, "metadata")

      if (description) payload.description = description

      if (metaRecord) payload.metadata = metaRecord

      const item: SessionInboxSynthetic = {
        id,
        sessionID: session.id,
        time: { created: Date.now() },
        type: "synthetic",
        payload,
        delivery,
      }

      this.getSessionInbox(session.id).push(item)
      this.emit(
        "session.inbox.enqueued",
        {
          sessionID: session.id,
          inboxID: item.id,
          item: { type: "synthetic", payload: item.payload, delivery: item.delivery },
        },
        session.location,
      )

      if (resume !== false && !session.revert) this.scheduleDrain(session.id)

      return jsonResponse({ data: item })
    }

    if (input.method === "POST" && input.subroute === "compact") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const id = readJsonString(body, "id") ?? newMessageId()
      const delivery = readJsonString(body, "delivery") === "queue" ? "queue" : "steer"

      const item: SessionInboxCompaction = {
        id,
        sessionID: session.id,
        time: { created: Date.now() },
        type: "compaction",
        payload: {},
        delivery,
      }

      this.getSessionInbox(session.id).push(item)
      this.emit(
        "session.inbox.enqueued",
        {
          sessionID: session.id,
          inboxID: item.id,
          item: { type: "compaction", payload: {}, delivery },
        },
        session.location,
      )

      if (!session.revert) this.scheduleDrain(session.id)

      return jsonResponse({ data: item })
    }

    if (input.method === "POST" && input.subroute === "shell") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const command = readJsonString(body, "command") ?? ""
      await this.runShellCommand(session, command)

      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "command") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const name = readJsonString(body, "name") ?? ""
      const text = readJsonString(body, "text") ?? ""
      const promptText = text ? `/${name} ${text}` : `/${name}`

      const item: SessionInboxUser = {
        id: newMessageId(),
        sessionID: session.id,
        time: { created: Date.now() },
        type: "user",
        payload: { text: promptText },
        delivery: "steer",
      }

      this.getSessionInbox(session.id).push(item)
      this.emit(
        "session.inbox.enqueued",
        {
          sessionID: session.id,
          inboxID: item.id,
          item: { type: "user", payload: item.payload, delivery: "steer" },
        },
        session.location,
      )
      this.scheduleDrain(session.id)

      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "interrupt") {
      const active = this.activeRuns.get(session.id)

      if (!active) return jsonResponse({ interrupted: false })

      active.controller.abort()

      return jsonResponse({ interrupted: true })
    }

    if (input.method === "POST" && input.subroute === "background") {
      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "revert/stage") {
      if (this.activeRuns.has(session.id)) {
        return apiError(409, "SessionBusyError", "Cannot revert while session is active")
      }

      const body = parseJsonObject(await input.request.text()) ?? {}
      const messageID = readJsonString(body, "messageID") ?? ""
      const restoreFiles = readJsonBoolean(body, "files") !== false
      const sessionBackups = this.currentState().backups[session.id] ?? {}
      const diffs: FileDiffInfo[] = []

      const anchorsToUndo = Object.keys(sessionBackups)
        .filter((anchor) => anchor >= messageID)
        .sort()
        .reverse()

      for (const anchor of anchorsToUndo) {
        const items = sessionBackups[anchor] ?? []

        for (const backup of [...items].reverse()) {
          if (restoreFiles) {
            if (backup.existed) {
              await this.bridge.writeFile({ path: backup.path, content: backup.content }).catch(() => undefined)
            } else {
              await this.bridge.deletePath({ path: backup.path }).catch(() => undefined)
            }
          }

          const stats = buildFileDiffStats(backup.relativePath, backup.content, backup.after)
          diffs.push({
            file: stats.file,
            patch: stats.patch,
            additions: stats.additions,
            deletions: stats.deletions,
            status: stats.status,
          })
        }
      }

      const revert: SessionRevert = { messageID }

      if (diffs.length > 0) revert.files = diffs

      session.revert = revert
      session.time.updated = Date.now()
      this.emit("session.revert.staged", { sessionID: session.id, revert }, session.location)
      await this.flushState()

      return jsonResponse({ data: revert })
    }

    if (input.method === "DELETE" && input.subroute === "revert") {
      session.revert = undefined
      session.time.updated = Date.now()
      this.emit("session.revert.cleared", { sessionID: session.id }, session.location)
      await this.flushState()

      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "revert/commit") {
      const boundary = session.revert?.messageID

      if (boundary) {
        const messages = this.getSessionMessages(session.id)
        const cutIndex = messages.findIndex((item) => item.id >= boundary)

        if (cutIndex !== -1) messages.splice(cutIndex)

        const sessionBackups = this.currentState().backups[session.id]

        if (sessionBackups) {
          for (const key of Object.keys(sessionBackups)) {
            if (key >= boundary) delete sessionBackups[key]
          }
        }

        session.revert = undefined
        session.time.updated = Date.now()
        this.emit("session.revert.committed", { sessionID: session.id, to: boundary }, session.location)
        await this.flushState()
      }

      return emptyResponse()
    }

    if (input.method === "POST" && input.subroute === "generate") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const prompt = readJsonString(body, "prompt") ?? ""
      const modelRef = this.resolveDefaultModel(session)
      const spec = modelRef ? findMobileProviderSpec(modelRef.providerID) : undefined

      if (!modelRef || !spec) {
        return apiError(503, "ServiceUnavailableError", "No connected provider model available")
      }

      const conversation = this.buildLlmConversation(session)
      conversation.push({ role: "user", text: prompt })
      const controller = new AbortController()

      const res = await streamMobileLlmStep({
        spec,
        credentials: this.currentState().credentials,
        modelID: modelRef.id,
        sessionID: session.id,
        projectID: session.projectID,
        messages: conversation,
        tools: [],
        signal: controller.signal,
        callbacks: {
          onFirstToken: () => undefined,
          onTextStart: () => undefined,
          onTextDelta: () => undefined,
          onTextEnd: () => undefined,
          onReasoningStart: () => undefined,
          onReasoningDelta: () => undefined,
          onReasoningEnd: () => undefined,
          onToolInputStart: () => undefined,
          onToolInputDelta: () => undefined,
          onToolInputEnd: () => undefined,
        },
      })

      return jsonResponse({ data: { text: res.text, tokens: res.tokens, cost: 0 } })
    }

    if (input.method === "GET" && input.subroute === "form") {
      return jsonResponse({ data: [] })
    }

    if (input.method === "GET" && input.subroute === "permission") {
      const list = Array.from(this.pendingPermissions.values())
        .map((item) => item.request)
        .filter((item) => item.sessionID === session.id)

      return jsonResponse({ data: list })
    }

    const permissionReplyMatch = /^permission\/([^/]+)\/reply$/.exec(input.subroute)

    if (input.method === "POST" && permissionReplyMatch) {
      const requestID = decodeURIComponent(permissionReplyMatch[1]!)
      const body = parseJsonObject(await input.request.text()) ?? {}
      const decision = readJsonString(body, "decision") ?? "reject"
      const waiter = this.pendingPermissions.get(requestID)

      if (!waiter || waiter.request.sessionID !== session.id) {
        return apiError(404, "PermissionNotFoundError", `Permission not found: ${requestID}`)
      }

      if (decision === "always") {
        const now = Date.now()

        for (const resource of waiter.request.save ?? waiter.request.resources) {
          this.currentState().savedPermissions.push({
            id: `perms_${ascending()}`,
            projectID: session.projectID,
            action: waiter.request.action,
            resource,
            time: { created: now, updated: now },
          })
        }

        this.schedulePersist()
      }

      this.emit(
        "permission.replied",
        { sessionID: session.id, requestID, decision },
        session.location,
      )
      waiter.resolve(decision === "once" || decision === "always")

      return emptyResponse()
    }

    if (input.method === "PUT" && input.subroute === "environment") {
      const body = parseJsonObject(await input.request.text()) ?? {}
      const variables = readJsonObject(body, "variables") ?? {}
      const next: Record<string, string> = {}

      for (const [key, val] of Object.entries(variables)) {
        if (Predicate.isString(val)) next[key] = val
      }

      this.currentState().environment[session.id] = next
      this.schedulePersist()

      return emptyResponse()
    }

    return jsonResponse({ error: `Unsupported session route: ${input.method} /api/session/${session.id}/${input.subroute}` }, 404)
  }

  /** Syncs discovered/downloaded local models for Ollama/LM Studio into the active iOS provider catalog. */
  async syncLocalProvider(input: {
    readonly providerID: string
    readonly baseURL?: string
    readonly models?: readonly string[]
    readonly defaultModel?: string
  }) {
    await this.ensureReady()
    const state = this.currentState()
    const baseUrl = input.baseURL?.trim()

    if (baseUrl) {
      const clean = baseUrl.replace(/\/+$/, "").replace(/\/v1$/i, "")
      const withScheme = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`
      const normalized = `${withScheme}/v1`
      const cleanModels = (input.models ?? []).map((item) => item.trim()).filter(Boolean)

      const firstDefault =
        input.defaultModel && input.defaultModel.startsWith(`${input.providerID}/`)
          ? input.defaultModel.slice(input.providerID.length + 1)
          : cleanModels[0]

      const metadata: JsonObject = { baseUrl: normalized }

      if (cleanModels.length > 0) metadata.models = cleanModels.join("\n")

      if (firstDefault) metadata.modelId = firstDefault

      const credId = `cred_local_${input.providerID}`

      const nextEntry: CredentialEntry = {
        id: credId,
        integrationID: input.providerID,
        label: input.providerID === "lmstudio" ? "LM Studio" : "Ollama / Local Server",
        active: true,
        value: {
          type: "key",
          key: "local",
          metadata,
        },
      }

      const nextList = state.credentials.filter((entry) => entry.id !== credId)
      nextList.push(nextEntry)
      state.credentials = nextList
      this.emit("credential.updated", { integrationID: input.providerID, credentialID: credId })
    }

    if (input.defaultModel?.trim()) {
      state.configPatch.model = input.defaultModel.trim()
      this.emit("config.updated", {})
    }

    await this.flushState()
    this.emit("integration.updated", {})
    this.emit("provider.updated", {})
    this.emit("model.updated", {})

    return { path: `${this.currentPaths().root}/opencode.json` }
  }

  /** Scans workspace `.opencode/skills` and mobile root `skills` directories for installed SKILL.md entries. */
  private async listMobileSkills(directory: string): Promise<SkillInfo[]> {
    const roots = [
      `${normalizePosixPath(directory)}/.opencode/skills`,
      `${normalizePosixPath(this.currentPaths().root)}/skills`,
    ]
    const seen = new Set<string>()
    const found: SkillInfo[] = []

    for (const root of roots) {
      const listing = await this.bridge.listDir({ path: root }).catch(() => undefined)
      if (!listing) continue
      for (const entry of listing.entries) {
        if (entry.type !== "directory") continue
        const filePath = `${entry.path}/SKILL.md`
        const read = await this.bridge.readFile({ path: filePath, encoding: "utf8" }).catch(() => undefined)
        const content = read?.content
        if (!content) continue
        const id = entry.name.toLowerCase()
        if (seen.has(id)) continue
        seen.add(id)
        found.push({
          id: entry.name,
          name: entry.name,
          description: parseSkillDescription(content),
          autoinvoke: false,
          path: filePath,
          content,
        })
      }
    }

    return found
  }

  /** Helper used by platform voice transcription to reuse a connected OpenAI/Google key cleanly. */
  async readConnectedVoiceKey(providerID: string) {
    await this.ensureReady()
    const creds = this.currentState().credentials
    const active = creds.find((entry) => entry.integrationID === providerID && entry.active)
    const fallback = creds.find((entry) => entry.integrationID === providerID)
    const chosen = active ?? fallback

    if (!chosen || chosen.value.type !== "key") return undefined

    return {
      key: chosen.value.key,
      metadata: chosen.value.metadata,
    }
  }

  /** Probes current outbound IPv4/IPv6 exit address when online on iPhone, or returns cached direct exit immediately. */
  async probeEgressExit(force: boolean): Promise<EgressExit> {
    const via = this.egressState.active ?? "iPhone Direct"
    const tier = this.egressState.activeTier
    const now = Date.now()

    if (!force && now - this.lastEgressProbeAt < 15_000) {
      return { ...this.lastEgressExit, via, tier }
    }

    if (!getMobileNativeBridge()) {
      this.lastEgressExit = {
        ip: this.lastEgressExit.ip ?? "127.0.0.1",
        country: this.egressState.country,
        via,
        tier,
        quotaState: "ok",
        ms: 1,
      }
      this.lastEgressProbeAt = now

      return this.lastEgressExit
    }

    const startedAt = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2200)

    try {
      const res = await mobileNativeHttpFetch("https://api.ipify.org?format=json", {
        method: "GET",
        signal: controller.signal,
      })

      if (res.ok) {
        const parsed = parseJsonObject(await res.text())
        const ip = parsed ? readJsonString(parsed, "ip") : undefined

        if (ip) {
          this.lastEgressExit = {
            ip,
            country: this.egressState.country,
            via,
            tier,
            quotaState: "ok",
            ms: Math.max(1, Date.now() - startedAt),
          }
          this.lastEgressProbeAt = Date.now()

          return this.lastEgressExit
        }
      }
    } catch {
      // Offline / unreachable probe keeps cached local exit without blocking UI.
    } finally {
      clearTimeout(timer)
    }

    this.lastEgressExit = {
      ip: this.lastEgressExit.ip ?? "127.0.0.1",
      country: this.egressState.country,
      via,
      tier,
      quotaState: "ok",
      ms: Math.max(1, Date.now() - startedAt),
    }
    this.lastEgressProbeAt = Date.now()

    return this.lastEgressExit
  }

  /** Expose loaded provider catalog count for diagnostics. */
  knownProvidersCount() {
    return MOBILE_PROVIDERS.length
  }
}

let cachedRuntime: MobileAgentRuntime | undefined

function getRuntime(bridgeOverride?: MobileNativeBridge) {
  if (bridgeOverride) return new MobileAgentRuntime(bridgeOverride)

  if (!cachedRuntime) {
    const bridge = getMobileNativeBridge()

    if (!bridge) throw new Error("LarpCodeNative Capacitor plugin is unavailable")

    cachedRuntime = new MobileAgentRuntime(bridge)
  }

  return cachedRuntime
}

export function createMobileServerHandler(bridge?: MobileNativeBridge) {
  const runtime = getRuntime(bridge)

  return (request: Request) => runtime.handle(request)
}

export async function handleMobileServerRequest(input: string | URL | Request, init?: RequestInit) {
  const request = input instanceof Request ? input : new Request(String(input), init)
  const runtime = getRuntime()

  return runtime.handle(request)
}

export async function readMobileVoiceCredential(providerID: string) {
  const bridge = getMobileNativeBridge()

  if (!bridge) return undefined

  return getRuntime().readConnectedVoiceKey(providerID)
}

export async function syncMobileLocalProvider(input: {
  readonly providerID: string
  readonly baseURL?: string
  readonly models?: readonly string[]
  readonly defaultModel?: string
}) {
  return getRuntime().syncLocalProvider(input)
}
