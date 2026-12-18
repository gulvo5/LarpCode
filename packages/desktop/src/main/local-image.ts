import type {
  ImageModelKind,
  ImageModelSource,
  LocalImageDownloadedFile,
  LocalImageDownloadSnapshot,
  LocalImageGenerateInput,
  LocalImageGenerateResult,
  LocalImageModel,
  LocalImageRuntimeProbe,
} from "@opencode/app/desktop"
import fsSync from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Option, Schema } from "effect"
import { normalizeHttpRoot } from "./config-file"

const DEFAULT_FORGE_URL = "http://127.0.0.1:7860"
const DEFAULT_COMFYUI_URL = "http://127.0.0.1:8188"
const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"
const PROBE_TIMEOUT_MS = 2_500

const BLOCKED_MINOR_TERMS_RE =
  /\b(minor|minors|underage|loli|lolicon|shota|shotacon|child|children|kid|kids|preteen|toddler|infant|baby|teen|teens|teenager|youngster|juvenile|pedophil\w*|csam|schoolgirl|middle\s*school|elementary\s*school)\b/i

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  "huggingface.co",
  "hf.co",
  "cdn-lfs.huggingface.co",
  "cdn-lfs-us-1.huggingface.co",
  "civitai.com",
  "civitai.red",
])

const HfImageItemSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  author: Schema.optionalKey(Schema.NullOr(Schema.String)),
  downloads: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  likes: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  tags: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  siblings: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          rfilename: Schema.optionalKey(Schema.String),
          size: Schema.optionalKey(Schema.NullOr(Schema.Number)),
        }),
      ),
    ),
  ),
})

const CivitaiFileSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  sizeKB: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  downloadUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const CivitaiImageSchema = Schema.Struct({
  url: Schema.optionalKey(Schema.NullOr(Schema.String)),
  nsfwLevel: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  type: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const CivitaiVersionSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.Number),
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  baseModel: Schema.optionalKey(Schema.NullOr(Schema.String)),
  downloadUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  files: Schema.optionalKey(Schema.NullOr(Schema.Array(CivitaiFileSchema))),
  images: Schema.optionalKey(Schema.NullOr(Schema.Array(CivitaiImageSchema))),
})

const CivitaiModelItemSchema = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  type: Schema.optionalKey(Schema.NullOr(Schema.String)),
  minor: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  sfwOnly: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  nsfw: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  nsfwLevel: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  creator: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        username: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
  stats: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        downloadCount: Schema.optionalKey(Schema.NullOr(Schema.Number)),
        thumbsUpCount: Schema.optionalKey(Schema.NullOr(Schema.Number)),
        thumbsDownCount: Schema.optionalKey(Schema.NullOr(Schema.Number)),
      }),
    ),
  ),
  tags: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  modelVersions: Schema.optionalKey(Schema.NullOr(Schema.Array(CivitaiVersionSchema))),
})

const CivitaiResponseSchema = Schema.Struct({
  items: Schema.Array(CivitaiModelItemSchema),
})

const ForgeModelsSchema = Schema.Array(
  Schema.Struct({
    title: Schema.optionalKey(Schema.String),
    model_name: Schema.optionalKey(Schema.String),
  }),
)

const ForgeTxt2ImgResponseSchema = Schema.Struct({
  images: Schema.optionalKey(Schema.Array(Schema.String)),
  info: Schema.optionalKey(Schema.String),
})

const OllamaTagsSchema = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      model: Schema.optionalKey(Schema.String),
    }),
  ),
})

const OllamaImageGenResponseSchema = Schema.Struct({
  image: Schema.optionalKey(Schema.String),
  response: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
})

const ComfyObjectInfoSchema = Schema.Struct({
  CheckpointLoaderSimple: Schema.optionalKey(
    Schema.Struct({
      input: Schema.optionalKey(
        Schema.Struct({
          required: Schema.optionalKey(
            Schema.Struct({
              ckpt_name: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
            }),
          ),
        }),
      ),
    }),
  ),
})

const ComfyQueueSchema = Schema.Struct({
  prompt_id: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
})

const ComfyHistoryEntrySchema = Schema.Struct({
  outputs: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        images: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              filename: Schema.String,
              subfolder: Schema.optionalKey(Schema.String),
              type: Schema.optionalKey(Schema.String),
            }),
          ),
        ),
      }),
    ),
  ),
})

const CivitaiErrorSchema = Schema.Struct({
  error: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
})

const decodeCivitaiError = Schema.decodeUnknownOption(Schema.fromJsonString(CivitaiErrorSchema))

const decodeHfImageList = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(HfImageItemSchema)))
const decodeCivitaiResponse = Schema.decodeUnknownOption(Schema.fromJsonString(CivitaiResponseSchema))
const decodeForgeModels = Schema.decodeUnknownOption(Schema.fromJsonString(ForgeModelsSchema))
const decodeForgeTxt2Img = Schema.decodeUnknownOption(Schema.fromJsonString(ForgeTxt2ImgResponseSchema))
const decodeOllamaTags = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaTagsSchema))
const decodeOllamaImageGen = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaImageGenResponseSchema))
const decodeComfyObjectInfo = Schema.decodeUnknownOption(Schema.fromJsonString(ComfyObjectInfoSchema))
const decodeComfyQueue = Schema.decodeUnknownOption(Schema.fromJsonString(ComfyQueueSchema))
const decodeComfyHistory = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, ComfyHistoryEntrySchema)),
)

let downloadState: LocalImageDownloadSnapshot = {
  taskId: "idle",
  phase: "idle",
  updatedAt: 0,
}

let activeDownloadAbort: AbortController | undefined

function setDownloadState(next: Omit<LocalImageDownloadSnapshot, "updatedAt">): LocalImageDownloadSnapshot {
  downloadState = {
    ...next,
    updatedAt: Date.now(),
  }
  return downloadState
}

function defaultImageModelsDir(): string {
  return path.join(os.homedir(), ".larpcode", "image-models")
}

function defaultGeneratedImagesDir(): string {
  return path.join(os.homedir(), ".larpcode", "generated-images")
}

function hasBlockedMinorContent(...parts: (string | undefined)[]): boolean {
  return parts.some((part) => Boolean(part && BLOCKED_MINOR_TERMS_RE.test(part)))
}

function isCivitaiHost(rawUrl: string): boolean {
  if (!URL.canParse(rawUrl)) return false
  const host = new URL(rawUrl).hostname.toLowerCase()
  return host === "civitai.com" || host === "civitai.red" || host.endsWith(".civitai.com") || host.endsWith(".civitai.red")
}

function attachCivitaiTokenParam(rawUrl: string, token: string): string {
  const clean = token.trim()
  if (!clean || !isCivitaiHost(rawUrl) || !URL.canParse(rawUrl)) return rawUrl
  const parsed = new URL(rawUrl)
  if (!parsed.searchParams.has("token")) parsed.searchParams.set("token", clean)
  return parsed.toString()
}

function isAllowedDownloadUrl(rawUrl: string): boolean {
  if (!URL.canParse(rawUrl)) return false

  const parsed = new URL(rawUrl)

  if (parsed.protocol !== "https:") return false

  const host = parsed.hostname.toLowerCase()

  return (
    ALLOWED_DOWNLOAD_HOSTS.has(host) ||
    host.endsWith(".huggingface.co") ||
    host.endsWith(".hf.co") ||
    host.endsWith(".civitai.com") ||
    host.endsWith(".civitai.red")
  )
}

async function fetchModelBinaryWithRedirects(
  initialUrl: string,
  token: string,
  signal: AbortSignal,
): Promise<Response | Error> {
  let currentUrl = attachCivitaiTokenParam(initialUrl, token)

  for (let hop = 0; hop < 6; hop++) {
    const headers: { [key: string]: string } = { "User-Agent": "LarpCode-Desktop" }
    if (token.trim() && isCivitaiHost(currentUrl)) {
      headers.Authorization = `Bearer ${token.trim()}`
    }

    const res = await fetch(currentUrl, {
      headers,
      redirect: "manual",
      signal,
    }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

    if (res instanceof Error) return res

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location")?.trim()
      await res.body?.cancel().catch(() => undefined)
      if (!location || !URL.canParse(location, currentUrl)) {
        return new Error(`Invalid redirect location (HTTP ${res.status})`)
      }
      const nextUrl = new URL(location, currentUrl)
      if (nextUrl.protocol !== "https:") {
        return new Error("Blocked non-HTTPS download redirect")
      }
      currentUrl = attachCivitaiTokenParam(nextUrl.toString(), token)
      continue
    }

    return res
  }

  return new Error("Too many redirects while downloading model")
}

function pickBestHfWeightFile(siblings: ReadonlyArray<{ readonly rfilename?: string; readonly size?: number }> | undefined) {
  if (!siblings) return undefined

  const candidates = siblings
    .map((entry) => ({
      file: entry.rfilename?.trim() ?? "",
      size: typeof entry.size === "number" ? entry.size : undefined,
    }))
    .filter((entry) => /\.(safetensors|gguf|ckpt)$/i.test(entry.file) && !/text_encoder|vae|clip|t5xxl/i.test(entry.file))

  const preferred =
    candidates.find((entry) => /q4|q5|q6|fp8|turbo/i.test(entry.file)) ??
    candidates.find((entry) => entry.file.endsWith(".gguf")) ??
    candidates.find((entry) => entry.file.endsWith(".safetensors")) ??
    candidates[0]

  return preferred
}

function inferHfKind(repoId: string, tags: readonly string[], fileName?: string): ImageModelKind {
  const lower = `${repoId} ${tags.join(" ")} ${fileName ?? ""}`.toLowerCase()

  if (/\blora\b/.test(lower)) return "lora"

  if (fileName?.endsWith(".safetensors")) return "checkpoint"

  return "diffusion"
}

function inferBaseModelFromTags(repoId: string, tags: readonly string[]): string | undefined {
  const text = `${repoId} ${tags.join(" ")}`.toLowerCase()

  if (text.includes("flux")) return "Flux.1"

  if (text.includes("qwen-image") || text.includes("qwen_image")) return "Qwen-Image"

  if (text.includes("sd3.5") || text.includes("stable-diffusion-3.5")) return "SD 3.5"

  if (text.includes("illustrious")) return "Illustrious"

  if (text.includes("pony")) return "Pony"

  if (text.includes("sdxl")) return "SDXL 1.0"

  if (text.includes("sd15") || text.includes("v1-5")) return "SD 1.5"

  return undefined
}

async function fetchHfImageModels(input: {
  readonly search?: string
  readonly kind?: "all" | ImageModelKind
  readonly limit: number
}): Promise<LocalImageModel[]> {
  const query = input.search?.trim() ?? ""
  const combinedQuery = input.kind === "lora" && query ? `${query} lora` : input.kind === "lora" ? "lora" : query
  const searchPart = combinedQuery ? `&search=${encodeURIComponent(combinedQuery)}` : ""
  const url = `https://huggingface.co/api/models?pipeline_tag=text-to-image${searchPart}&sort=downloads&direction=-1&limit=${input.limit}&expand[]=downloads&expand[]=likes&expand[]=tags&expand[]=siblings`

  const res = await fetch(url, {
    headers: { "User-Agent": "LarpCode-Desktop" },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => undefined)

  if (!res?.ok) return []

  const text = await res.text().catch(() => "")
  const decoded = decodeHfImageList(text)

  if (Option.isNone(decoded)) return []

  const items: LocalImageModel[] = []

  for (const row of decoded.value) {
    const id = row.id?.trim()

    if (!id) continue

    const tags = [...(row.tags ?? [])]

    if (hasBlockedMinorContent(id, ...tags)) continue

    const weight = pickBestHfWeightFile(row.siblings ?? undefined)
    const fileName = weight ? path.basename(weight.file) : undefined
    const kind = inferHfKind(id, tags, fileName)

    if (input.kind && input.kind !== "all" && kind !== input.kind) continue

    const slash = id.indexOf("/")
    const author = row.author ?? (slash > 0 ? id.slice(0, slash) : "huggingface")
    const name = slash > 0 ? id.slice(slash + 1) : id
    const baseModel = inferBaseModelFromTags(id, tags)

    items.push({
      id: `hf:${id}`,
      source: "huggingface",
      kind,
      name,
      author,
      baseModel,
      downloads: typeof row.downloads === "number" ? row.downloads : 0,
      likes: typeof row.likes === "number" ? row.likes : 0,
      nsfw: false,
      pageUrl: `https://huggingface.co/${id}`,
      downloadUrl: weight ? `https://huggingface.co/${id}/resolve/main/${weight.file}` : undefined,
      fileName,
      sizeBytes: weight?.size,
      tags: tags.slice(0, 8),
    })
  }

  return items
}

function mapCivitaiKind(rawType: string | null | undefined): ImageModelKind {
  if (rawType === "LORA" || rawType === "LoCon" || rawType === "DoRA") return "lora"
  return "checkpoint"
}

function scoreAdultModelRank(input: {
  readonly baseModel?: string
  readonly downloads: number
  readonly likes: number
  readonly thumbsDown: number
}): number {
  const up = Math.max(0, input.likes)
  const down = Math.max(0, input.thumbsDown)
  const ratio = up + down > 0 ? up / (up + down + 5) : 0.5
  const base = input.baseModel?.toLowerCase() ?? ""
  const isVideo = /\b(wan|minimax|ltx|cogvideo|hunyuan\s*video|svd)\b/.test(base)
  const archWeight = isVideo ? 0.35 : 1
  return (up * 18 + input.downloads * 0.25) * ratio * archWeight
}

async function fetchCivitaiModels(input: {
  readonly source: "civitai" | "civitai_red"
  readonly kind?: "all" | ImageModelKind
  readonly search?: string
  readonly allowAdult: boolean
  readonly civitaiToken?: string
  readonly limit: number
}): Promise<{ readonly items: LocalImageModel[]; readonly error?: string }> {
  if (input.source === "civitai_red" && !input.allowAdult) {
    return { items: [] }
  }

  const origin = input.source === "civitai_red" ? "https://civitai.red" : "https://civitai.com"
  const types = input.kind === "lora" ? "LORA" : input.kind === "checkpoint" ? "Checkpoint" : "Checkpoint&types=LORA"
  const nsfwOnly = input.source === "civitai_red" && input.allowAdult
  const nsfwFlag = nsfwOnly ? "true" : "false"
  const searchQuery = input.search?.trim()
  const searchParam = searchQuery ? `&query=${encodeURIComponent(searchQuery)}` : ""
  const sortMode = nsfwOnly ? "Highest%20Rated" : "Most%20Downloaded"
  const sortParam = searchQuery && !nsfwOnly ? "" : `&sort=${sortMode}`
  const fetchLimit = nsfwOnly ? 100 : input.limit
  const url = `${origin}/api/v1/models?limit=${fetchLimit}&types=${types}${sortParam}&nsfw=${nsfwFlag}${searchParam}`

  const headers: { [key: string]: string } = {
    Accept: "application/json",
    "User-Agent": "LarpCode-Desktop",
  }

  if (input.civitaiToken?.trim()) {
    headers.Authorization = `Bearer ${input.civitaiToken.trim()}`
  }

  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(10_000),
  }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

  if (res instanceof Error) return { items: [], error: res.message }

  const text = await res.text().catch(() => "")

  if (!res.ok) return { items: [], error: `${origin} returned HTTP ${res.status}` }

  const decoded = decodeCivitaiResponse(text)

  if (Option.isNone(decoded)) return { items: [], error: `Invalid response from ${origin}` }

  const ranked: { readonly item: LocalImageModel; readonly score: number }[] = []

  for (const row of decoded.value.items) {
    if (row.minor === true) continue

    const tags = [...(row.tags ?? [])]

    if (hasBlockedMinorContent(row.name, ...tags)) continue

    const isExplicitAdult = Boolean(row.nsfw)
    const nsfw = isExplicitAdult || (row.nsfwLevel ?? 0) > 1

    if (!input.allowAdult && nsfw) continue

    if (nsfwOnly && !isExplicitAdult) continue

    const latest = row.modelVersions?.[0]
    const primaryFile = latest?.files?.[0]
    const preview = input.allowAdult
      ? latest?.images?.find((img) => img.url && img.type !== "video")
      : latest?.images?.find((img) => img.url && img.type !== "video" && (img.nsfwLevel ?? 1) <= 1)

    const kind = mapCivitaiKind(row.type)
    const downloadUrl = primaryFile?.downloadUrl ?? latest?.downloadUrl
    const sizeBytes =
      typeof primaryFile?.sizeKB === "number" && primaryFile.sizeKB > 0
        ? Math.round(primaryFile.sizeKB * 1024)
        : undefined
    const downloads = row.stats?.downloadCount ?? 0
    const likes = row.stats?.thumbsUpCount ?? 0
    const thumbsDown = row.stats?.thumbsDownCount ?? 0

    ranked.push({
      score: scoreAdultModelRank({
        baseModel: latest?.baseModel ?? undefined,
        downloads,
        likes,
        thumbsDown,
      }),
      item: {
        id: `${input.source}:${row.id}`,
        source: input.source,
        kind,
        name: row.name,
        author: row.creator?.username?.trim() || "creator",
        baseModel: latest?.baseModel ?? undefined,
        downloads,
        likes,
        nsfw: isExplicitAdult,
        nsfwLevel: row.nsfwLevel ?? undefined,
        previewUrl: preview?.url ?? undefined,
        pageUrl: `${origin}/models/${row.id}`,
        downloadUrl: downloadUrl ?? undefined,
        fileName: primaryFile?.name ?? undefined,
        sizeBytes,
        tags: tags.slice(0, 8),
      },
    })
  }

  if (nsfwOnly) {
    ranked.sort((a, b) => b.score - a.score)
  }

  return { items: ranked.slice(0, input.limit).map((entry) => entry.item) }
}

/** Searches HuggingFace, Civitai, and 18+-gated Civitai Red image generation models. */
export const fetchImageGenModels = (input: {
  readonly source: "all" | ImageModelSource
  readonly kind?: "all" | ImageModelKind
  readonly search?: string
  readonly allowAdult?: boolean
  readonly civitaiToken?: string
  readonly limit?: number
}): Effect.Effect<{ readonly items: LocalImageModel[]; readonly adultBlocked?: boolean; readonly error?: string }> =>
  Effect.promise(async () => {
    const allowAdult = Boolean(input.allowAdult)
    const search = input.search?.trim()

    if (hasBlockedMinorContent(search)) {
      return { items: [], error: "Search query blocked by safety policy" }
    }

    if (input.source === "civitai_red" && !allowAdult) {
      return { items: [], adultBlocked: true }
    }

    const limit = Math.max(6, Math.min(48, input.limit ?? 24))

    if (input.source === "civitai_red" || (input.source === "all" && allowAdult)) {
      return fetchCivitaiModels({
        source: "civitai_red",
        kind: input.kind,
        search,
        allowAdult: true,
        civitaiToken: input.civitaiToken,
        limit,
      })
    }

    if (input.source === "huggingface") {
      const items = await fetchHfImageModels({ search, kind: input.kind, limit })
      return { items }
    }

    if (input.source === "civitai") {
      return fetchCivitaiModels({
        source: "civitai",
        kind: input.kind,
        search,
        allowAdult: false,
        civitaiToken: input.civitaiToken,
        limit,
      })
    }

    const [hfItems, civitaiRes] = await Promise.all([
      fetchHfImageModels({ search, kind: input.kind, limit: Math.min(12, limit) }),
      fetchCivitaiModels({
        source: "civitai",
        kind: input.kind,
        search,
        allowAdult: false,
        civitaiToken: input.civitaiToken,
        limit: Math.min(12, limit),
      }),
    ])

    const merged = [...hfItems, ...civitaiRes.items]
    merged.sort((a, b) => b.downloads - a.downloads)

    return { items: merged }
  })

async function listDownloadedWeights(modelsDir: string): Promise<LocalImageDownloadedFile[]> {
  const results: LocalImageDownloadedFile[] = []
  const subdirs: readonly { readonly dir: string; readonly kind: ImageModelKind }[] = [
    { dir: "checkpoints", kind: "checkpoint" },
    { dir: "loras", kind: "lora" },
    { dir: "diffusion", kind: "diffusion" },
  ]

  for (const sub of subdirs) {
    const folder = path.join(modelsDir, sub.dir)
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => [])

    for (const entry of entries) {
      if (!entry.isFile() || entry.name.endsWith(".part")) continue
      const fullPath = path.join(folder, entry.name)
      const stat = await fs.stat(fullPath).catch(() => undefined)
      if (!stat) continue
      results.push({
        name: entry.name,
        path: fullPath,
        sizeBytes: stat.size,
        kind: sub.kind,
      })
    }
  }

  return results
}

/** Probes local Forge / A1111, ComfyUI, and Ollama image-generation runtimes plus downloaded weights. */
export const probeImageGenRuntimes = (input?: {
  readonly forgeUrl?: string
  readonly comfyUrl?: string
  readonly ollamaUrl?: string
  readonly modelsDir?: string
}): Effect.Effect<LocalImageRuntimeProbe> =>
  Effect.promise(async () => {
    const forgeUrl = normalizeHttpRoot(input?.forgeUrl, DEFAULT_FORGE_URL)
    const comfyUrl = normalizeHttpRoot(input?.comfyUrl, DEFAULT_COMFYUI_URL)
    const ollamaUrl = normalizeHttpRoot(input?.ollamaUrl, DEFAULT_OLLAMA_URL)
    const modelsDir = input?.modelsDir?.trim() || defaultImageModelsDir()

    const [forgeRes, comfyStatsRes, comfyInfoRes, ollamaRes, downloadedFiles] = await Promise.all([
      fetch(`${forgeUrl}/sdapi/v1/sd-models`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(() => undefined),
      fetch(`${comfyUrl}/system_stats`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(() => undefined),
      fetch(`${comfyUrl}/object_info/CheckpointLoaderSimple`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(
        () => undefined,
      ),
      fetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(() => undefined),
      listDownloadedWeights(modelsDir),
    ])

    let forgeModels: string[] = []
    if (forgeRes?.ok) {
      const parsed = decodeForgeModels(await forgeRes.text().catch(() => ""))
      if (Option.isSome(parsed)) {
        forgeModels = parsed.value
          .map((item) => item.title || item.model_name || "")
          .filter((name) => name.length > 0)
      }
    }

    let comfyModels: string[] = []
    if (comfyInfoRes?.ok) {
      const parsed = decodeComfyObjectInfo(await comfyInfoRes.text().catch(() => ""))
      if (Option.isSome(parsed)) {
        comfyModels = [...(parsed.value.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] ?? [])]
      }
    }

    let ollamaImageModels: string[] = []
    if (ollamaRes?.ok) {
      const parsed = decodeOllamaTags(await ollamaRes.text().catch(() => ""))
      if (Option.isSome(parsed)) {
        ollamaImageModels = parsed.value.models
          .map((item) => item.name || item.model || "")
          .filter((name) => /(z-image|flux|sdxl|stable-diffusion|imagen)/i.test(name))
      }
    }

    const forgeRunning = Boolean(forgeRes?.ok)
    const comfyRunning = Boolean(comfyStatsRes?.ok || comfyInfoRes?.ok)
    const ollamaRunning = Boolean(ollamaRes?.ok)
    const activeEngine = forgeRunning
      ? "forge"
      : comfyRunning
        ? "comfyui"
        : ollamaRunning && ollamaImageModels.length > 0
          ? "ollama"
          : "none"

    return {
      activeEngine,
      forgeUrl,
      forgeRunning,
      forgeModels,
      comfyUrl,
      comfyRunning,
      comfyModels,
      ollamaUrl,
      ollamaRunning,
      ollamaImageModels,
      modelsDir,
      downloadedFiles,
    }
  })

/** Downloads a remote HuggingFace / Civitai / Civitai Red image model file to disk with progress tracking. */
export const downloadImageGenModel = (input: {
  readonly url: string
  readonly fileName: string
  readonly kind: ImageModelKind
  readonly modelsDir?: string
  readonly civitaiToken?: string
}): Effect.Effect<LocalImageDownloadSnapshot> =>
  Effect.promise(async () => {
    const cleanUrl = input.url.trim()

    if (!isAllowedDownloadUrl(cleanUrl)) {
      return setDownloadState({
        taskId: `imgdl-${Date.now()}`,
        phase: "error",
        fileName: input.fileName,
        error: "Unsupported model download URL",
      })
    }

    const safeFileName = path.basename(input.fileName.trim() || "model.safetensors").replace(/[^\w.\-+() ]+/g, "_")
    const subFolder = input.kind === "lora" ? "loras" : input.kind === "diffusion" ? "diffusion" : "checkpoints"
    const baseDir = input.modelsDir?.trim() || defaultImageModelsDir()
    const targetDir = path.join(baseDir, subFolder)
    await fs.mkdir(targetDir, { recursive: true })
    const destPath = path.join(targetDir, safeFileName)
    const partPath = `${destPath}.part`

    const taskId = `imgdl-${Date.now()}`
    activeDownloadAbort?.abort()
    const controller = new AbortController()
    activeDownloadAbort = controller
    setDownloadState({ taskId, phase: "downloading", fileName: safeFileName, percent: 0, downloadedBytes: 0 })

    const token = input.civitaiToken?.trim() ?? ""
    const res = await fetchModelBinaryWithRedirects(cleanUrl, token, controller.signal)

    if (res instanceof Error || !res.ok || !res.body) {
      const rawErrBody = !(res instanceof Error) ? await res.text().catch(() => "") : ""
      await fs.rm(partPath, { force: true }).catch(() => undefined)
      if (controller.signal.aborted) {
        return setDownloadState({ taskId, phase: "cancelled", fileName: safeFileName })
      }
      if (res instanceof Error) {
        return setDownloadState({ taskId, phase: "error", fileName: safeFileName, error: res.message })
      }
      const parsedErr = decodeCivitaiError(rawErrBody)
      const apiMessage = Option.isSome(parsedErr) ? parsedErr.value.message?.trim() : undefined
      const errText =
        res.status === 401
          ? `HTTP 401 (Civitai API token required): ${apiMessage || "Creator requires login to download this asset."}`
          : apiMessage
            ? `HTTP ${res.status}: ${apiMessage}`
            : `HTTP ${res.status}`
      return setDownloadState({
        taskId,
        phase: "error",
        fileName: safeFileName,
        error: errText,
      })
    }

    const totalBytes = Number(res.headers.get("content-length") || "0") || undefined
    const reader = res.body.getReader()
    const stream = fsSync.createWriteStream(partPath)
    let downloadedBytes = 0

    const outcome = await (async () => {
      for (;;) {
        if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError")
        const chunk = await reader.read()
        if (chunk.done) break
        stream.write(Buffer.from(chunk.value))
        downloadedBytes += chunk.value.byteLength
        const percent = totalBytes && totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : undefined
        setDownloadState({ taskId, phase: "downloading", fileName: safeFileName, downloadedBytes, totalBytes, percent })
      }

      await new Promise<void>((resolve, reject) => {
        stream.end(() => resolve())
        stream.on("error", reject)
      })
      await fs.rename(partPath, destPath)
      return true
    })().catch((error) => (error instanceof Error ? error : new Error(String(error))))

    if (activeDownloadAbort === controller) activeDownloadAbort = undefined

    if (outcome instanceof Error) {
      stream.destroy()
      await fs.rm(partPath, { force: true }).catch(() => undefined)
      if (controller.signal.aborted) {
        return setDownloadState({ taskId, phase: "cancelled", fileName: safeFileName })
      }
      return setDownloadState({ taskId, phase: "error", fileName: safeFileName, error: outcome.message })
    }

    return setDownloadState({
      taskId,
      phase: "completed",
      fileName: safeFileName,
      downloadedBytes,
      totalBytes: totalBytes ?? downloadedBytes,
      percent: 100,
      savedPath: destPath,
    })
  })

/** Returns current background image model download snapshot. */
export const getImageGenDownloadStatus = (): Effect.Effect<LocalImageDownloadSnapshot> =>
  Effect.sync(() => downloadState)

/** Cancels active background image model download if running. */
export const cancelImageGenDownload = (): Effect.Effect<{ readonly cancelled: boolean }> =>
  Effect.sync(() => {
    if (!activeDownloadAbort) return { cancelled: false }
    activeDownloadAbort.abort()
    return { cancelled: true }
  })

async function saveGeneratedPng(base64: string, prefix: string): Promise<string> {
  const dir = defaultGeneratedImagesDir()
  await fs.mkdir(dir, { recursive: true })
  const outPath = path.join(dir, `${prefix}-${Date.now()}.png`)
  await fs.writeFile(outPath, Buffer.from(base64, "base64"))
  return outPath
}

async function runForgeTxt2Img(input: LocalImageGenerateInput, forgeUrl: string): Promise<LocalImageGenerateResult> {
  const body: { [key: string]: Schema.Json } = {
    prompt: input.prompt.trim(),
    negative_prompt: input.negativePrompt?.trim() || "",
    width: Math.max(256, Math.min(2048, Math.round(input.width ?? 1024))),
    height: Math.max(256, Math.min(2048, Math.round(input.height ?? 1024))),
    steps: Math.max(1, Math.min(80, Math.round(input.steps ?? 20))),
    cfg_scale: Math.max(1, Math.min(25, input.cfgScale ?? 7)),
    seed: typeof input.seed === "number" ? Math.round(input.seed) : -1,
  }

  if (input.model?.trim()) {
    body.override_settings = { sd_model_checkpoint: input.model.trim() }
  }

  const res = await fetch(`${forgeUrl}/sdapi/v1/txt2img`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

  if (res instanceof Error) return { ok: false, error: res.message }

  if (!res.ok) return { ok: false, error: `Forge WebUI /sdapi/v1/txt2img returned HTTP ${res.status}` }

  const decoded = decodeForgeTxt2Img(await res.text().catch(() => ""))
  const imageB64 = Option.isSome(decoded) ? decoded.value.images?.[0] : undefined

  if (!imageB64) return { ok: false, error: "Forge WebUI returned no image payload" }

  const cleanB64 = imageB64.replace(/^data:image\/[^;]+;base64,/, "")
  const savedPath = await saveGeneratedPng(cleanB64, "forge")

  return {
    ok: true,
    engine: "forge",
    dataUrl: `data:image/png;base64,${cleanB64}`,
    savedPath,
  }
}

async function runComfyTxt2Img(
  input: LocalImageGenerateInput,
  comfyUrl: string,
  checkpointName: string,
): Promise<LocalImageGenerateResult> {
  const seed = typeof input.seed === "number" && input.seed >= 0 ? Math.round(input.seed) : Math.floor(Math.random() * 1_000_000_000)
  const workflow = {
    prompt: {
      "3": {
        class_type: "KSampler",
        inputs: {
          cfg: Math.max(1, Math.min(25, input.cfgScale ?? 7)),
          denoise: 1,
          latent_image: ["5", 0],
          model: ["4", 0],
          negative: ["7", 0],
          positive: ["6", 0],
          sampler_name: "euler",
          scheduler: "normal",
          seed,
          steps: Math.max(1, Math.min(80, Math.round(input.steps ?? 20))),
        },
      },
      "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: checkpointName } },
      "5": {
        class_type: "EmptyLatentImage",
        inputs: {
          batch_size: 1,
          height: Math.max(256, Math.min(2048, Math.round(input.height ?? 1024))),
          width: Math.max(256, Math.min(2048, Math.round(input.width ?? 1024))),
        },
      },
      "6": { class_type: "CLIPTextEncode", inputs: { clip: ["4", 1], text: input.prompt.trim() } },
      "7": { class_type: "CLIPTextEncode", inputs: { clip: ["4", 1], text: input.negativePrompt?.trim() || "" } },
      "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["4", 2] } },
      "9": { class_type: "SaveImage", inputs: { filename_prefix: "larpcode", images: ["8", 0] } },
    },
  }

  const queueRes = await fetch(`${comfyUrl}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(workflow),
    signal: AbortSignal.timeout(15_000),
  }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

  if (queueRes instanceof Error) return { ok: false, error: queueRes.message }

  const queued = decodeComfyQueue(await queueRes.text().catch(() => ""))
  const promptId = Option.isSome(queued) ? queued.value.prompt_id : undefined

  if (!queueRes.ok || !promptId) {
    return { ok: false, error: Option.isSome(queued) && queued.value.error ? queued.value.error : `ComfyUI HTTP ${queueRes.status}` }
  }

  for (let i = 0; i < 90; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    const histRes = await fetch(`${comfyUrl}/history/${encodeURIComponent(promptId)}`, {
      signal: AbortSignal.timeout(5_000),
    }).catch(() => undefined)
    if (!histRes?.ok) continue
    const parsedHist = decodeComfyHistory(await histRes.text().catch(() => ""))
    if (Option.isNone(parsedHist)) continue
    const entry = parsedHist.value[promptId]
    const firstImage = entry?.outputs ? Object.values(entry.outputs).flatMap((o) => o.images ?? [])[0] : undefined
    if (!firstImage) continue

    const imgUrl = `${comfyUrl}/view?filename=${encodeURIComponent(firstImage.filename)}&subfolder=${encodeURIComponent(firstImage.subfolder ?? "")}&type=${encodeURIComponent(firstImage.type ?? "output")}`
    const imgRes = await fetch(imgUrl, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined)
    if (!imgRes?.ok) return { ok: false, error: "Failed to read rendered image from ComfyUI" }
    const b64 = Buffer.from(await imgRes.arrayBuffer()).toString("base64")
    const savedPath = await saveGeneratedPng(b64, "comfy")
    return {
      ok: true,
      engine: "comfyui",
      seed,
      dataUrl: `data:image/png;base64,${b64}`,
      savedPath,
    }
  }

  return { ok: false, error: "Timed out waiting for ComfyUI render" }
}

async function runOllamaImageGen(
  input: LocalImageGenerateInput,
  ollamaUrl: string,
  model: string,
): Promise<LocalImageGenerateResult> {
  const res = await fetch(`${ollamaUrl}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      prompt: input.prompt.trim(),
      width: Math.max(256, Math.min(2048, Math.round(input.width ?? 1024))),
      height: Math.max(256, Math.min(2048, Math.round(input.height ?? 1024))),
      steps: Math.max(1, Math.min(80, Math.round(input.steps ?? 20))),
      stream: false,
    }),
    signal: AbortSignal.timeout(180_000),
  }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

  if (res instanceof Error) return { ok: false, error: res.message }

  const decoded = decodeOllamaImageGen(await res.text().catch(() => ""))

  if (!res.ok || Option.isNone(decoded) || decoded.value.error) {
    return {
      ok: false,
      error: Option.isSome(decoded) && decoded.value.error ? decoded.value.error : `Ollama HTTP ${res.status}`,
    }
  }

  const imageB64 = decoded.value.image

  if (!imageB64) return { ok: false, error: "Selected Ollama model did not return image bytes" }

  const cleanB64 = imageB64.replace(/^data:image\/[^;]+;base64,/, "")
  const savedPath = await saveGeneratedPng(cleanB64, "ollama")

  return {
    ok: true,
    engine: "ollama",
    dataUrl: `data:image/png;base64,${cleanB64}`,
    savedPath,
  }
}

/** Generates an image locally via Forge / Automatic1111, ComfyUI, or native Ollama image models. */
export const generateLocalImage = (input: LocalImageGenerateInput): Effect.Effect<LocalImageGenerateResult> =>
  Effect.promise(async () => {
    const prompt = input.prompt.trim()

    if (!prompt) return { ok: false, error: "Enter a prompt to generate an image" }

    if (hasBlockedMinorContent(prompt, input.negativePrompt)) {
      return { ok: false, error: "Prompt blocked by safety policy" }
    }

    const forgeUrl = normalizeHttpRoot(input.forgeUrl, DEFAULT_FORGE_URL)
    const comfyUrl = normalizeHttpRoot(input.comfyUrl, DEFAULT_COMFYUI_URL)
    const ollamaUrl = normalizeHttpRoot(input.ollamaUrl, DEFAULT_OLLAMA_URL)

    const probe = await Effect.runPromise(probeImageGenRuntimes({ forgeUrl, comfyUrl, ollamaUrl }))
    const preferred = input.engine && input.engine !== "auto" ? input.engine : probe.activeEngine

    if (preferred === "forge") {
      if (!probe.forgeRunning) return { ok: false, error: `Forge WebUI is not responding at ${forgeUrl}` }
      const requested = input.model?.trim()
      const matchedForge = requested
        ? probe.forgeModels.find((item) => item === requested || item.toLowerCase().includes(requested.toLowerCase()))
        : undefined
      return runForgeTxt2Img({ ...input, model: matchedForge }, forgeUrl)
    }

    if (preferred === "comfyui") {
      if (!probe.comfyRunning) return { ok: false, error: `ComfyUI is not responding at ${comfyUrl}` }
      const requested = input.model?.trim()
      const checkpoint =
        (requested &&
          probe.comfyModels.find((item) => item === requested || path.basename(item).toLowerCase() === requested.toLowerCase())) ||
        probe.comfyModels[0]
      if (!checkpoint) return { ok: false, error: "No checkpoints found in ComfyUI models/checkpoints" }
      return runComfyTxt2Img(input, comfyUrl, checkpoint)
    }

    if (preferred === "ollama") {
      const requested = input.model?.trim()
      const model =
        (requested && probe.ollamaImageModels.find((item) => item === requested)) || probe.ollamaImageModels[0]
      if (!probe.ollamaRunning || !model) {
        return { ok: false, error: "No local Ollama image model installed (e.g. x/z-image-turbo)" }
      }
      return runOllamaImageGen(input, ollamaUrl, model)
    }

    return {
      ok: false,
      error: "No local image engine is running. Start Forge WebUI (port 7860), ComfyUI (port 8188), or pull x/z-image-turbo in Ollama.",
    }
  })
