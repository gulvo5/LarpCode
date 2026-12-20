import { execFile } from "node:child_process"
import fsSync from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type {
  DesktopBackupGitHubAccount,
  DesktopBackupState,
  GitHubRepoItem,
  GitHubReposResult,
  GitHubVerifyResult,
  LocalGitConfigResult,
  SyncLocalGitConfigInput,
  SyncLocalGitConfigResult,
} from "@opencode/app/desktop"
import { Effect, Option, Schema } from "effect"
import { stripJsoncToJson, toJsonMap, updateGlobalOpencodeConfig } from "./config-file"
import { resolveOpencodeConfigDir } from "./tui-sync"

const GitHubUserSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.Number),
  login: Schema.String,
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  email: Schema.optionalKey(Schema.NullOr(Schema.String)),
  avatar_url: Schema.String,
  html_url: Schema.String,
  bio: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const GitHubEmailEntrySchema = Schema.Struct({
  email: Schema.String,
  primary: Schema.optionalKey(Schema.Boolean),
  verified: Schema.optionalKey(Schema.Boolean),
})

const GitHubRepoApiSchema = Schema.Struct({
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

const GitHubErrorSchema = Schema.Struct({
  message: Schema.optionalKey(Schema.String),
})

const decodeGitHubUserText = Schema.decodeUnknownOption(Schema.fromJsonString(GitHubUserSchema))
const decodeGitHubEmailsText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(GitHubEmailEntrySchema)))
const decodeGitHubReposText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(GitHubRepoApiSchema)))
const decodeGitHubErrorText = Schema.decodeUnknownOption(Schema.fromJsonString(GitHubErrorSchema))

const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/"

/** Validates a GitHub token against the REST API and returns the authenticated profile info. */
export const verifyGitHubToken = (input: { readonly token: string }): Effect.Effect<GitHubVerifyResult> =>
  Effect.promise(async () => {
    const clean = input.token.trim()

    if (!clean) return { ok: false, error: "Token is empty" }

    const res = await fetch("https://api.github.com/user", {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${clean}`,
        "User-Agent": "LarpCode-Desktop",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(8_000),
    }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

    if (res instanceof Error) return { ok: false, error: res.message }

    const text = await res.text().catch(() => "")

    if (!res.ok) {
      const errDecoded = decodeGitHubErrorText(text)
      const message = Option.isSome(errDecoded) && errDecoded.value.message ? errDecoded.value.message : `HTTP ${res.status}`

      return { ok: false, error: message }
    }

    const parsed = decodeGitHubUserText(text)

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
  })

function githubHeaders(token: string) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "User-Agent": "LarpCode-Desktop",
    "X-GitHub-Api-Version": "2022-11-28",
  }
}

/** Fetches the authenticated user's recent GitHub repositories sorted by latest update. */
export const fetchGitHubRepos = (input: { readonly token: string; readonly limit?: number }): Effect.Effect<GitHubReposResult> =>
  Effect.promise(async () => {
    const clean = input.token.trim()
    if (!clean) return { ok: false, repos: [], error: "GitHub token is empty" }

    const limit = Math.max(1, Math.min(20, Math.round(input.limit ?? 8)))
    const url = `https://api.github.com/user/repos?sort=updated&per_page=${limit}&affiliation=owner,collaborator`
    const res = await fetch(url, {
      headers: githubHeaders(clean),
      signal: AbortSignal.timeout(8_000),
    }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

    if (res instanceof Error) return { ok: false, repos: [], error: res.message }

    const text = await res.text().catch(() => "")

    if (!res.ok) {
      const errDecoded = decodeGitHubErrorText(text)
      const message = Option.isSome(errDecoded) && errDecoded.value.message ? errDecoded.value.message : `HTTP ${res.status}`
      return { ok: false, repos: [], error: message }
    }

    const parsed = decodeGitHubReposText(text)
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
  })

function runGitCommand(args: string[]): Promise<{ readonly code: number; readonly stdout: string; readonly errorCode?: string; readonly stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      "git",
      args,
      {
        timeout: 4_000,
        windowsHide: true,
        maxBuffer: 512 * 1024,
      },
      (err, stdout, stderr) => {
        const nodeErr = err as NodeJS.ErrnoException | null
        const exitCode = typeof nodeErr?.code === "number" ? nodeErr.code : err ? 1 : 0
        resolve({
          code: exitCode,
          stdout: String(stdout || "").trim(),
          stderr: String(stderr || "").trim(),
          errorCode: typeof nodeErr?.code === "string" ? nodeErr.code : undefined,
        })
      },
    )
  })
}

async function resolveGitHubEmailAndName(token: string): Promise<{ readonly name?: string; readonly email?: string }> {
  const userRes = await fetch("https://api.github.com/user", {
    headers: githubHeaders(token),
    signal: AbortSignal.timeout(6_000),
  }).catch(() => undefined)

  const userText = userRes?.ok ? await userRes.text().catch(() => "") : ""
  const userOpt = userText ? decodeGitHubUserText(userText) : Option.none()
  const user = Option.isSome(userOpt) ? userOpt.value : undefined

  const emailsRes = await fetch("https://api.github.com/user/emails", {
    headers: githubHeaders(token),
    signal: AbortSignal.timeout(6_000),
  }).catch(() => undefined)

  const emailsText = emailsRes?.ok ? await emailsRes.text().catch(() => "") : ""
  const emailsOpt = emailsText ? decodeGitHubEmailsText(emailsText) : Option.none()

  const verifiedPrimary = Option.isSome(emailsOpt)
    ? emailsOpt.value.find((item) => item.primary && item.verified) ?? emailsOpt.value.find((item) => item.verified) ?? emailsOpt.value[0]
    : undefined

  const fallbackNoreply = user
    ? user.id
      ? `${user.id}+${user.login}@users.noreply.github.com`
      : `${user.login}@users.noreply.github.com`
    : undefined

  return {
    name: user?.name?.trim() || user?.login,
    email: verifiedPrimary?.email?.trim() || user?.email?.trim() || fallbackNoreply,
  }
}

/** Reads global local Git user.name and user.email identity. */
export const getLocalGitConfig = (): Effect.Effect<LocalGitConfigResult> =>
  Effect.promise(async () => {
    const [nameRes, emailRes] = await Promise.all([
      runGitCommand(["config", "--global", "--get", "user.name"]),
      runGitCommand(["config", "--global", "--get", "user.email"]),
    ])

    if (nameRes.errorCode === "ENOENT" || emailRes.errorCode === "ENOENT") {
      return { ok: false, error: "git executable not found in PATH" }
    }

    return {
      ok: true,
      name: nameRes.code === 0 && nameRes.stdout ? nameRes.stdout : undefined,
      email: emailRes.code === 0 && emailRes.stdout ? emailRes.stdout : undefined,
    }
  })

/** Syncs GitHub or custom display identity to global local Git user.name and user.email. */
export const syncLocalGitConfig = (input: SyncLocalGitConfigInput): Effect.Effect<SyncLocalGitConfigResult> =>
  Effect.promise(async () => {
    let targetName = input.name?.replace(/[\r\n\u0000-\u001f]/g, "").trim()
    let targetEmail = input.email?.replace(/[\r\n\u0000-\u001f]/g, "").trim()

    const cleanToken = input.token?.trim()
    if (cleanToken && (!targetName || !targetEmail)) {
      const gh = await resolveGitHubEmailAndName(cleanToken)
      if (!targetName && gh.name) targetName = gh.name
      if (!targetEmail && gh.email) targetEmail = gh.email
    }

    if (!targetName && !targetEmail) {
      return { ok: false, error: "No name or email resolved to configure Git" }
    }

    if (targetName) {
      const setName = await runGitCommand(["config", "--global", "user.name", targetName])
      if (setName.errorCode === "ENOENT") return { ok: false, error: "git executable not found in PATH" }
      if (setName.code !== 0) return { ok: false, error: setName.stderr || "Failed to set git user.name" }
    }

    if (targetEmail) {
      const setEmail = await runGitCommand(["config", "--global", "user.email", targetEmail])
      if (setEmail.errorCode === "ENOENT") return { ok: false, error: "git executable not found in PATH" }
      if (setEmail.code !== 0) return { ok: false, error: setEmail.stderr || "Failed to set git user.email" }
    }

    const latest = await Effect.runPromise(getLocalGitConfig())
    return {
      ok: latest.ok,
      name: latest.name ?? targetName,
      email: latest.email ?? targetEmail,
      error: latest.error,
    }
  })

/** Syncs user nickname and global GitHub MCP server configuration to global opencode config. */
export const writeUserProfileConfig = (input: {
  readonly nickname?: string
  readonly githubToken?: string
  readonly githubConnected: boolean
}): Effect.Effect<{ readonly path: string }, Error> =>
  updateGlobalOpencodeConfig((rootMap) => {
    const cleanNick = input.nickname?.trim()

    if (cleanNick) {
      rootMap.set("username", cleanNick)
    }

    if (!cleanNick) {
      rootMap.delete("username")
    }

    const cleanToken = input.githubToken?.trim()
    const mcpMap = toJsonMap(rootMap.get("mcp"))
    const serversMap = toJsonMap(mcpMap.get("servers"))

    if (input.githubConnected && cleanToken) {
      serversMap.set("github", {
        type: "remote",
        url: GITHUB_MCP_URL,
        headers: {
          Authorization: `Bearer ${cleanToken}`,
        },
        oauth: false,
        pool: true,
      })
      mcpMap.set("servers", Object.fromEntries(serversMap))
      rootMap.set("mcp", Object.fromEntries(mcpMap))
      return
    }

    serversMap.delete("github")

    if (serversMap.size > 0) {
      mcpMap.set("servers", Object.fromEntries(serversMap))
      rootMap.set("mcp", Object.fromEntries(mcpMap))
      return
    }

    mcpMap.delete("servers")

    if (mcpMap.size > 0) {
      rootMap.set("mcp", Object.fromEntries(mcpMap))
      return
    }

    rootMap.delete("mcp")
  })

const BackupGitHubAccountSchema = Schema.Struct({
  login: Schema.String,
  name: Schema.optionalKey(Schema.String),
  avatarUrl: Schema.String,
  htmlUrl: Schema.String,
  bio: Schema.optionalKey(Schema.String),
  scopes: Schema.Array(Schema.String),
  verifiedAt: Schema.optionalKey(Schema.Number),
})

const BackupProfileSchema = Schema.Struct({
  nickname: Schema.optionalKey(Schema.String),
  avatar: Schema.optionalKey(Schema.String),
  banner: Schema.optionalKey(Schema.Literals(["none", "aurora", "obsidian", "cyber", "sunset", "emerald"])),
  bannerImage: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.Literals(["none", "coding", "review", "focus", "afk"])),
  statusText: Schema.optionalKey(Schema.String),
  bio: Schema.optionalKey(Schema.String),
  stack: Schema.optionalKey(Schema.Array(Schema.String)),
  includeInPrompt: Schema.optionalKey(Schema.Boolean),
  prompted: Schema.optionalKey(Schema.Boolean),
  presentationSeen: Schema.optionalKey(Schema.Boolean),
  githubToken: Schema.optionalKey(Schema.String),
  githubAccount: Schema.optionalKey(BackupGitHubAccountSchema),
})

const BackupMemoryItemSchema = Schema.Struct({
  id: Schema.String,
  content: Schema.String,
  category: Schema.Literals(["preference", "fact", "rule", "decision"]),
  scope: Schema.Literals(["global", "project"]),
  projectKey: Schema.optionalKey(Schema.String),
  projectDirectory: Schema.optionalKey(Schema.String),
  projectName: Schema.optionalKey(Schema.String),
  enabled: Schema.Boolean,
  pinned: Schema.optionalKey(Schema.Boolean),
  source: Schema.Literals(["auto", "manual", "assistant", "digest"]),
  sourceModel: Schema.optionalKey(Schema.String),
  sourceSessionId: Schema.optionalKey(Schema.String),
  hits: Schema.Number,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
})

const BackupMemorySchema = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  autoCapture: Schema.optionalKey(Schema.Boolean),
  maxInjectedChars: Schema.optionalKey(Schema.Number),
  prompted: Schema.optionalKey(Schema.Boolean),
  items: Schema.optionalKey(Schema.Array(BackupMemoryItemSchema)),
})

const DesktopBackupFileSchema = Schema.Struct({
  version: Schema.optionalKey(Schema.Number),
  updatedAt: Schema.optionalKey(Schema.Number),
  locale: Schema.optionalKey(Schema.String),
  profile: Schema.optionalKey(BackupProfileSchema),
  memory: Schema.optionalKey(BackupMemorySchema),
})

const decodeDesktopBackupFile = Schema.decodeUnknownOption(Schema.fromJsonString(DesktopBackupFileSchema))
const decodeOpencodeRootJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)))
const decodeJsonString = Schema.decodeUnknownOption(Schema.String)

export function resolveDesktopBackupPath(): string {
  const xdgConfig = process.env.XDG_CONFIG_HOME?.trim()
  const baseDir = xdgConfig ? path.join(xdgConfig, "larpcode") : path.join(os.homedir(), ".larpcode")

  return path.join(baseDir, "desktop-profile.json")
}

/** Recovers nickname and GitHub PAT stored in opencode.json / opencode.jsonc when desktop backup has none. */
export function extractProfileRecoveryFromOpencodeConfig(rawJsonc: string): {
  readonly nickname?: string
  readonly githubToken?: string
} {
  const cleaned = stripJsoncToJson(rawJsonc)
  const decoded = decodeOpencodeRootJson(cleaned)

  if (Option.isNone(decoded)) return {}

  const root = decoded.value
  const usernameOpt = decodeJsonString(root.username)
  const nickname = Option.isSome(usernameOpt) ? usernameOpt.value.trim() || undefined : undefined

  const mcpMap = toJsonMap(root.mcp)
  const serversMap = toJsonMap(mcpMap.get("servers"))
  const githubMap = toJsonMap(serversMap.get("github"))
  const headersMap = toJsonMap(githubMap.get("headers"))
  const authOpt = decodeJsonString(headersMap.get("Authorization") ?? headersMap.get("authorization"))
  const rawAuth = Option.isSome(authOpt) ? authOpt.value.trim() : ""
  const token = rawAuth.replace(/^Bearer\s+/i, "").trim() || undefined

  return { nickname, githubToken: token }
}

function readOpencodeRecoverySync(): { readonly nickname?: string; readonly githubToken?: string } {
  const configDir = resolveOpencodeConfigDir()
  const jsoncPath = path.join(configDir, "opencode.jsonc")
  const jsonPath = path.join(configDir, "opencode.json")
  const target = fsSync.existsSync(jsoncPath) ? jsoncPath : fsSync.existsSync(jsonPath) ? jsonPath : undefined

  if (!target) return {}

  try {
    return extractProfileRecoveryFromOpencodeConfig(fsSync.readFileSync(target, "utf8"))
  } catch {
    return {}
  }
}

function normalizeLocaleValue(raw: string | undefined): string | undefined {
  const clean = raw?.trim()
  return clean && clean.length > 0 ? clean : undefined
}

function cloneGitHubAccount(
  account: typeof BackupGitHubAccountSchema.Type | undefined,
): DesktopBackupGitHubAccount | undefined {
  if (!account) return undefined

  const result: DesktopBackupGitHubAccount = {
    login: account.login,
    avatarUrl: account.avatarUrl,
    htmlUrl: account.htmlUrl,
    scopes: [...account.scopes],
  }

  if (account.name) result.name = account.name
  if (account.bio) result.bio = account.bio
  if (account.verifiedAt !== undefined) result.verifiedAt = account.verifiedAt

  return result
}

function cloneBackupProfile(
  profile: typeof BackupProfileSchema.Type | undefined,
): DesktopBackupState["profile"] | undefined {
  if (!profile) return undefined

  const result: NonNullable<DesktopBackupState["profile"]> = {}
  if (profile.nickname) result.nickname = profile.nickname
  if (profile.avatar) result.avatar = profile.avatar
  if (profile.banner) result.banner = profile.banner
  if (profile.bannerImage) result.bannerImage = profile.bannerImage
  if (profile.status) result.status = profile.status
  if (profile.statusText) result.statusText = profile.statusText
  if (profile.bio) result.bio = profile.bio
  if (profile.stack && profile.stack.length > 0) result.stack = [...profile.stack]
  if (profile.includeInPrompt !== undefined) result.includeInPrompt = profile.includeInPrompt
  if (profile.prompted !== undefined) result.prompted = profile.prompted
  if (profile.presentationSeen !== undefined) result.presentationSeen = profile.presentationSeen
  if (profile.githubToken) result.githubToken = profile.githubToken
  const githubAccount = cloneGitHubAccount(profile.githubAccount)
  if (githubAccount) result.githubAccount = githubAccount

  return result
}

function cloneBackupMemoryItem(item: typeof BackupMemoryItemSchema.Type) {
  const result: NonNullable<NonNullable<DesktopBackupState["memory"]>["items"]>[number] = {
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

  if (item.projectKey) result.projectKey = item.projectKey
  if (item.projectDirectory) result.projectDirectory = item.projectDirectory
  if (item.projectName) result.projectName = item.projectName
  if (item.pinned !== undefined) result.pinned = item.pinned
  if (item.sourceModel) result.sourceModel = item.sourceModel
  if (item.sourceSessionId) result.sourceSessionId = item.sourceSessionId

  return result
}

function cloneBackupMemory(memory: typeof BackupMemorySchema.Type | undefined): DesktopBackupState["memory"] | undefined {
  if (!memory) return undefined

  const result: NonNullable<DesktopBackupState["memory"]> = {}
  if (memory.enabled !== undefined) result.enabled = memory.enabled
  if (memory.autoCapture !== undefined) result.autoCapture = memory.autoCapture
  if (memory.maxInjectedChars !== undefined) result.maxInjectedChars = memory.maxInjectedChars
  if (memory.prompted !== undefined) result.prompted = memory.prompted
  if (memory.items) result.items = memory.items.map(cloneBackupMemoryItem)

  return result
}

function mergeRecoveredProfile(
  stored: DesktopBackupState["profile"] | undefined,
  recovered: { readonly nickname?: string; readonly githubToken?: string },
): DesktopBackupState["profile"] | undefined {
  if (stored?.prompted || (!recovered.nickname && !recovered.githubToken)) return stored

  const next: NonNullable<DesktopBackupState["profile"]> = stored ? { ...stored } : {}
  if (!next.nickname && recovered.nickname) next.nickname = recovered.nickname
  if (!next.githubToken && recovered.githubToken) next.githubToken = recovered.githubToken
  if (next.nickname || next.githubToken) next.prompted = true

  return next
}

export function mergeDesktopBackup(
  existing: DesktopBackupState,
  patch: DesktopBackupState,
  now = Date.now(),
): {
  readonly version: 1
  readonly updatedAt: number
  readonly locale?: string
  readonly profile?: DesktopBackupState["profile"]
  readonly memory?: DesktopBackupState["memory"]
} {
  const locale = normalizeLocaleValue(patch.locale) ?? normalizeLocaleValue(existing.locale)
  const profile = patch.profile !== undefined ? patch.profile : existing.profile
  const memory = patch.memory !== undefined ? patch.memory : existing.memory

  const result: {
    version: 1
    updatedAt: number
    locale?: string
    profile?: DesktopBackupState["profile"]
    memory?: DesktopBackupState["memory"]
  } = {
    version: 1,
    updatedAt: now,
  }

  if (locale) result.locale = locale
  if (profile) result.profile = profile
  if (memory) result.memory = memory

  return result
}

/** Reads the durable desktop backup file synchronously, falling back to opencode.json recovery when needed. */
export function readDesktopBackupSync(): DesktopBackupState {
  const filePath = resolveDesktopBackupPath()
  const parsed: DesktopBackupState = {}

  if (fsSync.existsSync(filePath)) {
    try {
      const raw = fsSync.readFileSync(filePath, "utf8")
      const decoded = decodeDesktopBackupFile(raw)

      if (Option.isSome(decoded)) {
        const locale = normalizeLocaleValue(decoded.value.locale)
        const profile = cloneBackupProfile(decoded.value.profile)
        const memory = cloneBackupMemory(decoded.value.memory)
        if (locale) parsed.locale = locale
        if (profile) parsed.profile = profile
        if (memory) parsed.memory = memory
      }
    } catch {
      delete parsed.locale
      delete parsed.profile
      delete parsed.memory
    }
  }

  const recovered = readOpencodeRecoverySync()
  const mergedProfile = mergeRecoveredProfile(parsed.profile, recovered)
  if (mergedProfile) parsed.profile = mergedProfile

  return parsed
}

/** Reads the durable home backup state (locale, profile, GitHub, cross-session memory). */
export const readDesktopBackup = (): Effect.Effect<DesktopBackupState> =>
  Effect.sync(() => readDesktopBackupSync())

/** Atomically writes durable user preferences into ~/.larpcode/desktop-profile.json. */
export const writeDesktopBackup = (input: DesktopBackupState): Effect.Effect<{ readonly path: string }, Error> =>
  Effect.tryPromise({
    try: async () => {
      const filePath = resolveDesktopBackupPath()
      const existing = readDesktopBackupSync()
      const next = mergeDesktopBackup(existing, input)
      await fs.mkdir(path.dirname(filePath), { recursive: true })
      const tmpPath = `${filePath}.${process.pid}.tmp`
      await fs.writeFile(tmpPath, JSON.stringify(next, null, 2) + "\n", "utf8")
      await fs.rename(tmpPath, filePath)

      return { path: filePath }
    },
    catch: (error) => new Error(error instanceof Error ? error.message : String(error)),
  })
