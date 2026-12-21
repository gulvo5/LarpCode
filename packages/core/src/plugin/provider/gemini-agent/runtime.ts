export * as GeminiRuntime from "./runtime.js"

import { Option, Schema } from "effect"
import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

export interface CommandSpec {
  readonly command: string
  readonly prefixArgs: readonly string[]
  readonly useShell: boolean
}

export interface LocalAuthState {
  readonly authenticated: boolean
  readonly email?: string
  readonly accessToken: string
  readonly refreshToken: string
  readonly expires: number
}

export interface SaveLocalAuthInput {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly expires: number
  readonly scope?: string
  readonly tokenType?: string
  readonly idToken?: string
  readonly email?: string
}

const OAuthCredsSchema = Schema.fromJsonString(
  Schema.Struct({
    access_token: Schema.optional(Schema.String),
    refresh_token: Schema.optional(Schema.String),
    expiry_date: Schema.optional(Schema.Finite),
  }),
)

const GoogleAccountsSchema = Schema.fromJsonString(
  Schema.Struct({
    active: Schema.optional(Schema.NullOr(Schema.String)),
    old: Schema.optional(Schema.Array(Schema.String)),
  }),
)

const SettingsSchema = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

export function configDir(): string {
  const override = process.env.GEMINI_CLI_HOME?.trim()
  return path.join(override || os.homedir(), ".gemini")
}

export function oauthCredsPath(): string {
  return path.join(configDir(), "oauth_creds.json")
}

export function accountsPath(): string {
  return path.join(configDir(), "google_accounts.json")
}

export function settingsPath(): string {
  return path.join(configDir(), "settings.json")
}

function candidateCliToolsDirs(): string[] {
  const dirs: string[] = []
  const envDir = process.env.OPENCODE_CLI_TOOLS_DIR?.trim()
  if (envDir) dirs.push(envDir)
  dirs.push(path.join(path.dirname(process.execPath), "cli-tools"))
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local")
    for (const appName of ["LarpCode", "Ivy", "OpenCode"]) {
      dirs.push(path.join(localAppData, "Programs", appName, "resources", "cli-tools"))
    }
  }
  return dirs
}

function resolveNodeRuntime(cliToolsDir?: string): string {
  const binName = process.platform === "win32" ? "node.exe" : "node"
  if (cliToolsDir) {
    const bundled = path.join(cliToolsDir, binName)
    if (existsSync(bundled)) return bundled
  }
  for (const toolsDir of candidateCliToolsDirs()) {
    const packagedNode = path.join(toolsDir, binName)
    if (existsSync(packagedNode)) return packagedNode
  }
  return "node"
}

export function resolveGeminiCommand(): CommandSpec {
  for (const toolsDir of candidateCliToolsDirs()) {
    const packagedEntry = path.join(toolsDir, "gemini-cli", "bundle", "gemini.js")
    if (existsSync(packagedEntry)) {
      return {
        command: resolveNodeRuntime(toolsDir),
        prefixArgs: [packagedEntry],
        useShell: false,
      }
    }
  }

  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 8; i++) {
    const bundleEntry = path.join(dir, "node_modules", "@google", "gemini-cli", "bundle", "gemini.js")
    if (existsSync(bundleEntry)) {
      return {
        command: resolveNodeRuntime(),
        prefixArgs: [bundleEntry],
        useShell: false,
      }
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  return {
    command: "gemini",
    prefixArgs: [],
    useShell: process.platform === "win32",
  }
}

export function geminiEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  // Force file-backed oauth_creds.json instead of headless OS keychain backends
  // so credentials stay detectable and reusable across LarpCode restarts.
  delete env.GEMINI_FORCE_ENCRYPTED_FILE_STORAGE
  // Avoid double-spawning a relaunched Node wrapper that pauses piped stdin in ACP mode.
  env.GEMINI_CLI_NO_RELAUNCH = "1"
  return env
}

export async function readLocalAuthState(): Promise<LocalAuthState> {
  const envToken = process.env.GOOGLE_CLOUD_ACCESS_TOKEN?.trim()
  if (process.env.GOOGLE_GENAI_USE_GCA && envToken) {
    return {
      authenticated: true,
      accessToken: envToken,
      refreshToken: "",
      expires: 0,
    }
  }

  const [credsRaw, accountsRaw] = await Promise.all([
    readFile(oauthCredsPath(), "utf8").catch(() => undefined),
    readFile(accountsPath(), "utf8").catch(() => undefined),
  ])

  const accounts = accountsRaw ? Option.getOrUndefined(Schema.decodeUnknownOption(GoogleAccountsSchema)(accountsRaw)) : undefined
  const email = typeof accounts?.active === "string" && accounts.active.trim() ? accounts.active.trim() : undefined

  if (!credsRaw) {
    return { authenticated: false, email, accessToken: "", refreshToken: "", expires: 0 }
  }

  const creds = Option.getOrUndefined(Schema.decodeUnknownOption(OAuthCredsSchema)(credsRaw))
  if (!creds) {
    return { authenticated: false, email, accessToken: "", refreshToken: "", expires: 0 }
  }

  const refreshToken = typeof creds.refresh_token === "string" ? creds.refresh_token.trim() : ""
  const accessToken = typeof creds.access_token === "string" ? creds.access_token.trim() : ""
  const expiryRaw = typeof creds.expiry_date === "number" && Number.isFinite(creds.expiry_date) ? creds.expiry_date : 0
  const validAccess = Boolean(accessToken) && (expiryRaw === 0 || expiryRaw > Date.now() + 60_000)
  const authenticated = Boolean(refreshToken) || validAccess

  return {
    authenticated,
    email,
    accessToken,
    refreshToken,
    expires: Math.max(0, Math.floor(expiryRaw)),
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {}
}

export async function ensureOAuthPersonalSettings(): Promise<void> {
  const dir = configDir()
  await mkdir(dir, { recursive: true })
  const file = settingsPath()
  const raw = await readFile(file, "utf8").catch(() => undefined)
  const existing = raw ? (Option.getOrUndefined(Schema.decodeUnknownOption(SettingsSchema)(raw)) ?? {}) : {}

  const security = asRecord(existing.security)
  const auth = asRecord(security.auth)
  if (auth.selectedType === "oauth-personal") return

  auth.selectedType = "oauth-personal"
  security.auth = auth
  const next = { ...existing, security }
  await writeFile(file, JSON.stringify(next, null, 2) + "\n", "utf8")
}

export async function saveLocalAuth(input: SaveLocalAuthInput): Promise<void> {
  const dir = configDir()
  await mkdir(dir, { recursive: true })

  const existingRaw = await readFile(oauthCredsPath(), "utf8").catch(() => undefined)
  const existingParsed = existingRaw
    ? Option.getOrUndefined(Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))(existingRaw))
    : undefined

  const creds = {
    ...(existingParsed ?? {}),
    access_token: input.accessToken,
    ...(input.refreshToken ? { refresh_token: input.refreshToken } : {}),
    expiry_date: Math.max(0, Math.floor(input.expires)),
    ...(input.scope ? { scope: input.scope } : {}),
    ...(input.tokenType ? { token_type: input.tokenType } : {}),
    ...(input.idToken ? { id_token: input.idToken } : {}),
  }
  await writeFile(oauthCredsPath(), JSON.stringify(creds, null, 2) + "\n", "utf8")

  const cleanEmail = input.email?.trim()
  if (cleanEmail) {
    const accountsRaw = await readFile(accountsPath(), "utf8").catch(() => undefined)
    const accountsParsed = accountsRaw ? Option.getOrUndefined(Schema.decodeUnknownOption(GoogleAccountsSchema)(accountsRaw)) : undefined
    const previousActive = accountsParsed?.active?.trim()
    const existingOld = accountsParsed?.old ? [...accountsParsed.old] : []
    const old =
      previousActive && previousActive !== cleanEmail && !existingOld.includes(previousActive)
        ? [...existingOld, previousActive]
        : existingOld
    await writeFile(accountsPath(), JSON.stringify({ active: cleanEmail, old }, null, 2) + "\n", "utf8")
  }

  await ensureOAuthPersonalSettings()
}

export async function clearLocalAuth(): Promise<void> {
  await Promise.all([
    rm(oauthCredsPath(), { force: true }).catch(() => undefined),
    rm(accountsPath(), { force: true }).catch(() => undefined),
  ])
}
