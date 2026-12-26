export * as GeminiRuntime from "./runtime.js"

import { Option, Schema } from "effect"
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { constants, existsSync, statSync } from "node:fs"
import { access, chmod, copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

export interface CommandSpec {
  readonly command: string
  readonly prefixArgs: readonly string[]
  readonly useShell: boolean
  readonly source: "env" | "managed" | "bundled" | "path"
  readonly version?: string
}

export interface LocalAuthState {
  readonly authenticated: boolean
  readonly profileDir: string
  readonly email?: string
  readonly accessToken: string
  readonly refreshToken: string
  readonly expires: number
}

export interface AntigravityCliReleaseAsset {
  readonly version: string
  readonly url: string
  readonly sha512: string
  readonly executableName: string
  readonly format: "tar.gz" | "executable"
}

export const ANTIGRAVITY_MIN_VERSION = "1.5.0"
export const ANTIGRAVITY_APP_DATA_DIR = "antigravity-acp"
export const ANTIGRAVITY_TOKEN_FILE = "antigravity-oauth-token"
export const ANTIGRAVITY_LEGACY_TOKEN_FILE = "acp_token.json"
export const ANTIGRAVITY_MANIFEST_BASE = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests"
export const ANTIGRAVITY_DOWNLOAD_ORIGIN = "https://storage.googleapis.com/antigravity-public/antigravity-cli/"

const MANIFEST_TIMEOUT_MS = 10_000
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000
const MANIFEST_MAX_BYTES = 64 * 1024
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024
const ACTIVE_RELEASE_FILE = "active.json"
const RELEASE_RECORD_FILE = ".install-complete.json"
const WINDOWS_SSH_SENTINEL = "127.0.0.1 0 127.0.0.1 22"

const REMOVED_ENV_KEYS = new Set([
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_CLOUD_LOCATION",
  "GOOGLE_CLOUD_QUOTA_PROJECT",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GOOGLE_GENAI_USE_GCA",
  "GOOGLE_CLOUD_ACCESS_TOKEN",
  "GCLOUD_PROJECT",
  "CLOUDSDK_CORE_PROJECT",
  "AGY_ACP_CCPA_PROJECT",
  "AGY_ACP_ENABLE_OAUTH",
  "AGY_ACP_DEFAULT_MODEL",
  "GEMINI_HOME",
  "AGY_ACP_FORCE_FILE_STORAGE",
  "AGY_CLI_FORCE_FILE_TOKEN_STORAGE",
  "ANTIGRAVITY_HARNESS_PATH",
  "BROWSER",
  "PYTHONUNBUFFERED",
  "ELECTRON_RUN_AS_NODE",
  "CHROME_CRASHPAD_PIPE_NAME",
])

const NativeTokenSchema = Schema.fromJsonString(
  Schema.Struct({
    auth_method: Schema.optional(Schema.String),
    email: Schema.optional(Schema.String),
    token: Schema.optional(
      Schema.Struct({
        access_token: Schema.optional(Schema.String),
        expiry: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
        id_token: Schema.optional(Schema.String),
      }),
    ),
    access_token: Schema.optional(Schema.String),
    refresh_token: Schema.optional(Schema.String),
    expiry_date: Schema.optional(Schema.Finite),
    id_token: Schema.optional(Schema.String),
  }),
)

const AccountsFileSchema = Schema.fromJsonString(
  Schema.Struct({
    active: Schema.optional(Schema.NullOr(Schema.String)),
    old: Schema.optional(Schema.Array(Schema.String)),
  }),
)

const ReleaseRecordSchema = Schema.fromJsonString(
  Schema.Struct({
    releaseId: Schema.String,
    version: Schema.String,
    executableName: Schema.String,
    bytes: Schema.Finite,
  }),
)

const ActiveReleaseSchema = Schema.fromJsonString(
  Schema.Struct({
    releaseId: Schema.String,
  }),
)

export type VersionTriple = readonly [number, number, number]

export function parseVersionTriple(raw: string): VersionTriple | undefined {
  const match = raw.match(/(\d+)\.(\d+)\.(\d+)/)
  if (!match) return undefined
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function versionAtLeast(actual: VersionTriple, minimum: VersionTriple): boolean {
  if (actual[0] !== minimum[0]) return actual[0] > minimum[0]
  if (actual[1] !== minimum[1]) return actual[1] > minimum[1]
  return actual[2] >= minimum[2]
}

function larpcodeDataRoot(): string {
  const envData = process.env.LARPCODE_DATA_DIR?.trim() || process.env.OPENCODE_DATA_DIR?.trim()
  if (envData) return path.resolve(envData)
  const home = process.env.GEMINI_CLI_HOME?.trim()
  if (home) return path.resolve(home)
  return path.join(os.homedir(), ".larpcode")
}

export function profilesRoot(): string {
  return path.join(larpcodeDataRoot(), "antigravity", "profiles")
}

export function defaultProfileDir(): string {
  return path.join(profilesRoot(), "default")
}

export function profileDirForAccount(accountKey: string): string {
  const clean = accountKey.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")
  const safe = clean ? clean.slice(0, 48) : "default"
  return path.join(profilesRoot(), safe)
}

export function appDataDir(profileDir: string = defaultProfileDir()): string {
  return path.join(profileDir, ANTIGRAVITY_APP_DATA_DIR)
}

export function nativeTokenPath(profileDir: string = defaultProfileDir()): string {
  return path.join(appDataDir(profileDir), ANTIGRAVITY_TOKEN_FILE)
}

export function legacyTokenPath(profileDir: string = defaultProfileDir()): string {
  return path.join(appDataDir(profileDir), ANTIGRAVITY_LEGACY_TOKEN_FILE)
}

export function settingsPath(profileDir: string = defaultProfileDir()): string {
  return path.join(appDataDir(profileDir), "settings.json")
}

export function managedInstallRoot(): string {
  const toolsDir = process.env.OPENCODE_CLI_TOOLS_DIR?.trim()
  if (toolsDir) return path.join(path.resolve(toolsDir), "antigravity")
  return path.join(larpcodeDataRoot(), "antigravity-cli")
}

function candidateCliToolsDirs(): string[] {
  const dirs: string[] = []
  const envDir = process.env.OPENCODE_CLI_TOOLS_DIR?.trim()
  if (envDir) dirs.push(path.resolve(envDir))
  dirs.push(path.join(path.dirname(process.execPath), "cli-tools"))
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local")
    for (const appName of ["LarpCode", "Ivy", "OpenCode"]) {
      dirs.push(path.join(localAppData, "Programs", appName, "resources", "cli-tools"))
    }
  }
  return dirs
}

export function cliExecutableName(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "agy.exe" : "antigravity"
}

export function antigravityCliTarget(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  musl = hostUsesMusl(platform, arch),
): string | undefined {
  if (!["darwin", "linux", "win32"].includes(platform) || !["x64", "arm64"].includes(arch)) return undefined
  const osName = platform === "win32" ? "windows" : platform
  const archName = arch === "x64" ? "amd64" : arch
  return `${osName}_${archName}${platform === "linux" && musl ? "_musl" : ""}`
}

export function hostUsesMusl(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  exists: (target: string) => boolean = existsSync,
): boolean {
  if (platform !== "linux") return false
  const lib = arch === "arm64" ? "/lib/libc.musl-aarch64.so.1" : "/lib/libc.musl-x86_64.so.1"
  return exists(lib)
}

export function parseAntigravityCliRelease(
  value: unknown,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  musl = hostUsesMusl(platform, arch),
): AntigravityCliReleaseAsset | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const manifest = value as Record<string, unknown>
  const version = typeof manifest.version === "string" ? manifest.version.trim() : ""
  const url = typeof manifest.url === "string" ? manifest.url.trim() : ""
  const sha512 = typeof manifest.sha512 === "string" ? manifest.sha512.trim() : ""
  if (!/^\d+\.\d+\.\d+$/u.test(version) || !/^[a-fA-F0-9]{128}$/u.test(sha512)) return undefined
  const target = antigravityCliTarget(platform, arch, musl)
  if (!target) return undefined
  const parsedVersion = parseVersionTriple(version)
  const minVersion = parseVersionTriple(ANTIGRAVITY_MIN_VERSION)!
  if (!parsedVersion || !versionAtLeast(parsedVersion, minVersion)) return undefined
  const osSlug = platform === "darwin" ? "mac" : platform === "win32" ? "windows" : "linux"
  const cpuSlug = arch === "x64" ? "x64" : "arm64"
  const suffix = platform === "linux" && musl ? "_musl" : ""
  const ext = platform === "win32" ? "exe" : "tar.gz"
  const folder = `${platform === "win32" ? "windows" : platform}-${arch === "arm64" ? "arm" : "x64"}${suffix ? "-musl" : ""}`
  const prefix = `${ANTIGRAVITY_DOWNLOAD_ORIGIN}${version}-`
  const rest = url.startsWith(prefix) ? url.slice(prefix.length) : ""
  if (!/^\d+\//u.test(rest) || rest.replace(/^\d+\//u, "") !== `${folder}/cli_${osSlug}_${cpuSlug}${suffix}.${ext}`) {
    return undefined
  }
  return {
    version,
    url,
    sha512: sha512.toLowerCase(),
    executableName: cliExecutableName(platform),
    format: platform === "win32" ? "executable" : "tar.gz",
  }
}

export async function latestAntigravityCliRelease(
  options: {
    readonly fetchImpl?: typeof fetch
    readonly platform?: NodeJS.Platform
    readonly arch?: string
    readonly musl?: boolean
  } = {},
): Promise<AntigravityCliReleaseAsset | undefined> {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const musl = options.musl ?? hostUsesMusl(platform, arch)
  const target = antigravityCliTarget(platform, arch, musl)
  if (!target) return undefined
  const fetchFn = options.fetchImpl ?? fetch
  const response = await fetchFn(`${ANTIGRAVITY_MANIFEST_BASE}/${target}.json`, {
    redirect: "error",
    signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS),
  }).catch(() => undefined)
  if (!response?.ok) {
    void response?.body?.cancel().catch(() => undefined)
    return undefined
  }
  const declared = Number(response.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > MANIFEST_MAX_BYTES) {
    void response.body?.cancel().catch(() => undefined)
    return undefined
  }
  const text = await response.text().catch(() => "")
  if (!text || Buffer.byteLength(text, "utf8") > MANIFEST_MAX_BYTES) return undefined
  const parsed = Option.getOrUndefined(Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(text))
  return parseAntigravityCliRelease(parsed, platform, arch, musl)
}

export async function readActiveManagedCli(
  root: string = managedInstallRoot(),
  platform: NodeJS.Platform = process.platform,
): Promise<CommandSpec | undefined> {
  const activeRaw = await readFile(path.join(root, ACTIVE_RELEASE_FILE), "utf8").catch(() => undefined)
  if (!activeRaw) return undefined
  const active = Option.getOrUndefined(Schema.decodeUnknownOption(ActiveReleaseSchema)(activeRaw))
  if (!active || !/^[a-f0-9]{64}$/u.test(active.releaseId)) return undefined
  const releaseDir = path.join(root, "versions", active.releaseId)
  const recordRaw = await readFile(path.join(releaseDir, RELEASE_RECORD_FILE), "utf8").catch(() => undefined)
  if (!recordRaw) return undefined
  const record = Option.getOrUndefined(Schema.decodeUnknownOption(ReleaseRecordSchema)(recordRaw))
  if (!record || record.releaseId !== active.releaseId || record.executableName !== cliExecutableName(platform)) {
    return undefined
  }
  const executablePath = path.join(releaseDir, record.executableName)
  const info = await stat(executablePath).catch(() => undefined)
  if (!info?.isFile() || info.size !== record.bytes) return undefined
  if (platform !== "win32") {
    const ok = await access(executablePath, constants.X_OK)
      .then(() => true)
      .catch(() => false)
    if (!ok) return undefined
  }
  return {
    command: executablePath,
    prefixArgs: [],
    useShell: false,
    source: "managed",
    version: record.version,
  }
}

export async function probeCliVersion(command: string, prefixArgs: readonly string[] = []): Promise<string | undefined> {
  return new Promise((resolveVersion) => {
    execFile(
      command,
      [...prefixArgs, "--version"],
      { timeout: 10_000, maxBuffer: 64 * 1024, windowsHide: true, shell: needsWindowsShell(command) },
      (error, stdout, stderr) => {
        if (error) return resolveVersion(undefined)
        const text = `${stdout}\n${stderr}`.trim()
        const triple = parseVersionTriple(text)
        if (!triple) return resolveVersion(undefined)
        resolveVersion(`${triple[0]}.${triple[1]}.${triple[2]}`)
      },
    )
  })
}

async function resolvePathCli(name: string): Promise<string | undefined> {
  const finder = process.platform === "win32" ? "where.exe" : "which"
  return new Promise((resolvePath) => {
    execFile(finder, [name], { timeout: 5_000, windowsHide: true }, (error, stdout) => {
      if (error) return resolvePath(undefined)
      const first = stdout
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .find((line) => Boolean(line) && existsSync(line))
      resolvePath(first)
    })
  })
}

function versionSupported(version: string | undefined): boolean {
  if (!version) return false
  const parsed = parseVersionTriple(version)
  const minimum = parseVersionTriple(ANTIGRAVITY_MIN_VERSION)!
  return Boolean(parsed && versionAtLeast(parsed, minimum))
}

function needsWindowsShell(command: string): boolean {
  return process.platform === "win32" && /\.(?:cmd|bat)$/iu.test(command)
}

export function resolveAntigravityCommandSync(): CommandSpec | undefined {
  const override =
    process.env.LARPCODE_ANTIGRAVITY_CLI_PATH?.trim() ||
    process.env.OPENCODE_ANTIGRAVITY_CLI_PATH?.trim() ||
    process.env.AGY_CLI_PATH?.trim()
  if (override && existsSync(override)) {
    const command = path.resolve(override)
    return { command, prefixArgs: [], useShell: needsWindowsShell(command), source: "env" }
  }

  const exeName = cliExecutableName()
  for (const toolsDir of candidateCliToolsDirs()) {
    const direct = path.join(toolsDir, "antigravity", exeName)
    if (existsSync(direct)) {
      return { command: direct, prefixArgs: [], useShell: false, source: toolsDir === process.env.OPENCODE_CLI_TOOLS_DIR ? "managed" : "bundled" }
    }
  }

  const managedRoot = managedInstallRoot()
  const activeFile = path.join(managedRoot, ACTIVE_RELEASE_FILE)
  if (existsSync(activeFile)) {
    const activeRaw = statSync(activeFile).isFile() ? activeFile : undefined
    if (activeRaw) {
      const text = requireFsReadSync(activeRaw)
      const decoded = text ? Option.getOrUndefined(Schema.decodeUnknownOption(ActiveReleaseSchema)(text)) : undefined
      if (decoded) {
        const candidate = path.join(managedRoot, "versions", decoded.releaseId, exeName)
        if (existsSync(candidate)) {
          return { command: candidate, prefixArgs: [], useShell: false, source: "managed" }
        }
      }
    }
  }

  return undefined
}

function requireFsReadSync(filepath: string): string | undefined {
  const data = Bun.file(filepath)
  if (data.size <= 0) return undefined
  // Synchronous read during initial fallback probe; async callers use ensureAntigravityCli.
  const fsSync = requireNodeFs()
  return fsSync.readFileSync(filepath, "utf8")
}

function requireNodeFs() {
  return process.getBuiltinModule("node:fs")
}

export async function resolveExistingAntigravityCli(): Promise<CommandSpec | undefined> {
  const override =
    process.env.LARPCODE_ANTIGRAVITY_CLI_PATH?.trim() ||
    process.env.OPENCODE_ANTIGRAVITY_CLI_PATH?.trim() ||
    process.env.AGY_CLI_PATH?.trim()
  if (override && existsSync(override)) {
    const resolvedPath = path.resolve(override)
    const version = await probeCliVersion(resolvedPath)
    if (versionSupported(version)) {
      return { command: resolvedPath, prefixArgs: [], useShell: needsWindowsShell(resolvedPath), source: "env", version }
    }
  }

  const managed = await readActiveManagedCli()
  if (managed && versionSupported(managed.version)) return managed

  const exeName = cliExecutableName()
  for (const toolsDir of candidateCliToolsDirs()) {
    const candidate = path.join(toolsDir, "antigravity", exeName)
    if (!existsSync(candidate)) continue
    const version = await probeCliVersion(candidate)
    if (versionSupported(version)) {
      return { command: candidate, prefixArgs: [], useShell: false, source: "bundled", version }
    }
  }

  const candidates = process.platform === "win32" ? ["agy.exe", "agy", "antigravity.exe", "antigravity"] : ["antigravity", "agy"]
  for (const bin of candidates) {
    const found = await resolvePathCli(bin)
    if (!found) continue
    const version = await probeCliVersion(found)
    if (versionSupported(version)) {
      return { command: found, prefixArgs: [], useShell: needsWindowsShell(found), source: "path", version }
    }
  }

  return undefined
}

async function retryOnWindowsFileLock<T>(work: () => Promise<T>): Promise<T> {
  const delays = [150, 400, 900, 1800]
  for (let i = 0; i <= delays.length; i++) {
    const outcome = await work().then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    )
    if (outcome.ok) return outcome.value
    const code = typeof outcome.error === "object" && outcome.error && "code" in outcome.error ? String((outcome.error as { code?: unknown }).code) : ""
    const retryable = process.platform === "win32" && (code === "EPERM" || code === "EBUSY" || code === "EACCES")
    if (!retryable || i === delays.length) throw outcome.error
    await new Promise((resolveDelay) => setTimeout(resolveDelay, delays[i]))
  }
  throw new Error("Failed to install Antigravity CLI")
}

async function extractTarGzSingleExecutable(archivePath: string, destinationDir: string, executableName: string): Promise<void> {
  await new Promise<void>((resolveExtract, rejectExtract) => {
    execFile("tar", ["-xzf", archivePath, "-C", destinationDir], { timeout: 60_000, windowsHide: true }, (error) => {
      if (error) return rejectExtract(error)
      resolveExtract()
    })
  })
  const extractedPath = path.join(destinationDir, executableName)
  const info = await stat(extractedPath).catch(() => undefined)
  if (!info?.isFile() || info.size <= 0) {
    throw new Error(`Antigravity archive did not contain ${executableName}`)
  }
}

let installInFlight: Promise<CommandSpec> | undefined

export async function ensureAntigravityCli(
  options: {
    readonly root?: string
    readonly fetchImpl?: typeof fetch
  } = {},
): Promise<CommandSpec> {
  const existing = await resolveExistingAntigravityCli()
  if (existing) return existing
  if (installInFlight) return installInFlight

  installInFlight = installLatestAntigravityCli(options).finally(() => {
    installInFlight = undefined
  })
  return installInFlight
}

export async function installLatestAntigravityCli(
  options: {
    readonly root?: string
    readonly fetchImpl?: typeof fetch
  } = {},
): Promise<CommandSpec> {
  const release = await latestAntigravityCliRelease({ fetchImpl: options.fetchImpl })
  if (!release) {
    throw new Error(
      "Could not fetch the official Antigravity CLI manifest from Google. Check your internet connection or set LARPCODE_ANTIGRAVITY_CLI_PATH.",
    )
  }

  const root = options.root ?? managedInstallRoot()
  const releaseId = release.sha512.slice(0, 64)
  const alreadyInstalled = await readActiveManagedCli(root)
  if (alreadyInstalled && alreadyInstalled.version === release.version) return alreadyInstalled

  const versionsDir = path.join(root, "versions")
  const targetDir = path.join(versionsDir, releaseId)
  const existingVersion = await probeCliVersion(path.join(targetDir, release.executableName))
  if (existingVersion && versionSupported(existingVersion)) {
    await writeFile(path.join(root, ACTIVE_RELEASE_FILE), JSON.stringify({ releaseId }) + "\n", "utf8")
    return {
      command: path.join(targetDir, release.executableName),
      prefixArgs: [],
      useShell: false,
      source: "managed",
      version: existingVersion,
    }
  }

  await mkdir(versionsDir, { recursive: true, mode: 0o700 })
  const stagingDir = path.join(versionsDir, `.staging-${releaseId}-${Date.now()}`)
  await mkdir(stagingDir, { recursive: true, mode: 0o700 })

  const finishCleanup = async () => {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
  }

  const fetchFn = options.fetchImpl ?? fetch
  const archivePath = path.join(stagingDir, release.format === "executable" ? release.executableName : "archive.tar.gz")
  const response = await fetchFn(release.url, {
    redirect: "follow",
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  })
  if (!response.ok || !response.body) {
    await finishCleanup()
    throw new Error(`Failed to download Antigravity CLI (${response.status})`)
  }
  const resolvedUrl = response.url || release.url
  if (!resolvedUrl.startsWith(ANTIGRAVITY_DOWNLOAD_ORIGIN)) {
    void response.body.cancel().catch(() => undefined)
    await finishCleanup()
    throw new Error("Antigravity CLI download redirected outside Google's release origin")
  }

  const handle = await open(archivePath, "w", 0o700)
  const hash = createHash("sha512")
  let downloaded = 0
  const stream = response.body as unknown as AsyncIterable<Uint8Array>
  const writeResult = await (async () => {
    for await (const raw of stream) {
      const chunk = Buffer.from(raw)
      downloaded += chunk.length
      if (downloaded > MAX_DOWNLOAD_BYTES) {
        throw new Error("Antigravity CLI download exceeded 512 MB safety limit")
      }
      await handle.write(chunk, 0, chunk.length, null)
      hash.update(chunk)
    }
  })().then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, error }),
  )
  await handle.close()

  if (!writeResult.ok) {
    await finishCleanup()
    throw writeResult.error
  }

  if (hash.digest("hex") !== release.sha512) {
    await finishCleanup()
    throw new Error("Antigravity CLI checksum verification failed")
  }

  if (release.format === "tar.gz") {
    await extractTarGzSingleExecutable(archivePath, stagingDir, release.executableName)
    await rm(archivePath, { force: true }).catch(() => undefined)
  }

  const stagedExe = path.join(stagingDir, release.executableName)
  if (process.platform !== "win32") {
    await chmod(stagedExe, 0o755)
  }

  const probedVersion = await probeCliVersion(stagedExe)
  if (!versionSupported(probedVersion)) {
    await finishCleanup()
    throw new Error(`Downloaded Antigravity CLI reported unsupported version (${probedVersion ?? "unknown"})`)
  }

  const stagedStat = await stat(stagedExe)
  await writeFile(
    path.join(stagingDir, RELEASE_RECORD_FILE),
    JSON.stringify({
      releaseId,
      version: release.version,
      executableName: release.executableName,
      bytes: stagedStat.size,
    }) + "\n",
    "utf8",
  )

  await retryOnWindowsFileLock(async () => {
    await rm(targetDir, { recursive: true, force: true }).catch(() => undefined)
    await rename(stagingDir, targetDir)
  }).catch(async (err) => {
    // Copy fallback if rename hits cross-device or transient AV lock after retry
    await mkdir(targetDir, { recursive: true, mode: 0o755 })
    await copyFile(stagedExe, path.join(targetDir, release.executableName))
    await copyFile(path.join(stagingDir, RELEASE_RECORD_FILE), path.join(targetDir, RELEASE_RECORD_FILE))
    await finishCleanup()
    if (!existsSync(path.join(targetDir, release.executableName))) throw err
  })

  await writeFile(path.join(root, ACTIVE_RELEASE_FILE), JSON.stringify({ releaseId }) + "\n", "utf8")
  for (const name of await readdir(versionsDir).catch(() => [] as string[])) {
    if (name === releaseId || name.startsWith(".staging-")) continue
    await rm(path.join(versionsDir, name), { recursive: true, force: true }).catch(() => undefined)
  }

  return {
    command: path.join(targetDir, release.executableName),
    prefixArgs: [],
    useShell: false,
    source: "managed",
    version: probedVersion ?? release.version,
  }
}

export async function prepareProfileDir(profileDir: string = defaultProfileDir()): Promise<string> {
  const resolved = path.resolve(profileDir)
  const dataDir = appDataDir(resolved)
  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  await mkdir(path.join(resolved, "skills"), { recursive: true })
  await mkdir(path.join(dataDir, "skills"), { recursive: true })
  if (process.platform !== "win32") {
    await chmod(resolved, 0o700).catch(() => undefined)
    await chmod(dataDir, 0o700).catch(() => undefined)
  }
  await writeFile(
    settingsPath(resolved),
    JSON.stringify({ auth: { type: "oauth-personal" } }, null, 2) + "\n",
    "utf8",
  )
  return resolved
}

export function antigravityAcpArgs(profileDir: string = defaultProfileDir()): string[] {
  return ["acp", "--gemini-dir", path.resolve(profileDir), "--app-data-dir", ANTIGRAVITY_APP_DATA_DIR]
}

export function antigravityLoginArgs(profileDir: string = defaultProfileDir()): string[] {
  return ["acp", "--login", "--gemini-dir", path.resolve(profileDir), "--app-data-dir", ANTIGRAVITY_APP_DATA_DIR]
}

export function antigravityEnv(
  profileDir: string = defaultProfileDir(),
  options: { readonly login?: boolean; readonly defaultModel?: string } = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (REMOVED_ENV_KEYS.has(key.toUpperCase())) continue
    env[key] = value
  }
  env.GEMINI_HOME = path.resolve(profileDir)
  env.AGY_ACP_FORCE_FILE_STORAGE = "1"
  env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = "1"
  env.AGY_CLI_DISABLE_AUTO_UPDATE = "true"
  env.SSH_CONNECTION = process.env.SSH_CONNECTION?.trim() || WINDOWS_SSH_SENTINEL
  env.PYTHONUNBUFFERED = "1"
  if (options.defaultModel?.trim()) {
    env.AGY_ACP_DEFAULT_MODEL = options.defaultModel.trim()
  }
  if (options.login) {
    delete env.DISPLAY
    delete env.WAYLAND_DISPLAY
  }
  return env
}

function decodeJwtEmail(token: string | undefined): string | undefined {
  if (!token) return undefined
  const parts = token.split(".")
  if (parts.length !== 3 || !parts[1]) return undefined
  const json = Buffer.from(parts[1], "base64url").toString("utf8")
  const decoded = Option.getOrUndefined(
    Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ email: Schema.optional(Schema.String) })))(json),
  )
  const email = decoded?.email?.trim()
  return email || undefined
}

export async function readLocalAuthState(profileDir: string = defaultProfileDir()): Promise<LocalAuthState> {
  const resolved = path.resolve(profileDir)
  const [nativeRaw, legacyRaw, accountsRaw] = await Promise.all([
    readFile(nativeTokenPath(resolved), "utf8").catch(() => undefined),
    readFile(legacyTokenPath(resolved), "utf8").catch(() => undefined),
    readFile(path.join(appDataDir(resolved), "google_accounts.json"), "utf8").catch(() => undefined),
  ])

  const accounts = accountsRaw ? Option.getOrUndefined(Schema.decodeUnknownOption(AccountsFileSchema)(accountsRaw)) : undefined
  const fallbackEmail = typeof accounts?.active === "string" && accounts.active.trim() ? accounts.active.trim() : undefined

  const raw = nativeRaw ?? legacyRaw
  if (!raw) {
    return { authenticated: false, profileDir: resolved, email: fallbackEmail, accessToken: "", refreshToken: "", expires: 0 }
  }

  const parsed = Option.getOrUndefined(Schema.decodeUnknownOption(NativeTokenSchema)(raw))
  if (!parsed) {
    return { authenticated: false, profileDir: resolved, email: fallbackEmail, accessToken: "", refreshToken: "", expires: 0 }
  }

  const accessToken = (parsed.token?.access_token ?? parsed.access_token ?? "").trim()
  const refreshToken = (parsed.refresh_token ?? "").trim()
  const expiryRaw = parsed.token?.expiry ?? parsed.expiry_date
  const expires =
    typeof expiryRaw === "number" && Number.isFinite(expiryRaw)
      ? Math.max(0, Math.floor(expiryRaw))
      : typeof expiryRaw === "string" && Number.isFinite(Date.parse(expiryRaw))
        ? Math.max(0, Math.floor(Date.parse(expiryRaw)))
        : 0
  const idEmail = decodeJwtEmail(parsed.token?.id_token ?? parsed.id_token)
  const email = parsed.email?.trim() || idEmail || fallbackEmail
  const authenticated = Boolean(accessToken || refreshToken || nativeRaw)

  return {
    authenticated,
    profileDir: resolved,
    email,
    accessToken,
    refreshToken,
    expires,
  }
}

export async function clearLocalAuth(profileDir: string = defaultProfileDir()): Promise<void> {
  const resolved = path.resolve(profileDir)
  await Promise.all([
    rm(nativeTokenPath(resolved), { force: true, recursive: true }).catch(() => undefined),
    rm(legacyTokenPath(resolved), { force: true, recursive: true }).catch(() => undefined),
    rm(path.join(appDataDir(resolved), "google_accounts.json"), { force: true }).catch(() => undefined),
  ])
}

export async function removeProfileDir(profileDir: string): Promise<void> {
  const resolved = path.resolve(profileDir)
  if (!resolved.startsWith(path.resolve(profilesRoot()))) return
  await rm(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 }).catch(() => undefined)
}
