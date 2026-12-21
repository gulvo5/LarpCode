import { produce, reconcile, unwrap } from "solid-js/store"
import { createEffect, createMemo, createSignal, untrack } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { Effect, Option, Predicate, Schema, SchemaGetter, SchemaIssue } from "effect"
import { createSimpleContext } from "@opencode/ui/context"
import { ASCII_BACKGROUND_PIECES } from "@opencode/ui/ascii-background"
import {
  ASCII_WORDMARK_PIECES,
  DEFAULT_ASCII_WORDMARK_PIECE,
  type AsciiWordmarkPieceId,
} from "@opencode/ui/ascii-wordmark"
import { timelinePresets, type TimelineCategory, type TimelineDetail } from "@opencode/session-ui/timeline/detail"
import { persisted } from "@/runtime/persistence/storage"
import { ensureCustomFontsLoaded } from "./custom-fonts"
import { Persistence } from "@/runtime/persistence/schema"
import {
  type DesktopBackupMemory,
  type DesktopBackupMemoryItem,
  type DesktopBackupProfile,
  usePlatform,
} from "@/runtime/platform/platform"
import { ScopedKey, type ServerScope } from "@/runtime/server/scope"
import { uuid } from "@opencode/util/uuid"
import {
  normalizeVoiceLanguagePreference,
  normalizeVoiceModelPreset,
  VOICE_LANGUAGE_CODES,
  VOICE_MODEL_PRESETS,
  type VoiceLanguagePreference,
  type VoiceModelPreset,
} from "@/composer/voice-language"
import {
  activePreset,
  activeRules,
  RULES_DEFAULT,
  RULES_MAX_CONTENT,
  RULES_MAX_NAME,
  RULES_MAX_PRESETS,
  rulesSystem,
  type RulesPreset,
} from "@/composer/rules"
import {
  DEFAULT_WEBHOOK_SETTINGS,
  type WebhookSettings,
} from "@/shell/notifications/webhooks"
import {
  BUILTIN_WORKFLOW_PROFILES,
  type WorkflowProfile,
} from "@/settings/workflow-profiles"
import {
  buildCrossSessionMemorySystem,
  DEFAULT_MEMORY_SETTINGS,
  extractMemoryCandidates,
  MEMORY_MAX_INJECT_CHARS,
  MEMORY_MAX_ITEM_CHARS,
  MEMORY_MAX_ITEMS,
  MEMORY_MIN_INJECT_CHARS,
  memoryMatchesProject,
  normalizeMemoryKey,
  normalizeProjectPath,
  type MemoryCandidate,
  type MemoryCategory,
  type MemoryItem,
  type MemoryScope,
  type MemorySource,
} from "@/settings/memory"

import {
  buildUserProfileSystem,
  DEFAULT_USER_PROFILE,
  PROFILE_BANNER_PRESETS,
  PROFILE_STATUSES,
  sanitizeBannerPreset,
  sanitizeGitHubToken,
  sanitizeNickname,
  sanitizeProfileBio,
  sanitizeProfileStack,
  sanitizeProfileStatus,
  sanitizeProfileStatusText,
  sanitizeSafeImageSource,
  sanitizeStackTag,
  verifyGitHubTokenWithPlatform,
  type GitHubProfileAccount,
  type ProfileBackupBundle,
  type ProfileBannerPreset,
  type ProfileStatus,
  type UserProfileSettings,
} from "@/settings/profile"

let activeRulesSystemText: string | undefined
export function getActiveRulesSystem(): string | undefined {
  return activeRulesSystemText
}

let activeProfileSystemText: string | undefined
export function getActiveProfileSystem(): string | undefined {
  return activeProfileSystemText
}

type MemorySystemResult = { readonly text: string | undefined; readonly usedIds: readonly string[] }

let activeMemoryBridge:
  | {
      system: (options: { projectKey?: string; projectDirectory?: string; query?: string }) => MemorySystemResult
      capture: (options: { text: string; projectDirectory?: string; modelName?: string; sessionId?: string }) => MemoryItem[]
      recordHits: (ids: readonly string[]) => void
    }
  | undefined

export function getActiveMemorySystem(options: {
  projectKey?: string
  projectDirectory?: string
  query?: string
}): MemorySystemResult {
  return activeMemoryBridge?.system(options) ?? { text: undefined, usedIds: [] }
}

export function captureActivePromptMemories(options: {
  text: string
  projectDirectory?: string
  modelName?: string
  sessionId?: string
}): MemoryItem[] {
  return activeMemoryBridge?.capture(options) ?? []
}

export function recordActiveMemoryHits(ids: readonly string[]): void {
  activeMemoryBridge?.recordHits(ids)
}

export type Settings = typeof settingsSchema.Type

export type WorkspaceDefaultDestination = Settings["workspaces"]["defaultDestination"]

export type WorkspaceLastUsed = Settings["workspaces"]["lastUsed"][string]

export type FollowUpBehavior = Settings["general"]["followUpBehavior"]

export type BackgroundActivity = Settings["general"]["backgroundActivity"]

export type TimelineWidth = Settings["general"]["timelineWidth"]

export type SidebarOrganize = Exclude<Settings["general"]["sidebarOrganize"], "projects">

export type TabLayout = Settings["appearance"]["tabLayout"]

export type ReduceMotion = Settings["appearance"]["reduceMotion"]

export type AsciiWordmarkSetting = AsciiWordmarkPieceId

export const BACKGROUND_KINDS = [
  ...ASCII_BACKGROUND_PIECES,
  "aurora",
  "mesh",
  "grain",
  "solid",
  "image",
] as const

export type AppearanceBackgroundKind = (typeof BACKGROUND_KINDS)[number]

export type AutoThemeMode = "off" | "schedule"

export type PromptSnippet = {
  id: string
  trigger: string
  title: string
  content: string
}

export type PromptSnippetInput = {
  id?: string
  trigger: string
  title: string
  content: string
}

export const DEFAULT_PROMPT_SNIPPETS: readonly PromptSnippet[] = [
  {
    id: "builtin-review",
    trigger: "review",
    title: "Code Review",
    content: "Review recent changes carefully for bugs, edge cases, performance regressions, and maintainability.",
  },
  {
    id: "builtin-tests",
    trigger: "tests",
    title: "Write Tests",
    content: "Write concise, deterministic unit tests covering happy paths, boundary conditions, and error handling.",
  },
  {
    id: "builtin-explain",
    trigger: "explain",
    title: "Explain Architecture",
    content: "Explain how this flow works step by step with exact symbol names, data flow, and constraints.",
  },
  {
    id: "builtin-fix",
    trigger: "fix",
    title: "Diagnose & Fix",
    content: "Identify the root cause of the issue first, fix it cleanly without band-aids, and verify the behavior.",
  },
]

export type AppearanceBackgroundSetting = {
  kind: AppearanceBackgroundKind
  color: string
  image: string
  dim: number
  blur: number
  panelOpacity: number
}

export type CustomThemeSetting = {
  surface?: string
  text?: string
  accent?: string
  secondary?: string
  border?: string
  radius?: number
}

export type CustomAsciiModel = {
  id: string
  name: string
  frames: readonly string[]
  fps: number
  color?: string
}

export type AsciiLayoutLayer = "inline" | "floating"

export type AsciiLayoutSetting = {
  x: number
  y: number
  scale: number
  opacity: number
  rotate: number
  layer: AsciiLayoutLayer
}

export const DEFAULT_ASCII_LAYOUT: AsciiLayoutSetting = {
  x: 0,
  y: 0,
  scale: 1,
  opacity: 1,
  rotate: 0,
  layer: "inline",
}

export const SCRATCHPAD_TAGS = ["note", "command", "bug", "reply"] as const
export type ScratchpadTag = (typeof SCRATCHPAD_TAGS)[number]

export type ScratchpadPin = {
  id: string
  title: string
  content: string
  tag: ScratchpadTag
  createdAt: number
}

export type ProjectScratchpad = {
  notes: string
  pins: readonly ScratchpadPin[]
}

export const DEFAULT_APPEARANCE_BACKGROUND: AppearanceBackgroundSetting = {
  kind: "none",
  color: "#0b0d13",
  image: "",
  dim: 0.18,
  blur: 0,
  panelOpacity: 0.78,
}

function clampRange(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, value))
}

function clampUnit(value: number | undefined, fallback: number): number {
  return clampRange(value, 0, 1, fallback)
}

export type NotificationSettings = Settings["notifications"]

export type SoundSettings = Settings["sounds"]

// Names a project for per-project settings: project IDs are only unique within one server.
export function projectSettingsKey(scope: ServerScope, projectID: string | undefined) {
  return projectID ? ScopedKey.from(scope, projectID) : undefined
}

export const monoDefault = "IBM Plex Mono"

export const sansDefault = "Inter"

export const terminalDefault = "JetBrainsMono Nerd Font Mono"

const monoFallback =
  '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'

const sansFallback = '"Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'

const terminalFallback =
  '"JetBrainsMono Nerd Font Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'

const monoBase = monoFallback

const sansBase = sansFallback

const terminalBase = terminalFallback

function input(font: string | undefined) {
  return font ?? ""
}

function family(font: string) {
  if (/^[\w-]+$/.test(font)) return font

  return `"${font.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`
}

function stack(font: string | undefined, base: string) {
  const value = font?.trim() ?? ""

  if (!value) return base

  return `${family(value)}, ${base}`
}

export function monoInput(font: string | undefined) {
  return input(font)
}

export function sansInput(font: string | undefined) {
  return input(font)
}

export function monoFontFamily(font: string | undefined) {
  return stack(font, monoBase)
}

export function sansFontFamily(font: string | undefined) {
  return stack(font, sansBase)
}

export function terminalInput(font: string | undefined) {
  return input(font)
}

export function terminalFontFamily(font: string | undefined) {
  return stack(font, terminalBase)
}

const placementSchema = Schema.Literals(["separate", "grouped", "hidden"])

const detailsSchema = Schema.Literals(["collapsed", "expanded"])

const activitySchema = Persistence.struct({ placement: placementSchema, details: detailsSchema })

const placementOnlySchema = Persistence.struct({ placement: placementSchema })

const generalSchema = Persistence.struct({
  // Retired preferences without readers; kept so stored values still decode and round-trip.
  autoSave: Persistence.optional(Schema.Boolean),
  showFileTree: Persistence.optional(Schema.Boolean),
  showTurnNavigator: Persistence.optional(Schema.Boolean),
  // Owned by the updater plugin, which copies it out once; kept so settings rewrites cannot drop it first.
  releaseNotes: Persistence.optional(Schema.Boolean),
  showNavigation: Persistence.optional(Schema.Boolean),
  showSearch: Persistence.optional(Schema.Boolean),
  showTerminal: Persistence.optional(Schema.Boolean),
  timelineDetail: Persistence.struct({
    shell: activitySchema,
    edit: activitySchema,
    thinking: activitySchema,
    subagents: placementOnlySchema,
    notices: placementOnlySchema,
    tools: placementOnlySchema,
    commentary: placementOnlySchema,
  }),
  showCustomAgents: Schema.Boolean,
  showTurnDiffs: Schema.Boolean,
  backgroundActivity: Schema.Literals(["off", "left", "center", "right"]),
  timelineWidth: Schema.Literals(["focused", "comfortable", "wide"]),
  foldUserMessages: Schema.Boolean,
  wrapCodeBlocks: Schema.Boolean,
  // The redesigned keyboard-first question dock, off until it ships.
  newQuestionUI: Schema.Boolean,
  // The redesigned session timeline, off until it ships.
  newTimeline: Persistence.optional(Schema.Boolean),
  // Browser-style session tab grouping across vertical and horizontal tabs.
  tabGroups: Persistence.optional(Schema.Boolean),
  // One side panel open state for every session tab, instead of one per tab.
  sharedSidePanel: Persistence.optional(Schema.Boolean),
  // "projects" is retired; `resolveSidebarOrganize` moves it to its replacement.
  sidebarOrganize: Schema.Literals(["projects", "list", "customize", "recent", "consolidated"]),
  mobileTitlebarPosition: Schema.Literals(["top", "bottom"]),
  // Owned by the review plugin, which copies it out once; kept so settings rewrites cannot drop it first.
  mobileDiffWrap: Persistence.optional(Schema.Boolean),
  followUpBehavior: Schema.Literals(["queue", "steer"]),
  voiceLanguage: Persistence.optional(Schema.Literals(VOICE_LANGUAGE_CODES)),
  voiceModel: Persistence.optional(Schema.Literals(VOICE_MODEL_PRESETS)),
})

const appearanceBackgroundSchema = Persistence.struct({
  kind: Schema.Literals(BACKGROUND_KINDS),
  color: Persistence.optional(Schema.String),
  image: Persistence.optional(Schema.String),
  dim: Persistence.optional(Schema.Number),
  blur: Persistence.optional(Schema.Number),
  panelOpacity: Persistence.optional(Schema.Number),
})

const customThemeSchema = Persistence.struct({
  surface: Persistence.optional(Schema.String),
  text: Persistence.optional(Schema.String),
  accent: Persistence.optional(Schema.String),
  secondary: Persistence.optional(Schema.String),
  border: Persistence.optional(Schema.String),
  radius: Persistence.optional(Schema.Number),
}).pipe(
  Schema.decode({
    decode: SchemaGetter.transformEffect((value) =>
      Object.values(value).some((entry) => entry !== undefined)
        ? Effect.succeed(value)
        : Effect.fail(new SchemaIssue.InvalidValue({ message: "Empty custom theme" })),
    ),
    encode: SchemaGetter.passthrough(),
  }),
)

const customAsciiModelSchema = Persistence.struct({
  id: Schema.String,
  name: Schema.String,
  frames: Schema.Array(Schema.String),
  fps: Schema.Number,
  color: Persistence.optional(Schema.String),
})

const asciiLayoutSchema = Persistence.struct({
  x: Persistence.optional(Schema.Number),
  y: Persistence.optional(Schema.Number),
  scale: Persistence.optional(Schema.Number),
  opacity: Persistence.optional(Schema.Number),
  rotate: Persistence.optional(Schema.Number),
  layer: Persistence.optional(Schema.Literals(["inline", "floating"])),
})

export function sanitizeSendButtonImage(value: string | undefined): string | undefined {
  return sanitizeSafeImageSource(value)
}

function sanitizeThemeHex(value: string | undefined): string | undefined {
  if (!value) return undefined

  const trimmed = value.trim().toLowerCase()

  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed

  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`
  }

  return undefined
}

const liquidGlassSchema = Persistence.struct({
  enabled: Persistence.optional(Schema.Boolean),
  preset: Persistence.optional(Schema.String),
  blur: Schema.Number,
  refraction: Persistence.optional(Schema.Number),
  refractionHeight: Persistence.optional(Schema.Number),
  depthEffect: Persistence.optional(Schema.Boolean),
  vibrancy: Schema.Number,
  highlight: Schema.Number,
  dispersion: Schema.Number,
  tintOpacity: Schema.Number,
})

export type LiquidGlassSetting = {
  enabled: boolean
  blur: number
  refraction: number
  refractionHeight?: number
  depthEffect?: boolean
  vibrancy: number
  highlight: number
  dispersion: number
  tintOpacity: number
}

export const DEFAULT_LIQUID_GLASS: LiquidGlassSetting = {
  enabled: false,
  blur: 2,
  refraction: 34,
  refractionHeight: 20,
  depthEffect: true,
  vibrancy: 1.65,
  highlight: 0.62,
  dispersion: 0.55,
  tintOpacity: 0.14,
}

const chatBubbleStyleSchema = Schema.Literals(["default", "bubbles", "cards", "minimal"])
export type ChatBubbleStyle = typeof chatBubbleStyleSchema.Type

const chatStyleSchema = Persistence.struct({
  bubbleStyle: chatBubbleStyleSchema,
  userAvatar: Persistence.optional(Schema.String),
  assistantAvatar: Persistence.optional(Schema.String),
  userBubbleColor: Persistence.optional(Schema.String),
  assistantBubbleColor: Persistence.optional(Schema.String),
})

export type ChatStyleSetting = typeof chatStyleSchema.Type

export const DEFAULT_CHAT_STYLE: ChatStyleSetting = {
  bubbleStyle: "default",
}

const appearanceSchema = Persistence.struct({
  fontSize: Schema.Number,
  mono: Schema.String,
  sans: Schema.String,
  terminal: Schema.String,
  // "inbox" is experimental: the vertical layout with a server-wide session inbox in place of tabs.
  tabLayout: Schema.Literals(["horizontal", "vertical", "inbox"]),
  // Prototype (local/dev desktop builds): tabs at `tabLayout`'s position, or one list of every session.
  navigation: Persistence.optional(Schema.Literals(["tabs", "list"])),
  sidebarOpen: Persistence.optional(Schema.Boolean),
  reduceMotion: Schema.Literals(["system", "on", "off"]),
  asciiWordmark: Persistence.optional(Schema.Literals(ASCII_WORDMARK_PIECES)),
  customAsciiModels: Persistence.optional(Schema.Array(customAsciiModelSchema)),
  activeCustomAsciiId: Persistence.optional(Schema.String),
  asciiLayout: Persistence.optional(asciiLayoutSchema),
  background: Persistence.optional(appearanceBackgroundSchema),
  customTheme: Persistence.optional(customThemeSchema),
  zenMode: Persistence.optional(Schema.Boolean),
  autoTheme: Persistence.optional(Schema.Literals(["off", "schedule"])),
  autoThemeLightHour: Persistence.optional(Schema.Number),
  autoThemeDarkHour: Persistence.optional(Schema.Number),
  statusAccent: Persistence.optional(Schema.Boolean),
  sessionHud: Persistence.optional(Schema.Boolean),
  dynamicNotch: Persistence.optional(Schema.Boolean),
  sendButtonImage: Persistence.optional(Schema.String),
  liquidGlass: Persistence.optional(liquidGlassSchema),
  chatStyle: Persistence.optional(chatStyleSchema),
})

export const permissionModes = ["supervised", "edits", "auto", "full"] as const
export type PermissionMode = (typeof permissionModes)[number]

const permissionsSchema = Persistence.struct({
  // The default for every project.
  autoApprove: Schema.Boolean,
  mode: Persistence.optional(Schema.Literals(["supervised", "edits", "auto", "full"])),
  // Projects that override the default, keyed by server scope and project ID. Absent projects use the default.
  autoApproveProjects: Persistence.record(
    Schema.Boolean.pipe(Schema.catchDecoding(() => Effect.succeed(Option.none()))),
  ),
})

const workspacesSchema = Persistence.struct({
  defaultDestination: Schema.Literals(["last-used", "local", "new"]),
  lastUsed: Persistence.record(
    Schema.Literals(["local", "workspace"]).pipe(Schema.catchDecoding(() => Effect.succeed(Option.none()))),
  ),
})

const notificationsSchema = Persistence.struct({
  agent: Schema.Boolean,
  permissions: Schema.Boolean,
  questions: Schema.Boolean,
  errors: Schema.Boolean,
})

const soundsSchema = Persistence.struct({
  agentEnabled: Schema.Boolean,
  agent: Schema.String,
  permissionsEnabled: Schema.Boolean,
  permissions: Schema.String,
  questionsEnabled: Schema.Boolean,
  questions: Schema.String,
  errorsEnabled: Schema.Boolean,
  errors: Schema.String,
  interfaceEnabled: Schema.optional(Schema.Boolean),
})

const promptSnippetSchema = Persistence.struct({
  id: Schema.String,
  trigger: Schema.String,
  title: Schema.String,
  content: Schema.String,
})

const rulesPresetSchema = Persistence.struct({
  id: Schema.String,
  name: Schema.String,
  content: Schema.String,
})

const rulesSchema = Persistence.struct({
  enabled: Persistence.optional(Schema.Boolean),
  content: Persistence.optional(Schema.String),
  presets: Persistence.array(rulesPresetSchema),
})

const webhooksSchema = Persistence.struct({
  enabled: Persistence.optional(Schema.Boolean),
  discordUrl: Persistence.optional(Schema.String),
  telegramBotToken: Persistence.optional(Schema.String),
  telegramChatId: Persistence.optional(Schema.String),
  minDurationSec: Persistence.optional(Schema.Number),
  notifyCompleted: Persistence.optional(Schema.Boolean),
  notifyError: Persistence.optional(Schema.Boolean),
  notifyAttention: Persistence.optional(Schema.Boolean),
  onlyWhenUnfocused: Persistence.optional(Schema.Boolean),
})

const scratchpadPinSchema = Persistence.struct({
  id: Schema.String,
  title: Schema.String,
  content: Schema.String,
  tag: Schema.Literals(["note", "command", "bug", "reply"]),
  createdAt: Schema.Number,
})

const projectScratchpadSchema = Persistence.struct({
  notes: Schema.String,
  pins: Schema.Array(scratchpadPinSchema),
})

const workflowProfileSchema = Persistence.struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  agent: Persistence.optional(Schema.String),
  providerID: Persistence.optional(Schema.String),
  modelID: Persistence.optional(Schema.String),
  variantPreference: Persistence.optional(Schema.String),
  permissionMode: Persistence.optional(Schema.Literals(["supervised", "edits", "auto", "full"])),
  rulesEnabled: Persistence.optional(Schema.Boolean),
  rulesContent: Persistence.optional(Schema.String),
})

const workflowProfilesSchema = Persistence.struct({
  activeId: Persistence.optional(Schema.String),
  custom: Schema.Array(workflowProfileSchema),
})

const memoryItemSchema = Persistence.struct({
  id: Schema.String,
  content: Schema.String,
  category: Schema.Literals(["preference", "fact", "rule", "decision"]),
  scope: Schema.Literals(["global", "project"]),
  projectKey: Persistence.optional(Schema.String),
  projectDirectory: Persistence.optional(Schema.String),
  projectName: Persistence.optional(Schema.String),
  enabled: Schema.Boolean,
  pinned: Persistence.optional(Schema.Boolean),
  source: Schema.Literals(["auto", "manual", "assistant", "digest"]),
  sourceModel: Persistence.optional(Schema.String),
  sourceSessionId: Persistence.optional(Schema.String),
  hits: Schema.Number,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
})

const githubAccountSchema = Persistence.struct({
  login: Schema.String,
  name: Persistence.optional(Schema.String),
  avatarUrl: Schema.String,
  htmlUrl: Schema.String,
  bio: Persistence.optional(Schema.String),
  scopes: Persistence.array(Schema.String),
  verifiedAt: Persistence.optional(Schema.Number),
})

const userProfileSchema = Persistence.struct({
  nickname: Persistence.optional(Schema.String),
  avatar: Persistence.optional(Schema.String),
  banner: Persistence.optional(Schema.Literals(PROFILE_BANNER_PRESETS)),
  bannerImage: Persistence.optional(Schema.String),
  status: Persistence.optional(Schema.Literals(PROFILE_STATUSES)),
  statusText: Persistence.optional(Schema.String),
  bio: Persistence.optional(Schema.String),
  stack: Persistence.optional(Persistence.array(Schema.String)),
  includeInPrompt: Persistence.optional(Schema.Boolean),
  prompted: Persistence.optional(Schema.Boolean),
  presentationSeen: Persistence.optional(Schema.Boolean),
  githubToken: Persistence.optional(Schema.String),
  githubAccount: Persistence.optional(githubAccountSchema),
})

const memorySettingsSchema = Persistence.struct({
  enabled: Schema.Boolean,
  autoCapture: Schema.Boolean,
  maxInjectedChars: Schema.Number,
  prompted: Persistence.optional(Schema.Boolean),
  items: Persistence.array(memoryItemSchema),
})

export const settingsSchema = Persistence.struct({
  general: generalSchema,
  // Owned by the details plugin, which copies it out once; kept so settings rewrites cannot drop it first.
  sessionSummary: Schema.optional(
    Persistence.struct({ projectExpanded: Schema.Boolean, serverExpanded: Schema.Boolean }),
  ),
  appearance: appearanceSchema,
  keybinds: Persistence.record(Schema.String.pipe(Schema.catchDecoding(() => Effect.succeed(Option.none())))),
  permissions: permissionsSchema,
  workspaces: workspacesSchema,
  notifications: notificationsSchema,
  sounds: soundsSchema,
  rules: Persistence.optional(rulesSchema),
  snippets: Persistence.optional(Schema.Array(promptSnippetSchema)),
  webhooks: Persistence.optional(webhooksSchema),
  scratchpad: Persistence.optional(Persistence.record(projectScratchpadSchema)),
  workflowProfiles: Persistence.optional(workflowProfilesSchema),
  // Keep `memory` and `profile` as direct structs so `Persistence` recovers each field independently.
  memory: memorySettingsSchema,
  profile: userProfileSchema,
})

function storedTimelineCategory(category: TimelineCategory) {
  return Persistence.optional(
    Schema.Union([
      Persistence.legacy({
        placement: Persistence.optional(placementSchema),
        details: Persistence.optional(detailsSchema),
      }),
      Schema.Literals(["expanded", "collapsed", "hidden", "visible"]),
    ]).pipe(
      Schema.decode({
        decode: SchemaGetter.transform((value) => {
          if (!Predicate.isString(value)) return value

          return {
            placement:
              value === "hidden"
                ? "hidden"
                : category === "subagents"
                  ? "separate"
                  : category === "tools"
                    ? "grouped"
                    : value === "expanded"
                      ? "separate"
                      : value === "collapsed"
                        ? "grouped"
                        : undefined,
            details: value === "expanded" ? "expanded" : "collapsed",
          }
        }),
        encode: SchemaGetter.passthrough(),
      }),
    ),
  )
}

function legacyTimelineActivity(value: boolean | "hidden" | "compact" | "full" | null | undefined) {
  if (value === undefined || value === null) return
  const expanded = value === true || value === "full"

  return {
    placement: value === "hidden" ? "hidden" : expanded ? "separate" : "grouped",
    details: expanded ? "expanded" : "collapsed",
  } as const
}

export const settingsPersistence = Persistence.migrate(
  settingsSchema,
  Persistence.legacy({
    general: Persistence.optional(
      Persistence.legacy({
        // Keep invalid explicit values distinct from absent values so legacy preferences cannot replace them.
        timelineDetail: Schema.optional(
          Schema.NullOr(
            Persistence.legacy({
              shell: storedTimelineCategory("shell"),
              edit: storedTimelineCategory("edit"),
              thinking: storedTimelineCategory("thinking"),
              subagents: storedTimelineCategory("subagents"),
              notices: storedTimelineCategory("notices"),
              tools: storedTimelineCategory("tools"),
            }),
          ),
        ).pipe(Schema.catchDecoding(() => Effect.succeed(Option.some(null)))),
        reasoningMode: Schema.optional(Schema.NullOr(Schema.Literals(["hidden", "compact", "full"]))).pipe(
          Schema.catchDecoding(() => Effect.succeed(Option.some(null))),
        ),
        showReasoningSummaries: Persistence.optional(Schema.Boolean),
        shellToolPartsExpanded: Persistence.optional(Schema.Boolean),
        editToolPartsExpanded: Persistence.optional(Schema.Boolean),
      }),
    ),
  }).pipe(
    Schema.decode({
      decode: SchemaGetter.transform((value) => {
        const general = value.general

        if (!general || general.timelineDetail !== undefined) return value

        return {
          ...value,
          general: {
            ...general,
            timelineDetail: {
              shell: legacyTimelineActivity(general.shellToolPartsExpanded),
              edit: legacyTimelineActivity(general.editToolPartsExpanded),
              thinking: legacyTimelineActivity(
                general.reasoningMode === undefined ? general.showReasoningSummaries : general.reasoningMode,
              ),
            },
          },
        }
      }),
      encode: SchemaGetter.transform((value) => value),
    }),
  ),
)

export const defaultSettings: Settings = {
  general: {
    timelineDetail: { ...timelinePresets[2].value },
    showCustomAgents: true,
    showTurnDiffs: false,
    backgroundActivity: "left",
    timelineWidth: "comfortable",
    foldUserMessages: false,
    wrapCodeBlocks: false,
    newQuestionUI: false,
    sidebarOrganize: "list",
    mobileTitlebarPosition: "top",
    followUpBehavior: "steer",
  },
  appearance: { fontSize: 14, mono: "", sans: "", terminal: "", tabLayout: "horizontal", reduceMotion: "system" },
  keybinds: {},
  permissions: { autoApprove: false, autoApproveProjects: {} },
  workspaces: { defaultDestination: "last-used", lastUsed: {} },
  notifications: { agent: false, permissions: true, questions: true, errors: false },
  sounds: {
    agentEnabled: true,
    agent: "staplebops-01",
    permissionsEnabled: true,
    permissions: "staplebops-02",
    questionsEnabled: true,
    questions: "staplebops-05",
    errorsEnabled: true,
    errors: "nope-03",
    interfaceEnabled: true,
  },
  rules: { presets: [] },
  memory: { ...DEFAULT_MEMORY_SETTINGS, items: [] },
  profile: { ...DEFAULT_USER_PROFILE, stack: [] },
}

function withFallback<T>(read: () => T | undefined, fallback: T) {
  return createMemo(() => read() ?? fallback)
}

/** Only local/dev desktop builds offer the Recent side-tab organization. */
export function recentSessionsAvailable(platform: "web" | "desktop", channel: ImportMetaEnv["VITE_OPENCODE_CHANNEL"]) {
  return platform === "desktop" && (channel === "local" || channel === "dev")
}

/** Projects moved to Consolidated where this build offers it (local/dev desktop), and to Customize elsewhere. */
export function resolveSidebarOrganize(
  value: Settings["general"]["sidebarOrganize"] | undefined,
  options: readonly SidebarOrganize[],
): SidebarOrganize {
  if (value === "projects") return options.includes("consolidated") ? "consolidated" : "customize"

  return value && options.includes(value) ? value : "list"
}

export const {
  context: SettingsContext,
  use: useSettings,
  provider: SettingsProvider,
} = createSimpleContext({
  name: "Settings",
  gate: false,
  init: () => {
    const [store, setStore, , ready] = persisted({ key: "settings.v3" }, settingsPersistence, defaultSettings)

    const platform = usePlatform()
    const [backupSettled, setBackupSettled] = createSignal(!platform.readDesktopBackup)
    const prototypes = recentSessionsAvailable(platform.platform, import.meta.env.VITE_OPENCODE_CHANNEL)

    const sidebarOrganizeOptions: SidebarOrganize[] = prototypes
      ? ["list", "customize", "recent", "consolidated"]
      : ["list", "customize"]

    const sidebarOrganize = createMemo(() =>
      resolveSidebarOrganize(store.general?.sidebarOrganize, sidebarOrganizeOptions),
    )

    const showCustomAgents = withFallback(
      () => store.general?.showCustomAgents,
      defaultSettings.general.showCustomAgents,
    )

    createEffect(() => {
      if (typeof document === "undefined") return
      const root = document.documentElement
      const mono = monoFontFamily(store.appearance?.mono)
      const sans = sansFontFamily(store.appearance?.sans)
      const terminal = terminalFontFamily(store.appearance?.terminal)
      root.style.setProperty("--font-family-mono", mono)
      root.style.setProperty("--font-family-sans", sans)
      void ensureCustomFontsLoaded()
        .then(() => {
          void document.fonts?.load(`440 13px ${mono}`).catch(() => undefined)
          void document.fonts?.load(`440 14px ${sans}`).catch(() => undefined)
          void document.fonts?.load(`400 13px ${terminal}`).catch(() => undefined)
        })
        .catch(() => undefined)
    })

    const reduceMotion = withFallback(() => store.appearance?.reduceMotion, defaultSettings.appearance.reduceMotion)
    const systemReducedMotion = createMediaQuery("(prefers-reduced-motion: reduce)")

    // Motion styles key off this attribute instead of the media query so the setting can override the system.
    createEffect(() => {
      if (typeof document === "undefined") return
      const reduce = reduceMotion() === "system" ? systemReducedMotion() : reduceMotion() === "on"
      document.documentElement.dataset.motion = reduce ? "reduce" : "full"
    })

    const timelineWidth = withFallback(() => store.general?.timelineWidth, defaultSettings.general.timelineWidth)

    // The session column's width token keys off this attribute, so every surface sharing it follows the setting.
    createEffect(() => {
      if (typeof document === "undefined") return
      document.documentElement.dataset.timelineWidth = timelineWidth()
    })

    const autoApproveDefault = withFallback(
      () => store.permissions?.autoApprove,
      defaultSettings.permissions.autoApprove,
    )
    const permissionMode = withFallback(() => store.permissions?.mode, "auto" as PermissionMode)
    const rulesEnabled = withFallback(() => store.rules?.enabled, false)
    createEffect(() => {
      activeRulesSystemText = rulesEnabled() ? rulesSystem(activeRules(store.rules?.content)) : undefined
    })

    const memoryEnabled = withFallback(() => store.memory?.enabled, DEFAULT_MEMORY_SETTINGS.enabled)
    const memoryAutoCapture = withFallback(() => store.memory?.autoCapture, DEFAULT_MEMORY_SETTINGS.autoCapture)
    const memoryPrompted = withFallback(() => store.memory?.prompted, false)

    const profileNickname = createMemo(() => sanitizeNickname(store.profile?.nickname))
    const profileAvatar = createMemo(() => sanitizeSafeImageSource(store.profile?.avatar))
    const profileBanner = createMemo(() => sanitizeBannerPreset(store.profile?.banner))
    const profileBannerImage = createMemo(() => sanitizeSafeImageSource(store.profile?.bannerImage))
    const profileStatus = createMemo(() => sanitizeProfileStatus(store.profile?.status))
    const profileStatusText = createMemo(() => sanitizeProfileStatusText(store.profile?.statusText))
    const profileBio = createMemo(() => sanitizeProfileBio(store.profile?.bio))
    const profileStack = createMemo(() => sanitizeProfileStack(store.profile?.stack))
    const profileIncludeInPrompt = withFallback(
      () => store.profile?.includeInPrompt,
      DEFAULT_USER_PROFILE.includeInPrompt,
    )
    const profilePrompted = withFallback(() => store.profile?.prompted, DEFAULT_USER_PROFILE.prompted)
    const profilePresentationSeen = withFallback(() => store.profile?.presentationSeen, false)
    const profileGitHubToken = createMemo(() => sanitizeGitHubToken(store.profile?.githubToken))
    const profileGitHubAccount = createMemo(() => store.profile?.githubAccount)
    const profileGitHubConnected = createMemo(() => Boolean(profileGitHubToken() && profileGitHubAccount()?.login))
    const profileEffectiveAvatar = createMemo(
      () => profileAvatar() ?? sanitizeSafeImageSource(profileGitHubAccount()?.avatarUrl),
    )

    const currentProfileState = (): UserProfileSettings => ({
      nickname: profileNickname(),
      avatar: profileAvatar(),
      banner: profileBanner(),
      bannerImage: profileBannerImage(),
      status: profileStatus(),
      statusText: profileStatusText(),
      bio: profileBio(),
      stack: profileStack(),
      includeInPrompt: profileIncludeInPrompt(),
      prompted: profilePrompted(),
      presentationSeen: store.profile?.presentationSeen,
      githubToken: profileGitHubToken(),
      githubAccount: profileGitHubAccount(),
    })

    const writeProfilePatch = (patch: {
      nickname?: string | undefined
      avatar?: string | undefined
      banner?: ProfileBannerPreset
      bannerImage?: string | undefined
      status?: ProfileStatus
      statusText?: string | undefined
      bio?: string | undefined
      stack?: readonly string[] | undefined
      includeInPrompt?: boolean
      prompted?: boolean
      presentationSeen?: boolean
      githubToken?: string | undefined
      githubAccount?: GitHubProfileAccount | undefined
    }) => {
      const current = currentProfileState()
      const nickname = "nickname" in patch ? sanitizeNickname(patch.nickname) : current.nickname
      const avatar = "avatar" in patch ? sanitizeSafeImageSource(patch.avatar) : current.avatar
      const banner = "banner" in patch ? sanitizeBannerPreset(patch.banner) : current.banner
      const bannerImage = "bannerImage" in patch ? sanitizeSafeImageSource(patch.bannerImage) : current.bannerImage
      const status = "status" in patch ? sanitizeProfileStatus(patch.status) : current.status
      const statusText = "statusText" in patch ? sanitizeProfileStatusText(patch.statusText) : current.statusText
      const bio = "bio" in patch ? sanitizeProfileBio(patch.bio) : current.bio
      const stack = "stack" in patch ? sanitizeProfileStack(patch.stack) : sanitizeProfileStack(current.stack)
      const includeInPrompt = patch.includeInPrompt ?? current.includeInPrompt
      const prompted = patch.prompted ?? current.prompted
      const presentationSeen = patch.presentationSeen ?? current.presentationSeen
      const githubToken = "githubToken" in patch ? sanitizeGitHubToken(patch.githubToken) : current.githubToken
      const githubAccount = "githubAccount" in patch ? patch.githubAccount : current.githubAccount

      setStore("profile", {
        nickname,
        avatar,
        banner,
        bannerImage,
        status,
        statusText,
        bio,
        stack: [...stack],
        includeInPrompt,
        prompted,
        presentationSeen,
        githubToken,
        githubAccount,
      })
    }

    createEffect(() => {
      activeProfileSystemText = buildUserProfileSystem(currentProfileState())
    })

    const buildBackupProfile = (state: UserProfileSettings): DesktopBackupProfile => {
      const account: GitHubProfileAccount | undefined = state.githubAccount
        ? {
            login: state.githubAccount.login,
            avatarUrl: state.githubAccount.avatarUrl,
            htmlUrl: state.githubAccount.htmlUrl,
            scopes: [...state.githubAccount.scopes],
            ...(state.githubAccount.name !== undefined ? { name: state.githubAccount.name } : {}),
            ...(state.githubAccount.bio !== undefined ? { bio: state.githubAccount.bio } : {}),
            ...(state.githubAccount.verifiedAt !== undefined ? { verifiedAt: state.githubAccount.verifiedAt } : {}),
          }
        : undefined

      const result: DesktopBackupProfile = {
        banner: state.banner,
        status: state.status,
        includeInPrompt: state.includeInPrompt,
        prompted: state.prompted,
      }

      if (state.presentationSeen !== undefined) result.presentationSeen = state.presentationSeen

      if (state.nickname !== undefined) result.nickname = state.nickname
      if (state.avatar !== undefined) result.avatar = state.avatar
      if (state.bannerImage !== undefined) result.bannerImage = state.bannerImage
      if (state.statusText !== undefined) result.statusText = state.statusText
      if (state.bio !== undefined) result.bio = state.bio
      if (state.stack && state.stack.length > 0) result.stack = [...state.stack]
      if (state.githubToken !== undefined) result.githubToken = state.githubToken
      if (account !== undefined) result.githubAccount = account

      return result
    }

    const buildBackupMemoryItem = (item: MemoryItem): DesktopBackupMemoryItem => {
      const result: DesktopBackupMemoryItem = {
        id: item.id,
        content: item.content,
        category: item.category,
        scope: item.scope,
        enabled: item.enabled,
        source: item.source,
        hits: item.hits,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      }

      if (item.projectKey !== undefined) result.projectKey = item.projectKey
      if (item.projectDirectory !== undefined) result.projectDirectory = item.projectDirectory
      if (item.projectName !== undefined) result.projectName = item.projectName
      if (item.pinned !== undefined) result.pinned = item.pinned
      if (item.sourceModel !== undefined) result.sourceModel = item.sourceModel
      if (item.sourceSessionId !== undefined) result.sourceSessionId = item.sourceSessionId

      return result
    }

    let startedBackupRestore = false
    createEffect(() => {
      if (!ready() || startedBackupRestore) return
      startedBackupRestore = true

      if (!platform.readDesktopBackup) {
        setBackupSettled(true)
        return
      }

      void platform
        .readDesktopBackup()
        .then(async (backup) => {
          if (backup.profile) {
            const current = untrack(currentProfileState)
            const currentEmpty =
              !current.prompted && !current.nickname && !current.githubToken && !current.githubAccount
            const cleanBackupToken = sanitizeGitHubToken(backup.profile.githubToken)
            let recoveredAccount: GitHubProfileAccount | undefined = backup.profile.githubAccount
              ? {
                  ...backup.profile.githubAccount,
                  scopes: [...backup.profile.githubAccount.scopes],
                }
              : undefined

            if (cleanBackupToken && !recoveredAccount && platform.verifyGitHubToken) {
              const verified = await verifyGitHubTokenWithPlatform(cleanBackupToken, platform.verifyGitHubToken).catch(
                () => undefined,
              )

              if (verified?.ok && verified.user) {
                recoveredAccount = { ...verified.user, verifiedAt: Date.now() }
              }
            }

            if (currentEmpty) {
              writeProfilePatch({
                nickname: backup.profile.nickname,
                avatar: backup.profile.avatar,
                banner: backup.profile.banner ?? current.banner,
                bannerImage: backup.profile.bannerImage,
                status: backup.profile.status ?? current.status,
                statusText: backup.profile.statusText,
                bio: backup.profile.bio,
                stack: backup.profile.stack,
                includeInPrompt: backup.profile.includeInPrompt ?? current.includeInPrompt,
                prompted:
                  backup.profile.prompted ??
                  Boolean(backup.profile.nickname || cleanBackupToken || recoveredAccount),
                presentationSeen: backup.profile.presentationSeen,
                githubToken: cleanBackupToken,
                githubAccount: recoveredAccount,
              })
            }

            if (!currentEmpty) {
              const patch: Parameters<typeof writeProfilePatch>[0] = {}
              let changed = false

              if (!current.nickname && backup.profile.nickname) {
                patch.nickname = backup.profile.nickname
                changed = true
              }
              if ((!current.stack || current.stack.length === 0) && backup.profile.stack && backup.profile.stack.length > 0) {
                patch.stack = backup.profile.stack
                changed = true
              }
              if (!current.githubToken && cleanBackupToken) {
                patch.githubToken = cleanBackupToken
                changed = true
              }
              if (!current.githubAccount && recoveredAccount) {
                patch.githubAccount = recoveredAccount
                changed = true
              }
              if (!current.prompted && (backup.profile.prompted || changed)) {
                patch.prompted = true
                changed = true
              }
              if (!current.presentationSeen && backup.profile.presentationSeen) {
                patch.presentationSeen = true
                changed = true
              }

              if (changed) writeProfilePatch(patch)
            }
          }

          if (backup.memory) {
            const currentMem = untrack(currentMemoryState)
            const memEmpty = !currentMem.prompted && currentMem.items.length === 0

            if (memEmpty) {
              writeMemoryPatch({
                enabled: backup.memory.enabled ?? currentMem.enabled,
                autoCapture: backup.memory.autoCapture ?? currentMem.autoCapture,
                maxInjectedChars: backup.memory.maxInjectedChars ?? currentMem.maxInjectedChars,
                prompted: backup.memory.prompted ?? currentMem.prompted,
                items: backup.memory.items ?? currentMem.items,
              })
            }
          }
        })
        .catch(() => undefined)
        .finally(() => {
          setBackupSettled(true)
        })
    })

    // Also re-verify an offline-recovered PAT once a window runs with an active token but no cached GitHub account.
    let attemptedPendingTokenVerify = false
    createEffect(() => {
      if (!ready() || !backupSettled() || attemptedPendingTokenVerify || !platform.verifyGitHubToken) return

      const token = profileGitHubToken()
      const account = profileGitHubAccount()

      if (!token || account?.login) return
      attemptedPendingTokenVerify = true

      void verifyGitHubTokenWithPlatform(token, platform.verifyGitHubToken)
        .then((verified) => {
          if (!verified.ok || !verified.user) return
          if (untrack(profileGitHubToken) !== token) return

          writeProfilePatch({
            githubToken: token,
            githubAccount: { ...verified.user, verifiedAt: Date.now() },
            prompted: true,
          })
        })
        .catch(() => undefined)
    })

    let initializedProfileConfigSync = false
    let lastProfileConfigKey = ""
    createEffect(() => {
      if (!ready() || !backupSettled() || !platform.writeUserProfileConfig) return

      const nickname = profileNickname()
      const githubToken = profileGitHubToken()
      const githubConnected = profileGitHubConnected()
      const effectiveToken = githubToken
      const key = JSON.stringify({ nickname, githubToken: effectiveToken, githubConnected })

      if (!initializedProfileConfigSync) {
        initializedProfileConfigSync = true
        if (!nickname && !effectiveToken) {
          lastProfileConfigKey = key
          return
        }
      }

      if (key === lastProfileConfigKey) return
      lastProfileConfigKey = key
      void platform
        .writeUserProfileConfig({
          nickname,
          githubToken: effectiveToken,
          githubConnected: Boolean(effectiveToken && (githubConnected || githubToken)),
        })
        .catch(() => undefined)
    })

    let initializedBackupSync = false
    let lastBackupKey = ""
    createEffect(() => {
      if (!ready() || !backupSettled() || !platform.writeDesktopBackup) return

      const profile = currentProfileState()
      const mem = currentMemoryState()
      const backupProfile = buildBackupProfile(profile)
      const backupMemory: DesktopBackupMemory = {
        enabled: mem.enabled,
        autoCapture: mem.autoCapture,
        maxInjectedChars: mem.maxInjectedChars,
        prompted: mem.prompted,
        items: mem.items.map(buildBackupMemoryItem),
      }
      const key = JSON.stringify({ profile: backupProfile, memory: backupMemory })

      const hasProfileData = Boolean(
        profile.prompted ||
          profile.presentationSeen ||
          profile.nickname ||
          profile.githubToken ||
          profile.githubAccount ||
          profile.avatar ||
          profile.bannerImage ||
          profile.bio ||
          (profile.stack && profile.stack.length > 0) ||
          profile.statusText ||
          profile.banner !== DEFAULT_USER_PROFILE.banner ||
          profile.status !== DEFAULT_USER_PROFILE.status,
      )
      const hasMemoryData = Boolean(mem.prompted || mem.enabled || mem.items.length > 0)

      if (!initializedBackupSync) {
        initializedBackupSync = true
        if (!hasProfileData && !hasMemoryData) {
          lastBackupKey = key
          return
        }
      }

      if (key === lastBackupKey) return
      lastBackupKey = key
      void platform.writeDesktopBackup({ profile: backupProfile, memory: backupMemory }).catch(() => undefined)
    })
    const memoryMaxInjectedChars = withFallback(
      () => store.memory?.maxInjectedChars,
      DEFAULT_MEMORY_SETTINGS.maxInjectedChars,
    )
    const memoryItems = (): readonly MemoryItem[] => store.memory?.items ?? DEFAULT_MEMORY_SETTINGS.items

    const [lastCapture, setLastCapture] = createSignal<
      { readonly at: number; readonly content: string; readonly count: number } | undefined
    >(undefined)

    const [disabledCaptureHint, setDisabledCaptureHint] = createSignal<
      | {
          readonly at: number
          readonly preview: string
          readonly count: number
          readonly candidates: readonly MemoryCandidate[]
          readonly projectDirectory?: string
          readonly modelName?: string
          readonly sessionId?: string
        }
      | undefined
    >(undefined)

    const currentMemoryState = () => ({
      enabled: memoryEnabled(),
      autoCapture: memoryAutoCapture(),
      prompted: memoryPrompted(),
      maxInjectedChars: clampRange(
        memoryMaxInjectedChars(),
        MEMORY_MIN_INJECT_CHARS,
        MEMORY_MAX_INJECT_CHARS,
        DEFAULT_MEMORY_SETTINGS.maxInjectedChars,
      ),
      items: memoryItems(),
    })

    const writeMemoryPatch = (patch: {
      enabled?: boolean
      autoCapture?: boolean
      prompted?: boolean
      maxInjectedChars?: number
      items?: readonly MemoryItem[]
    }) => {
      const current = currentMemoryState()
      setStore("memory", {
        enabled: patch.enabled ?? current.enabled,
        autoCapture: patch.autoCapture ?? current.autoCapture,
        prompted: patch.prompted ?? current.prompted,
        maxInjectedChars: clampRange(
          patch.maxInjectedChars ?? current.maxInjectedChars,
          MEMORY_MIN_INJECT_CHARS,
          MEMORY_MAX_INJECT_CHARS,
          DEFAULT_MEMORY_SETTINGS.maxInjectedChars,
        ),
        items: [...(patch.items ?? current.items)].slice(0, MEMORY_MAX_ITEMS),
      })
    }

    const addMemoryItem = (input: {
      content: string
      category?: MemoryCategory
      scope?: MemoryScope
      projectKey?: string
      projectDirectory?: string
      projectName?: string
      pinned?: boolean
      source?: MemorySource
      sourceModel?: string
      sourceSessionId?: string
    }): { item: MemoryItem; created: boolean } | undefined => {
      const clean = input.content.trim().slice(0, MEMORY_MAX_ITEM_CHARS)
      if (!clean) return undefined

      const key = normalizeMemoryKey(clean)
      const scope = input.scope ?? "global"
      const now = Date.now()
      const items = memoryItems()
      const existing = items.find(
        (entry) =>
          entry.scope === scope &&
          normalizeMemoryKey(entry.content) === key &&
          (scope === "global" ||
            memoryMatchesProject(entry, {
              projectKey: input.projectKey,
              projectDirectory: input.projectDirectory,
            })),
      )

      if (existing) {
        const updated: MemoryItem = {
          ...existing,
          content: clean,
          category: input.category ?? existing.category,
          enabled: true,
          pinned: input.pinned ?? existing.pinned,
          sourceModel: input.sourceModel ?? existing.sourceModel,
          sourceSessionId: input.sourceSessionId ?? existing.sourceSessionId,
          updatedAt: now,
        }
        writeMemoryPatch({ items: items.map((entry) => (entry.id === existing.id ? updated : entry)) })
        return { item: updated, created: false }
      }

      const next: MemoryItem = {
        id: uuid(),
        content: clean,
        category: input.category ?? "fact",
        scope,
        projectKey: scope === "project" ? input.projectKey : undefined,
        projectDirectory: scope === "project" ? normalizeProjectPath(input.projectDirectory) : undefined,
        projectName: scope === "project" ? input.projectName : undefined,
        enabled: true,
        pinned: input.pinned,
        source: input.source ?? "manual",
        sourceModel: input.sourceModel,
        sourceSessionId: input.sourceSessionId,
        hits: 0,
        createdAt: now,
        updatedAt: now,
      }
      writeMemoryPatch({ items: [next, ...items] })
      return { item: next, created: true }
    }

    const saveCandidates = (
      candidates: readonly MemoryCandidate[],
      options: {
        projectDirectory?: string
        modelName?: string
        sessionId?: string
      },
    ): MemoryItem[] => {
      const dirName = options.projectDirectory
        ? options.projectDirectory.split(/[\\/]/).filter(Boolean).at(-1)
        : undefined
      const added: MemoryItem[] = []

      for (const candidate of candidates) {
        const saved = addMemoryItem({
          content: candidate.content,
          category: candidate.category,
          scope: candidate.scope,
          projectDirectory: candidate.scope === "project" ? options.projectDirectory : undefined,
          projectName: candidate.scope === "project" ? dirName : undefined,
          source: "auto",
          sourceModel: options.modelName,
          sourceSessionId: options.sessionId,
        })

        if (saved?.created) added.push(saved.item)
      }

      if (added.length > 0) {
        setLastCapture({ at: Date.now(), content: added[0].content, count: added.length })
      }

      return added
    }

    const captureMemoryFromPrompt = (options: {
      text: string
      projectDirectory?: string
      modelName?: string
      sessionId?: string
    }): MemoryItem[] => {
      const candidates = extractMemoryCandidates(options.text)

      if (candidates.length === 0) return []

      if (!memoryEnabled()) {
        setDisabledCaptureHint({
          at: Date.now(),
          preview: candidates[0].content,
          count: candidates.length,
          candidates,
          projectDirectory: options.projectDirectory,
          modelName: options.modelName,
          sessionId: options.sessionId,
        })

        return []
      }

      if (!memoryAutoCapture()) return []

      return saveCandidates(candidates, options)
    }

    const recordHits = (ids: readonly string[]) => {
      if (ids.length === 0) return
      const set = new Set(ids)
      const now = Date.now()
      writeMemoryPatch({
        items: memoryItems().map((item) =>
          set.has(item.id) ? { ...item, hits: item.hits + 1, updatedAt: now } : item,
        ),
      })
    }

    activeMemoryBridge = {
      system: (options) =>
        buildCrossSessionMemorySystem(memoryItems(), {
          enabled: memoryEnabled(),
          projectKey: options.projectKey,
          projectDirectory: options.projectDirectory,
          query: options.query,
          maxChars: memoryMaxInjectedChars(),
        }),
      capture: captureMemoryFromPrompt,
      recordHits,
    }

    const applyCustomThemePatch = (patch: Partial<CustomThemeSetting>) => {
      const prev = store.appearance?.customTheme ?? {}
      const surface = "surface" in patch ? patch.surface || undefined : prev.surface
      const text = "text" in patch ? patch.text || undefined : prev.text
      const accent = "accent" in patch ? patch.accent || undefined : prev.accent
      const secondary = "secondary" in patch ? patch.secondary || undefined : prev.secondary
      const border = "border" in patch ? patch.border || undefined : prev.border
      const radius =
        "radius" in patch
          ? patch.radius === undefined
            ? undefined
            : clampRange(patch.radius, 0, 20, 6)
          : prev.radius

      const merged: CustomThemeSetting = {}
      if (surface !== undefined) merged.surface = surface
      if (text !== undefined) merged.text = text
      if (accent !== undefined) merged.accent = accent
      if (secondary !== undefined) merged.secondary = secondary
      if (border !== undefined) merged.border = border
      if (radius !== undefined) merged.radius = radius

      const hasValues =
        surface !== undefined ||
        text !== undefined ||
        accent !== undefined ||
        secondary !== undefined ||
        border !== undefined ||
        radius !== undefined
      setStore("appearance", "customTheme", hasValues ? merged : undefined)
    }

    // A project's explicit choice, or undefined when it uses the default.
    const autoApproveOverride = (project: ScopedKey | undefined) =>
      project ? store.permissions?.autoApproveProjects?.[project] : undefined

    return {
      ready,
      backupReady: backupSettled,
      get current() {
        return store
      },
      general: {
        timelineDetail: withFallback(() => store.general?.timelineDetail, defaultSettings.general.timelineDetail),
        setTimelineDetail(value: TimelineDetail) {
          setStore("general", "timelineDetail", structuredClone(unwrap(value)))
        },
        showCustomAgents,
        setShowCustomAgents(value: boolean) {
          setStore("general", "showCustomAgents", value)
        },
        showTurnDiffs: withFallback(() => store.general?.showTurnDiffs, defaultSettings.general.showTurnDiffs),
        setShowTurnDiffs(value: boolean) {
          setStore("general", "showTurnDiffs", value)
        },
        backgroundActivity: withFallback(
          () => store.general?.backgroundActivity,
          defaultSettings.general.backgroundActivity,
        ),
        setBackgroundActivity(value: BackgroundActivity) {
          setStore("general", "backgroundActivity", value)
        },
        timelineWidth,
        setTimelineWidth(value: TimelineWidth) {
          setStore("general", "timelineWidth", value)
        },
        foldUserMessages: withFallback(() => store.general?.foldUserMessages, defaultSettings.general.foldUserMessages),
        setFoldUserMessages(value: boolean) {
          setStore("general", "foldUserMessages", value)
        },
        wrapCodeBlocks: withFallback(() => store.general?.wrapCodeBlocks, defaultSettings.general.wrapCodeBlocks),
        setWrapCodeBlocks(value: boolean) {
          setStore("general", "wrapCodeBlocks", value)
        },
        newTimeline: withFallback(() => store.general?.newTimeline, false),
        setNewTimeline(value: boolean) {
          setStore("general", "newTimeline", value)
        },
        tabGroups: withFallback(
          () => store.general?.tabGroups,
          import.meta.env.DEV && import.meta.env.VITE_OPENCODE_TEST_FIXTURES !== "1",
        ),
        setTabGroups(value: boolean) {
          setStore("general", "tabGroups", value)
        },
        sharedSidePanel: withFallback(() => store.general?.sharedSidePanel, false),
        setSharedSidePanel(value: boolean) {
          setStore("general", "sharedSidePanel", value)
        },
        newQuestionUI: withFallback(() => store.general?.newQuestionUI, defaultSettings.general.newQuestionUI),
        setNewQuestionUI(value: boolean) {
          setStore("general", "newQuestionUI", value)
        },
        sidebarOrganizeOptions,
        sidebarOrganize,
        setSidebarOrganize(value: SidebarOrganize) {
          setStore("general", "sidebarOrganize", value)
        },
        mobileTitlebarPosition: withFallback(
          () => store.general?.mobileTitlebarPosition,
          defaultSettings.general.mobileTitlebarPosition,
        ),
        setMobileTitlebarPosition(value: "top" | "bottom") {
          setStore("general", "mobileTitlebarPosition", value)
        },
        followUpBehavior: withFallback(() => store.general?.followUpBehavior, defaultSettings.general.followUpBehavior),
        setFollowUpBehavior(value: FollowUpBehavior) {
          setStore("general", "followUpBehavior", value)
        },
        voiceLanguage: createMemo((): VoiceLanguagePreference => normalizeVoiceLanguagePreference(store.general?.voiceLanguage)),
        setVoiceLanguage(value: VoiceLanguagePreference) {
          setStore("general", "voiceLanguage", normalizeVoiceLanguagePreference(value))
        },
        voiceModel: createMemo((): VoiceModelPreset => normalizeVoiceModelPreset(store.general?.voiceModel)),
        setVoiceModel(value: VoiceModelPreset) {
          setStore("general", "voiceModel", normalizeVoiceModelPreset(value))
        },
      },
      visibility: {
        customAgents: showCustomAgents,
      },
      appearance: {
        fontSize: withFallback(() => store.appearance?.fontSize, defaultSettings.appearance.fontSize),
        setFontSize(value: number) {
          setStore("appearance", "fontSize", value)
        },
        font: withFallback(() => store.appearance?.mono, defaultSettings.appearance.mono),
        setFont(value: string) {
          setStore("appearance", "mono", value.trim() ? value : "")
        },
        uiFont: withFallback(() => store.appearance?.sans, defaultSettings.appearance.sans),
        setUIFont(value: string) {
          setStore("appearance", "sans", value.trim() ? value : "")
        },
        terminalFont: withFallback(() => store.appearance?.terminal, defaultSettings.appearance.terminal),
        setTerminalFont(value: string) {
          setStore("appearance", "terminal", value.trim() ? value : "")
        },
        // The List layout always uses the sidebar, and the prototype has no Inbox, so both read as side tabs.
        tabLayout: createMemo((): TabLayout => {
          const stored = store.appearance?.tabLayout ?? defaultSettings.appearance.tabLayout
          const prototype = sidebarOrganize() === "consolidated"

          if (prototype && (store.appearance?.navigation === "list" || stored === "inbox")) return "vertical"

          return stored
        }),
        /** Where tabs go when the prototype's Tabs layout is chosen, whatever the List layout forces meanwhile. */
        tabPosition: createMemo(() => (store.appearance?.tabLayout === "horizontal" ? "horizontal" : "vertical")),
        setTabLayout(value: TabLayout) {
          setStore("appearance", "tabLayout", value)
        },
        /** The navigation prototype (Experimental → Consolidated): pinned sessions and groups, and Tabs or List. */
        navigationPrototype: createMemo(() => sidebarOrganize() === "consolidated"),
        navigation: createMemo(() =>
          sidebarOrganize() === "consolidated" && store.appearance?.navigation === "list"
            ? "list"
            : "tabs",
        ),
        setNavigation(value: "tabs" | "list") {
          setStore("appearance", "navigation", value)
        },
        sidebarOpen: withFallback(() => store.appearance?.sidebarOpen, true),
        setSidebarOpen(value: boolean) {
          setStore("appearance", "sidebarOpen", value)
        },
        reduceMotion,
        setReduceMotion(value: ReduceMotion) {
          setStore("appearance", "reduceMotion", value)
        },
        asciiWordmark: withFallback(() => store.appearance?.asciiWordmark, DEFAULT_ASCII_WORDMARK_PIECE),
        setAsciiWordmark(value: AsciiWordmarkPieceId) {
          setStore("appearance", "asciiWordmark", value)
          setStore("appearance", "activeCustomAsciiId", undefined)
        },
        customAsciiModels: (): readonly CustomAsciiModel[] => store.appearance?.customAsciiModels ?? [],
        activeCustomAsciiId: () => store.appearance?.activeCustomAsciiId,
        activeCustomAscii: createMemo(() => {
          const id = store.appearance?.activeCustomAsciiId
          if (!id) return undefined
          return (store.appearance?.customAsciiModels ?? []).find((item) => item.id === id)
        }),
        setActiveCustomAsciiId(id: string | undefined) {
          setStore("appearance", "activeCustomAsciiId", id)
        },
        saveCustomAsciiModel(input: {
          id?: string
          name: string
          frames: readonly string[]
          fps: number
          color?: string
        }) {
          const cleanName = input.name.trim() || "Custom ASCII"
          const cleanFrames = input.frames.map((frame) => frame.replace(/\r\n/g, "\n")).filter((f) => f.trim().length > 0)
          if (cleanFrames.length === 0) return undefined
          const cleanFps = Math.round(clampRange(input.fps, 0, 24, 6))
          const current = [...(store.appearance?.customAsciiModels ?? [])]
          const existingIndex = input.id ? current.findIndex((item) => item.id === input.id) : -1
          const nextId = existingIndex >= 0 ? current[existingIndex].id : uuid()
          const color = input.color?.trim() || undefined
          const item: CustomAsciiModel = {
            id: nextId,
            name: cleanName,
            frames: cleanFrames,
            fps: cleanFps,
            color,
          }
          const nextModels =
            existingIndex >= 0
              ? current.map((entry, idx) => (idx === existingIndex ? item : entry))
              : [...current, item]
          setStore("appearance", "customAsciiModels", nextModels)
          setStore("appearance", "activeCustomAsciiId", nextId)
          return nextId
        },
        removeCustomAsciiModel(id: string) {
          const current = store.appearance?.customAsciiModels ?? []
          setStore(
            "appearance",
            "customAsciiModels",
            current.filter((item) => item.id !== id),
          )
          if (store.appearance?.activeCustomAsciiId === id) {
            setStore("appearance", "activeCustomAsciiId", undefined)
          }
        },
        asciiLayout: (): AsciiLayoutSetting => {
          const current = store.appearance?.asciiLayout
          return {
            x: clampRange(current?.x, -500, 500, DEFAULT_ASCII_LAYOUT.x),
            y: clampRange(current?.y, -400, 400, DEFAULT_ASCII_LAYOUT.y),
            scale: clampRange(current?.scale, 0.4, 2.5, DEFAULT_ASCII_LAYOUT.scale),
            opacity: clampRange(current?.opacity, 0.1, 1, DEFAULT_ASCII_LAYOUT.opacity),
            rotate: clampRange(current?.rotate, -45, 45, DEFAULT_ASCII_LAYOUT.rotate),
            layer: current?.layer === "floating" ? "floating" : "inline",
          }
        },
        setAsciiLayout(patch: Partial<AsciiLayoutSetting>) {
          const prev = store.appearance?.asciiLayout
          setStore("appearance", "asciiLayout", {
            x: Math.round(clampRange(patch.x ?? prev?.x, -500, 500, DEFAULT_ASCII_LAYOUT.x)),
            y: Math.round(clampRange(patch.y ?? prev?.y, -400, 400, DEFAULT_ASCII_LAYOUT.y)),
            scale: Number(clampRange(patch.scale ?? prev?.scale, 0.4, 2.5, DEFAULT_ASCII_LAYOUT.scale).toFixed(2)),
            opacity: Number(
              clampRange(patch.opacity ?? prev?.opacity, 0.1, 1, DEFAULT_ASCII_LAYOUT.opacity).toFixed(2),
            ),
            rotate: Math.round(clampRange(patch.rotate ?? prev?.rotate, -45, 45, DEFAULT_ASCII_LAYOUT.rotate)),
            layer: patch.layer ?? (prev?.layer === "floating" ? "floating" : "inline"),
          })
        },
        resetAsciiLayout() {
          setStore("appearance", "asciiLayout", undefined)
        },
        background: () => {
          const current = store.appearance?.background
          return {
            kind: current?.kind ?? DEFAULT_APPEARANCE_BACKGROUND.kind,
            color: current?.color ?? DEFAULT_APPEARANCE_BACKGROUND.color,
            image: current?.image ?? DEFAULT_APPEARANCE_BACKGROUND.image,
            dim: clampUnit(current?.dim, DEFAULT_APPEARANCE_BACKGROUND.dim),
            blur: clampRange(current?.blur, 0, 24, DEFAULT_APPEARANCE_BACKGROUND.blur),
            panelOpacity: clampRange(current?.panelOpacity, 0.25, 1, DEFAULT_APPEARANCE_BACKGROUND.panelOpacity),
          }
        },
        setBackground(patch: Partial<AppearanceBackgroundSetting>) {
          const prev = store.appearance?.background
          const next = {
            kind: patch.kind ?? prev?.kind ?? DEFAULT_APPEARANCE_BACKGROUND.kind,
            color: patch.color ?? prev?.color ?? DEFAULT_APPEARANCE_BACKGROUND.color,
            image: patch.image ?? prev?.image ?? DEFAULT_APPEARANCE_BACKGROUND.image,
            dim: clampUnit(patch.dim ?? prev?.dim, DEFAULT_APPEARANCE_BACKGROUND.dim),
            blur: clampRange(patch.blur ?? prev?.blur, 0, 24, DEFAULT_APPEARANCE_BACKGROUND.blur),
            panelOpacity: clampRange(patch.panelOpacity ?? prev?.panelOpacity, 0.25, 1, DEFAULT_APPEARANCE_BACKGROUND.panelOpacity),
          }
          setStore("appearance", "background", next)
        },
        resetBackground() {
          setStore("appearance", "background", undefined)
        },
        customTheme: (): CustomThemeSetting => store.appearance?.customTheme ?? {},
        setCustomTheme: applyCustomThemePatch,
        resetCustomTheme() {
          setStore("appearance", "customTheme", undefined)
        },
        zenMode: withFallback(() => store.appearance?.zenMode, false),
        setZenMode(value: boolean) {
          setStore("appearance", "zenMode", value)
        },
        autoTheme: withFallback<AutoThemeMode>(() => store.appearance?.autoTheme, "off"),
        setAutoTheme(value: AutoThemeMode) {
          setStore("appearance", "autoTheme", value)
        },
        autoThemeLightHour: () => clampRange(store.appearance?.autoThemeLightHour, 0, 23, 7),
        setAutoThemeLightHour(value: number) {
          setStore("appearance", "autoThemeLightHour", Math.round(clampRange(value, 0, 23, 7)))
        },
        autoThemeDarkHour: () => clampRange(store.appearance?.autoThemeDarkHour, 0, 23, 19),
        setAutoThemeDarkHour(value: number) {
          setStore("appearance", "autoThemeDarkHour", Math.round(clampRange(value, 0, 23, 19)))
        },
        statusAccent: withFallback(() => store.appearance?.statusAccent, false),
        setStatusAccent(value: boolean) {
          setStore("appearance", "statusAccent", value)
        },
        sessionHud: withFallback(() => store.appearance?.sessionHud, true),
        setSessionHud(value: boolean) {
          setStore("appearance", "sessionHud", value)
        },
        dynamicNotch: withFallback(() => store.appearance?.dynamicNotch, true),
        setDynamicNotch(value: boolean) {
          setStore("appearance", "dynamicNotch", value)
        },
        sendButtonImage: () => sanitizeSendButtonImage(store.appearance?.sendButtonImage),
        setSendButtonImage(value: string | undefined) {
          setStore("appearance", "sendButtonImage", sanitizeSendButtonImage(value))
        },
        resetSendButtonImage() {
          setStore("appearance", "sendButtonImage", undefined)
        },
        liquidGlass: (): LiquidGlassSetting => {
          const current = store.appearance?.liquidGlass
          const legacyEnabled = current?.preset !== undefined ? current.preset !== "off" : DEFAULT_LIQUID_GLASS.enabled

          return {
            enabled: current?.enabled ?? legacyEnabled,
            blur: clampRange(current?.blur, 0, 32, DEFAULT_LIQUID_GLASS.blur),
            refraction: clampRange(current?.refraction, 0, 64, DEFAULT_LIQUID_GLASS.refraction),
            refractionHeight: clampRange(current?.refractionHeight, 4, 48, DEFAULT_LIQUID_GLASS.refractionHeight ?? 16),
            depthEffect: current?.depthEffect ?? DEFAULT_LIQUID_GLASS.depthEffect,
            vibrancy: clampRange(current?.vibrancy, 1, 2.4, DEFAULT_LIQUID_GLASS.vibrancy),
            highlight: clampRange(current?.highlight, 0, 1, DEFAULT_LIQUID_GLASS.highlight),
            dispersion: clampRange(current?.dispersion, 0, 1, DEFAULT_LIQUID_GLASS.dispersion),
            tintOpacity: clampRange(current?.tintOpacity, 0.02, 0.65, DEFAULT_LIQUID_GLASS.tintOpacity),
          }
        },
        setLiquidGlass(patch: Partial<LiquidGlassSetting>) {
          const prev = store.appearance?.liquidGlass
          const prevEnabled =
            prev?.enabled ?? (prev?.preset !== undefined ? prev.preset !== "off" : DEFAULT_LIQUID_GLASS.enabled)
          const next: LiquidGlassSetting = {
            enabled: patch.enabled ?? prevEnabled,
            blur: clampRange(patch.blur ?? prev?.blur, 0, 32, DEFAULT_LIQUID_GLASS.blur),
            refraction: clampRange(patch.refraction ?? prev?.refraction, 0, 64, DEFAULT_LIQUID_GLASS.refraction),
            refractionHeight: clampRange(
              patch.refractionHeight ?? prev?.refractionHeight,
              4,
              48,
              DEFAULT_LIQUID_GLASS.refractionHeight ?? 16,
            ),
            depthEffect: patch.depthEffect ?? prev?.depthEffect ?? DEFAULT_LIQUID_GLASS.depthEffect,
            vibrancy: clampRange(patch.vibrancy ?? prev?.vibrancy, 1, 2.4, DEFAULT_LIQUID_GLASS.vibrancy),
            highlight: clampRange(patch.highlight ?? prev?.highlight, 0, 1, DEFAULT_LIQUID_GLASS.highlight),
            dispersion: clampRange(patch.dispersion ?? prev?.dispersion, 0, 1, DEFAULT_LIQUID_GLASS.dispersion),
            tintOpacity: clampRange(patch.tintOpacity ?? prev?.tintOpacity, 0.02, 0.65, DEFAULT_LIQUID_GLASS.tintOpacity),
          }

          setStore("appearance", "liquidGlass", next)
        },
        resetLiquidGlass() {
          setStore("appearance", "liquidGlass", undefined)
        },
        chatStyle: (): ChatStyleSetting => {
          const current = store.appearance?.chatStyle

          return {
            bubbleStyle: current?.bubbleStyle ?? DEFAULT_CHAT_STYLE.bubbleStyle,
            userAvatar: sanitizeSendButtonImage(current?.userAvatar),
            assistantAvatar: sanitizeSendButtonImage(current?.assistantAvatar),
            userBubbleColor: sanitizeThemeHex(current?.userBubbleColor),
            assistantBubbleColor: sanitizeThemeHex(current?.assistantBubbleColor),
          }
        },
        setChatStyle(patch: Partial<ChatStyleSetting>) {
          const prev = store.appearance?.chatStyle
          const bubbleStyle = patch.bubbleStyle ?? prev?.bubbleStyle ?? DEFAULT_CHAT_STYLE.bubbleStyle
          const userAvatar =
            "userAvatar" in patch ? sanitizeSendButtonImage(patch.userAvatar) : sanitizeSendButtonImage(prev?.userAvatar)
          const assistantAvatar =
            "assistantAvatar" in patch
              ? sanitizeSendButtonImage(patch.assistantAvatar)
              : sanitizeSendButtonImage(prev?.assistantAvatar)
          const userBubbleColor =
            "userBubbleColor" in patch ? sanitizeThemeHex(patch.userBubbleColor) : sanitizeThemeHex(prev?.userBubbleColor)
          const assistantBubbleColor =
            "assistantBubbleColor" in patch
              ? sanitizeThemeHex(patch.assistantBubbleColor)
              : sanitizeThemeHex(prev?.assistantBubbleColor)

          const merged: ChatStyleSetting = { bubbleStyle }

          if (userAvatar !== undefined) merged.userAvatar = userAvatar

          if (assistantAvatar !== undefined) merged.assistantAvatar = assistantAvatar

          if (userBubbleColor !== undefined) merged.userBubbleColor = userBubbleColor

          if (assistantBubbleColor !== undefined) merged.assistantBubbleColor = assistantBubbleColor

          setStore("appearance", "chatStyle", merged)
        },
        resetChatStyle() {
          setStore("appearance", "chatStyle", undefined)
        },
      },
      keybinds: {
        all: () => store.keybinds ?? {},
        get: (action: string) => store.keybinds?.[action],
        set(action: string, keybind: string) {
          setStore("keybinds", action, keybind)
        },
        reset(action: string) {
          // A returned object would merge into the stored one, keeping the key; delete it on the store itself.
          setStore(
            "keybinds",
            produce((draft) => {
              delete draft[action]
            }),
          )
        },
        resetAll() {
          setStore("keybinds", reconcile({}))
        },
      },
      permissions: {
        mode: permissionMode,
        setMode(value: PermissionMode) {
          setStore("permissions", "mode", value)
        },
        autoApproveDefault,
        setAutoApproveDefault(value: boolean) {
          setStore("permissions", "autoApprove", value)
        },
        autoApproveOverride,
        // Undefined makes the project use the default again.
        setAutoApproveOverride(project: ScopedKey, value: boolean | undefined) {
          const projects = { ...store.permissions?.autoApproveProjects }

          if (value === undefined) delete projects[project]
          else projects[project] = value
          setStore("permissions", "autoApproveProjects", reconcile(projects))
        },
        // Whether a project's requests are approved without asking.
        autoApproves: (project: ScopedKey | undefined) => autoApproveOverride(project) ?? autoApproveDefault(),
        // Whether any request on the server may be approved without asking.
        autoApprovesOnServer(scope: ServerScope) {
          if (autoApproveDefault()) return true
          const prefix = ScopedKey.prefix(scope)

          return Object.entries(store.permissions?.autoApproveProjects ?? {}).some(
            ([key, value]) => value && key.startsWith(prefix),
          )
        },
      },
      workspaces: {
        defaultDestination: withFallback(
          () => store.workspaces?.defaultDestination,
          defaultSettings.workspaces.defaultDestination,
        ),
        setDefaultDestination(value: WorkspaceDefaultDestination) {
          setStore("workspaces", (current) => ({
            ...defaultSettings.workspaces,
            ...current,
            defaultDestination: value,
          }))
        },
        lastUsed(scope: ServerScope, projectID: string) {
          return store.workspaces?.lastUsed?.[ScopedKey.from(scope, projectID)]
        },
        setLastUsed(scope: ServerScope, projectID: string, value: WorkspaceLastUsed) {
          setStore("workspaces", (current) => ({
            ...defaultSettings.workspaces,
            ...current,
            lastUsed: { ...current?.lastUsed, [ScopedKey.from(scope, projectID)]: value },
          }))
        },
      },
      notifications: {
        agent: withFallback(() => store.notifications?.agent, defaultSettings.notifications.agent),
        setAgent(value: boolean) {
          setStore("notifications", "agent", value)
        },
        permissions: withFallback(() => store.notifications?.permissions, defaultSettings.notifications.permissions),
        setPermissions(value: boolean) {
          setStore("notifications", "permissions", value)
        },
        questions: withFallback(() => store.notifications?.questions, defaultSettings.notifications.questions),
        setQuestions(value: boolean) {
          setStore("notifications", "questions", value)
        },
        errors: withFallback(() => store.notifications?.errors, defaultSettings.notifications.errors),
        setErrors(value: boolean) {
          setStore("notifications", "errors", value)
        },
      },
      sounds: {
        agentEnabled: withFallback(() => store.sounds?.agentEnabled, defaultSettings.sounds.agentEnabled),
        setAgentEnabled(value: boolean) {
          setStore("sounds", "agentEnabled", value)
        },
        agent: withFallback(() => store.sounds?.agent, defaultSettings.sounds.agent),
        setAgent(value: string) {
          setStore("sounds", "agent", value)
        },
        permissionsEnabled: withFallback(
          () => store.sounds?.permissionsEnabled,
          defaultSettings.sounds.permissionsEnabled,
        ),
        setPermissionsEnabled(value: boolean) {
          setStore("sounds", "permissionsEnabled", value)
        },
        permissions: withFallback(() => store.sounds?.permissions, defaultSettings.sounds.permissions),
        setPermissions(value: string) {
          setStore("sounds", "permissions", value)
        },
        questionsEnabled: withFallback(() => store.sounds?.questionsEnabled, defaultSettings.sounds.questionsEnabled),
        setQuestionsEnabled(value: boolean) {
          setStore("sounds", "questionsEnabled", value)
        },
        questions: withFallback(() => store.sounds?.questions, defaultSettings.sounds.questions),
        setQuestions(value: string) {
          setStore("sounds", "questions", value)
        },
        errorsEnabled: withFallback(() => store.sounds?.errorsEnabled, defaultSettings.sounds.errorsEnabled),
        setErrorsEnabled(value: boolean) {
          setStore("sounds", "errorsEnabled", value)
        },
        errors: withFallback(() => store.sounds?.errors, defaultSettings.sounds.errors),
        setErrors(value: string) {
          setStore("sounds", "errors", value)
        },
        interfaceEnabled: withFallback(
          () => store.sounds?.interfaceEnabled,
          defaultSettings.sounds.interfaceEnabled ?? true,
        ),
        setInterfaceEnabled(value: boolean) {
          setStore("sounds", "interfaceEnabled", value)
        },
      },
      rules: {
        enabled: withFallback(() => store.rules?.enabled, false),
        setEnabled(value: boolean) {
          setStore("rules", (current) => ({ ...defaultSettings.rules, ...current, enabled: value }))
        },
        default: RULES_DEFAULT,
        content: (): string => activeRules(store.rules?.content),
        setContent(value: string) {
          if (value.length > RULES_MAX_CONTENT) throw new Error(`rules text exceeds ${RULES_MAX_CONTENT} characters`)
          setStore("rules", (current) => ({ ...defaultSettings.rules, ...current, content: value }))
        },
        resetContent() {
          setStore(
            "rules",
            produce((draft) => {
              if (draft) delete draft.content
            }),
          )
        },
        presets: (): readonly RulesPreset[] => store.rules?.presets ?? [],
        activePreset: () => activePreset(store.rules?.content, store.rules?.presets ?? []),
        savePreset(name: string, value?: string) {
          const trimmed = name.trim()
          if (!trimmed) throw new Error("preset name is required")
          if (trimmed.length > RULES_MAX_NAME) throw new Error(`preset name exceeds ${RULES_MAX_NAME} characters`)
          const content = value ?? activeRules(store.rules?.content)
          if (content.length > RULES_MAX_CONTENT) throw new Error(`rules text exceeds ${RULES_MAX_CONTENT} characters`)
          const presets = store.rules?.presets ?? []
          const existing = presets.find((preset) => preset.name.toLowerCase() === trimmed.toLowerCase())
          if (!existing && presets.length >= RULES_MAX_PRESETS)
            throw new Error(`preset limit is ${RULES_MAX_PRESETS}`)
          const preset: RulesPreset = existing ? { ...existing, name: trimmed, content } : { id: uuid(), name: trimmed, content }
          setStore("rules", (current) => ({
            ...defaultSettings.rules,
            ...current,
            content,
            presets: existing
              ? (current?.presets ?? []).map((item) => (item.id === existing.id ? preset : item))
              : [...(current?.presets ?? []), preset],
          }))
          return preset.id
        },
        deletePreset(id: string) {
          setStore("rules", (current) => ({
            ...defaultSettings.rules,
            ...current,
            presets: (current?.presets ?? []).filter((preset) => preset.id !== id),
          }))
        },
      },
      snippets: {
        list: (): readonly PromptSnippet[] => store.snippets ?? DEFAULT_PROMPT_SNIPPETS,
        save(input: PromptSnippetInput) {
          const cleanTrigger = input.trigger.trim().replace(/^\/+/, "").toLowerCase().replace(/\s+/g, "-")
          const cleanTitle = input.title.trim() || cleanTrigger || "Snippet"
          const cleanContent = input.content
          if (!cleanTrigger || !cleanContent.trim()) return

          const current = [...(store.snippets ?? DEFAULT_PROMPT_SNIPPETS)]
          const existingIndex = input.id ? current.findIndex((item) => item.id === input.id) : -1
          const nextItem: PromptSnippet = {
            id: existingIndex >= 0 ? current[existingIndex].id : uuid(),
            trigger: cleanTrigger,
            title: cleanTitle,
            content: cleanContent,
          }

          if (existingIndex >= 0) {
            current[existingIndex] = nextItem
            setStore("snippets", current)
            return
          }

          setStore("snippets", [...current, nextItem])
        },
        remove(id: string) {
          const current = store.snippets ?? DEFAULT_PROMPT_SNIPPETS
          setStore(
            "snippets",
            current.filter((item) => item.id !== id),
          )
        },
        reset() {
          setStore("snippets", undefined)
        },
      },
      webhooks: {
        current: (): WebhookSettings => {
          const saved = store.webhooks
          return {
            enabled: saved?.enabled ?? DEFAULT_WEBHOOK_SETTINGS.enabled,
            discordUrl: saved?.discordUrl ?? DEFAULT_WEBHOOK_SETTINGS.discordUrl,
            telegramBotToken: saved?.telegramBotToken ?? DEFAULT_WEBHOOK_SETTINGS.telegramBotToken,
            telegramChatId: saved?.telegramChatId ?? DEFAULT_WEBHOOK_SETTINGS.telegramChatId,
            minDurationSec: Math.round(
              clampRange(saved?.minDurationSec, 0, 3600, DEFAULT_WEBHOOK_SETTINGS.minDurationSec),
            ),
            notifyCompleted: saved?.notifyCompleted ?? DEFAULT_WEBHOOK_SETTINGS.notifyCompleted,
            notifyError: saved?.notifyError ?? DEFAULT_WEBHOOK_SETTINGS.notifyError,
            notifyAttention: saved?.notifyAttention ?? DEFAULT_WEBHOOK_SETTINGS.notifyAttention,
            onlyWhenUnfocused: saved?.onlyWhenUnfocused ?? DEFAULT_WEBHOOK_SETTINGS.onlyWhenUnfocused,
          }
        },
        set(patch: Partial<WebhookSettings>) {
          const prev = store.webhooks
          setStore("webhooks", {
            enabled: patch.enabled ?? prev?.enabled ?? DEFAULT_WEBHOOK_SETTINGS.enabled,
            discordUrl: patch.discordUrl ?? prev?.discordUrl ?? DEFAULT_WEBHOOK_SETTINGS.discordUrl,
            telegramBotToken:
              patch.telegramBotToken ?? prev?.telegramBotToken ?? DEFAULT_WEBHOOK_SETTINGS.telegramBotToken,
            telegramChatId: patch.telegramChatId ?? prev?.telegramChatId ?? DEFAULT_WEBHOOK_SETTINGS.telegramChatId,
            minDurationSec: Math.round(
              clampRange(
                patch.minDurationSec ?? prev?.minDurationSec,
                0,
                3600,
                DEFAULT_WEBHOOK_SETTINGS.minDurationSec,
              ),
            ),
            notifyCompleted:
              patch.notifyCompleted ?? prev?.notifyCompleted ?? DEFAULT_WEBHOOK_SETTINGS.notifyCompleted,
            notifyError: patch.notifyError ?? prev?.notifyError ?? DEFAULT_WEBHOOK_SETTINGS.notifyError,
            notifyAttention:
              patch.notifyAttention ?? prev?.notifyAttention ?? DEFAULT_WEBHOOK_SETTINGS.notifyAttention,
            onlyWhenUnfocused:
              patch.onlyWhenUnfocused ?? prev?.onlyWhenUnfocused ?? DEFAULT_WEBHOOK_SETTINGS.onlyWhenUnfocused,
          })
        },
      },
      scratchpad: {
        project: (key: string): ProjectScratchpad => {
          const entry = store.scratchpad?.[key]
          return entry ?? { notes: "", pins: [] }
        },
        setNotes(key: string, notes: string) {
          const prev = store.scratchpad?.[key]
          setStore("scratchpad", key, { notes, pins: prev?.pins ?? [] })
        },
        addPin(
          key: string,
          input: { title: string; content: string; tag?: ScratchpadTag },
        ) {
          const content = input.content.trim()
          if (!content) return undefined
          const prev = store.scratchpad?.[key] ?? { notes: "", pins: [] }
          const pin: ScratchpadPin = {
            id: uuid(),
            title: input.title.trim() || content.slice(0, 48),
            content,
            tag: input.tag ?? "note",
            createdAt: Date.now(),
          }
          setStore("scratchpad", key, {
            notes: prev.notes,
            pins: [pin, ...prev.pins].slice(0, 60),
          })
          return pin.id
        },
        removePin(key: string, id: string) {
          const prev = store.scratchpad?.[key]
          if (!prev) return
          setStore("scratchpad", key, {
            notes: prev.notes,
            pins: prev.pins.filter((item) => item.id !== id),
          })
        },
      },
      workflowProfiles: {
        list: createMemo<readonly WorkflowProfile[]>(() => [
          ...BUILTIN_WORKFLOW_PROFILES,
          ...(store.workflowProfiles?.custom ?? []),
        ]),
        activeId: () => store.workflowProfiles?.activeId,
        active: createMemo(() => {
          const id = store.workflowProfiles?.activeId
          if (!id) return undefined
          return [...BUILTIN_WORKFLOW_PROFILES, ...(store.workflowProfiles?.custom ?? [])].find(
            (item) => item.id === id,
          )
        }),
        setActiveId(id: string | undefined) {
          setStore("workflowProfiles", {
            activeId: id,
            custom: store.workflowProfiles?.custom ?? [],
          })
        },
        saveCustom(input: {
          id?: string
          name: string
          description: string
          agent?: string
          providerID?: string
          modelID?: string
          variantPreference?: string
          permissionMode?: PermissionMode
          rulesEnabled?: boolean
          rulesContent?: string
        }) {
          const cleanName = input.name.trim()
          if (!cleanName) return undefined
          const current = [...(store.workflowProfiles?.custom ?? [])]
          const existingIndex = input.id ? current.findIndex((item) => item.id === input.id) : -1
          const nextId = existingIndex >= 0 ? current[existingIndex].id : `custom-${uuid()}`
          const profile: WorkflowProfile = {
            id: nextId,
            name: cleanName,
            description: input.description.trim(),
            agent: input.agent,
            providerID: input.providerID,
            modelID: input.modelID,
            variantPreference: input.variantPreference,
            permissionMode: input.permissionMode,
            rulesEnabled: input.rulesEnabled,
            rulesContent: input.rulesContent,
          }
          const nextCustom =
            existingIndex >= 0
              ? current.map((item, idx) => (idx === existingIndex ? profile : item))
              : [...current, profile]
          setStore("workflowProfiles", {
            activeId: nextId,
            custom: nextCustom,
          })
          return nextId
        },
        removeCustom(id: string) {
          const current = store.workflowProfiles?.custom ?? []
          const nextCustom = current.filter((item) => item.id !== id)
          setStore("workflowProfiles", {
            activeId: store.workflowProfiles?.activeId === id ? undefined : store.workflowProfiles?.activeId,
            custom: nextCustom,
          })
        },
      },
      memory: {
        enabled: memoryEnabled,
        setEnabled(value: boolean) {
          writeMemoryPatch({ enabled: value, prompted: true })
        },
        autoCapture: memoryAutoCapture,
        setAutoCapture(value: boolean) {
          writeMemoryPatch({ autoCapture: value })
        },
        prompted: memoryPrompted,
        answerOnboarding(enable: boolean) {
          writeMemoryPatch({
            enabled: enable,
            autoCapture: enable ? true : memoryAutoCapture(),
            prompted: true,
          })
        },
        markPrompted() {
          writeMemoryPatch({ prompted: true })
        },
        maxInjectedChars: memoryMaxInjectedChars,
        setMaxInjectedChars(value: number) {
          writeMemoryPatch({ maxInjectedChars: value })
        },
        items: memoryItems,
        forContext(context: { projectKey?: string; projectDirectory?: string }) {
          return memoryItems().filter((item) => item.enabled && memoryMatchesProject(item, context))
        },
        add: addMemoryItem,
        update(
          id: string,
          patch: { content?: string; category?: MemoryCategory; scope?: MemoryScope; enabled?: boolean; pinned?: boolean },
        ) {
          const items = memoryItems()
          const now = Date.now()
          writeMemoryPatch({
            items: items.map((item) => {
              if (item.id !== id) return item
              const nextContent =
                patch.content !== undefined ? patch.content.trim().slice(0, MEMORY_MAX_ITEM_CHARS) : item.content
              if (!nextContent) return item
              return {
                ...item,
                content: nextContent,
                category: patch.category ?? item.category,
                scope: patch.scope ?? item.scope,
                enabled: patch.enabled ?? item.enabled,
                pinned: patch.pinned ?? item.pinned,
                updatedAt: now,
              }
            }),
          })
        },
        toggle(id: string, enabled?: boolean) {
          const current = memoryItems().find((item) => item.id === id)
          if (!current) return
          writeMemoryPatch({
            items: memoryItems().map((item) =>
              item.id === id ? { ...item, enabled: enabled ?? !item.enabled, updatedAt: Date.now() } : item,
            ),
          })
        },
        togglePin(id: string) {
          writeMemoryPatch({
            items: memoryItems().map((item) =>
              item.id === id ? { ...item, pinned: !item.pinned, updatedAt: Date.now() } : item,
            ),
          })
        },
        remove(id: string) {
          writeMemoryPatch({ items: memoryItems().filter((item) => item.id !== id) })
        },
        clear(scope: "all" | "project" = "all", context?: { projectKey?: string; projectDirectory?: string }) {
          if (scope === "all" || !context) {
            writeMemoryPatch({ items: [] })
            return
          }
          writeMemoryPatch({
            items: memoryItems().filter((item) => item.scope === "global" || !memoryMatchesProject(item, context)),
          })
        },
        lastAutoCapture: lastCapture,
        lastDisabledCaptureHint: disabledCaptureHint,
        enableFromHint() {
          const hint = disabledCaptureHint()
          writeMemoryPatch({ enabled: true, autoCapture: true, prompted: true })
          setDisabledCaptureHint(undefined)

          if (!hint) return []

          return saveCandidates(hint.candidates, {
            projectDirectory: hint.projectDirectory,
            modelName: hint.modelName,
            sessionId: hint.sessionId,
          })
        },
        captureFromPrompt: captureMemoryFromPrompt,
        recordHits,
      },
      profile: {
        nickname: profileNickname,
        avatar: profileAvatar,
        effectiveAvatar: profileEffectiveAvatar,
        banner: profileBanner,
        bannerImage: profileBannerImage,
        status: profileStatus,
        statusText: profileStatusText,
        bio: profileBio,
        stack: profileStack,
        includeInPrompt: profileIncludeInPrompt,
        prompted: profilePrompted,
        presentationSeen: profilePresentationSeen,
        githubToken: profileGitHubToken,
        githubAccount: profileGitHubAccount,
        githubConnected: profileGitHubConnected,
        setNickname(value: string | undefined) {
          writeProfilePatch({ nickname: value, prompted: true })
        },
        setAvatar(value: string | undefined) {
          writeProfilePatch({ avatar: value })
        },
        resetAvatar() {
          writeProfilePatch({ avatar: undefined })
        },
        setBanner(value: ProfileBannerPreset) {
          writeProfilePatch({ banner: value })
        },
        setBannerImage(value: string | undefined) {
          writeProfilePatch({ bannerImage: value })
        },
        resetBanner() {
          writeProfilePatch({ banner: "none", bannerImage: undefined })
        },
        setStatus(value: ProfileStatus) {
          writeProfilePatch({ status: value })
        },
        setStatusText(value: string | undefined) {
          writeProfilePatch({ statusText: value })
        },
        useGitHubAvatar() {
          const githubAvatar = sanitizeSafeImageSource(profileGitHubAccount()?.avatarUrl)
          if (!githubAvatar) return
          writeProfilePatch({ avatar: githubAvatar })
        },
        setBio(value: string | undefined) {
          writeProfilePatch({ bio: value })
        },
        setStack(tags: readonly string[]) {
          writeProfilePatch({ stack: tags })
        },
        toggleStackTag(rawTag: string) {
          const clean = sanitizeStackTag(rawTag)
          if (!clean) return
          const existing = profileStack()
          const target = clean.toLowerCase()
          const hasTag = existing.some((item) => item.toLowerCase() === target)
          writeProfilePatch({
            stack: hasTag ? existing.filter((item) => item.toLowerCase() !== target) : [...existing, clean],
          })
        },
        setIncludeInPrompt(value: boolean) {
          writeProfilePatch({ includeInPrompt: value })
        },
        markPrompted() {
          writeProfilePatch({ prompted: true })
        },
        markPresentationSeen() {
          writeProfilePatch({ prompted: true, presentationSeen: true })
        },
        answerOnboarding(input: {
          nickname?: string
          avatar?: string
          githubToken?: string
          githubAccount?: GitHubProfileAccount
        }) {
          const cleanNick = sanitizeNickname(input.nickname)
          const cleanToken = sanitizeGitHubToken(input.githubToken)
          const fallbackNick = cleanNick ?? sanitizeNickname(input.githubAccount?.name ?? input.githubAccount?.login)
          const cleanAvatar = sanitizeSafeImageSource(input.avatar) ?? profileAvatar()
          writeProfilePatch({
            nickname: fallbackNick ?? profileNickname(),
            avatar: cleanAvatar,
            prompted: true,
            ...(cleanToken && input.githubAccount
              ? { githubToken: cleanToken, githubAccount: input.githubAccount }
              : {}),
          })
        },
        connectGitHub(input: { token: string; account: GitHubProfileAccount }) {
          const cleanToken = sanitizeGitHubToken(input.token)
          if (!cleanToken) return
          const nextNick = profileNickname() ?? sanitizeNickname(input.account.name ?? input.account.login)
          writeProfilePatch({
            nickname: nextNick,
            prompted: true,
            githubToken: cleanToken,
            githubAccount: input.account,
          })
        },
        disconnectGitHub() {
          writeProfilePatch({ githubToken: undefined, githubAccount: undefined })
        },
        importBundle(bundle: ProfileBackupBundle) {
          writeProfilePatch({
            nickname: bundle.profile.nickname,
            bio: bundle.profile.bio,
            stack: bundle.profile.stack,
            avatar: bundle.profile.avatar,
            banner: bundle.profile.banner,
            bannerImage: bundle.profile.bannerImage,
            status: bundle.profile.status,
            statusText: bundle.profile.statusText,
            includeInPrompt: bundle.profile.includeInPrompt,
            prompted: true,
          })
          for (const item of bundle.memories) {
            addMemoryItem({
              content: item.content,
              category: item.category,
              scope: item.scope,
              projectName: item.projectName,
              pinned: item.pinned,
              source: "manual",
            })
          }
          if (bundle.customTheme) {
            applyCustomThemePatch(bundle.customTheme)
          }
        },
      },
    }
  },
})
