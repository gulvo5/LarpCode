import type { ExperimentalMcpAddInput } from "@opencode/client/promise"
import type {
  GitHubProfileUser,
  GitHubRepoItem,
  GitHubReposResult,
  GitHubVerifyResult,
} from "@/runtime/platform/platform"
import { Option, Schema } from "effect"

export const PROFILE_NICKNAME_MAX = 40
export const PROFILE_BIO_MAX = 180
export const PROFILE_TOKEN_MAX = 256
export const PROFILE_AVATAR_MAX_EDGE = 256
export const PROFILE_BANNER_MAX_EDGE = 1280
export const PROFILE_AVATAR_GIF_MAX_BYTES = 768 * 1024
export const PROFILE_STATUS_TEXT_MAX = 32
export const PROFILE_STACK_MAX = 16
export const PROFILE_STACK_TAG_MAX = 24

export const PROFILE_STACK_PRESETS = [
  "TypeScript",
  "Python",
  "Rust",
  "Go",
  "SolidJS",
  "React",
  "Node / Bun",
  "Next.js",
  "PostgreSQL",
  "Docker",
  "PyTorch / AI",
  "C++",
] as const

export const PROFILE_BANNER_PRESETS = ["none", "aurora", "obsidian", "cyber", "sunset", "emerald"] as const
export type ProfileBannerPreset = (typeof PROFILE_BANNER_PRESETS)[number]

export const PROFILE_STATUSES = ["none", "coding", "review", "focus", "afk"] as const
export type ProfileStatus = (typeof PROFILE_STATUSES)[number]

export const GITHUB_MCP_SERVER_ID = "github"
export const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/"
export const GITHUB_PAT_CREATE_URL = "https://github.com/settings/tokens/new?description=LarpCode&scopes=repo,read:user,read:org"

export type GitHubProfileAccount = GitHubProfileUser & {
  readonly verifiedAt?: number
}

export type UserProfileSettings = {
  readonly nickname?: string
  readonly avatar?: string
  readonly banner: ProfileBannerPreset
  readonly bannerImage?: string
  readonly status: ProfileStatus
  readonly statusText?: string
  readonly bio?: string
  readonly stack?: readonly string[]
  readonly includeInPrompt: boolean
  readonly prompted: boolean
  readonly presentationSeen?: boolean
  readonly githubToken?: string
  readonly githubAccount?: GitHubProfileAccount
}

export const DEFAULT_USER_PROFILE: UserProfileSettings = {
  banner: "aurora",
  status: "none",
  stack: [],
  includeInPrompt: true,
  prompted: false,
}

const GitHubUserApiSchema = Schema.Struct({
  login: Schema.String,
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  avatar_url: Schema.String,
  html_url: Schema.String,
  bio: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const GitHubErrorApiSchema = Schema.Struct({
  message: Schema.optionalKey(Schema.String),
})

const decodeGitHubUserApi = Schema.decodeUnknownOption(Schema.fromJsonString(GitHubUserApiSchema))
const decodeGitHubErrorApi = Schema.decodeUnknownOption(Schema.fromJsonString(GitHubErrorApiSchema))

/** Validates and normalizes an uploaded or remote image URL suitable for UI avatars and buttons. */
export function sanitizeSafeImageSource(value: string | undefined): string | undefined {
  if (!value) return undefined

  const trimmed = value.trim()

  if (!trimmed) return undefined

  if (trimmed.startsWith("https://") || trimmed.startsWith("http://") || trimmed.startsWith("blob:")) return trimmed

  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return trimmed

  return undefined
}

function readFileAsDataUrl(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader()

    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : undefined)
    }

    reader.onerror = () => {
      resolve(undefined)
    }

    reader.readAsDataURL(file)
  })
}

/** Downscales a picked image file in the browser into a compact PNG (or animated GIF) data URL. */
export function resizeImageFileToDataUrl(
  file: File,
  maxEdge = PROFILE_AVATAR_MAX_EDGE,
  gifMaxBytes = PROFILE_AVATAR_GIF_MAX_BYTES,
): Promise<string | undefined> {
  if (file.size <= 0) return Promise.resolve(undefined)

  if (file.type && !file.type.startsWith("image/")) return Promise.resolve(undefined)

  if (file.type === "image/gif" && file.size <= gifMaxBytes) {
    return readFileAsDataUrl(file)
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file)
    const image = new Image()

    image.onload = () => {
      URL.revokeObjectURL(objectUrl)

      const width = image.naturalWidth
      const height = image.naturalHeight

      if (!width || !height) {
        resolve(undefined)
        return
      }

      const scale = Math.min(1, maxEdge / Math.max(width, height))
      const targetWidth = Math.max(1, Math.round(width * scale))
      const targetHeight = Math.max(1, Math.round(height * scale))
      const canvas = document.createElement("canvas")

      canvas.width = targetWidth
      canvas.height = targetHeight

      const ctx = canvas.getContext("2d")

      if (!ctx) {
        resolve(undefined)
        return
      }

      ctx.clearRect(0, 0, targetWidth, targetHeight)
      ctx.drawImage(image, 0, 0, targetWidth, targetHeight)
      resolve(canvas.toDataURL("image/png"))
    }

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(undefined)
    }

    image.src = objectUrl
  })
}

/** Normalizes a user display nickname and enforces length limits. */
export function sanitizeNickname(value: string | undefined): string | undefined {
  if (!value) return undefined

  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PROFILE_NICKNAME_MAX)

  return cleaned.length > 0 ? cleaned : undefined
}

/** Normalizes an optional user profile bio line for display and AI context. */
export function sanitizeProfileBio(value: string | undefined): string | undefined {
  if (!value) return undefined

  const cleaned = value
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .replace(/\r/g, "")
    .replace(/\n+/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim()
    .slice(0, PROFILE_BIO_MAX)

  return cleaned.length > 0 ? cleaned : undefined
}

/** Trims and validates a GitHub personal access token candidate. */
export function sanitizeGitHubToken(value: string | undefined): string | undefined {
  if (!value) return undefined

  const trimmed = value.trim().slice(0, PROFILE_TOKEN_MAX)

  if (!trimmed || /\s/.test(trimmed)) return undefined

  return trimmed
}

/** Checks whether a string matches common GitHub PAT formats or minimum token shape. */
export function isLikelyGitHubToken(value: string | undefined): boolean {
  const clean = sanitizeGitHubToken(value)

  if (!clean) return false

  if (/^(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}$/.test(clean)) return true

  if (/^github_pat_[A-Za-z0-9_]{16,}$/.test(clean)) return true

  return clean.length >= 20
}

/** Masks a stored GitHub token for safe UI display. */
export function githubTokenMask(value: string | undefined): string {
  const clean = sanitizeGitHubToken(value)

  if (!clean) return ""

  if (clean.length <= 10) return "••••••••"

  return `${clean.slice(0, 4)}••••••••${clean.slice(-4)}`
}

/** Computes 1-2 uppercase initials from the nickname or GitHub handle for fallback avatars. */
export function profileInitials(nickname: string | undefined, githubLogin?: string): string {
  const source = sanitizeNickname(nickname) ?? sanitizeNickname(githubLogin)

  if (!source) return "LC"

  const parts = source.split(/[\s._-]+/).filter((part) => part.length > 0)

  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }

  return source.slice(0, 2).toUpperCase()
}

/** Builds the global remote GitHub MCP server configuration registered across sessions and projects. */
export function buildGitHubMcpConfig(token: string): ExperimentalMcpAddInput["config"] | undefined {
  const clean = sanitizeGitHubToken(token)

  if (!clean) return undefined

  return {
    type: "remote",
    url: GITHUB_MCP_URL,
    headers: {
      Authorization: `Bearer ${clean}`,
    },
    oauth: false,
    pool: true,
  }
}

/** Web fallback verifier calling GitHub REST API directly when desktop IPC is absent. */
export async function verifyGitHubTokenDirect(token: string): Promise<GitHubVerifyResult> {
  const clean = sanitizeGitHubToken(token)

  if (!clean) return { ok: false, error: "Token is empty" }

  const res = await fetch("https://api.github.com/user", {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${clean}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(8_000),
  }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

  if (res instanceof Error) return { ok: false, error: res.message }

  const text = await res.text().catch(() => "")

  if (!res.ok) {
    const errDecoded = decodeGitHubErrorApi(text)
    const message = Option.isSome(errDecoded) && errDecoded.value.message ? errDecoded.value.message : `HTTP ${res.status}`

    return { ok: false, error: message }
  }

  const parsed = decodeGitHubUserApi(text)

  if (Option.isNone(parsed)) return { ok: false, error: "Invalid GitHub user response" }

  const scopesHeader = res.headers.get("x-oauth-scopes") ?? ""
  const scopes = scopesHeader
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)

  return {
    ok: true,
    user: {
      login: parsed.value.login,
      name: parsed.value.name ?? undefined,
      avatarUrl: parsed.value.avatar_url,
      htmlUrl: parsed.value.html_url,
      bio: parsed.value.bio ?? undefined,
      scopes,
    },
  }
}

/** Verifies a GitHub PAT via desktop IPC first, falling back to browser fetch when needed. */
export async function verifyGitHubTokenWithPlatform(
  token: string,
  desktopVerifier?: (input: { readonly token: string }) => Promise<GitHubVerifyResult>,
): Promise<GitHubVerifyResult> {
  const clean = sanitizeGitHubToken(token)

  if (!clean) return { ok: false, error: "Token is empty" }

  if (desktopVerifier) {
    const desktopResult = await desktopVerifier({ token: clean }).catch(() => undefined)

    if (desktopResult) return desktopResult
  }

  return verifyGitHubTokenDirect(clean)
}

/** Normalizes a hero banner preset identifier, defaulting safely on unknown values. */
export function sanitizeBannerPreset(value: string | undefined): ProfileBannerPreset {
  if (!value) return DEFAULT_USER_PROFILE.banner

  const match = PROFILE_BANNER_PRESETS.find((preset) => preset === value)

  return match ?? DEFAULT_USER_PROFILE.banner
}

/** Normalizes a profile availability/activity status identifier. */
export function sanitizeProfileStatus(value: string | undefined): ProfileStatus {
  if (!value) return DEFAULT_USER_PROFILE.status

  const match = PROFILE_STATUSES.find((status) => status === value)

  return match ?? DEFAULT_USER_PROFILE.status
}

/** Normalizes optional custom status text shown beside the user status indicator. */
export function sanitizeProfileStatusText(value: string | undefined): string | undefined {
  if (!value) return undefined

  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PROFILE_STATUS_TEXT_MAX)

  return cleaned.length > 0 ? cleaned : undefined
}

/** Triggers a browser download for a generated JSON/text file. */
export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")

  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Sanitizes a single tech-stack tag (removes control characters, trims, clamps length). */
export function sanitizeStackTag(value: string | undefined): string | undefined {
  if (!value) return undefined

  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PROFILE_STACK_TAG_MAX)

  return cleaned.length > 0 ? cleaned : undefined
}

/** Deduplicates and sanitizes user tech-stack tags while preserving original display casing. */
export function sanitizeProfileStack(tags: readonly string[] | undefined): readonly string[] {
  if (!tags || tags.length === 0) return []

  const seen = new Set<string>()
  const result: string[] = []

  for (const raw of tags) {
    const cleaned = sanitizeStackTag(raw)
    if (!cleaned) continue

    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(cleaned)

    if (result.length >= PROFILE_STACK_MAX) break
  }

  return result
}

const GitHubRepoItemWebSchema = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  full_name: Schema.String,
  private: Schema.optionalKey(Schema.Boolean),
  html_url: Schema.String,
  clone_url: Schema.String,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  language: Schema.optionalKey(Schema.NullOr(Schema.String)),
  stargazers_count: Schema.optionalKey(Schema.Number),
  forks_count: Schema.optionalKey(Schema.Number),
  open_issues_count: Schema.optionalKey(Schema.Number),
  default_branch: Schema.optionalKey(Schema.NullOr(Schema.String)),
  updated_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const decodeGitHubReposWeb = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(GitHubRepoItemWebSchema)))

/** Loads recent GitHub repositories via desktop IPC when available, falling back to browser fetch. */
export async function fetchGitHubReposWithPlatform(
  token: string,
  platformFetch?: (input: { token: string; limit?: number }) => Promise<GitHubReposResult>,
  limit = 8,
): Promise<GitHubReposResult> {
  if (platformFetch) return platformFetch({ token, limit })

  const clean = sanitizeGitHubToken(token)
  if (!clean) return { ok: false, repos: [], error: "Token is empty" }

  const capped = Math.max(1, Math.min(20, Math.round(limit)))
  const res = await fetch(
    `https://api.github.com/user/repos?sort=updated&per_page=${capped}&affiliation=owner,collaborator`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${clean}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    },
  ).catch((error) => (error instanceof Error ? error : new Error(String(error))))

  if (res instanceof Error) return { ok: false, repos: [], error: res.message }

  const text = await res.text().catch(() => "")

  if (!res.ok) {
    const errDecoded = decodeGitHubErrorApi(text)
    const message = Option.isSome(errDecoded) && errDecoded.value.message ? errDecoded.value.message : `HTTP ${res.status}`
    return { ok: false, repos: [], error: message }
  }

  const parsed = decodeGitHubReposWeb(text)
  if (Option.isNone(parsed)) return { ok: false, repos: [], error: "Invalid GitHub repos response" }

  const repos: GitHubRepoItem[] = parsed.value.map((repo) => ({
    id: repo.id,
    name: repo.name,
    fullName: repo.full_name,
    private: Boolean(repo.private),
    htmlUrl: repo.html_url,
    cloneUrl: repo.clone_url,
    ...(repo.description ? { description: repo.description } : {}),
    ...(repo.language ? { language: repo.language } : {}),
    stargazersCount: repo.stargazers_count ?? 0,
    forksCount: repo.forks_count ?? 0,
    openIssuesCount: repo.open_issues_count ?? 0,
    defaultBranch: repo.default_branch || "main",
    updatedAt: repo.updated_at || new Date().toISOString(),
  }))

  return { ok: true, repos }
}

/** Builds a compact non-secret system context block identifying the active user profile and global GitHub MCP access. */
export function buildUserProfileSystem(profile: UserProfileSettings): string | undefined {
  if (!profile.includeInPrompt) return undefined

  const nickname = sanitizeNickname(profile.nickname)
  const bio = sanitizeProfileBio(profile.bio)
  const status = sanitizeProfileStatus(profile.status)
  const statusText = sanitizeProfileStatusText(profile.statusText)
  const stack = sanitizeProfileStack(profile.stack)
  const account = profile.githubAccount
  const hasGitHub = Boolean(account?.login && sanitizeGitHubToken(profile.githubToken))

  if (!nickname && !bio && !hasGitHub && status === "none" && !statusText && stack.length === 0) return undefined

  const lines: string[] = [
    "<user_profile>",
    "Active operator identity configured in LarpCode (non-secret metadata shared across all sessions and projects):",
  ]

  if (nickname) lines.push(`- nickname: ${nickname}`)

  if (bio) lines.push(`- role_or_bio: ${bio}`)

  if (stack.length > 0) lines.push(`- tech_stack: ${stack.join(", ")}`)

  if (status !== "none" || statusText) {
    const label = status !== "none" && statusText ? `${status} (${statusText})` : statusText ?? status

    lines.push(`- operator_status: ${label}`)
  }

  if (hasGitHub && account) {
    lines.push(`- github_login: @${account.login}`)

    if (account.name) lines.push(`- github_name: ${account.name}`)

    lines.push(`- github_url: ${account.htmlUrl}`)
    lines.push(
      "- github_integration: connected globally via the 'github' MCP server across all sessions and projects. Prefer GitHub MCP tools whenever the operator asks about GitHub repositories, issues, pull requests, workflows, or their GitHub account.",
    )
  }

  lines.push("</user_profile>")

  return lines.join("\n")
}

const ProfileBackupMemorySchema = Schema.Struct({
  content: Schema.String,
  category: Schema.Literals(["preference", "fact", "rule", "decision"]),
  scope: Schema.Literals(["global", "project"]),
  projectName: Schema.optionalKey(Schema.String),
  pinned: Schema.optionalKey(Schema.Boolean),
})

const ProfileBackupThemeSchema = Schema.Struct({
  surface: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  accent: Schema.optionalKey(Schema.String),
  secondary: Schema.optionalKey(Schema.String),
  border: Schema.optionalKey(Schema.String),
  radius: Schema.optionalKey(Schema.Number),
})

const ProfileBackupSchema = Schema.Struct({
  version: Schema.Literal(1),
  exportedAt: Schema.Number,
  profile: Schema.Struct({
    nickname: Schema.optionalKey(Schema.String),
    bio: Schema.optionalKey(Schema.String),
    stack: Schema.optionalKey(Schema.Array(Schema.String)),
    avatar: Schema.optionalKey(Schema.String),
    banner: Schema.optionalKey(Schema.String),
    bannerImage: Schema.optionalKey(Schema.String),
    status: Schema.optionalKey(Schema.String),
    statusText: Schema.optionalKey(Schema.String),
    includeInPrompt: Schema.optionalKey(Schema.Boolean),
  }),
  memories: Schema.optionalKey(Schema.Array(ProfileBackupMemorySchema)),
  customTheme: Schema.optionalKey(ProfileBackupThemeSchema),
})

export type ProfileBackupMemory = typeof ProfileBackupMemorySchema.Type
export type ProfileBackupTheme = typeof ProfileBackupThemeSchema.Type

export type ProfileBackupBundle = {
  readonly version: 1
  readonly exportedAt: number
  readonly profile: {
    readonly nickname?: string
    readonly bio?: string
    readonly stack: readonly string[]
    readonly avatar?: string
    readonly banner: ProfileBannerPreset
    readonly bannerImage?: string
    readonly status: ProfileStatus
    readonly statusText?: string
    readonly includeInPrompt: boolean
  }
  readonly memories: readonly ProfileBackupMemory[]
  readonly customTheme?: ProfileBackupTheme
}

const decodeProfileBackupJson = Schema.decodeUnknownOption(Schema.fromJsonString(ProfileBackupSchema))

function normalizeBackupHex(value: string | undefined): string | undefined {
  if (!value) return undefined

  const trimmed = value.trim().toLowerCase()

  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed

  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`
  }

  return undefined
}

/** Serializes profile settings, non-secret cross-session memories, and theme overrides into portable JSON. */
export function serializeProfileBundle(input: {
  readonly profile: UserProfileSettings
  readonly memories?: readonly ProfileBackupMemory[]
  readonly customTheme?: ProfileBackupTheme
  readonly exportedAt?: number
}): string {
  const safeAvatar = sanitizeSafeImageSource(input.profile.avatar)
  const safeBannerImage = sanitizeSafeImageSource(input.profile.bannerImage)
  const safeStack = sanitizeProfileStack(input.profile.stack)
  const payload = {
    version: 1 as const,
    exportedAt: input.exportedAt ?? Date.now(),
    profile: {
      ...(input.profile.nickname ? { nickname: input.profile.nickname } : {}),
      ...(input.profile.bio ? { bio: input.profile.bio } : {}),
      ...(safeStack.length > 0 ? { stack: [...safeStack] } : {}),
      ...(safeAvatar ? { avatar: safeAvatar } : {}),
      banner: sanitizeBannerPreset(input.profile.banner),
      ...(safeBannerImage ? { bannerImage: safeBannerImage } : {}),
      status: sanitizeProfileStatus(input.profile.status),
      ...(input.profile.statusText ? { statusText: input.profile.statusText } : {}),
      includeInPrompt: input.profile.includeInPrompt,
    },
    ...(input.memories && input.memories.length > 0
      ? {
          memories: input.memories.map((item) => ({
            content: item.content,
            category: item.category,
            scope: item.scope,
            ...(item.projectName ? { projectName: item.projectName } : {}),
            ...(item.pinned ? { pinned: item.pinned } : {}),
          })),
        }
      : {}),
    ...(input.customTheme ? { customTheme: input.customTheme } : {}),
  }

  return JSON.stringify(payload, null, 2)
}

/** Parses and sanitizes an imported LarpCode profile backup JSON bundle without touching secret credentials. */
export function parseProfileBundle(raw: string): ProfileBackupBundle | undefined {
  const decoded = decodeProfileBackupJson(raw.trim())

  if (Option.isNone(decoded)) return undefined

  const source = decoded.value
  const memories = (source.memories ?? [])
    .map((item) => ({
      content: item.content.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 500),
      category: item.category,
      scope: item.scope,
      ...(item.projectName ? { projectName: item.projectName.trim().slice(0, 64) } : {}),
      ...(item.pinned !== undefined ? { pinned: item.pinned } : {}),
    }))
    .filter((item) => item.content.length > 0)

  let customTheme: ProfileBackupTheme | undefined

  if (source.customTheme) {
    const surface = normalizeBackupHex(source.customTheme.surface)
    const text = normalizeBackupHex(source.customTheme.text)
    const accent = normalizeBackupHex(source.customTheme.accent)
    const secondary = normalizeBackupHex(source.customTheme.secondary)
    const border = normalizeBackupHex(source.customTheme.border)
    const radius =
      source.customTheme.radius !== undefined && Number.isFinite(source.customTheme.radius)
        ? Math.max(0, Math.min(20, Math.round(source.customTheme.radius)))
        : undefined

    if (surface || text || accent || secondary || border || radius !== undefined) {
      customTheme = {
        ...(surface ? { surface } : {}),
        ...(text ? { text } : {}),
        ...(accent ? { accent } : {}),
        ...(secondary ? { secondary } : {}),
        ...(border ? { border } : {}),
        ...(radius !== undefined ? { radius } : {}),
      }
    }
  }

  return {
    version: 1,
    exportedAt: source.exportedAt,
    profile: {
      nickname: sanitizeNickname(source.profile.nickname),
      bio: sanitizeProfileBio(source.profile.bio),
      stack: sanitizeProfileStack(source.profile.stack),
      avatar: sanitizeSafeImageSource(source.profile.avatar),
      banner: sanitizeBannerPreset(source.profile.banner),
      bannerImage: sanitizeSafeImageSource(source.profile.bannerImage),
      status: sanitizeProfileStatus(source.profile.status),
      statusText: sanitizeProfileStatusText(source.profile.statusText),
      includeInPrompt: source.profile.includeInPrompt ?? true,
    },
    memories,
    customTheme,
  }
}
