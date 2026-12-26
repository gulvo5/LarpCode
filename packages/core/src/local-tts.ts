export * as LocalTts from "./local-tts.js"

import { Option, Schema } from "effect"
import { execFile, spawn } from "node:child_process"
import fsSync from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

export type LocalTtsInstallPhase =
  | "idle"
  | "downloading_runtime"
  | "extracting_runtime"
  | "downloading_model"
  | "configuring_bots"
  | "ready"
  | "error"

export interface LocalVoiceCatalogEntry {
  readonly id: string
  readonly name: string
  readonly language: string
  readonly languageLabel: string
  readonly gender: "female" | "male" | "multi"
  readonly quality: "high" | "medium" | "low"
  readonly sizeBytes: number
  readonly onnxPath: string
  readonly jsonPath: string
  readonly recommended: boolean
  readonly speakers: number
  readonly description: string
}

export interface LocalVoiceModelInfo extends LocalVoiceCatalogEntry {
  readonly installed: boolean
}

export interface LocalTtsTaskSnapshot {
  readonly phase: LocalTtsInstallPhase
  readonly percent?: number
  readonly detail?: string
  readonly modelID?: string
  readonly downloadedBytes?: number
  readonly totalBytes?: number
  readonly error?: string
  readonly updatedAt: number
}

export interface LocalTtsConfig {
  readonly autoDownload: boolean
  readonly defaultVoice?: string
}

export interface LocalTtsStatusSnapshot {
  readonly runtimeInstalled: boolean
  readonly runtimePath?: string
  readonly modelsDir: string
  readonly autoDownload: boolean
  readonly defaultVoice?: string
  readonly task: LocalTtsTaskSnapshot
  readonly models: readonly LocalVoiceModelInfo[]
}

const PIPER_RELEASE_TAG = "2023.11.14-2"
const HF_VOICES_BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/main"
const HF_VOICES_INDEX_URL = `${HF_VOICES_BASE}/voices.json`
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000
const SYNTHESIS_TIMEOUT_MS = 45_000

export const STARTER_BEST_VOICE_IDS = [
  "ru_RU-dmitri-medium",
  "ru_RU-irina-medium",
  "en_US-lessac-high",
] as const

export const BEST_LOCAL_VOICE_CATALOG: readonly LocalVoiceCatalogEntry[] = [
  {
    id: "ru_RU-dmitri-medium",
    name: "Dmitri (Русский)",
    language: "ru",
    languageLabel: "Русский",
    gender: "male",
    quality: "medium",
    sizeBytes: 63_210_858,
    onnxPath: "ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium.onnx",
    jsonPath: "ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium.onnx.json",
    recommended: true,
    speakers: 1,
    description: "Чёткий мужской русскоязычный нейросетевой голос для ассистентов и координаторов",
  },
  {
    id: "ru_RU-irina-medium",
    name: "Irina (Русский)",
    language: "ru",
    languageLabel: "Русский",
    gender: "female",
    quality: "medium",
    sizeBytes: 63_240_860,
    onnxPath: "ru/ru_RU/irina/medium/ru_RU-irina-medium.onnx",
    jsonPath: "ru/ru_RU/irina/medium/ru_RU-irina-medium.onnx.json",
    recommended: true,
    speakers: 1,
    description: "Естественный женский русский голос для голосовых звонков и озвучки ответов",
  },
  {
    id: "ru_RU-natasha-medium",
    name: "Natasha (Русский)",
    language: "ru",
    languageLabel: "Русский",
    gender: "female",
    quality: "medium",
    sizeBytes: 63_210_858,
    onnxPath: "ru/ru_RU/natasha/medium/ru_RU-natasha-medium.onnx",
    jsonPath: "ru/ru_RU/natasha/medium/ru_RU-natasha-medium.onnx.json",
    recommended: true,
    speakers: 1,
    description: "Мягкий выразительный женский русский голос для длинного текста",
  },
  {
    id: "ru_RU-denis-medium",
    name: "Denis (Русский)",
    language: "ru",
    languageLabel: "Русский",
    gender: "male",
    quality: "medium",
    sizeBytes: 63_210_858,
    onnxPath: "ru/ru_RU/denis/medium/ru_RU-denis-medium.onnx",
    jsonPath: "ru/ru_RU/denis/medium/ru_RU-denis-medium.onnx.json",
    recommended: false,
    speakers: 1,
    description: "Энергичный мужской русский голос (хорошо подходит для @dev и @scout)",
  },
  {
    id: "ru_RU-ruslan-medium",
    name: "Ruslan (Русский)",
    language: "ru",
    languageLabel: "Русский",
    gender: "male",
    quality: "medium",
    sizeBytes: 63_210_858,
    onnxPath: "ru/ru_RU/ruslan/medium/ru_RU-ruslan-medium.onnx",
    jsonPath: "ru/ru_RU/ruslan/medium/ru_RU-ruslan-medium.onnx.json",
    recommended: false,
    speakers: 1,
    description: "Глубокий спокойный мужской русский голос в стиле диктора",
  },
  {
    id: "en_US-lessac-high",
    name: "Lessac HD (English)",
    language: "en",
    languageLabel: "English US",
    gender: "female",
    quality: "high",
    sizeBytes: 113_893_888,
    onnxPath: "en/en_US/lessac/high/en_US-lessac-high.onnx",
    jsonPath: "en/en_US/lessac/high/en_US-lessac-high.onnx.json",
    recommended: true,
    speakers: 1,
    description: "Studio HD English female voice with natural prosody and clarity",
  },
  {
    id: "en_US-ryan-high",
    name: "Ryan HD (English)",
    language: "en",
    languageLabel: "English US",
    gender: "male",
    quality: "high",
    sizeBytes: 120_829_036,
    onnxPath: "en/en_US/ryan/high/en_US-ryan-high.onnx",
    jsonPath: "en/en_US/ryan/high/en_US-ryan-high.onnx.json",
    recommended: true,
    speakers: 1,
    description: "Expressive studio HD English male narrator voice",
  },
  {
    id: "en_GB-cori-high",
    name: "Cori HD (British)",
    language: "en",
    languageLabel: "English UK",
    gender: "female",
    quality: "high",
    sizeBytes: 114_225_523,
    onnxPath: "en/en_GB/cori/high/en_GB-cori-high.onnx",
    jsonPath: "en/en_GB/cori/high/en_GB-cori-high.onnx.json",
    recommended: true,
    speakers: 1,
    description: "Crisp studio British English female voice (HD)",
  },
  {
    id: "en_US-amy-medium",
    name: "Amy (English)",
    language: "en",
    languageLabel: "English US",
    gender: "female",
    quality: "medium",
    sizeBytes: 63_210_858,
    onnxPath: "en/en_US/amy/medium/en_US-amy-medium.onnx",
    jsonPath: "en/en_US/amy/medium/en_US-amy-medium.onnx.json",
    recommended: false,
    speakers: 1,
    description: "Lightweight warm English female voice for low-latency replies",
  },
  {
    id: "en_US-ljspeech-high",
    name: "LJSpeech HD (English)",
    language: "en",
    languageLabel: "English US",
    gender: "female",
    quality: "high",
    sizeBytes: 114_225_523,
    onnxPath: "en/en_US/ljspeech/high/en_US-ljspeech-high.onnx",
    jsonPath: "en/en_US/ljspeech/high/en_US-ljspeech-high.onnx.json",
    recommended: false,
    speakers: 1,
    description: "Clean audiobook-trained US English HD voice",
  },
  {
    id: "en_US-libritts-high",
    name: "LibriTTS HD (Multi-speaker)",
    language: "en",
    languageLabel: "English US",
    gender: "multi",
    quality: "high",
    sizeBytes: 136_635_904,
    onnxPath: "en/en_US/libritts/high/en_US-libritts-high.onnx",
    jsonPath: "en/en_US/libritts/high/en_US-libritts-high.onnx.json",
    recommended: false,
    speakers: 904,
    description: "904-speaker US English HD model for distinct multi-character voices",
  },
  {
    id: "en_US-hfc_female-medium",
    name: "HFC Female (English)",
    language: "en",
    languageLabel: "English US",
    gender: "female",
    quality: "medium",
    sizeBytes: 63_210_858,
    onnxPath: "en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx",
    jsonPath: "en/en_US/hfc_female/medium/en_US-hfc_female-medium.onnx.json",
    recommended: false,
    speakers: 1,
    description: "Clear conversational US English female voice",
  },
  {
    id: "en_US-hfc_male-medium",
    name: "HFC Male (English)",
    language: "en",
    languageLabel: "English US",
    gender: "male",
    quality: "medium",
    sizeBytes: 63_210_858,
    onnxPath: "en/en_US/hfc_male/medium/en_US-hfc_male-medium.onnx",
    jsonPath: "en/en_US/hfc_male/medium/en_US-hfc_male-medium.onnx.json",
    recommended: false,
    speakers: 1,
    description: "Steady conversational US English male voice",
  },
]

const StoredConfigSchema = Schema.fromJsonString(
  Schema.Struct({
    autoDownload: Schema.optionalKey(Schema.Boolean),
    defaultVoice: Schema.optionalKey(Schema.String),
  }),
)

const decodeStoredConfig = Schema.decodeUnknownOption(StoredConfigSchema)

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  "github.com",
  "api.github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "huggingface.co",
  "hf.co",
  "cdn-lfs.huggingface.co",
  "cdn-lfs-us-1.huggingface.co",
])

let taskSnapshot: LocalTtsTaskSnapshot = {
  phase: "idle",
  updatedAt: Date.now(),
}

let activeInstallPromise: Promise<LocalTtsStatusSnapshot> | undefined
let cachedRemoteCatalog: readonly LocalVoiceCatalogEntry[] | undefined
let cachedRemoteAt = 0
let pendingRemoteCatalog: Promise<readonly LocalVoiceCatalogEntry[]> | undefined

const JsonRecordSchema = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
const decodeJsonRecord = Schema.decodeUnknownOption(JsonRecordSchema)

/** Removes multi-codepoint phoneme_id_map keys added in piper 1.5.0 configs that crash standalone piper C++ binaries. */
export function sanitizePiperConfigJson(raw: string): { readonly json: string; readonly removedKeys: readonly string[] } {
  const decoded = decodeJsonRecord(raw)
  if (Option.isNone(decoded)) return { json: raw, removedKeys: [] }

  const rawMap = decoded.value.phoneme_id_map
  if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) {
    return { json: raw, removedKeys: [] }
  }

  const filteredMap: Record<string, unknown> = {}
  const removedKeys: string[] = []
  for (const [key, value] of Object.entries(rawMap)) {
    if (Array.from(key).length === 1) {
      filteredMap[key] = value
      continue
    }
    removedKeys.push(key)
  }

  if (removedKeys.length === 0) return { json: raw, removedKeys: [] }

  return {
    json: JSON.stringify({ ...decoded.value, phoneme_id_map: filteredMap }, null, 2),
    removedKeys,
  }
}

/** Upgrades a downloaded Piper `.onnx.json` on disk in place so legacy C++ `piper` runtime loads it without crashing. */
export async function sanitizePiperModelConfig(jsonPath: string): Promise<boolean> {
  const raw = await fs.readFile(jsonPath, "utf8").catch(() => "")
  if (!raw) return false
  const cleaned = sanitizePiperConfigJson(raw)
  if (cleaned.removedKeys.length === 0) return false
  const tmpPath = `${jsonPath}.clean.${process.pid}.tmp`
  await fs.writeFile(tmpPath, cleaned.json, "utf8")
  await fs.rename(tmpPath, jsonPath)
  return true
}

function updateTask(next: Omit<LocalTtsTaskSnapshot, "updatedAt">): void {
  taskSnapshot = {
    ...next,
    updatedAt: Date.now(),
  }
}

export function getTtsRootDir(): string {
  return path.join(os.homedir(), ".larpcode", "tts")
}

export function getTtsBinDir(): string {
  return path.join(getTtsRootDir(), "bin", "piper")
}

export function getTtsModelsDir(): string {
  return path.join(getTtsRootDir(), "models")
}

function getConfigPath(): string {
  return path.join(getTtsRootDir(), "config.json")
}

/** Verifies that a Piper binary/model download target uses HTTPS on trusted GitHub or HuggingFace hosts. */
export function isAllowedTtsDownloadUrl(raw: string): boolean {
  const parsed = URL.parse(raw)
  if (!parsed || parsed.protocol !== "https:") return false
  const host = parsed.hostname.toLowerCase()
  if (ALLOWED_DOWNLOAD_HOSTS.has(host)) return true
  return (
    host.endsWith(".github.com") ||
    host.endsWith(".githubusercontent.com") ||
    host.endsWith(".huggingface.co") ||
    host.endsWith(".hf.co")
  )
}

export async function readConfig(): Promise<LocalTtsConfig> {
  const raw = await fs.readFile(getConfigPath(), "utf8").catch(() => "")
  if (!raw) return { autoDownload: true }
  const decoded = decodeStoredConfig(raw)
  if (Option.isNone(decoded)) return { autoDownload: true }
  return {
    autoDownload: decoded.value.autoDownload ?? true,
    ...(decoded.value.defaultVoice?.trim() ? { defaultVoice: decoded.value.defaultVoice.trim() } : {}),
  }
}

export async function saveConfig(patch: Partial<LocalTtsConfig>): Promise<LocalTtsConfig> {
  const prev = await readConfig()
  const next: LocalTtsConfig = {
    autoDownload: patch.autoDownload ?? prev.autoDownload,
    ...(patch.defaultVoice !== undefined
      ? patch.defaultVoice.trim()
        ? { defaultVoice: patch.defaultVoice.trim() }
        : {}
      : prev.defaultVoice
        ? { defaultVoice: prev.defaultVoice }
        : {}),
  }
  await fs.mkdir(getTtsRootDir(), { recursive: true })
  await fs.writeFile(getConfigPath(), JSON.stringify(next, null, 2), "utf8")
  return next
}

async function findExecutableRecursive(dir: string, targetNames: ReadonlySet<string>): Promise<string | undefined> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isFile() && targetNames.has(entry.name.toLowerCase())) return full
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const nested = await findExecutableRecursive(path.join(dir, entry.name), targetNames)
    if (nested) return nested
  }
  return undefined
}

export async function resolvePiperExecutable(): Promise<string | undefined> {
  const targets = process.platform === "win32" ? new Set(["piper.exe"]) : new Set(["piper"])
  const local = await findExecutableRecursive(getTtsBinDir(), targets)
  if (local) return local

  const lookup = process.platform === "win32" ? "where" : "which"
  const cmdName = process.platform === "win32" ? "piper.exe" : "piper"
  const found = await new Promise<string | undefined>((resolve) => {
    execFile(lookup, [cmdName], { timeout: 2_500, windowsHide: true, encoding: "utf8" }, (err, stdout) => {
      if (err) {
        resolve(undefined)
        return
      }
      const line = stdout
        .split(/\r?\n/)
        .map((item) => item.trim())
        .find((item) => item.length > 0 && fsSync.existsSync(item))
      resolve(line)
    })
  })
  return found
}

function getRuntimeDownloadSpec(): { readonly url: string; readonly archiveName: string; readonly isZip: boolean } {
  if (process.platform === "win32") {
    return {
      url: `https://github.com/rhasspy/piper/releases/download/${PIPER_RELEASE_TAG}/piper_windows_amd64.zip`,
      archiveName: "piper_windows_amd64.zip",
      isZip: true,
    }
  }
  if (process.platform === "darwin") {
    const archive = process.arch === "arm64" ? "piper_macos_aarch64.tar.gz" : "piper_macos_x64.tar.gz"
    return {
      url: `https://github.com/rhasspy/piper/releases/download/${PIPER_RELEASE_TAG}/${archive}`,
      archiveName: archive,
      isZip: false,
    }
  }
  const archive = process.arch === "arm64" ? "piper_linux_aarch64.tar.gz" : "piper_linux_x86_64.tar.gz"
  return {
    url: `https://github.com/rhasspy/piper/releases/download/${PIPER_RELEASE_TAG}/${archive}`,
    archiveName: archive,
    isZip: false,
  }
}

async function fetchWithVerifiedRedirects(url: string, signal: AbortSignal): Promise<Response> {
  let current = url
  for (let hop = 0; hop < 8; hop++) {
    if (!isAllowedTtsDownloadUrl(current)) {
      throw new Error(`Blocked untrusted redirect host: ${current}`)
    }
    const response = await fetch(current, {
      method: "GET",
      headers: { "User-Agent": "LarpCode-TTS" },
      redirect: "manual",
      signal,
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location")?.trim()
      await response.body?.cancel().catch(() => undefined)
      if (!location) throw new Error(`Redirect (${response.status}) without Location header`)
      current = new URL(location, current).toString()
      continue
    }
    return response
  }
  throw new Error("Too many redirects while downloading TTS asset")
}

async function writeChunk(stream: fsSync.WriteStream, chunk: Uint8Array): Promise<void> {
  if (stream.write(chunk)) return
  await new Promise<void>((resolve, reject) => {
    const onDrain = () => {
      cleanup()
      resolve()
    }
    const onError = (err: Error) => {
      cleanup()
      reject(err)
    }
    const cleanup = () => {
      stream.off("drain", onDrain)
      stream.off("error", onError)
    }
    stream.once("drain", onDrain)
    stream.once("error", onError)
  })
}

async function streamDownloadAsset(input: {
  readonly url: string
  readonly destPath: string
  readonly phase: LocalTtsInstallPhase
  readonly detail: string
  readonly modelID?: string
}): Promise<void> {
  await fs.mkdir(path.dirname(input.destPath), { recursive: true })
  const partPath = `${input.destPath}.part`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)

  updateTask({
    phase: input.phase,
    percent: 0,
    detail: input.detail,
    ...(input.modelID ? { modelID: input.modelID } : {}),
  })

  try {
    const res = await fetchWithVerifiedRedirects(input.url, controller.signal)
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} downloading ${input.detail}`)
    }
    const totalBytes = Number(res.headers.get("content-length") || "0") || undefined
    const reader = res.body.getReader()
    const stream = fsSync.createWriteStream(partPath)
    let downloadedBytes = 0
    let streamError: Error | undefined
    stream.on("error", (err) => {
      streamError = err instanceof Error ? err : new Error(String(err))
    })

    for (;;) {
      const next = await reader.read()
      if (next.done) break
      if (streamError) throw streamError
      await writeChunk(stream, next.value)
      downloadedBytes += next.value.byteLength
      const percent =
        totalBytes && totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : undefined
      updateTask({
        phase: input.phase,
        percent,
        detail: input.detail,
        downloadedBytes,
        totalBytes,
        ...(input.modelID ? { modelID: input.modelID } : {}),
      })
    }

    if (streamError) throw streamError
    await new Promise<void>((resolve, reject) => {
      stream.once("error", reject)
      stream.end(() => resolve())
    })
    await fs.rename(partPath, input.destPath)
  } finally {
    clearTimeout(timer)
  }
}

async function execCommand(command: string, args: string[], timeoutMs = 120_000): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error(stderr?.trim() || error.message))
        return
      }
      resolve()
    })
  })
}

async function ensureRuntimeInstalled(): Promise<string> {
  const existing = await resolvePiperExecutable()
  if (existing) return existing

  const spec = getRuntimeDownloadSpec()
  const binDir = getTtsBinDir()
  const archivePath = path.join(getTtsRootDir(), spec.archiveName)

  await streamDownloadAsset({
    url: spec.url,
    destPath: archivePath,
    phase: "downloading_runtime",
    detail: `Piper ONNX Engine (${spec.archiveName})`,
  })

  updateTask({
    phase: "extracting_runtime",
    percent: 92,
    detail: spec.archiveName,
  })

  await fs.mkdir(binDir, { recursive: true })
  if (spec.isZip && process.platform === "win32") {
    const escapedZip = archivePath.replace(/'/g, "''")
    const escapedDest = binDir.replace(/'/g, "''")
    await execCommand("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`,
    ])
  }
  if (spec.isZip && process.platform !== "win32") {
    await execCommand("unzip", ["-o", archivePath, "-d", binDir])
  }
  if (!spec.isZip) {
    await execCommand("tar", ["-xzf", archivePath, "-C", binDir])
  }
  await fs.rm(archivePath, { force: true }).catch(() => undefined)

  const installed = await resolvePiperExecutable()
  if (!installed) {
    throw new Error("Piper archive extracted, but executable was not found.")
  }
  if (process.platform !== "win32") {
    await fs.chmod(installed, 0o755).catch(() => undefined)
  }
  return installed
}

function modelFilePaths(modelID: string): { readonly onnx: string; readonly json: string } {
  const clean = path.basename(modelID.trim())
  const dir = getTtsModelsDir()
  return {
    onnx: path.join(dir, `${clean}.onnx`),
    json: path.join(dir, `${clean}.onnx.json`),
  }
}

export async function listInstalledVoiceIDs(): Promise<string[]> {
  const entries = await fs.readdir(getTtsModelsDir(), { withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".onnx") && !entry.name.endsWith(".part"))
    .map((entry) => entry.name.slice(0, -".onnx".length))
    .sort()
}

const HfVoiceFileSchema = Schema.Struct({
  size_bytes: Schema.optionalKey(Schema.Number),
})

const HfVoiceItemSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  quality: Schema.optionalKey(Schema.String),
  num_speakers: Schema.optionalKey(Schema.Number),
  language: Schema.optionalKey(
    Schema.Struct({
      family: Schema.optionalKey(Schema.String),
      name_english: Schema.optionalKey(Schema.String),
      country_english: Schema.optionalKey(Schema.String),
    }),
  ),
  files: Schema.optionalKey(Schema.Record(Schema.String, HfVoiceFileSchema)),
})

const HfVoicesMapSchema = Schema.fromJsonString(Schema.Record(Schema.String, HfVoiceItemSchema))
const decodeHfVoicesMap = Schema.decodeUnknownOption(HfVoicesMapSchema)

const SUPPORTED_EXTENDED_LANGS = new Set(["ru", "en", "uk", "de", "fr", "es", "it", "pt", "pl", "tr", "zh", "ja", "ko"])

/** Fetches and caches additional voices from HuggingFace `rhasspy/piper-voices` `voices.json`. */
export async function fetchExtendedVoiceCatalog(force = false): Promise<readonly LocalVoiceCatalogEntry[]> {
  if (!force && cachedRemoteCatalog && Date.now() - cachedRemoteAt < 15 * 60_000) {
    return cachedRemoteCatalog
  }
  if (!force && pendingRemoteCatalog) return pendingRemoteCatalog

  const work = (async (): Promise<readonly LocalVoiceCatalogEntry[]> => {
    const response = await fetch(HF_VOICES_INDEX_URL, {
      headers: { "User-Agent": "LarpCode-TTS" },
      signal: AbortSignal.timeout(12_000),
    }).catch(() => undefined)
    if (!response?.ok) return cachedRemoteCatalog ?? BEST_LOCAL_VOICE_CATALOG
    const text = await response.text().catch(() => "")
    const decoded = decodeHfVoicesMap(text)
    if (Option.isNone(decoded)) return cachedRemoteCatalog ?? BEST_LOCAL_VOICE_CATALOG

    const curatedByID = new Map(BEST_LOCAL_VOICE_CATALOG.map((item) => [item.id, item]))
    const extra: LocalVoiceCatalogEntry[] = []

    for (const [id, entry] of Object.entries(decoded.value)) {
      if (curatedByID.has(id)) continue
      const lang = entry.language?.family?.toLowerCase() ?? id.split("_")[0]?.toLowerCase() ?? "en"
      if (!SUPPORTED_EXTENDED_LANGS.has(lang)) continue
      const files = entry.files ?? {}
      const onnxRel = Object.keys(files).find((k) => k.endsWith(".onnx"))
      if (!onnxRel) continue
      const jsonRel = Object.keys(files).find((k) => k.endsWith(".onnx.json")) ?? `${onnxRel}.json`
      const sizeBytes = files[onnxRel]?.size_bytes ?? 63_000_000
      const rawQuality = entry.quality === "high" || entry.quality === "low" ? entry.quality : "medium"
      const langName = entry.language?.name_english ?? lang.toUpperCase()
      const country = entry.language?.country_english
      extra.push({
        id,
        name: `${entry.name ?? id} (${lang.toUpperCase()})`,
        language: lang,
        languageLabel: country ? `${langName} · ${country}` : langName,
        gender: (entry.num_speakers ?? 1) > 1 ? "multi" : "female",
        quality: rawQuality,
        sizeBytes,
        onnxPath: onnxRel,
        jsonPath: jsonRel,
        recommended: rawQuality === "high",
        speakers: entry.num_speakers ?? 1,
        description: `${langName} Piper ONNX voice (${rawQuality})`,
      })
    }

    const combined = [...BEST_LOCAL_VOICE_CATALOG, ...extra.slice(0, 60)]
    cachedRemoteCatalog = combined
    cachedRemoteAt = Date.now()
    return combined
  })()

  pendingRemoteCatalog = work
  try {
    return await work
  } finally {
    if (pendingRemoteCatalog === work) pendingRemoteCatalog = undefined
  }
}

async function resolveCatalogEntry(modelID: string): Promise<LocalVoiceCatalogEntry | undefined> {
  const clean = modelID.trim()
  const builtin = BEST_LOCAL_VOICE_CATALOG.find((item) => item.id === clean)
  if (builtin) return builtin
  const extended = await fetchExtendedVoiceCatalog()
  return extended.find((item) => item.id === clean)
}

async function downloadVoiceModel(entry: LocalVoiceCatalogEntry): Promise<void> {
  const paths = modelFilePaths(entry.id)
  if (fsSync.existsSync(paths.onnx) && fsSync.existsSync(paths.json)) {
    await sanitizePiperModelConfig(paths.json)
    return
  }

  await streamDownloadAsset({
    url: `${HF_VOICES_BASE}/${entry.onnxPath}`,
    destPath: paths.onnx,
    phase: "downloading_model",
    detail: `${entry.name} (.onnx)`,
    modelID: entry.id,
  })
  await streamDownloadAsset({
    url: `${HF_VOICES_BASE}/${entry.jsonPath}`,
    destPath: paths.json,
    phase: "downloading_model",
    detail: `${entry.name} (.onnx.json)`,
    modelID: entry.id,
  })
  await sanitizePiperModelConfig(paths.json)
}

export async function getStatus(options?: { readonly includeExtended?: boolean }): Promise<LocalTtsStatusSnapshot> {
  const [runtimePath, installedIDs, config, catalog] = await Promise.all([
    resolvePiperExecutable(),
    listInstalledVoiceIDs(),
    readConfig(),
    options?.includeExtended ? fetchExtendedVoiceCatalog() : Promise.resolve(BEST_LOCAL_VOICE_CATALOG),
  ])

  const installedSet = new Set(installedIDs)
  const catalogIDs = new Set(catalog.map((item) => item.id))
  const extraInstalled: LocalVoiceModelInfo[] = installedIDs
    .filter((id) => !catalogIDs.has(id))
    .map((id) => ({
      id,
      name: id,
      language: id.split(/[-_]/)[0]?.toLowerCase() || "custom",
      languageLabel: id.split(/[-_]/)[0] || "Custom",
      gender: "female",
      quality: "medium",
      sizeBytes: fsSync.statSync(modelFilePaths(id).onnx).size,
      onnxPath: `${id}.onnx`,
      jsonPath: `${id}.onnx.json`,
      recommended: false,
      speakers: 1,
      description: "Custom downloaded ONNX voice model",
      installed: true,
    }))

  const models: LocalVoiceModelInfo[] = [
    ...catalog.map((item) => ({
      ...item,
      installed: installedSet.has(item.id),
    })),
    ...extraInstalled,
  ]

  return {
    runtimeInstalled: Boolean(runtimePath),
    ...(runtimePath ? { runtimePath } : {}),
    modelsDir: getTtsModelsDir(),
    autoDownload: config.autoDownload,
    ...(config.defaultVoice ? { defaultVoice: config.defaultVoice } : {}),
    task: taskSnapshot,
    models,
  }
}

async function runInstallWork(input: {
  readonly mode: "best" | "runtime" | "model"
  readonly modelID?: string
}): Promise<LocalTtsStatusSnapshot> {
  try {
    await ensureRuntimeInstalled()

    if (input.mode === "best") {
      for (const voiceID of STARTER_BEST_VOICE_IDS) {
        const entry = BEST_LOCAL_VOICE_CATALOG.find((item) => item.id === voiceID)
        if (entry) await downloadVoiceModel(entry)
      }
      const config = await readConfig()
      if (!config.defaultVoice) {
        await saveConfig({ defaultVoice: STARTER_BEST_VOICE_IDS[0] })
      }
    }

    if (input.mode === "model" && input.modelID?.trim()) {
      const entry = await resolveCatalogEntry(input.modelID)
      if (!entry) {
        throw new Error(`Unknown voice model: ${input.modelID}`)
      }
      await downloadVoiceModel(entry)
      const config = await readConfig()
      if (!config.defaultVoice) {
        await saveConfig({ defaultVoice: entry.id })
      }
    }

    updateTask({ phase: "ready", percent: 100 })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    updateTask({ phase: "error", error: message, detail: message })
  } finally {
    activeInstallPromise = undefined
  }
  return getStatus()
}

/** Starts or joins runtime/model installation cleanly without racing duplicate downloads. */
export function startInstall(input: {
  readonly mode: "best" | "runtime" | "model"
  readonly modelID?: string
}): { readonly statusPromise: Promise<LocalTtsStatusSnapshot>; readonly alreadyRunning: boolean } {
  if (activeInstallPromise) {
    return { statusPromise: activeInstallPromise, alreadyRunning: true }
  }
  updateTask({
    phase: input.mode === "model" ? "downloading_model" : "downloading_runtime",
    percent: 0,
    ...(input.modelID ? { modelID: input.modelID } : {}),
  })
  const promise = runInstallWork(input)
  activeInstallPromise = promise
  return { statusPromise: promise, alreadyRunning: false }
}

export async function removeVoiceModel(modelID: string): Promise<LocalTtsStatusSnapshot> {
  const paths = modelFilePaths(modelID)
  await fs.rm(paths.onnx, { force: true }).catch(() => undefined)
  await fs.rm(paths.json, { force: true }).catch(() => undefined)
  const cfg = await readConfig()
  if (cfg.defaultVoice === modelID) {
    const remaining = await listInstalledVoiceIDs()
    await saveConfig({ defaultVoice: remaining[0] ?? "" })
  }
  return getStatus()
}

const FEMALE_HINT_RE = /\b(vera|quill|assistant|sage|irina|natasha|amy|cori|sarah|rachel|lucy)\b|ирин|люся|вера|наст|анна/i

/** Assigns best installed local neural voices across a bot team cleanly. */
export function pickDiverseVoiceForBot(input: {
  readonly name: string
  readonly handle: string
  readonly installedIDs: readonly string[]
  readonly defaultVoice?: string
}): string | undefined {
  if (input.installedIDs.length === 0) return input.defaultVoice
  const available = new Set(input.installedIDs)
  const hint = `${input.name} ${input.handle}`.toLowerCase()
  const preference = FEMALE_HINT_RE.test(hint)
    ? [
        "ru_RU-irina-medium",
        "ru_RU-natasha-medium",
        "en_US-lessac-high",
        "en_GB-cori-high",
        "en_US-amy-medium",
        "ru_RU-dmitri-medium",
      ]
    : [
        "ru_RU-dmitri-medium",
        "ru_RU-denis-medium",
        "ru_RU-ruslan-medium",
        "en_US-ryan-high",
        "en_US-hfc_male-medium",
        "ru_RU-irina-medium",
      ]
  for (const candidate of preference) {
    if (available.has(candidate)) return candidate
  }
  if (input.defaultVoice && available.has(input.defaultVoice)) return input.defaultVoice
  return input.installedIDs[0]
}

async function resolveSynthesisVoiceModel(input: {
  readonly requestedVoice?: string
  readonly text: string
  readonly autoDownload: boolean
}): Promise<{ readonly runtimePath: string; readonly modelID: string; readonly onnxPath: string; readonly jsonPath: string }> {
  const hasCyrillic = /[а-яА-ЯёЁ]/.test(input.text)
  const installed = await listInstalledVoiceIDs()
  const config = await readConfig()
  const cleanVoice = input.requestedVoice?.trim()
  const isCatalogModel = Boolean(cleanVoice && (await resolveCatalogEntry(cleanVoice)))

  let chosenID: string | undefined
  if (cleanVoice && cleanVoice !== "auto") {
    if (installed.includes(cleanVoice) || (isCatalogModel && input.autoDownload)) {
      chosenID = cleanVoice
    }
  }

  if (!chosenID && config.defaultVoice && installed.includes(config.defaultVoice)) {
    const defLang = config.defaultVoice.startsWith("ru") ? "ru" : "en"
    if (hasCyrillic && defLang === "ru") chosenID = config.defaultVoice
    if (!hasCyrillic && defLang === "en") chosenID = config.defaultVoice
  }

  if (!chosenID && installed.length > 0) {
    const matching = installed.find((id) => (hasCyrillic ? id.startsWith("ru") : id.startsWith("en")))
    chosenID = matching ?? installed[0]
  }

  if (!chosenID && input.autoDownload) {
    chosenID = hasCyrillic ? "ru_RU-irina-medium" : "en_US-lessac-high"
  }

  if (!chosenID) {
    throw new Error("No local TTS voice model installed.")
  }

  const paths = modelFilePaths(chosenID)
  const needsRuntime = !(await resolvePiperExecutable())
  const needsModel = !fsSync.existsSync(paths.onnx) || !fsSync.existsSync(paths.json)

  if ((needsRuntime || needsModel) && !input.autoDownload) {
    throw new Error(`Local voice runtime or model (${chosenID}) is not installed.`)
  }

  if (needsRuntime || needsModel) {
    const res = startInstall({ mode: "model", modelID: chosenID })
    await res.statusPromise
    if (taskSnapshot.phase === "error") {
      throw new Error(taskSnapshot.error || "Failed to install local TTS runtime/model.")
    }
  }

  const runtimePath = await resolvePiperExecutable()
  if (!runtimePath || !fsSync.existsSync(paths.onnx) || !fsSync.existsSync(paths.json)) {
    throw new Error(`Local voice model (${chosenID}) failed to provision.`)
  }

  await sanitizePiperModelConfig(paths.json)

  return {
    runtimePath,
    modelID: chosenID,
    onnxPath: paths.onnx,
    jsonPath: paths.json,
  }
}

/** Synthesizes speech directly through local Piper ONNX engine (auto-downloading if enabled). */
export async function synthesizeWithLocalPiper(input: {
  readonly text: string
  readonly voiceID?: string
  readonly rate?: number
}): Promise<{ readonly mimeType: string; readonly audioBase64: string; readonly speakable: string }> {
  const cfg = await readConfig()
  const resolved = await resolveSynthesisVoiceModel({
    requestedVoice: input.voiceID,
    text: input.text,
    autoDownload: cfg.autoDownload,
  })

  const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const outWav = path.join(os.tmpdir(), `larpcode-piper-${token}.wav`)
  const args = [
    "--model",
    resolved.onnxPath,
    "--config",
    resolved.jsonPath,
    "--output_file",
    outWav,
  ]
  if (typeof input.rate === "number" && input.rate > 0 && input.rate !== 1) {
    const lengthScale = Math.max(0.45, Math.min(2.2, 1 / input.rate))
    args.push("--length_scale", lengthScale.toFixed(2))
  }

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(resolved.runtimePath, args, {
        cwd: path.dirname(resolved.runtimePath),
        windowsHide: true,
      })
      const timer = setTimeout(() => {
        child.kill()
        reject(new Error("Piper TTS synthesis timed out."))
      }, SYNTHESIS_TIMEOUT_MS)

      let stderr = ""
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8")
      })
      child.on("error", (err) => {
        clearTimeout(timer)
        reject(err)
      })
      child.on("close", (code) => {
        clearTimeout(timer)
        if (code !== 0) {
          reject(new Error(stderr.trim() || `Piper exited with code ${code ?? -1}`))
          return
        }
        resolve()
      })
      child.stdin.end(Buffer.from(`${input.text}\n`, "utf8"))
    })

    const wav = await fs.readFile(outWav)
    if (wav.byteLength === 0) {
      throw new Error("Piper TTS produced empty audio output.")
    }
    return {
      mimeType: "audio/wav",
      audioBase64: wav.toString("base64"),
      speakable: input.text,
    }
  } finally {
    await fs.rm(outWav, { force: true }).catch(() => undefined)
  }
}
