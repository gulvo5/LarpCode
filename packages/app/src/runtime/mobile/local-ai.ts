import { Match, Option, Predicate, Schema } from "effect"
import type {
  DesktopBackupMemory,
  DesktopBackupMemoryItem,
  DesktopBackupProfile,
  DesktopBackupState,
  GeneratedAlbumItem,
  GeneratedAlbumListResult,
  ImageBaseModelFilter,
  ImageCatalogSort,
  ImageModelKind,
  ImageModelSource,
  ImageWeightArch,
  LocalAiTaskSnapshot,
  LocalGgufFileInfo,
  LocalGitConfigResult,
  LocalHuggingFaceModel,
  LocalImageDownloadedFile,
  LocalImageDownloadSnapshot,
  LocalImageGenerateInput,
  LocalImageGenerateResult,
  LocalImageGenStatusSnapshot,
  LocalImageLoraRecommendResult,
  LocalImageModel,
  LocalImageRuntimeProbe,
  LocalLmStudioModelInfo,
  LocalOllamaModelInfo,
  LocalRuntimesProbe,
  SyncLocalGitConfigInput,
  SyncLocalGitConfigResult,
} from "@/runtime/platform/platform"
import { matchesImageBaseFilter, rankImageCatalogModels } from "@/settings/local-ai-image-catalog"
import {
  getMobileNativeBridge,
  isJsonObject,
  mobileNativeHttpFetch,
  parseJsonObject,
  readJsonString,
  type JsonObject,
} from "./bridge"
import { syncMobileLocalProvider } from "./server"

const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"

const DEFAULT_LMSTUDIO_URL = "http://127.0.0.1:1234"

const DEFAULT_FORGE_URL = "http://127.0.0.1:7860"

const DEFAULT_COMFYUI_URL = "http://127.0.0.1:8188"

const PROBE_TIMEOUT_MS = 1800

const MIN_GGUF_BYTES = 1024 * 1024

const HF_TRUSTED_AUTHORS = new Set(["unsloth", "bartowski", "lmstudio-community", "ggml-org", "qwen"])

const HF_NOISY_REPO_RE = /(abliterated|heretic|uncensored|obliterat|lora\b|-asr\b|-tts\b|whisper|embed|rerank|bge-|medgemma|-qat-gguf$|-mtp-gguf$|prism-ml\/ternary)/i

const SHORTHAND_HF_REPOS = new Map<string, { readonly repo: string; readonly quant?: string }>([
  ["qwen3.5", { repo: "unsloth/Qwen3.5-4B-GGUF", quant: "Q4_K_M" }],
  ["qwen3.5:4b", { repo: "unsloth/Qwen3.5-4B-GGUF", quant: "Q4_K_M" }],
  ["qwen3.5:9b", { repo: "unsloth/Qwen3.5-9B-GGUF", quant: "Q4_K_M" }],
  ["qwen3:8b", { repo: "unsloth/Qwen3-8B-GGUF", quant: "Q4_K_M" }],
  ["gemma4", { repo: "unsloth/gemma-4-E4B-it-GGUF", quant: "Q4_K_M" }],
])

function normalizeHttpRoot(raw: string | undefined, fallback: string) {
  const cleaned = (raw ?? "").trim().replace(/\/+$/, "").replace(/\/v1$/i, "")

  if (!cleaned) return fallback

  const candidate = /^https?:\/\//i.test(cleaned) ? cleaned : `http://${cleaned}`

  return URL.canParse(candidate) ? candidate : fallback
}

function safeFileBaseName(raw: string, fallback = "model.bin") {
  const last = raw.trim().split(/[\\/]/).filter(Boolean).pop() ?? ""
  const sanitized = last.replace(/[^\w.\-+()]+/g, "_")

  return sanitized || fallback
}

function mapDownloadPhase(phase: "idle" | "downloading" | "completed" | "cancelled" | "error") {
  return Match.value(phase).pipe(
    Match.when("completed", () => "completed" as const),
    Match.when("cancelled", () => "cancelled" as const),
    Match.when("error", () => "error" as const),
    Match.orElse(() => "pulling_model" as const),
  )
}

function mapImageKindFromPath(filePath: string): ImageModelKind {
  if (filePath.includes("/loras/")) return "lora"

  if (filePath.includes("/diffusion/")) return "diffusion"

  return "checkpoint"
}

function mapArchToBaseFilter(arch?: ImageWeightArch): ImageBaseModelFilter {
  return Match.value(arch).pipe(
    Match.when("sd15", () => "sd15" as const),
    Match.when("sdxl", () => "sdxl" as const),
    Match.when("dit", () => "dit" as const),
    Match.orElse(() => "all" as const),
  )
}

function mimeFromExt(fileName: string) {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "png"

  return Match.value(ext).pipe(
    Match.when("jpg", () => "image/jpeg"),
    Match.when("jpeg", () => "image/jpeg"),
    Match.when("webp", () => "image/webp"),
    Match.orElse(() => "image/png"),
  )
}

const HfSiblingSchema = Schema.Struct({
  rfilename: Schema.optionalKey(Schema.String),
})

const HfApiModelSchema = Schema.Struct({
  id: Schema.String,
  downloads: Schema.optionalKey(Schema.Number),
  likes: Schema.optionalKey(Schema.Number),
  tags: Schema.optionalKey(Schema.Array(Schema.String)),
  gguf: Schema.optionalKey(
    Schema.Struct({
      total: Schema.optionalKey(Schema.Number),
      architecture: Schema.optionalKey(Schema.String),
      context_length: Schema.optionalKey(Schema.Number),
    }),
  ),
  siblings: Schema.optionalKey(Schema.Array(HfSiblingSchema)),
})

const decodeHfApiModels = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(HfApiModelSchema)))

const decodeHfSingleModel = Schema.decodeUnknownOption(Schema.fromJsonString(HfApiModelSchema))

const OllamaVersionSchema = Schema.Struct({ version: Schema.optionalKey(Schema.String) })

const OllamaTagsSchema = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      model: Schema.optionalKey(Schema.String),
      size: Schema.optionalKey(Schema.Number),
      modified_at: Schema.optionalKey(Schema.String),
      details: Schema.optionalKey(
        Schema.Struct({
          parameter_size: Schema.optionalKey(Schema.String),
          quantization_level: Schema.optionalKey(Schema.String),
          family: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  ),
})

const OllamaPsSchema = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      model: Schema.optionalKey(Schema.String),
    }),
  ),
})

const OllamaPullChunkSchema = Schema.Struct({
  status: Schema.optionalKey(Schema.String),
  completed: Schema.optionalKey(Schema.Number),
  total: Schema.optionalKey(Schema.Number),
  error: Schema.optionalKey(Schema.String),
})

const LmStudioModelsSchema = Schema.Struct({
  models: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        key: Schema.optionalKey(Schema.String),
        id: Schema.optionalKey(Schema.String),
        display_name: Schema.optionalKey(Schema.String),
        architecture: Schema.optionalKey(Schema.String),
        max_context_length: Schema.optionalKey(Schema.Number),
        loaded_instances: Schema.optionalKey(Schema.Array(Schema.Unknown)),
      }),
    ),
  ),
  data: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        architecture: Schema.optionalKey(Schema.String),
        max_context_length: Schema.optionalKey(Schema.Number),
      }),
    ),
  ),
})

const decodeOllamaVersion = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaVersionSchema))

const decodeOllamaTags = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaTagsSchema))

const decodeOllamaPs = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaPsSchema))

const decodeOllamaPullChunk = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaPullChunkSchema))

const decodeLmStudioModels = Schema.decodeUnknownOption(Schema.fromJsonString(LmStudioModelsSchema))

const CivitaiSearchSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: Schema.Number,
      name: Schema.String,
      type: Schema.optionalKey(Schema.String),
      nsfw: Schema.optionalKey(Schema.Boolean),
      nsfwLevel: Schema.optionalKey(Schema.Number),
      tags: Schema.optionalKey(Schema.Array(Schema.String)),
      description: Schema.optionalKey(Schema.NullOr(Schema.String)),
      creator: Schema.optionalKey(Schema.NullOr(Schema.Struct({ username: Schema.optionalKey(Schema.String) }))),
      stats: Schema.optionalKey(
        Schema.Struct({
          downloadCount: Schema.optionalKey(Schema.Number),
          thumbsUpCount: Schema.optionalKey(Schema.Number),
          favoriteCount: Schema.optionalKey(Schema.Number),
        }),
      ),
      modelVersions: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            id: Schema.optionalKey(Schema.Number),
            baseModel: Schema.optionalKey(Schema.NullOr(Schema.String)),
            downloadUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
            images: Schema.optionalKey(
              Schema.Array(
                Schema.Struct({
                  url: Schema.optionalKey(Schema.String),
                  type: Schema.optionalKey(Schema.String),
                  nsfwLevel: Schema.optionalKey(Schema.Number),
                }),
              ),
            ),
            files: Schema.optionalKey(
              Schema.Array(
                Schema.Struct({
                  name: Schema.optionalKey(Schema.String),
                  sizeKB: Schema.optionalKey(Schema.Number),
                  downloadUrl: Schema.optionalKey(Schema.String),
                  primary: Schema.optionalKey(Schema.Boolean),
                }),
              ),
            ),
          }),
        ),
      ),
    }),
  ),
})

const decodeCivitaiSearch = Schema.decodeUnknownOption(Schema.fromJsonString(CivitaiSearchSchema))

const GeneratedMetaSidecarSchema = Schema.Struct({
  prompt: Schema.optionalKey(Schema.String),
  engine: Schema.optionalKey(Schema.Literals(["sdcpp", "forge", "comfyui", "ollama"])),
  model: Schema.optionalKey(Schema.String),
  seed: Schema.optionalKey(Schema.Number),
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.Number),
  nsfw: Schema.optionalKey(Schema.Boolean),
  createdAt: Schema.optionalKey(Schema.Number),
})

const decodeGeneratedMeta = Schema.decodeUnknownOption(Schema.fromJsonString(GeneratedMetaSidecarSchema))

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

const BackupEnvelopeSchema = Schema.fromJsonString(
  Schema.Struct({
    locale: Schema.optionalKey(Schema.String),
    profile: Schema.optionalKey(BackupProfileSchema),
    memory: Schema.optionalKey(BackupMemorySchema),
    gitConfig: Schema.optionalKey(
      Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        email: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
)

const decodeBackupEnvelope = Schema.decodeUnknownOption(BackupEnvelopeSchema)

async function fetchTextWithTimeout(url: string, init?: RequestInit, timeoutMs = PROBE_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const res = await mobileNativeHttpFetch(url, { ...init, signal: controller.signal })

    if (!res.ok) return undefined

    return await res.text()
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

function parseQuantsFromSiblings(siblings?: readonly { readonly rfilename?: string }[]) {
  if (!siblings) return []

  const found: string[] = []
  const seen = new Set<string>()

  const addQuant = (raw: string) => {
    const upper = raw.toUpperCase()

    if (seen.has(upper)) return

    seen.add(upper)
    found.push(upper)
  }

  for (const item of siblings) {
    const file = item.rfilename

    if (!file || !/\.gguf$/i.test(file) || /mmproj/i.test(file)) continue

    const match = file.match(/(?:^|[-_.])((?:UD-)?(?:Q[2-8]_[01K](?:_[SML]|_X[SL])?|IQ[1-4]_(?:X?S|NL|M)|MXFP[48](?:_MOE)?|FP16|BF16|Q4_0))(?=\.gguf|-0\d+|$)/i)

    if (match?.[1]) addQuant(match[1])
  }

  return found
}

function pickBestGgufSibling(siblings: readonly { readonly rfilename?: string }[], preferredQuant?: string) {
  const ggufs = siblings.flatMap((item) => {
    const name = item.rfilename?.trim() ?? ""

    if (!/\.gguf$/i.test(name) || /mmproj/i.test(name) || /-0000\d+-of-000\d+\.gguf$/i.test(name)) {
      return []
    }

    return [name]
  })

  if (preferredQuant) {
    const cleanQuant = preferredQuant.toLowerCase().replace(/^:+/, "")
    const exact = ggufs.find((name) => name.toLowerCase().includes(cleanQuant))

    if (exact) return exact
  }

  const order = ["q4_k_m", "q4_0", "iq4_xs", "q5_k_m", "q8_0", "q3_k_m"]

  for (const token of order) {
    const matched = ggufs.find((name) => name.toLowerCase().includes(token))

    if (matched) return matched
  }

  if (ggufs[0]) return ggufs[0]

  for (const item of siblings) {
    const name = item.rfilename?.trim() ?? ""

    if (/\.gguf$/i.test(name)) return name
  }

  return undefined
}

function mapHfModelItem(item: typeof HfApiModelSchema.Type): LocalHuggingFaceModel {
  const [authorPart, ...rest] = item.id.split("/")
  const quants = parseQuantsFromSiblings(item.siblings)

  return {
    id: item.id,
    author: authorPart || "community",
    name: rest.join("/") || item.id,
    downloads: item.downloads ?? 0,
    likes: item.likes ?? 0,
    paramsTotal: item.gguf?.total && item.gguf.total > 0 ? item.gguf.total : 0,
    architecture: item.gguf?.architecture?.trim(),
    contextLength: item.gguf?.context_length && item.gguf.context_length > 0 ? item.gguf.context_length : undefined,
    tags: item.tags ? [...item.tags] : ["gguf"],
    quants: quants.length > 0 ? quants : ["Q4_K_M"],
  }
}

async function fetchHfApiList(url: string): Promise<LocalHuggingFaceModel[]> {
  const raw = await fetchTextWithTimeout(url, { headers: { "User-Agent": "LarpCode-iOS" } }, 6500)

  if (!raw) return []

  const parsed = decodeHfApiModels(raw)

  if (Option.isNone(parsed)) return []

  return parsed.value.map(mapHfModelItem)
}

/** Fetches live popular or searched GGUF models from HuggingFace Hub via native iOS HTTP. */
export async function fetchMobileHuggingFaceModels(input?: {
  readonly search?: string
  readonly sort?: "trending" | "downloads"
  readonly limit?: number
}): Promise<LocalHuggingFaceModel[]> {
  const expand = "expand[]=downloads&expand[]=likes&expand[]=tags&expand[]=gguf&expand[]=siblings"
  const search = input?.search?.trim() ?? ""
  const limit = Math.max(8, Math.min(96, input?.limit ?? 48))

  if (search) {
    const sortParam = input?.sort === "trending" ? "trendingScore" : "downloads"

    const [byPrimary, byLikes] = await Promise.all([
      fetchHfApiList(
        `https://huggingface.co/api/models?search=${encodeURIComponent(search)}&filter=gguf&sort=${sortParam}&direction=-1&limit=${limit}&${expand}`,
      ),
      fetchHfApiList(
        `https://huggingface.co/api/models?search=${encodeURIComponent(search)}&filter=gguf&sort=likes&direction=-1&limit=${limit}&${expand}`,
      ),
    ])

    const seen = new Map<string, LocalHuggingFaceModel>()

    for (const item of [...byPrimary, ...byLikes]) {
      if (HF_NOISY_REPO_RE.test(item.id)) continue

      const prev = seen.get(item.id)

      if (!prev || item.downloads > prev.downloads) seen.set(item.id, item)
    }

    return [...seen.values()]
      .toSorted((a, b) => b.downloads + b.likes * 150 - (a.downloads + a.likes * 150))
      .slice(0, limit)
  }

  const urls = [
    `https://huggingface.co/api/models?author=unsloth&filter=gguf,conversational&sort=trendingScore&direction=-1&limit=36&${expand}`,
    `https://huggingface.co/api/models?filter=gguf,conversational&sort=downloads&direction=-1&limit=36&${expand}`,
    `https://huggingface.co/api/models?author=unsloth&search=qwen3&filter=gguf,conversational&sort=downloads&direction=-1&limit=24&${expand}`,
  ]

  const batches = await Promise.all(urls.map((url) => fetchHfApiList(url)))
  const byId = new Map<string, LocalHuggingFaceModel>()

  for (const batch of batches) {
    for (const item of batch) {
      if (HF_NOISY_REPO_RE.test(item.id)) continue

      const trusted = HF_TRUSTED_AUTHORS.has(item.author.toLowerCase())

      if (!trusted && item.downloads < 150_000) continue

      const prev = byId.get(item.id)

      if (!prev || item.downloads > prev.downloads) byId.set(item.id, item)
    }
  }

  return [...byId.values()]
    .toSorted((a, b) => b.downloads + b.likes * 200 - (a.downloads + a.likes * 200))
    .slice(0, limit)
}

async function resolveModelsDir() {
  const bridge = getMobileNativeBridge()

  if (!bridge) return undefined

  const paths = await bridge.getPaths()
  const modelsDir = paths.modelsDir ?? `${paths.root}/Models`
  await bridge.mkdir({ path: modelsDir }).catch(() => undefined)

  return { bridge, paths, modelsDir }
}

async function scanMobileGgufFiles(): Promise<LocalGgufFileInfo[]> {
  const env = await resolveModelsDir()

  if (!env) return []

  const found: LocalGgufFileInfo[] = []
  const seen = new Set<string>()
  const dirs = [env.modelsDir, env.paths.defaultWorkspace]

  for (const root of dirs) {
    const listed = await env.bridge.findFiles({ root, type: "file", limit: 250 }).catch(() => undefined)

    if (!listed) continue

    for (const entry of listed.entries) {
      if (!/\.gguf$/i.test(entry.path) || /mmproj/i.test(entry.path) || seen.has(entry.absolute)) continue

      const stat = await env.bridge.stat({ path: entry.absolute }).catch(() => undefined)

      if (!stat?.exists || stat.type !== "file" || (stat.size ?? 0) < MIN_GGUF_BYTES) continue

      seen.add(entry.absolute)
      const name = entry.absolute.split("/").pop() ?? entry.path
      found.push({ name, path: entry.absolute, sizeBytes: stat.size ?? 0 })
    }
  }

  return found.toSorted((a, b) => b.sizeBytes - a.sizeBytes)
}

/** Probes Ollama / LM Studio URLs reachable from iPhone plus locally downloaded .gguf model files. */
export async function probeMobileLocalRuntimes(input?: {
  readonly ollamaUrl?: string
  readonly lmstudioUrl?: string
}): Promise<LocalRuntimesProbe> {
  const ollamaUrl = normalizeHttpRoot(input?.ollamaUrl, DEFAULT_OLLAMA_URL)
  const lmstudioUrl = normalizeHttpRoot(input?.lmstudioUrl, DEFAULT_LMSTUDIO_URL)

  const [ollamaVerRaw, ollamaTagsRaw, ollamaPsRaw, lmV1Raw, lmLegacyRaw, ggufFiles] = await Promise.all([
    fetchTextWithTimeout(`${ollamaUrl}/api/version`),
    fetchTextWithTimeout(`${ollamaUrl}/api/tags`),
    fetchTextWithTimeout(`${ollamaUrl}/api/ps`),
    fetchTextWithTimeout(`${lmstudioUrl}/api/v1/models`),
    fetchTextWithTimeout(`${lmstudioUrl}/v1/models`),
    scanMobileGgufFiles(),
  ])

  const ollamaVer = ollamaVerRaw ? Option.getOrUndefined(decodeOllamaVersion(ollamaVerRaw)) : undefined
  const ollamaTags = ollamaTagsRaw ? Option.getOrUndefined(decodeOllamaTags(ollamaTagsRaw)) : undefined
  const ollamaPs = ollamaPsRaw ? Option.getOrUndefined(decodeOllamaPs(ollamaPsRaw)) : undefined
  const ollamaRunning = Boolean(ollamaVerRaw || ollamaTagsRaw)

  const ollamaModels: LocalOllamaModelInfo[] = (ollamaTags?.models ?? []).flatMap((item) => {
    const name = (item.name || item.model || "").trim()

    if (!name) return []

    return [
      {
        name,
        model: (item.model || name).trim(),
        sizeBytes: item.size ?? 0,
        parameterSize: item.details?.parameter_size,
        quantization: item.details?.quantization_level,
        family: item.details?.family,
        modifiedAt: item.modified_at,
      },
    ]
  })

  const runningModels = (ollamaPs?.models ?? []).flatMap((item) => {
    const trimmed = (item.name || item.model || "").trim()

    return trimmed ? [trimmed] : []
  })

  const lmRaw = lmV1Raw ?? lmLegacyRaw
  const lmParsed = lmRaw ? Option.getOrUndefined(decodeLmStudioModels(lmRaw)) : undefined

  const lmModels: LocalLmStudioModelInfo[] = (lmParsed?.models ?? [])
    .flatMap((item) => {
      const id = (item.key || item.id || "").trim()

      if (!id) return []

      return [
        {
          id,
          name: (item.display_name || id).trim(),
          architecture: item.architecture,
          contextLength: item.max_context_length,
          loaded: (item.loaded_instances?.length ?? 0) > 0,
        },
      ]
    })
    .concat(
      (lmParsed?.data ?? []).map((item) => ({
        id: item.id,
        name: item.id,
        architecture: item.architecture,
        contextLength: item.max_context_length,
        loaded: false,
      })),
    )

  return {
    ollama: {
      status: ollamaRunning ? "running" : "not_installed",
      url: ollamaUrl,
      version: ollamaVer?.version,
      models: ollamaModels,
      runningModels,
    },
    lmstudio: {
      status: lmRaw ? "running" : "not_installed",
      url: lmstudioUrl,
      models: lmModels,
    },
    ggufFiles,
  }
}

let activeTask: LocalAiTaskSnapshot = { taskId: "idle", phase: "idle", updatedAt: Date.now() }

let activeTaskAbort: AbortController | undefined

let activeNativeDownloadTaskId: string | undefined

function updateTask(
  patch: Partial<LocalAiTaskSnapshot> & { readonly taskId: string; readonly phase: LocalAiTaskSnapshot["phase"] },
) {
  activeTask = {
    ...activeTask,
    error: patch.phase === "error" ? activeTask.error : undefined,
    ...patch,
    updatedAt: Date.now(),
  }

  return activeTask
}

function resolveHfSpecFromTag(rawTag: string): { readonly repo: string; readonly quant?: string } | undefined {
  const clean = rawTag.trim()
  const shorthand = SHORTHAND_HF_REPOS.get(clean.toLowerCase())

  if (shorthand) return shorthand

  const stripped = clean.replace(/^hf\.co\//i, "")
  const colonIdx = stripped.lastIndexOf(":")
  const repo = colonIdx > 0 ? stripped.slice(0, colonIdx) : stripped
  const quant = colonIdx > 0 ? stripped.slice(colonIdx + 1) : undefined

  if (!repo.includes("/")) return undefined

  return { repo, quant }
}

async function waitForNativeFileDownload(
  taskId: string,
  label: string,
  signal: AbortSignal,
): Promise<LocalAiTaskSnapshot> {
  const bridge = getMobileNativeBridge()

  if (!bridge?.getDownloadStatus) {
    return updateTask({ taskId, phase: "error", modelTag: label, error: "iOS native download plugin is unavailable" })
  }

  for (;;) {
    if (signal.aborted) {
      await bridge.cancelDownload?.({ taskId }).catch(() => undefined)

      return updateTask({ taskId, phase: "cancelled", modelTag: label, detail: "cancelled" })
    }

    const snap = await bridge.getDownloadStatus({ taskId }).catch(() => undefined)

    if (!snap) {
      return updateTask({ taskId, phase: "error", modelTag: label, error: "Lost download task status" })
    }

    updateTask({
      taskId,
      phase: mapDownloadPhase(snap.phase),
      modelTag: label,
      downloadedBytes: snap.downloadedBytes,
      totalBytes: snap.totalBytes,
      percent: snap.percent,
      detail: snap.phase === "completed" ? "downloaded_gguf_mobile" : "downloading_gguf",
      error: snap.error,
    })

    if (snap.phase === "completed" || snap.phase === "error" || snap.phase === "cancelled") {
      return activeTask
    }

    await new Promise((resolve) => setTimeout(resolve, 450))
  }
}

export async function ensureMobileOllamaReady(input?: { readonly ollamaUrl?: string }): Promise<LocalAiTaskSnapshot> {
  const url = normalizeHttpRoot(input?.ollamaUrl, DEFAULT_OLLAMA_URL)
  const taskId = `mob-ollama-${Date.now()}`
  const ver = await fetchTextWithTimeout(`${url}/api/version`)

  if (ver) {
    return updateTask({ taskId, phase: "completed", detail: "ollama_running", percent: 100 })
  }

  return updateTask({
    taskId,
    phase: "error",
    error: `Сервер Ollama недоступен по адресу ${url}. Укажите URL вашего ПК/Mac с запущенным Ollama или скачайте GGUF напрямую из каталога на iPhone.`,
  })
}

/** Pulls from a reachable Ollama server OR downloads real HuggingFace .gguf weights straight onto iPhone storage. */
export async function pullMobileLocalModel(input: {
  readonly modelTag: string
  readonly ollamaUrl?: string
}): Promise<LocalAiTaskSnapshot> {
  const modelTag = input.modelTag.trim()
  const taskId = `mob-pull-${Date.now()}`

  if (!modelTag) {
    return updateTask({ taskId, phase: "error", error: "Model tag is empty" })
  }

  const ollamaUrl = normalizeHttpRoot(input.ollamaUrl, DEFAULT_OLLAMA_URL)
  const controller = new AbortController()
  activeTaskAbort = controller
  updateTask({ taskId, phase: "checking", modelTag, percent: 0, downloadedBytes: undefined, totalBytes: undefined })

  try {
    const verRaw = await fetchTextWithTimeout(`${ollamaUrl}/api/version`)

    if (verRaw) {
      updateTask({ taskId, phase: "pulling_model", modelTag, percent: 0, detail: "pulling_manifest" })

      const res = await mobileNativeHttpFetch(
        `${ollamaUrl}/api/pull`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: modelTag, name: modelTag, stream: true }),
          signal: controller.signal,
        },
        { stream: true },
      )

      if (!res.ok || !res.body) {
        throw new Error(`Ollama /api/pull HTTP ${res.status}`)
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""

      for (;;) {
        if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError")

        const part = await reader.read()

        if (part.done) break

        buffer += decoder.decode(part.value, { stream: true })
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop() ?? ""

        for (const rawLine of lines) {
          const line = rawLine.trim()

          if (!line) continue

          const chunk = Option.getOrUndefined(decodeOllamaPullChunk(line))

          if (!chunk) continue

          if (chunk.error) throw new Error(chunk.error)

          const completed = chunk.completed
          const total = chunk.total

          const pct =
            Predicate.isNumber(completed) && Predicate.isNumber(total) && total > 0
              ? Math.min(100, Math.round((completed / total) * 100))
              : undefined

          updateTask({
            taskId,
            phase: "pulling_model",
            modelTag,
            downloadedBytes: completed,
            totalBytes: total,
            percent: pct,
            detail: chunk.status ?? "downloading",
          })
        }
      }

      return updateTask({ taskId, phase: "completed", modelTag, percent: 100, detail: "pulled_ollama" })
    }

    const hfSpec = resolveHfSpecFromTag(modelTag)

    if (!hfSpec) {
      return updateTask({
        taskId,
        phase: "error",
        modelTag,
        error: `Сервер Ollama не найден (${ollamaUrl}). Для прямой загрузки на iPhone выберите модель из каталога HuggingFace (например, Qwen 3.5) или укажите hf.co/owner/repo.`,
      })
    }

    updateTask({
      taskId,
      phase: "pulling_model",
      modelTag,
      percent: 0,
      detail: "resolving_gguf",
      error: undefined,
    })

    const infoRaw = await fetchTextWithTimeout(
      `https://huggingface.co/api/models/${hfSpec.repo}?expand[]=siblings`,
      { headers: { "User-Agent": "LarpCode-iOS" } },
      8000,
    )

    const infoOpt = infoRaw ? decodeHfSingleModel(infoRaw) : Option.none()
    const siblings = Option.isSome(infoOpt) ? (infoOpt.value.siblings ?? []) : []
    const fileName = pickBestGgufSibling(siblings, hfSpec.quant)

    if (!fileName) {
      return updateTask({
        taskId,
        phase: "error",
        modelTag,
        error: `Не удалось найти .gguf файл в репозитории ${hfSpec.repo}.`,
      })
    }

    const env = await resolveModelsDir()

    if (!env?.bridge.downloadFile) {
      return updateTask({ taskId, phase: "error", modelTag, error: "Native iOS file downloader unavailable" })
    }

    const encodedPath = fileName.split("/").map(encodeURIComponent).join("/")
    const downloadUrl = `https://huggingface.co/${hfSpec.repo}/resolve/main/${encodedPath}?download=true`
    const destName = safeFileBaseName(fileName, `${hfSpec.repo.replaceAll("/", "-")}.gguf`)
    const destPath = `${env.modelsDir}/${destName}`

    activeNativeDownloadTaskId = taskId
    updateTask({ taskId, phase: "pulling_model", modelTag, percent: 0, detail: "downloading_gguf" })
    await env.bridge.downloadFile({ taskId, url: downloadUrl, destPath })

    return await waitForNativeFileDownload(taskId, modelTag, controller.signal)
  } catch (error) {
    if (controller.signal.aborted) {
      return updateTask({ taskId, phase: "cancelled", modelTag, detail: "cancelled" })
    }

    return updateTask({
      taskId,
      phase: "error",
      modelTag,
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    if (activeTaskAbort === controller) activeTaskAbort = undefined

    if (activeNativeDownloadTaskId === taskId) activeNativeDownloadTaskId = undefined
  }
}

export async function getMobileLocalAiTaskStatus(): Promise<LocalAiTaskSnapshot> {
  const bridge = getMobileNativeBridge()

  if (activeNativeDownloadTaskId && bridge?.getDownloadStatus) {
    const snap = await bridge.getDownloadStatus({ taskId: activeNativeDownloadTaskId }).catch(() => undefined)

    if (snap && snap.taskId === activeNativeDownloadTaskId) {
      return updateTask({
        taskId: snap.taskId,
        phase: mapDownloadPhase(snap.phase),
        downloadedBytes: snap.downloadedBytes,
        totalBytes: snap.totalBytes,
        percent: snap.percent,
        detail: snap.phase === "completed" ? "downloaded_gguf_mobile" : "downloading_gguf",
        error: snap.error,
      })
    }
  }

  return activeTask
}

export async function cancelMobileLocalAiTask(): Promise<{ readonly cancelled: boolean }> {
  let cancelled = false

  if (activeTaskAbort) {
    activeTaskAbort.abort()
    cancelled = true
  }

  const bridge = getMobileNativeBridge()

  if (activeNativeDownloadTaskId && bridge?.cancelDownload) {
    const res = await bridge.cancelDownload({ taskId: activeNativeDownloadTaskId }).catch(() => ({ cancelled: false }))

    if (res.cancelled) cancelled = true
  }

  return { cancelled }
}

export async function importMobileGgufModel(input: {
  readonly filePath: string
  readonly modelName?: string
  readonly ollamaUrl?: string
}): Promise<LocalAiTaskSnapshot> {
  const cleanPath = input.filePath.trim()
  const taskId = `mob-gguf-${Date.now()}`
  const bridge = getMobileNativeBridge()

  if (!cleanPath || !bridge) {
    return updateTask({ taskId, phase: "error", error: "Файл GGUF не указан" })
  }

  const stat = await bridge.stat({ path: cleanPath }).catch(() => undefined)

  if (!stat?.exists) {
    return updateTask({ taskId, phase: "error", error: "GGUF файл не найден на iPhone" })
  }

  return updateTask({
    taskId,
    phase: "error",
    modelTag: input.modelName ?? cleanPath,
    error: "Локальный GGUF сохранён на iPhone. Для диалога укажите URL сервера Ollama / LM Studio в сети.",
  })
}

export async function deleteMobileLocalOllamaModel(input: {
  readonly modelTag: string
  readonly ollamaUrl?: string
}): Promise<{ readonly ok: boolean; readonly error?: string }> {
  const tag = input.modelTag.trim()
  const bridge = getMobileNativeBridge()

  if (tag.startsWith("/") && bridge) {
    const res = await bridge.deletePath({ path: tag }).catch(() => ({ deleted: false }))

    return res.deleted ? { ok: true } : { ok: false, error: "Failed to delete file" }
  }

  const ollamaUrl = normalizeHttpRoot(input.ollamaUrl, DEFAULT_OLLAMA_URL)

  const res = await mobileNativeHttpFetch(`${ollamaUrl}/api/delete`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: tag, name: tag }),
  }).catch(() => undefined)

  if (!res?.ok) {
    return { ok: false, error: res ? `HTTP ${res.status}` : "Ollama unreachable" }
  }

  return { ok: true }
}

export async function writeMobileLocalProviderConfig(input: {
  readonly providerID: string
  readonly baseURL?: string
  readonly defaultModel?: string
}) {
  const rawBaseUrl = input.baseURL?.trim()
  const fallback = input.providerID === "lmstudio" ? DEFAULT_LMSTUDIO_URL : DEFAULT_OLLAMA_URL
  const normalizedRoot = rawBaseUrl ? normalizeHttpRoot(rawBaseUrl, fallback) : undefined
  let discovered: string[] = []

  if (normalizedRoot && input.providerID === "ollama") {
    const raw = await fetchTextWithTimeout(`${normalizedRoot}/api/tags`)
    const parsed = raw ? Option.getOrUndefined(decodeOllamaTags(raw)) : undefined
    discovered = (parsed?.models ?? []).flatMap((item) => {
      const name = (item.name || item.model || "").trim()

      return name ? [name] : []
    })
  }

  if (normalizedRoot && input.providerID === "lmstudio") {
    const raw = (await fetchTextWithTimeout(`${normalizedRoot}/api/v1/models`)) ?? (await fetchTextWithTimeout(`${normalizedRoot}/v1/models`))
    const parsed = raw ? Option.getOrUndefined(decodeLmStudioModels(raw)) : undefined
    discovered = [
      ...(parsed?.models ?? []).map((item) => (item.key || item.id || "").trim()),
      ...(parsed?.data ?? []).map((item) => item.id.trim()),
    ].filter(Boolean)
  }

  return syncMobileLocalProvider({
    providerID: input.providerID,
    baseURL: normalizedRoot ? `${normalizedRoot}/v1` : undefined,
    models: discovered,
    defaultModel: input.defaultModel,
  })
}

async function resolveImageDir() {
  const bridge = getMobileNativeBridge()

  if (!bridge) return undefined

  const paths = await bridge.getPaths()
  const modelsDir = paths.imageModelsDir ?? `${paths.root}/ImageModels`
  await bridge.mkdir({ path: modelsDir }).catch(() => undefined)

  return { bridge, paths, modelsDir }
}

async function resolveAlbumDir() {
  const bridge = getMobileNativeBridge()

  if (!bridge) return undefined

  const paths = await bridge.getPaths()
  const dir = paths.generatedImagesDir ?? `${paths.root}/GeneratedImages`
  await bridge.mkdir({ path: dir }).catch(() => undefined)

  return { bridge, paths, dir }
}

function inferImageKind(type?: string, tags?: readonly string[]): ImageModelKind {
  const lower = `${type ?? ""} ${(tags ?? []).join(" ")}`.toLowerCase()

  if (lower.includes("lora") || lower.includes("lycoris")) return "lora"

  if (lower.includes("flux") || lower.includes("diffusion")) return "diffusion"

  return "checkpoint"
}

function inferArchFromName(name: string): ImageWeightArch | undefined {
  const lower = name.toLowerCase()

  if (/(flux|chroma|lumina|qwen|z-image|sd3)/i.test(lower)) return "dit"

  if (/(sdxl|pony|illustrious|noobai)/i.test(lower)) return "sdxl"

  if (/(sd15|sd1\.5|v1-5)/i.test(lower)) return "sd15"

  return undefined
}

async function scanMobileImageWeights(modelsDir: string): Promise<LocalImageDownloadedFile[]> {
  const bridge = getMobileNativeBridge()

  if (!bridge) return []

  const listed = await bridge.findFiles({ root: modelsDir, type: "file", limit: 250 }).catch(() => undefined)

  if (!listed) return []

  const files: LocalImageDownloadedFile[] = []

  for (const entry of listed.entries) {
    if (!/\.(safetensors|ckpt|gguf)$/i.test(entry.path)) continue

    const stat = await bridge.stat({ path: entry.absolute }).catch(() => undefined)

    if (!stat?.exists || stat.type !== "file") continue

    const name = entry.absolute.split("/").pop() ?? entry.path
    files.push({
      name,
      path: entry.absolute,
      sizeBytes: stat.size ?? 0,
      kind: mapImageKindFromPath(entry.absolute),
      arch: inferArchFromName(name),
      sourceLabel: "iPhone",
    })
  }

  return files.toSorted((a, b) => b.sizeBytes - a.sizeBytes)
}

export async function fetchMobileImageGenModels(input: {
  readonly source: "all" | ImageModelSource
  readonly kind?: "all" | ImageModelKind
  readonly search?: string
  readonly allowAdult?: boolean
  readonly sort?: ImageCatalogSort
  readonly baseFilter?: ImageBaseModelFilter
  readonly civitaiToken?: string
  readonly limit?: number
}): Promise<{ readonly items: LocalImageModel[]; readonly adultBlocked?: boolean; readonly error?: string }> {
  const allowAdult = Boolean(input.allowAdult)

  if (input.source === "civitai_red" && !allowAdult) {
    return { items: [], adultBlocked: true }
  }

  const limit = Math.max(12, Math.min(80, input.limit ?? 36))
  const sort = input.sort ?? "popular"
  const baseFilter = input.baseFilter ?? "all"
  const results: LocalImageModel[] = []

  if (input.source === "civitai" || input.source === "civitai_red" || input.source === "all") {
    const params = new URLSearchParams()
    params.set("limit", String(limit))
    params.set("nsfw", allowAdult ? "true" : "false")
    params.set("sort", sort === "downloads" ? "Most Downloaded" : "Highest Rated")

    if (input.search?.trim()) params.set("query", input.search.trim())

    if (input.kind === "checkpoint") params.set("types", "Checkpoint")

    if (input.kind === "lora") params.set("types", "LORA")

    const token = input.civitaiToken?.trim()

    const raw = await fetchTextWithTimeout(
      `https://civitai.com/api/v1/models?${params.toString()}`,
      {
        headers: token ? { "User-Agent": "LarpCode-iOS", Authorization: `Bearer ${token}` } : { "User-Agent": "LarpCode-iOS" },
      },
      7500,
    )

    const decoded = raw ? Option.getOrUndefined(decodeCivitaiSearch(raw)) : undefined

    for (const item of decoded?.items ?? []) {
      const version = item.modelVersions?.[0]
      const primaryFile = version?.files?.find((f) => f.primary) ?? version?.files?.[0]
      const preview = version?.images?.find((img) => img.type !== "video")?.url
      const nsfw = Boolean(item.nsfw || (item.nsfwLevel ?? 0) > 2)

      if (!allowAdult && nsfw) continue

      results.push({
        id: `civitai-${item.id}`,
        source: allowAdult ? "civitai_red" : "civitai",
        kind: inferImageKind(item.type, item.tags),
        name: item.name,
        author: item.creator?.username ?? "Civitai",
        baseModel: version?.baseModel ?? undefined,
        downloads: item.stats?.downloadCount ?? 0,
        likes: item.stats?.thumbsUpCount ?? item.stats?.favoriteCount ?? 0,
        nsfw,
        nsfwLevel: item.nsfwLevel,
        previewUrl: preview,
        pageUrl: `https://civitai.com/models/${item.id}`,
        downloadUrl: primaryFile?.downloadUrl ?? version?.downloadUrl ?? undefined,
        fileName: primaryFile?.name ?? `${safeFileBaseName(item.name, "model")}.safetensors`,
        sizeBytes: primaryFile?.sizeKB ? Math.round(primaryFile.sizeKB * 1024) : undefined,
        summary: item.description ? item.description.replace(/<[^>]+>/g, " ").slice(0, 140).trim() : undefined,
        tags: item.tags ? [...item.tags] : [],
      })
    }
  }

  if (input.source === "huggingface" || (input.source === "all" && !allowAdult)) {
    const q = input.search?.trim() ? `search=${encodeURIComponent(input.search.trim())}&` : ""

    const raw = await fetchTextWithTimeout(
      `https://huggingface.co/api/models?${q}filter=text-to-image&sort=downloads&direction=-1&limit=24&expand[]=downloads&expand[]=likes&expand[]=tags&expand[]=siblings`,
      { headers: { "User-Agent": "LarpCode-iOS" } },
      6500,
    )

    const parsed = raw ? Option.getOrUndefined(decodeHfApiModels(raw)) : undefined

    for (const item of parsed ?? []) {
      const weight = item.siblings?.find((s) => /\.(safetensors|gguf)$/i.test(s.rfilename ?? ""))?.rfilename
      const [author, ...nameParts] = item.id.split("/")
      results.push({
        id: `hf-${item.id}`,
        source: "huggingface",
        kind: input.kind === "lora" ? "lora" : "diffusion",
        name: nameParts.join("/") || item.id,
        author: author || "HuggingFace",
        downloads: item.downloads ?? 0,
        likes: item.likes ?? 0,
        nsfw: false,
        pageUrl: `https://huggingface.co/${item.id}`,
        downloadUrl: weight ? `https://huggingface.co/${item.id}/resolve/main/${weight}?download=true` : undefined,
        fileName: weight ? safeFileBaseName(weight) : undefined,
        tags: item.tags ? [...item.tags] : ["text-to-image"],
      })
    }
  }

  const filtered = results.filter((item) => {
    if (input.kind && input.kind !== "all" && item.kind !== input.kind) return false

    return matchesImageBaseFilter(item, baseFilter)
  })

  return { items: rankImageCatalogModels(filtered, sort).slice(0, limit) }
}

export async function probeMobileImageGenRuntimes(input?: {
  readonly forgeUrl?: string
  readonly comfyUrl?: string
  readonly ollamaUrl?: string
  readonly modelsDir?: string
}): Promise<LocalImageRuntimeProbe> {
  const forgeUrl = normalizeHttpRoot(input?.forgeUrl, DEFAULT_FORGE_URL)
  const comfyUrl = normalizeHttpRoot(input?.comfyUrl, DEFAULT_COMFYUI_URL)
  const ollamaUrl = normalizeHttpRoot(input?.ollamaUrl, DEFAULT_OLLAMA_URL)
  const resolved = await resolveImageDir()
  const modelsDir = input?.modelsDir?.trim() || resolved?.modelsDir || "/Documents/LarpCode/ImageModels"

  const [forgeRaw, comfyRaw, ollamaRaw, downloadedFiles] = await Promise.all([
    fetchTextWithTimeout(`${forgeUrl}/sdapi/v1/sd-models`),
    fetchTextWithTimeout(`${comfyUrl}/system_stats`),
    fetchTextWithTimeout(`${ollamaUrl}/api/tags`),
    scanMobileImageWeights(modelsDir),
  ])

  let forgeModels: string[] = []

  if (forgeRaw) {
    const arr = parseJsonObject(`{"items":${forgeRaw}}`)?.items

    if (Array.isArray(arr)) {
      forgeModels = arr.flatMap((item) => {
        if (!isJsonObject(item)) return []

        const title = readJsonString(item, "title") ?? readJsonString(item, "model_name") ?? ""

        return title ? [title] : []
      })
    }
  }

  const ollamaTags = ollamaRaw ? Option.getOrUndefined(decodeOllamaTags(ollamaRaw)) : undefined

  const ollamaImageModels = (ollamaTags?.models ?? []).flatMap((item) => {
    const name = (item.name || item.model || "").trim()

    if (!name || !/(z-image|flux|sdxl|stable-diffusion|imagen)/i.test(name)) return []

    return [name]
  })

  const sdcppModels = downloadedFiles.flatMap((file) => (file.kind !== "lora" ? [file.name] : []))

  const activeEngine = forgeRaw
    ? ("forge" as const)
    : comfyRaw
      ? ("comfyui" as const)
      : ollamaImageModels.length > 0
        ? ("ollama" as const)
        : sdcppModels.length > 0
          ? ("sdcpp" as const)
          : ("none" as const)

  return {
    activeEngine,
    forgeUrl,
    forgeRunning: Boolean(forgeRaw),
    forgeModels,
    comfyUrl,
    comfyRunning: Boolean(comfyRaw),
    comfyModels: [],
    ollamaUrl,
    ollamaRunning: Boolean(ollamaRaw),
    ollamaImageModels,
    sdcppReady: false,
    sdcppModels,
    modelsDir,
    downloadedFiles,
  }
}

let activeImageDownloadTaskId: string | undefined

let lastImageDownload: LocalImageDownloadSnapshot = { taskId: "idle", phase: "idle", updatedAt: Date.now() }

let lastImageGenStatus: LocalImageGenStatusSnapshot = { phase: "idle", percent: 0, updatedAt: Date.now() }

export async function downloadMobileImageGenModel(input: {
  readonly url: string
  readonly fileName: string
  readonly kind: ImageModelKind
  readonly modelsDir?: string
  readonly civitaiToken?: string
}): Promise<LocalImageDownloadSnapshot> {
  const dirInfo = await resolveImageDir()
  const taskId = `mob-imgdl-${Date.now()}`

  if (!dirInfo?.bridge.downloadFile) {
    lastImageDownload = {
      taskId,
      phase: "error",
      fileName: input.fileName,
      error: "Native downloader unavailable",
      updatedAt: Date.now(),
    }

    return lastImageDownload
  }

  const subFolder = Match.value(input.kind).pipe(
    Match.when("lora", () => "loras"),
    Match.when("diffusion", () => "diffusion"),
    Match.orElse(() => "checkpoints"),
  )

  const safeName = safeFileBaseName(input.fileName, "model.safetensors")
  const destDir = `${input.modelsDir?.trim() || dirInfo.modelsDir}/${subFolder}`
  await dirInfo.bridge.mkdir({ path: destDir }).catch(() => undefined)
  const destPath = `${destDir}/${safeName}`
  const token = input.civitaiToken?.trim()
  const headers = token && /civitai/i.test(input.url) ? { Authorization: `Bearer ${token}` } : undefined

  activeImageDownloadTaskId = taskId
  lastImageDownload = {
    taskId,
    phase: "downloading",
    fileName: safeName,
    percent: 0,
    downloadedBytes: 0,
    updatedAt: Date.now(),
  }
  await dirInfo.bridge.downloadFile({ taskId, url: input.url.trim(), destPath, headers })

  for (;;) {
    const snap = await dirInfo.bridge.getDownloadStatus?.({ taskId }).catch(() => undefined)

    if (!snap) break

    lastImageDownload = {
      taskId: snap.taskId,
      phase: snap.phase,
      fileName: safeName,
      percent: snap.percent,
      downloadedBytes: snap.downloadedBytes,
      totalBytes: snap.totalBytes,
      savedPath: snap.savedPath,
      error: snap.error,
      updatedAt: snap.updatedAt,
    }

    if (snap.phase === "completed" || snap.phase === "error" || snap.phase === "cancelled") {
      activeImageDownloadTaskId = undefined

      return lastImageDownload
    }

    await new Promise((resolve) => setTimeout(resolve, 450))
  }

  activeImageDownloadTaskId = undefined

  return lastImageDownload
}

export async function getMobileImageGenDownloadStatus(): Promise<LocalImageDownloadSnapshot> {
  const bridge = getMobileNativeBridge()

  if (activeImageDownloadTaskId && bridge?.getDownloadStatus) {
    const snap = await bridge.getDownloadStatus({ taskId: activeImageDownloadTaskId }).catch(() => undefined)

    if (snap && snap.taskId === activeImageDownloadTaskId) {
      lastImageDownload = { ...lastImageDownload, ...snap }
    }
  }

  return lastImageDownload
}

export async function cancelMobileImageGenDownload() {
  const bridge = getMobileNativeBridge()

  if (!activeImageDownloadTaskId || !bridge?.cancelDownload) return { cancelled: false }

  return bridge.cancelDownload({ taskId: activeImageDownloadTaskId })
}

export async function deleteMobileImageGenModel(input: { readonly filePath: string }) {
  const bridge = getMobileNativeBridge()

  if (!bridge) return { ok: false, error: "Bridge unavailable" }

  const res = await bridge.deletePath({ path: input.filePath }).catch(() => ({ deleted: false }))

  return res.deleted ? { ok: true } : { ok: false, error: "Delete failed" }
}

export async function discoverMobileExternalImageModels() {
  const dirInfo = await resolveImageDir()

  if (!dirInfo) return { dirs: [], files: [] }

  const files = await scanMobileImageWeights(dirInfo.modelsDir)

  return { dirs: [dirInfo.modelsDir], files }
}

export async function recommendMobileCheckpointsForLora(input: {
  readonly loraFileName: string
  readonly baseModel?: string
  readonly arch?: ImageWeightArch
  readonly modelsDir?: string
  readonly allowAdult?: boolean
  readonly civitaiToken?: string
  readonly limit?: number
}): Promise<LocalImageLoraRecommendResult> {
  const dirInfo = await resolveImageDir()
  const weights = await scanMobileImageWeights(input.modelsDir?.trim() || dirInfo?.modelsDir || "")
  const localCheckpoint = weights.find((file) => file.kind !== "lora")?.name

  const catalog = await fetchMobileImageGenModels({
    source: input.allowAdult ? "civitai_red" : "civitai",
    kind: "checkpoint",
    baseFilter: mapArchToBaseFilter(input.arch),
    allowAdult: input.allowAdult,
    civitaiToken: input.civitaiToken,
    limit: input.limit ?? 8,
  })

  return {
    loraName: input.loraFileName,
    baseModel: input.baseModel,
    arch: input.arch,
    nsfw: Boolean(input.allowAdult),
    localCheckpoint,
    items: catalog.items,
  }
}

export async function generateMobileLocalImage(input: LocalImageGenerateInput): Promise<LocalImageGenerateResult> {
  const prompt = input.prompt.trim()

  if (!prompt) return { ok: false, error: "Введите промпт для генерации изображения" }

  const probe = await probeMobileLocalRuntimesSafe({ forgeUrl: input.forgeUrl })
  const forgeUrl = normalizeHttpRoot(input.forgeUrl, DEFAULT_FORGE_URL)

  if (!probe.forgeRunning) {
    lastImageGenStatus = { phase: "error", percent: 0, error: "Forge / ComfyUI не запущены", updatedAt: Date.now() }

    return {
      ok: false,
      error: `На iPhone нет локального Forge/ComfyUI по адресу ${forgeUrl}. Укажите URL вашего ПК в Настройках -> Генерация фото (или используйте облачные модели).`,
    }
  }

  lastImageGenStatus = { phase: "generating", percent: 25, engine: "forge", prompt, updatedAt: Date.now() }

  const res = await mobileNativeHttpFetch(`${forgeUrl}/sdapi/v1/txt2img`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      prompt,
      negative_prompt: input.negativePrompt ?? "",
      width: input.width ?? 1024,
      height: input.height ?? 1024,
      steps: input.steps ?? 20,
      cfg_scale: input.cfgScale ?? 7,
      seed: input.seed ?? -1,
    }),
  })

  if (!res.ok) {
    lastImageGenStatus = { phase: "error", percent: 0, error: `HTTP ${res.status}`, updatedAt: Date.now() }

    return { ok: false, error: `Forge returned HTTP ${res.status}` }
  }

  const parsed = parseJsonObject(await res.text())
  const images = parsed?.images
  const firstBase64 = Array.isArray(images) && Predicate.isString(images[0]) ? images[0] : undefined

  if (!firstBase64) return { ok: false, error: "Forge returned no image data" }

  const album = await resolveAlbumDir()
  let savedPath: string | undefined

  if (album) {
    const fileName = `forge-${Date.now()}.png`
    savedPath = `${album.dir}/${fileName}`
    await album.bridge.writeFile({ path: savedPath, dataBase64: firstBase64 }).catch(() => undefined)
    await album.bridge
      .writeFile({
        path: `${savedPath}.json`,
        content: JSON.stringify({ prompt, engine: "forge", model: input.model, seed: input.seed, createdAt: Date.now() }),
      })
      .catch(() => undefined)
  }

  lastImageGenStatus = { phase: "done", percent: 100, engine: "forge", prompt, updatedAt: Date.now() }

  return {
    ok: true,
    engine: "forge",
    model: input.model,
    prompt,
    savedPath,
    dataUrl: `data:image/png;base64,${firstBase64}`,
  }
}

async function probeMobileLocalRuntimesSafe(input: { readonly forgeUrl?: string }) {
  const forgeUrl = normalizeHttpRoot(input.forgeUrl, DEFAULT_FORGE_URL)
  const forgeRaw = await fetchTextWithTimeout(`${forgeUrl}/sdapi/v1/sd-models`)

  return { forgeRunning: Boolean(forgeRaw) }
}

export async function getMobileImageGenStatus() {
  return lastImageGenStatus
}

export async function listMobileGeneratedImages(input?: { readonly limit?: number }): Promise<GeneratedAlbumListResult> {
  const album = await resolveAlbumDir()

  if (!album) return { items: [], dir: "" }

  const listed = await album.bridge.listDir({ path: album.dir }).catch(() => ({ entries: [] }))
  const limit = Math.max(1, Math.min(48, input?.limit ?? 24))

  const candidates = listed.entries
    .filter((entry) => entry.type === "file" && /\.(png|jpg|jpeg|webp)$/i.test(entry.name))
    .toSorted((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit)

  const items: GeneratedAlbumItem[] = []

  for (const file of candidates) {
    const read = await album.bridge.readFile({ path: file.path, encoding: "base64" }).catch(() => undefined)

    if (!read?.dataBase64) continue

    const sidecar = await album.bridge.readFile({ path: `${file.path}.json`, encoding: "utf8" }).catch(() => undefined)
    const meta = sidecar?.content ? Option.getOrUndefined(decodeGeneratedMeta(sidecar.content)) : undefined

    items.push({
      id: file.name,
      fileName: file.name,
      filePath: file.path,
      dataUrl: `data:${mimeFromExt(file.name)};base64,${read.dataBase64}`,
      prompt: meta?.prompt,
      engine: meta?.engine ?? "forge",
      model: meta?.model,
      seed: meta?.seed,
      width: meta?.width,
      height: meta?.height,
      nsfw: Boolean(meta?.nsfw),
      createdAt: meta?.createdAt ?? file.mtimeMs,
    })
  }

  return { items, dir: album.dir }
}

export async function setMobileGeneratedImageNsfw(input: { readonly filePath: string; readonly nsfw: boolean }) {
  const bridge = getMobileNativeBridge()

  if (!bridge) return { ok: false }

  const sidecarPath = `${input.filePath}.json`
  const prev = await bridge.readFile({ path: sidecarPath, encoding: "utf8" }).catch(() => undefined)
  const meta = prev?.content ? (parseJsonObject(prev.content) ?? {}) : {}
  meta.nsfw = Boolean(input.nsfw)
  await bridge.writeFile({ path: sidecarPath, content: JSON.stringify(meta) }).catch(() => undefined)

  return { ok: true }
}

export async function deleteMobileGeneratedImage(input: { readonly filePath: string }) {
  const bridge = getMobileNativeBridge()

  if (!bridge) return { ok: false, error: "Bridge unavailable" }

  const res = await bridge.deletePath({ path: input.filePath }).catch(() => ({ deleted: false }))
  await bridge.deletePath({ path: `${input.filePath}.json` }).catch(() => undefined)

  return res.deleted ? { ok: true } : { ok: false, error: "Delete failed" }
}

function toMutableProfile(raw?: typeof BackupProfileSchema.Type): DesktopBackupProfile | undefined {
  if (!raw) return undefined

  const profile: DesktopBackupProfile = {}

  if (raw.nickname !== undefined) profile.nickname = raw.nickname

  if (raw.avatar !== undefined) profile.avatar = raw.avatar

  if (raw.banner !== undefined) profile.banner = raw.banner

  if (raw.bannerImage !== undefined) profile.bannerImage = raw.bannerImage

  if (raw.status !== undefined) profile.status = raw.status

  if (raw.statusText !== undefined) profile.statusText = raw.statusText

  if (raw.bio !== undefined) profile.bio = raw.bio

  if (raw.stack !== undefined) profile.stack = [...raw.stack]

  if (raw.includeInPrompt !== undefined) profile.includeInPrompt = raw.includeInPrompt

  if (raw.prompted !== undefined) profile.prompted = raw.prompted

  if (raw.presentationSeen !== undefined) profile.presentationSeen = raw.presentationSeen

  if (raw.githubToken !== undefined) profile.githubToken = raw.githubToken

  if (raw.githubAccount !== undefined) {
    profile.githubAccount = {
      ...raw.githubAccount,
      scopes: [...raw.githubAccount.scopes],
    }
  }

  return profile
}

function toMutableMemoryItems(items?: readonly typeof BackupMemoryItemSchema.Type[]): DesktopBackupMemoryItem[] | undefined {
  return items?.map((item) => ({ ...item }))
}

type MutableBackupMemory = {
  enabled?: boolean
  autoCapture?: boolean
  maxInjectedChars?: number
  prompted?: boolean
  items?: DesktopBackupMemoryItem[]
}

function toMutableMemory(raw: typeof BackupMemorySchema.Type): DesktopBackupMemory {
  const mem: MutableBackupMemory = {}
  const items = toMutableMemoryItems(raw.items)

  if (raw.enabled !== undefined) mem.enabled = raw.enabled

  if (raw.autoCapture !== undefined) mem.autoCapture = raw.autoCapture

  if (raw.maxInjectedChars !== undefined) mem.maxInjectedChars = raw.maxInjectedChars

  if (raw.prompted !== undefined) mem.prompted = raw.prompted

  if (items !== undefined) mem.items = items

  return mem
}

export async function readMobileBackup(): Promise<DesktopBackupState> {
  const bridge = getMobileNativeBridge()

  if (!bridge?.readBackup) return {}

  const res = await bridge.readBackup().catch(() => ({ exists: false, json: undefined }))

  if (!res.exists || !res.json) return {}

  const parsed = Option.getOrUndefined(decodeBackupEnvelope(res.json))

  if (!parsed) return {}

  const state: DesktopBackupState = {}

  if (parsed.locale !== undefined) state.locale = parsed.locale

  if (parsed.profile !== undefined) state.profile = toMutableProfile(parsed.profile)

  if (parsed.memory !== undefined) {
    state.memory = toMutableMemory(parsed.memory)
  }

  return state
}

export async function writeMobileBackup(input: DesktopBackupState): Promise<{ readonly path: string }> {
  const bridge = getMobileNativeBridge()
  const existing = await readMobileBackup()
  const merged = { ...existing, ...input }

  if (bridge?.writeBackup) {
    await bridge.writeBackup({ json: JSON.stringify(merged) }).catch(() => undefined)
  }

  const paths = bridge ? await bridge.getPaths().catch(() => undefined) : undefined

  return { path: paths ? `${paths.root}/larpcode-backup.json` : "larpcode-backup.json" }
}

export async function getMobileLocalGitConfig(): Promise<LocalGitConfigResult> {
  const bridge = getMobileNativeBridge()

  if (!bridge?.readBackup) return { ok: false, error: "Native backup storage unavailable" }

  const res = await bridge.readBackup().catch(() => ({ exists: false, json: undefined }))

  if (!res.exists || !res.json) return { ok: true }

  const obj = parseJsonObject(res.json)
  const git = obj && isJsonObject(obj.gitConfig) ? obj.gitConfig : undefined

  return {
    ok: true,
    name: git ? readJsonString(git, "name") : undefined,
    email: git ? readJsonString(git, "email") : undefined,
  }
}

export async function syncMobileLocalGitConfig(input: SyncLocalGitConfigInput): Promise<SyncLocalGitConfigResult> {
  const bridge = getMobileNativeBridge()

  if (!bridge?.writeBackup) return { ok: false, error: "Native backup storage unavailable" }

  const res = await bridge.readBackup?.().catch(() => ({ exists: false, json: undefined }))
  const current = res?.exists && res.json ? (parseJsonObject(res.json) ?? {}) : {}
  const gitEntry: JsonObject = {}

  if (input.name !== undefined) gitEntry.name = input.name

  if (input.email !== undefined) gitEntry.email = input.email

  current.gitConfig = gitEntry
  await bridge.writeBackup({ json: JSON.stringify(current) })

  return { ok: true, name: input.name, email: input.email }
}
