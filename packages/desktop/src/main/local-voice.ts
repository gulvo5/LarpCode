import type { LocalVoicePhase, LocalVoiceStatus, LocalVoiceTranscribeInput, LocalVoiceTranscribeResult } from "@opencode/app/desktop"
import fsSync from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Option, Schema } from "effect"
import { closeStreamAndRemove, extractZipArchive, runChildCommand, writeStreamChunk } from "./local-image"

const WHISPER_RELEASES_API = "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=10"
const DEFAULT_WHISPER_MODEL_NAME = "ggml-base.bin"
const DEFAULT_WHISPER_MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin"
const WHISPER_MODELS: Record<string, { readonly fileName: string; readonly url: string }> = {
  base: {
    fileName: "ggml-base.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
  },
  "ggml-base.bin": {
    fileName: "ggml-base.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
  },
  "small-q5": {
    fileName: "ggml-small-q5_1.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin",
  },
  "ggml-small-q5_1.bin": {
    fileName: "ggml-small-q5_1.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin",
  },
  "large-v3-turbo-q5": {
    fileName: "ggml-large-v3-turbo-q5_0.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
  },
  "ggml-large-v3-turbo-q5_0.bin": {
    fileName: "ggml-large-v3-turbo-q5_0.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
  },
}
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000
const TRANSCRIBE_TIMEOUT_MS = 90_000

const ALLOWED_VOICE_HOSTS = new Set([
  "github.com",
  "api.github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "huggingface.co",
  "hf.co",
  "cdn-lfs.huggingface.co",
  "cdn-lfs-us-1.huggingface.co",
])

const ReleaseAssetSchema = Schema.Struct({
  name: Schema.String,
  browser_download_url: Schema.String,
})

const ReleaseListSchema = Schema.Array(
  Schema.Struct({
    tag_name: Schema.optionalKey(Schema.String),
    assets: Schema.optionalKey(Schema.Array(ReleaseAssetSchema)),
  }),
)

const decodeReleaseList = Schema.decodeUnknownOption(Schema.fromJsonString(ReleaseListSchema))

type InternalVoiceState = {
  phase: LocalVoicePhase
  percent?: number
  detail?: string
}

type WhisperProvisionResult = { readonly binPath?: string; readonly modelPath?: string; readonly error?: string }

let voiceState: InternalVoiceState = { phase: "idle" }
let activeProvision: { readonly key: string; readonly promise: Promise<WhisperProvisionResult> } | undefined

function defaultWhisperBinDir() {
  return path.join(os.homedir(), ".larpcode", "bin", "whisper")
}

function defaultWhisperModelsDir() {
  return path.join(os.homedir(), ".larpcode", "whisper-models")
}

/** Verifies that a whisper download or redirect target uses HTTPS on a trusted GitHub or Hugging Face host. */
export function isAllowedVoiceUrl(raw: string): boolean {
  const parsed = URL.parse(raw)

  if (!parsed || parsed.protocol !== "https:") return false

  const host = parsed.hostname.toLowerCase()

  if (ALLOWED_VOICE_HOSTS.has(host)) return true

  return (
    host.endsWith(".github.com") ||
    host.endsWith(".githubusercontent.com") ||
    host.endsWith(".huggingface.co") ||
    host.endsWith(".hf.co")
  )
}

async function fetchVoiceWithRedirects(url: string, signal: AbortSignal): Promise<Response | Error> {
  let current = url

  for (let hop = 0; hop < 8; hop++) {
    if (!isAllowedVoiceUrl(current)) {
      return new Error(`Blocked untrusted host in whisper download redirect: ${current}`)
    }

    const res = await fetch(current, {
      method: "GET",
      headers: { "User-Agent": "LarpCode-Desktop" },
      redirect: "manual",
      signal,
    }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

    if (res instanceof Error) return res

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location")?.trim()

      await res.body?.cancel().catch(() => undefined)
      if (!location) return new Error(`Redirect (${res.status}) without Location header`)

      current = new URL(location, current).toString()
      continue
    }

    return res
  }

  return new Error("Too many redirects while downloading whisper asset")
}

async function streamDownloadFile(input: {
  readonly url: string
  readonly destPath: string
  readonly phase: "downloading-runtime" | "downloading-model"
  readonly detail: string
}): Promise<{ readonly ok: boolean; readonly error?: string }> {
  const parentDir = path.dirname(input.destPath)
  await fs.mkdir(parentDir, { recursive: true })
  const partPath = `${input.destPath}.part`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)

  voiceState = { phase: input.phase, percent: 0, detail: input.detail }

  try {
    const res = await fetchVoiceWithRedirects(input.url, controller.signal)
    if (res instanceof Error) return { ok: false, error: res.message }
    if (!res.ok || !res.body) return { ok: false, error: `HTTP ${res.status} while downloading ${input.detail}` }

    const totalBytes = Number(res.headers.get("content-length") || "0") || undefined
    const reader = res.body.getReader()
    const stream = fsSync.createWriteStream(partPath)
    let streamError: Error | undefined

    stream.on("error", (error) => {
      streamError = error instanceof Error ? error : new Error(String(error))
    })

    let downloadedBytes = 0

    const writeResult = await (async () => {
      for (;;) {
        const chunk = await reader.read()

        if (chunk.done) break
        if (streamError) throw streamError

        await writeStreamChunk(stream, chunk.value)
        downloadedBytes += chunk.value.byteLength
        const percent =
          totalBytes && totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : undefined

        voiceState = { phase: input.phase, percent, detail: input.detail }
      }

      if (streamError) throw streamError

      await new Promise<void>((resolve, reject) => {
        if (streamError) {
          reject(streamError)
          return
        }

        stream.once("error", reject)
        stream.end(() => resolve())
      })
      await fs.rename(partPath, input.destPath)
      return true
    })().catch((error) => (error instanceof Error ? error : new Error(String(error))))

    if (writeResult instanceof Error) {
      await reader.cancel().catch(() => undefined)
      await closeStreamAndRemove(stream, partPath)
      return { ok: false, error: writeResult.message }
    }
    return { ok: true }
  } finally {
    clearTimeout(timeout)
  }
}

const WHISPER_BIN_PRIORITY_WIN32 = ["whisper-cli.exe", "whisper-cli", "whisper-cpp.exe", "whisper-cpp", "main.exe"]
const WHISPER_BIN_PRIORITY_POSIX = ["whisper-cli", "whisper-cpp", "main"]

/** Picks the modern non-deprecated whisper executable when multiple binaries sit in the same release folder. */
export function pickPreferredWhisperExecutable(
  candidates: readonly string[],
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const order = platform === "win32" ? WHISPER_BIN_PRIORITY_WIN32 : WHISPER_BIN_PRIORITY_POSIX
  let bestPath: string | undefined
  let bestRank = Number.POSITIVE_INFINITY

  for (const candidate of candidates) {
    const base = path.basename(candidate).toLowerCase()
    const rank = order.indexOf(base)
    if (rank === -1) continue
    if (rank < bestRank) {
      bestRank = rank
      bestPath = candidate
    }
  }

  return bestPath
}

async function collectWhisperBinaries(rootDir: string, out: string[]): Promise<void> {
  const exeNames =
    process.platform === "win32"
      ? new Set(WHISPER_BIN_PRIORITY_WIN32)
      : new Set(WHISPER_BIN_PRIORITY_POSIX)
  const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name)
    if (entry.isFile() && exeNames.has(entry.name.toLowerCase())) out.push(full)
    if (entry.isDirectory()) {
      await collectWhisperBinaries(full, out)
    }
  }
}

async function findLocalWhisperBinary(rootDir: string): Promise<string | undefined> {
  const found: string[] = []
  await collectWhisperBinaries(rootDir, found)
  return pickPreferredWhisperExecutable(found)
}

async function findSystemWhisperBinary(): Promise<string | undefined> {
  const names = process.platform === "win32" ? ["whisper-cli.exe"] : ["whisper-cli", "whisper-cpp"]
  const lookup = process.platform === "win32" ? "where" : "which"
  for (const name of names) {
    const res = await runChildCommand(lookup, [name], { timeoutMs: 2_500 })
    if (!res.ok) continue
    const first = res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean)
    if (first && fsSync.existsSync(first)) return first
  }
  return undefined
}

async function resolveInstalledWhisperBinary(): Promise<string | undefined> {
  const local = await findLocalWhisperBinary(defaultWhisperBinDir())
  if (local) return local
  return findSystemWhisperBinary()
}

function resolveRequestedWhisperModel(requestedModel?: string): {
  readonly fileName: string
  readonly url?: string
  readonly explicit: boolean
  readonly absolutePath?: string
} {
  const cleanReq = requestedModel?.trim()
  if (!cleanReq) {
    return { fileName: DEFAULT_WHISPER_MODEL_NAME, url: DEFAULT_WHISPER_MODEL_URL, explicit: false }
  }
  const known = WHISPER_MODELS[cleanReq.toLowerCase()]
  if (known) {
    return { fileName: known.fileName, url: known.url, explicit: true }
  }
  if (path.isAbsolute(cleanReq)) {
    return { fileName: path.basename(cleanReq), explicit: true, absolutePath: cleanReq }
  }
  return { fileName: path.basename(cleanReq), explicit: true }
}

/** Normalizes whisper `-l` language tag (`ru-RU` -> `ru`, `zht` -> `zh`, default `auto`). */
export function normalizeWhisperLanguage(input?: string): string {
  const raw = input?.trim().toLowerCase()
  if (!raw || raw === "app") return "auto"
  if (raw === "auto") return "auto"
  const aliases: Record<string, string> = { br: "pt", nb: "no", zht: "zh" }
  const aliased = aliases[raw] ?? raw
  const base = aliased.split(/[-_]/)[0]?.trim() ?? ""
  if (/^[a-z]{2,5}$/.test(base)) return aliases[base] ?? base
  return "auto"
}

async function findInstalledWhisperModel(requestedModel?: string): Promise<string | undefined> {
  const dir = defaultWhisperModelsDir()
  const req = resolveRequestedWhisperModel(requestedModel)
  if (req.explicit) {
    if (req.absolutePath && fsSync.existsSync(req.absolutePath)) return req.absolutePath
    const direct = path.join(dir, req.fileName)
    return fsSync.existsSync(direct) ? direct : undefined
  }
  const preferred = path.join(dir, DEFAULT_WHISPER_MODEL_NAME)
  if (fsSync.existsSync(preferred)) return preferred
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const fallback = entries.find((entry) => entry.isFile() && entry.name.endsWith(".bin") && !entry.name.endsWith(".part"))
  return fallback ? path.join(dir, fallback.name) : undefined
}

async function selectWhisperArchiveAsset(): Promise<{ readonly url: string; readonly name: string } | undefined> {
  const res = await fetch(WHISPER_RELEASES_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "LarpCode-Desktop" },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined)
  if (!res?.ok) return undefined
  const releases = decodeReleaseList(await res.text().catch(() => ""))
  if (Option.isNone(releases)) return undefined

  const patterns: RegExp[] =
    process.platform === "win32"
      ? process.arch === "arm64"
        ? [/^whisper-bin-win-cpu-arm64\.zip$/i]
        : process.arch === "ia32"
          ? [/^whisper-blas-bin-Win32\.zip$/i, /^whisper-bin-Win32\.zip$/i]
          : [/^whisper-blas-bin-x64\.zip$/i, /^whisper-bin-x64\.zip$/i]
      : process.platform === "linux"
        ? process.arch === "arm64"
          ? [/^whisper-bin-ubuntu-arm64\.tar\.gz$/i]
          : [/^whisper-bin-ubuntu-x64\.tar\.gz$/i]
        : []

  for (const pattern of patterns) {
    for (const release of releases.value) {
      const match = release.assets?.find((asset) => pattern.test(asset.name))
      if (match) return { url: match.browser_download_url, name: match.name }
    }
  }
  return undefined
}

async function extractTarGz(archivePath: string, destDir: string): Promise<{ readonly ok: boolean; readonly error?: string }> {
  await fs.mkdir(destDir, { recursive: true })
  const res = await runChildCommand("tar", ["-xzf", archivePath, "-C", destDir], { timeoutMs: 120_000 })
  if (!res.ok) return { ok: false, error: res.stderr || "tar extraction failed" }
  return { ok: true }
}

async function ensureWhisperBinary(): Promise<{ readonly binPath?: string; readonly error?: string }> {
  const existing = await resolveInstalledWhisperBinary()
  if (existing) return { binPath: existing }

  const asset = await selectWhisperArchiveAsset()
  if (!asset) {
    const hint =
      process.platform === "darwin"
        ? "Install whisper-cpp (brew install whisper-cpp) or place whisper-cli in ~/.larpcode/bin/whisper"
        : `No prebuilt whisper.cpp archive matched ${process.platform}/${process.arch}`
    return { error: hint }
  }

  const targetDir = defaultWhisperBinDir()
  const tmpArchive = path.join(os.tmpdir(), `larpcode-whisper-${Date.now()}-${path.basename(asset.name)}`)
  try {
    const dl = await streamDownloadFile({
      url: asset.url,
      destPath: tmpArchive,
      phase: "downloading-runtime",
      detail: asset.name,
    })
    if (!dl.ok) return { error: dl.error || "Failed to download whisper.cpp runtime" }

    const extracted = asset.name.endsWith(".tar.gz")
      ? await extractTarGz(tmpArchive, targetDir)
      : await extractZipArchive(tmpArchive, targetDir)
    if (!extracted.ok) return { error: extracted.error }

    const binPath = await findLocalWhisperBinary(targetDir)
    if (!binPath) return { error: "whisper-cli executable not found after extracting archive" }
    if (process.platform !== "win32") await fs.chmod(binPath, 0o755).catch(() => undefined)
    return { binPath }
  } finally {
    await fs.rm(tmpArchive, { force: true }).catch(() => undefined)
  }
}

async function ensureWhisperModel(requestedModel?: string): Promise<{ readonly modelPath?: string; readonly error?: string }> {
  const existing = await findInstalledWhisperModel(requestedModel)
  if (existing) return { modelPath: existing }

  const req = resolveRequestedWhisperModel(requestedModel)
  if (!req.url) {
    return { error: `Requested whisper model is not installed: ${req.fileName}` }
  }

  const destPath = path.join(defaultWhisperModelsDir(), req.fileName)
  const dl = await streamDownloadFile({
    url: req.url,
    destPath,
    phase: "downloading-model",
    detail: req.fileName,
  })
  if (!dl.ok) return { error: dl.error || `Failed to download ${req.fileName}` }
  return { modelPath: destPath }
}

async function ensureWhisperReady(requestedModel?: string): Promise<WhisperProvisionResult> {
  const key = resolveRequestedWhisperModel(requestedModel).fileName
  while (activeProvision && activeProvision.key !== key) {
    await activeProvision.promise.catch(() => undefined)
  }
  if (activeProvision?.key === key) return activeProvision.promise

  const promise = (async () => {
    const binary = await ensureWhisperBinary()
    if (!binary.binPath) {
      voiceState = { phase: "error", detail: binary.error }
      return { error: binary.error }
    }
    const model = await ensureWhisperModel(requestedModel)
    if (!model.modelPath) {
      voiceState = { phase: "error", detail: model.error }
      return { error: model.error }
    }
    voiceState = { phase: "ready", detail: path.basename(model.modelPath) }
    return { binPath: binary.binPath, modelPath: model.modelPath }
  })().finally(() => {
    if (activeProvision?.promise === promise) activeProvision = undefined
  })
  activeProvision = { key, promise }
  return promise
}

/** Validates that raw WAV payload starts with a RIFF/WAVE header and carries PCM audio frames. */
export function isValidWavBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength <= 44) return false
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11])
  return riff === "RIFF" && wave === "WAVE"
}

const HALLUCINATION_LINE_RE =
  /^(?:\[(?:BLANK_AUDIO|MUSIC|APPLAUSE|LAUGHTER|SILENCE|Музыка|Тишина)\]|\((?:Музыка|Тишина|Music)\)|Редактор субтитров\s+А\.?\s*Синецкая(?:\s+Корректор\s+А\.?\s*Егорова)?|Субтитры\s+(?:создавал|добавил)\s+.+|Продолжение следует\.{0,3})$/i

/** Normalizes raw whisper-cli transcript output by dropping empty or non-speech hallucination tags. */
export function normalizeWhisperTranscript(raw: string): string {
  const cleaned = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !HALLUCINATION_LINE_RE.test(line))
    .join(" ")
    .trim()
  return cleaned
}

/** Inspects local whisper.cpp executable and speech model readiness. */
export const getLocalVoiceStatus = (input?: { readonly model?: string }): Effect.Effect<LocalVoiceStatus> =>
  Effect.promise(async () => {
    const [binPath, modelPath] = await Promise.all([
      resolveInstalledWhisperBinary(),
      findInstalledWhisperModel(input?.model),
    ])
    const ready = Boolean(binPath && modelPath)
    return {
      phase: voiceState.phase === "idle" && ready ? "ready" : voiceState.phase,
      runtimeReady: Boolean(binPath),
      modelReady: Boolean(modelPath),
      activeModel: modelPath ? path.basename(modelPath) : undefined,
      percent: voiceState.percent,
      detail: voiceState.detail,
    }
  })

async function runWhisperTranscribeOnce(
  binPath: string,
  modelPath: string,
  wavPath: string,
  lang: string,
  outBase: string,
) {
  const threads = String(Math.max(2, Math.min(8, os.cpus().length || 4)))
  const args = ["-t", threads, "-m", modelPath, "-f", wavPath, "-l", lang, "-nt", "-np", "-sns", "-otxt", "-of", outBase]
  const firstRun = await runChildCommand(binPath, args, {
    cwd: path.dirname(binPath),
    timeoutMs: TRANSCRIBE_TIMEOUT_MS,
  })

  if (!firstRun.ok && /^main(?:\.exe)?$/i.test(path.basename(binPath))) {
    const siblingName = process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli"
    const sibling = path.join(path.dirname(binPath), siblingName)
    if (fsSync.existsSync(sibling)) {
      return runChildCommand(sibling, args, {
        cwd: path.dirname(sibling),
        timeoutMs: TRANSCRIBE_TIMEOUT_MS,
      })
    }
  }

  return firstRun
}

/** Auto-provisions whisper.cpp + base speech model on demand and transcribes 16kHz WAV audio locally. */
export const transcribeLocalAudio = (input: LocalVoiceTranscribeInput): Effect.Effect<LocalVoiceTranscribeResult> =>
  Effect.promise(async () => {
    const started = Date.now()
    if (!isValidWavBuffer(input.wavBytes)) {
      return { ok: false, error: "Recorded audio buffer is empty or not a valid WAV container" }
    }

    const ready = await ensureWhisperReady(input.model)
    if (!ready.binPath || !ready.modelPath) {
      return { ok: false, error: ready.error || "Failed to initialize local whisper.cpp speech engine" }
    }

    const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const wavPath = path.join(os.tmpdir(), `larpcode-voice-${token}.wav`)
    const outBase = path.join(os.tmpdir(), `larpcode-voice-${token}-out`)
    const outTxt = `${outBase}.txt`
    const lang = normalizeWhisperLanguage(input.language)

    voiceState = { phase: "transcribing", detail: path.basename(ready.modelPath) }
    try {
      await fs.writeFile(wavPath, Buffer.from(input.wavBytes.buffer, input.wavBytes.byteOffset, input.wavBytes.byteLength))
      const run = await runWhisperTranscribeOnce(ready.binPath, ready.modelPath, wavPath, lang, outBase)

      if (!run.ok) {
        const rawErr = run.stderr.trim() || run.stdout.trim()
        voiceState = { phase: "error", detail: rawErr }
        return {
          ok: false,
          error: rawErr.split(/\r?\n/).slice(-3).join(" ") || "whisper-cli transcription failed",
        }
      }

      const rawText = fsSync.existsSync(outTxt)
        ? await fs.readFile(outTxt, "utf8").catch(() => run.stdout)
        : run.stdout
      const text = normalizeWhisperTranscript(rawText)
      voiceState = { phase: "ready", detail: path.basename(ready.modelPath) }
      return {
        ok: true,
        text,
        durationMs: Date.now() - started,
      }
    } finally {
      await fs.rm(wavPath, { force: true }).catch(() => undefined)
      await fs.rm(outTxt, { force: true }).catch(() => undefined)
    }
  })
