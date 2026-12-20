import type {
  GeneratedAlbumEngine,
  GeneratedAlbumItem,
  GeneratedAlbumListResult,
  ImageModelKind,
  ImageModelSource,
  LocalImageDownloadedFile,
  LocalImageDownloadSnapshot,
  LocalImageGenerateInput,
  LocalImageGenerateResult,
  LocalImageGenStatusSnapshot,
  LocalImageModel,
  LocalImageRuntimeProbe,
} from "@opencode/app/desktop"
import { execFile, spawn } from "node:child_process"
import fsSync from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Option, Schema } from "effect"
import { normalizeHttpRoot } from "./config-file"

const DEFAULT_FORGE_URL = "http://127.0.0.1:7860"
const DEFAULT_COMFYUI_URL = "http://127.0.0.1:8188"
const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"
const SDCPP_LATEST_RELEASE_API = "https://api.github.com/repos/leejet/stable-diffusion.cpp/releases/latest"
const STARTER_CHECKPOINT_URL = "https://huggingface.co/Lykon/DreamShaper/resolve/main/DreamShaper_8_pruned.safetensors"
const STARTER_CHECKPOINT_NAME = "DreamShaper_8_pruned.safetensors"
const PROBE_TIMEOUT_MS = 2_500

const DEFAULT_NEGATIVE_PROMPT =
  "worst quality, low quality, normal quality, bad anatomy, deformed, blurry, ugly, extra limbs, extra fingers, missing fingers, distorted face, poorly drawn hands, watermark, text, logo, jpeg artifacts"

const BLOCKED_MINOR_TERMS_RE =
  /\b(minor|minors|underage|loli|lolicon|shota|shotacon|child|children|kid|kids|preteen|toddler|infant|baby|teen|teens|teenager|youngster|juvenile|pedophil\w*|csam|schoolgirl|middle\s*school|elementary\s*school)\b/i

const RU_BLOCKED_MINOR_TERMS_RE =
  /(?:^|[^а-яА-ЯёЁa-zA-Z])(несовершеннолет[а-яА-ЯёЁ]*|малолет[а-яА-ЯёЁ]*|школьниц[а-яА-ЯёЁ]*|школьник[а-яА-ЯёЁ]*|лоли(?:кон[а-яА-ЯёЁ]*)?|шота(?:кон[а-яА-ЯёЁ]*)?|ребен(?:ок|ка|ку|ком|ке)|ребён(?:ок|ка|ку|ком|ке)|подрост(?:ок|ка|ки|ков|кам|ку)|девоч(?:ка|ки|ку|кой|ке|ек)|мальчик(?:а|и|у|ом|ов)?|младен[а-яА-ЯёЁ]*|пубертат[а-яА-ЯёЁ]*|педофил[а-яА-ЯёЁ]*)(?=$|[^а-яА-ЯёЁa-zA-Z])/i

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

const GitHubReleaseAssetSchema = Schema.Struct({
  name: Schema.String,
  browser_download_url: Schema.String,
})

const GitHubReleaseSchema = Schema.Struct({
  assets: Schema.Array(GitHubReleaseAssetSchema),
})

const decodeCivitaiError = Schema.decodeUnknownOption(Schema.fromJsonString(CivitaiErrorSchema))
const decodeGitHubRelease = Schema.decodeUnknownOption(Schema.fromJsonString(GitHubReleaseSchema))
const decodeJsonArray = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Json)))
const decodeMyMemory = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      responseData: Schema.optionalKey(
        Schema.Struct({
          translatedText: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  ),
)

const decodeHfImageList = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(HfImageItemSchema)))
const decodeCivitaiResponse = Schema.decodeUnknownOption(Schema.fromJsonString(CivitaiResponseSchema))
const decodeForgeModels = Schema.decodeUnknownOption(Schema.fromJsonString(ForgeModelsSchema))
const ForgeProgressSchema = Schema.Struct({
  progress: Schema.optionalKey(Schema.Number),
  state: Schema.optionalKey(
    Schema.Struct({
      sampling_step: Schema.optionalKey(Schema.Number),
      sampling_steps: Schema.optionalKey(Schema.Number),
    }),
  ),
})

const decodeForgeTxt2Img = Schema.decodeUnknownOption(Schema.fromJsonString(ForgeTxt2ImgResponseSchema))
const decodeForgeProgress = Schema.decodeUnknownOption(Schema.fromJsonString(ForgeProgressSchema))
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

let generationState: LocalImageGenStatusSnapshot = {
  phase: "idle",
  percent: 0,
  updatedAt: 0,
}

let activeDownloadAbort: AbortController | undefined

function setDownloadState(next: Omit<LocalImageDownloadSnapshot, "updatedAt">): LocalImageDownloadSnapshot {
  downloadState = {
    ...next,
    updatedAt: Date.now(),
  }
  if (next.phase === "downloading" && generationState.phase !== "idle") {
    generationState = {
      ...generationState,
      phase: "downloading",
      percent: typeof next.percent === "number" ? next.percent : generationState.percent,
      updatedAt: Date.now(),
    }
  }
  return downloadState
}

function setGenerationState(next: Omit<LocalImageGenStatusSnapshot, "updatedAt">): LocalImageGenStatusSnapshot {
  generationState = {
    ...next,
    updatedAt: Date.now(),
  }
  return generationState
}

/** Returns live step/download percentage for active local image generation. */
export const getImageGenStatus = (): Effect.Effect<LocalImageGenStatusSnapshot> =>
  Effect.sync(() => generationState)

function defaultImageModelsDir(): string {
  return path.join(os.homedir(), ".larpcode", "image-models")
}

function defaultGeneratedImagesDir(): string {
  return path.join(os.homedir(), ".larpcode", "generated-images")
}

function defaultSdCppDir(variant: "vulkan" | "cpu" = "vulkan"): string {
  return path.join(os.homedir(), ".larpcode", "bin", variant === "cpu" ? "sdcpp-cpu" : "sdcpp")
}

function hasBlockedMinorContent(...parts: (string | undefined)[]): boolean {
  return parts.some((part) => Boolean(part && (BLOCKED_MINOR_TERMS_RE.test(part) || RU_BLOCKED_MINOR_TERMS_RE.test(part))))
}

const OFFLINE_RU_TERMS: readonly (readonly [RegExp, string])[] = [
  [/ваигн[а-яё]*/gi, "вагины"],
  [/лежащюю/gi, "лежащую"],
  [/крават/gi, "кроват"],
  [/девуш(?:ка|ки|ке|ку|кой|ек)/gi, "молодая женщина"],
  [/голая|голой|голую|обнаженн[а-яё]*/gi, "nude"],
  [/женщин[а-яё]*/gi, "woman"],
  [/мужчин[а-яё]*/gi, "man"],
  [/на\s+кровати/gi, "lying on a bed"],
  [/кроват[а-яё]*/gi, "bed"],
  [/лежащ[а-яё]*/gi, "lying down"],
  [/сидящ[а-яё]*/gi, "sitting"],
  [/стоящ[а-яё]*/gi, "standing"],
  [/кот(?:а|ом|е|у)?|кошк[а-яё]*/gi, "cat"],
  [/собак[а-яё]*/gi, "dog"],
  [/город[а-яё]*/gi, "city"],
  [/закат[а-яё]*/gi, "sunset"],
  [/неон[а-яё]*/gi, "neon"],
  [/лес[а-яё]*/gi, "forest"],
  [/мор(?:е|я|ю|ем)/gi, "sea"],
  [/реалистичн[а-яё]*/gi, "photorealistic"],
  [/аниме/gi, "anime"],
]

function normalizeRussianPrompt(text: string): string {
  return text
    .replace(/ваигн([аеуы])?/gi, "вагин$1")
    .replace(/лежащюю/gi, "лежащую")
    .replace(/крават(и|ь|ью|ей)?/gi, "кроват$1")
    .replace(/(?:^|[^а-яА-ЯёЁ])(сделай|сгенерируй|нарисуй|покажи|создай)\s+(?:мне\s+)?(?:(?:новое|другое|ещё|еще|красивое)\s+)?(?:фото(?:графию|графии)?|картинку|изображение)\s*/gi, " ")
    .replace(/(?:^|[^а-яА-ЯёЁ])девушк(?:а|и|е|у|ой)?(?=$|[^а-яА-ЯёЁ])/gi, " молодая женщина ")
    .replace(/(?:^|[^а-яА-ЯёЁ])девушек(?=$|[^а-яА-ЯёЁ])/gi, " молодых женщин ")
    .replace(/\s+/g, " ")
    .trim()
}

function offlineGlossaryFallback(text: string): string {
  let out = text
  for (const [pattern, replacement] of OFFLINE_RU_TERMS) {
    out = out.replace(pattern, ` ${replacement} `)
  }
  return out.replace(/[а-яА-ЯёЁ]+/g, " ").replace(/\s+/g, " ").trim()
}

async function translateNonLatinPrompt(text: string): Promise<string> {
  if (!/[\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF]/.test(text)) return text.trim()

  const normalized = normalizeRussianPrompt(text)
  if (!normalized) return text.trim()

  const googleUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(normalized)}`
  const gRes = await fetch(googleUrl, {
    headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined)

  if (gRes?.ok) {
    const parsed = decodeJsonArray(await gRes.text().catch(() => ""))
    if (Option.isSome(parsed) && Array.isArray(parsed.value[0])) {
      const joined = parsed.value[0]
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : ""))
        .join("")
        .trim()
      if (joined && !/[\u0400-\u04FF]/.test(joined)) return joined
    }
  }

  const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(normalized)}&langpair=ru|en`
  const mRes = await fetch(mmUrl, { signal: AbortSignal.timeout(5_000) }).catch(() => undefined)
  if (mRes?.ok) {
    const parsed = decodeMyMemory(await mRes.text().catch(() => ""))
    const translated = Option.isSome(parsed) ? parsed.value.responseData?.translatedText?.trim() : undefined
    if (translated && !/[\u0400-\u04FF]/.test(translated)) return translated
  }

  const glossary = offlineGlossaryFallback(normalized)
  return glossary || normalized
}

async function prepareDiffusionPrompts(input: {
  readonly prompt: string
  readonly negativePrompt?: string
  readonly applyDefaults: boolean
}): Promise<{ readonly blocked: boolean; readonly prompt: string; readonly negativePrompt: string }> {
  const loraTags = input.prompt.match(/<lora:[^>]+>/gi) ?? []
  const barePrompt = input.prompt.replace(/<lora:[^>]+>/gi, "").trim()

  if (hasBlockedMinorContent(barePrompt, input.negativePrompt)) {
    return { blocked: true, prompt: "", negativePrompt: "" }
  }

  const translatedBody = await translateNonLatinPrompt(barePrompt)
  const translatedNegative = input.negativePrompt?.trim()
    ? await translateNonLatinPrompt(input.negativePrompt.trim())
    : ""

  if (hasBlockedMinorContent(translatedBody, translatedNegative)) {
    return { blocked: true, prompt: "", negativePrompt: "" }
  }

  const needsQualitySuffix =
    input.applyDefaults &&
    translatedBody.length > 0 &&
    !/(masterpiece|best quality|photorealistic|raw photo|ultra detailed|sharp focus|8k uhd)/i.test(translatedBody)

  const bodyWithQuality = needsQualitySuffix ? `${translatedBody}, realistic photo, high detail, sharp focus` : translatedBody
  const fullPrompt = [bodyWithQuality, ...loraTags].filter((part) => part.length > 0).join(" ").trim()
  const fullNegative = translatedNegative || (input.applyDefaults ? DEFAULT_NEGATIVE_PROMPT : "")

  return { blocked: false, prompt: fullPrompt, negativePrompt: fullNegative }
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

function pickBestHfWeightFile(siblings: ReadonlyArray<{ readonly rfilename?: string; readonly size?: number | null }> | undefined) {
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

    const [forgeRes, comfyStatsRes, comfyInfoRes, ollamaRes, downloadedFiles, sdCliVulkan, sdCliCpu] = await Promise.all([
      fetch(`${forgeUrl}/sdapi/v1/sd-models`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(() => undefined),
      fetch(`${comfyUrl}/system_stats`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(() => undefined),
      fetch(`${comfyUrl}/object_info/CheckpointLoaderSimple`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(
        () => undefined,
      ),
      fetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(() => undefined),
      listDownloadedWeights(modelsDir),
      findSdCppBinary(defaultSdCppDir("vulkan")),
      findSdCppBinary(defaultSdCppDir("cpu")),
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

    const sdcppReady = Boolean(sdCliVulkan || sdCliCpu)
    const sdcppModels = downloadedFiles.filter((file) => file.kind !== "lora").map((file) => file.name)
    const forgeRunning = Boolean(forgeRes?.ok)
    const comfyRunning = Boolean(comfyStatsRes?.ok || comfyInfoRes?.ok)
    const ollamaRunning = Boolean(ollamaRes?.ok)
    const activeEngine = forgeRunning
      ? "forge"
      : comfyRunning
        ? "comfyui"
        : ollamaRunning && ollamaImageModels.length > 0
          ? "ollama"
          : sdcppReady || sdcppModels.length > 0
            ? "sdcpp"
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
      sdcppReady,
      sdcppModels,
      modelsDir,
      downloadedFiles,
    }
  })

async function downloadBinaryStreamToFile(input: {
  readonly url: string
  readonly destPath: string
  readonly label: string
  readonly token: string
}): Promise<LocalImageDownloadSnapshot> {
  const targetDir = path.dirname(input.destPath)
  await fs.mkdir(targetDir, { recursive: true })
  const partPath = `${input.destPath}.part`
  const safeFileName = path.basename(input.label)

  const taskId = `imgdl-${Date.now()}`
  activeDownloadAbort?.abort()
  const controller = new AbortController()
  activeDownloadAbort = controller
  setDownloadState({ taskId, phase: "downloading", fileName: safeFileName, percent: 0, downloadedBytes: 0 })

  const res = await fetchModelBinaryWithRedirects(input.url, input.token, controller.signal)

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
    await fs.rename(partPath, input.destPath)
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
    savedPath: input.destPath,
  })
}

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
    const destPath = path.join(baseDir, subFolder, safeFileName)

    return downloadBinaryStreamToFile({
      url: cleanUrl,
      destPath,
      label: safeFileName,
      token: input.civitaiToken?.trim() ?? "",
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

  const totalSteps = Number(body.steps) || 20
  setGenerationState({ phase: "generating", engine: "forge", percent: 2, totalSteps, prompt: input.prompt })

  const pollTimer = setInterval(() => {
    void fetch(`${forgeUrl}/sdapi/v1/progress?skip_current_image=true`, {
      signal: AbortSignal.timeout(1_200),
    })
      .then((r) => (r.ok ? r.text() : ""))
      .then((txt) => {
        if (!txt) return
        const decodedProgress = decodeForgeProgress(txt)
        if (Option.isNone(decodedProgress)) return
        const p = decodedProgress.value
        const rawPct = typeof p.progress === "number" ? Math.round(p.progress * 100) : undefined
        const sStep = p.state?.sampling_step
        const sSteps = p.state?.sampling_steps
        const stepPct = sSteps && sSteps > 0 && sStep !== undefined ? Math.round((sStep / sSteps) * 100) : undefined
        const pct = Math.max(generationState.percent, Math.min(99, rawPct ?? stepPct ?? generationState.percent))
        setGenerationState({
          phase: "generating",
          engine: "forge",
          percent: pct,
          step: sStep,
          totalSteps: sSteps ?? totalSteps,
          prompt: input.prompt,
        })
      })
      .catch(() => undefined)
  }, 380)

  const res = await fetch(`${forgeUrl}/sdapi/v1/txt2img`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  })
    .catch((error) => (error instanceof Error ? error : new Error(String(error))))
    .finally(() => clearInterval(pollTimer))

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

  const targetSteps = Math.max(1, Math.min(80, Math.round(input.steps ?? 20)))
  setGenerationState({ phase: "generating", engine: "comfyui", percent: 4, totalSteps: targetSteps, prompt: input.prompt })

  for (let i = 0; i < 90; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    const estimatedPct = Math.min(95, Math.max(5, Math.round(8 + (i / 18) * 85)))
    setGenerationState({ phase: "generating", engine: "comfyui", percent: estimatedPct, totalSteps: targetSteps, prompt: input.prompt })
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
  const totalSteps = Math.max(1, Math.min(80, Math.round(input.steps ?? 20)))
  let tick = 0
  setGenerationState({ phase: "generating", engine: "ollama", percent: 4, totalSteps, prompt: input.prompt })
  const timer = setInterval(() => {
    tick += 1
    const pct = Math.min(95, Math.max(4, Math.round(95 * (1 - Math.exp(-tick / 14)))))
    setGenerationState({ phase: "generating", engine: "ollama", percent: pct, totalSteps, prompt: input.prompt })
  }, 450)

  const res = await fetch(`${ollamaUrl}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      prompt: input.prompt.trim(),
      width: Math.max(256, Math.min(2048, Math.round(input.width ?? 1024))),
      height: Math.max(256, Math.min(2048, Math.round(input.height ?? 1024))),
      steps: totalSteps,
      stream: false,
    }),
    signal: AbortSignal.timeout(180_000),
  })
    .catch((error) => (error instanceof Error ? error : new Error(String(error))))
    .finally(() => clearInterval(timer))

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

async function findSdCppBinary(rootDir: string): Promise<string | undefined> {
  const exeNames = process.platform === "win32" ? new Set(["sd-cli.exe", "sd.exe"]) : new Set(["sd-cli", "sd"])
  const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => [])

  for (const entry of entries) {
    const full = path.join(rootDir, entry.name)
    if (entry.isFile() && exeNames.has(entry.name.toLowerCase())) return full
    if (entry.isDirectory()) {
      const nested = await findSdCppBinary(full)
      if (nested) return nested
    }
  }

  return undefined
}

export function runChildCommand(
  cmd: string,
  args: string[],
  options: { readonly cwd?: string; readonly timeoutMs: number },
): Promise<{ readonly ok: boolean; readonly stderr: string; readonly stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd: options.cwd,
        timeout: options.timeoutMs,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: String(stdout || ""),
          stderr: String(stderr || (err instanceof Error ? err.message : "")),
        })
      },
    )
  })
}

export async function extractZipArchive(
  zipPath: string,
  destDir: string,
): Promise<{ readonly ok: boolean; readonly error?: string }> {
  await fs.mkdir(destDir, { recursive: true })

  if (process.platform === "win32") {
    const escapedZip = zipPath.replace(/'/g, "''")
    const escapedDest = destDir.replace(/'/g, "''")
    const res = await runChildCommand(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`,
      ],
      { timeoutMs: 120_000 },
    )
    if (!res.ok) return { ok: false, error: res.stderr || "Expand-Archive failed" }
    return { ok: true }
  }

  const res = await runChildCommand("unzip", ["-o", zipPath, "-d", destDir], { timeoutMs: 120_000 })
  if (!res.ok) return { ok: false, error: res.stderr || "unzip failed" }
  return { ok: true }
}

async function selectSdCppAssetUrl(variant: "vulkan" | "cpu"): Promise<string | undefined> {
  const res = await fetch(SDCPP_LATEST_RELEASE_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "LarpCode-Desktop" },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined)
  if (!res?.ok) return undefined

  const parsed = decodeGitHubRelease(await res.text().catch(() => ""))
  if (Option.isNone(parsed)) return undefined

  const assets = parsed.value.assets
  if (process.platform === "win32") {
    const want = variant === "cpu" ? /bin-win-cpu-x64\.zip$/i : /bin-win-vulkan-x64\.zip$/i
    return (
      assets.find((item) => want.test(item.name))?.browser_download_url ??
      assets.find((item) => /bin-win-cpu-x64\.zip$/i.test(item.name))?.browser_download_url
    )
  }

  if (process.platform === "darwin") {
    return assets.find((item) => /bin-darwin-macos.*arm64\.zip$/i.test(item.name))?.browser_download_url
  }

  return assets.find((item) => /bin-linux.*x64.*\.zip$/i.test(item.name))?.browser_download_url
}

async function ensureSdCppBinary(variant: "vulkan" | "cpu"): Promise<{ readonly binPath?: string; readonly error?: string }> {
  const targetDir = defaultSdCppDir(variant)
  const existing = await findSdCppBinary(targetDir)
  if (existing) return { binPath: existing }

  const assetUrl = await selectSdCppAssetUrl(variant)
  if (!assetUrl) return { error: `Failed to resolve stable-diffusion.cpp (${variant}) release URL` }

  const zipPath = path.join(os.tmpdir(), `larpcode-sdcpp-${variant}-${Date.now()}.zip`)
  try {
    const dl = await downloadBinaryStreamToFile({
      url: assetUrl,
      destPath: zipPath,
      label: `sd-cli (${variant})`,
      token: "",
    })
    if (dl.phase !== "completed") return { error: dl.error || "Failed to download sd.cpp runtime" }

    const extracted = await extractZipArchive(zipPath, targetDir)
    if (!extracted.ok) return { error: extracted.error }

    const binPath = await findSdCppBinary(targetDir)
    if (!binPath) return { error: "sd-cli binary missing after extraction" }
    if (process.platform !== "win32") {
      await fs.chmod(binPath, 0o755).catch(() => undefined)
    }
    return { binPath }
  } finally {
    await fs.rm(zipPath, { force: true }).catch(() => undefined)
  }
}

async function findOrProvisionCheckpoint(
  modelsDir: string,
  requestedModel?: string,
): Promise<{ readonly checkpointPath?: string; readonly error?: string }> {
  const files = await listDownloadedWeights(modelsDir)
  const checkpoints = files.filter((file) => file.kind !== "lora")
  const cleanReq = requestedModel?.trim()

  if (cleanReq) {
    if (path.isAbsolute(cleanReq) && fsSync.existsSync(cleanReq)) {
      return { checkpointPath: cleanReq }
    }
    const matched = checkpoints.find(
      (file) => file.name === cleanReq || file.name.toLowerCase().includes(cleanReq.toLowerCase()),
    )
    if (matched) return { checkpointPath: matched.path }
  }

  if (checkpoints.length > 0) return { checkpointPath: checkpoints[0].path }

  const starterPath = path.join(modelsDir, "checkpoints", STARTER_CHECKPOINT_NAME)
  const dl = await downloadBinaryStreamToFile({
    url: STARTER_CHECKPOINT_URL,
    destPath: starterPath,
    label: STARTER_CHECKPOINT_NAME,
    token: "",
  })
  if (dl.phase !== "completed") {
    return { error: dl.error || `Failed to download starter model ${STARTER_CHECKPOINT_NAME}` }
  }
  return { checkpointPath: starterPath }
}

function isSd15CheckpointFile(filePath: string): boolean {
  const name = path.basename(filePath).toLowerCase()
  if (/(sdxl|xl|pony|illustrious|flux|sd3)/.test(name)) return false
  return /(dreamshaper_[0-9]|sd15|sd1\.5|chillout|urpm|v1-5|hassaku\(sd1\.5\)|realistic_?vision)/.test(name)
}

function isFlowDistilledCheckpointFile(filePath: string): boolean {
  return /(flux|z-image|sd3|qwen|wan|lcm)/i.test(path.basename(filePath))
}

async function executeSdCppOnce(input: {
  readonly binPath: string
  readonly checkpointPath: string
  readonly lorasDir: string
  readonly prompt: string
  readonly negativePrompt?: string
  readonly width: number
  readonly height: number
  readonly steps: number
  readonly cfgScale: number
  readonly seed: number
  readonly outPath: string
}): Promise<{ readonly ok: boolean; readonly stderr: string }> {
  const promptFile = path.join(os.tmpdir(), `larpcode-prompt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.txt`)
  const negFile = path.join(os.tmpdir(), `larpcode-neg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.txt`)

  await fs.writeFile(promptFile, input.prompt, "utf8")
  const hasNeg = Boolean(input.negativePrompt?.trim())
  if (hasNeg) await fs.writeFile(negFile, input.negativePrompt?.trim() ?? "", "utf8")

  const args = [
    "-m",
    input.checkpointPath,
    "--prompt-file",
    promptFile,
    "-W",
    String(input.width),
    "-H",
    String(input.height),
    "--steps",
    String(input.steps),
    "--cfg-scale",
    String(input.cfgScale),
    "-s",
    String(input.seed),
    "--vae-tiling",
    "-o",
    input.outPath,
  ]

  if (!isFlowDistilledCheckpointFile(input.checkpointPath)) {
    args.push("--sampling-method", "dpm++2m", "--scheduler", "karras")
  }
  if (hasNeg) args.push("--negative-prompt-file", negFile)
  if (fsSync.existsSync(input.lorasDir)) args.push("--lora-model-dir", input.lorasDir)

  try {
    const run = await new Promise<{ readonly ok: boolean; readonly stderr: string }>((resolve) => {
      let settled = false
      let stderr = ""
      let lastPercent = 3
      const child = spawn(input.binPath, args, {
        cwd: path.dirname(input.binPath),
        windowsHide: true,
      })

      setGenerationState({
        phase: "generating",
        engine: "sdcpp",
        percent: lastPercent,
        step: 0,
        totalSteps: input.steps,
        prompt: input.prompt,
      })

      const parseProgressChunk = (text: string) => {
        const clean = text.replace(/\u001b\[[0-9;]*m/g, "")
        for (const match of clean.matchAll(/(\d{1,3})\s*\/\s*(\d{1,3})/g)) {
          const step = Number(match[1])
          const total = Number(match[2])
          if (total >= 2 && total <= 100 && step >= 0 && step <= total) {
            const pct = Math.min(99, Math.max(lastPercent, Math.round((step / total) * 100)))
            lastPercent = pct
            setGenerationState({
              phase: "generating",
              engine: "sdcpp",
              percent: pct,
              step,
              totalSteps: total,
              prompt: input.prompt,
            })
          }
        }
        const pctMatch = clean.match(/(\d{1,3})\s*%/)
        if (pctMatch) {
          const pctVal = Math.min(99, Math.max(lastPercent, Number(pctMatch[1])))
          if (Number.isFinite(pctVal) && pctVal > lastPercent) {
            lastPercent = pctVal
            setGenerationState({
              phase: "generating",
              engine: "sdcpp",
              percent: lastPercent,
              totalSteps: input.steps,
              prompt: input.prompt,
            })
          }
        }
      }

      const timeout = setTimeout(() => {
        if (settled) return
        settled = true
        child.kill()
        resolve({ ok: false, stderr: stderr || "sd-cli timed out" })
      }, 360_000)

      child.stdout?.on("data", (buf: Buffer) => parseProgressChunk(buf.toString("utf8")))
      child.stderr?.on("data", (buf: Buffer) => {
        const chunk = buf.toString("utf8")
        stderr = (stderr + chunk).slice(-8192)
        parseProgressChunk(chunk)
      })
      child.on("error", (err) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        resolve({ ok: false, stderr: err.message })
      })
      child.on("close", (code) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        resolve({ ok: code === 0 && fsSync.existsSync(input.outPath), stderr })
      })
    })
    return run
  } finally {
    await fs.rm(promptFile, { force: true }).catch(() => undefined)
    if (hasNeg) await fs.rm(negFile, { force: true }).catch(() => undefined)
  }
}

async function runSdCppTxt2Img(input: LocalImageGenerateInput, modelsDir: string): Promise<LocalImageGenerateResult> {
  const seed =
    typeof input.seed === "number" && input.seed >= 0 ? Math.round(input.seed) : Math.floor(Math.random() * 1_000_000_000)

  const ckpt = await findOrProvisionCheckpoint(modelsDir, input.model)
  if (!ckpt.checkpointPath) {
    return { ok: false, error: ckpt.error || "No checkpoint available for built-in image engine" }
  }

  const rawWidth = Math.max(256, Math.min(2048, Math.round(input.width ?? 1024)))
  const rawHeight = Math.max(256, Math.min(2048, Math.round(input.height ?? 1024)))
  const isSd15Default = rawWidth === 1024 && rawHeight === 1024 && isSd15CheckpointFile(ckpt.checkpointPath)
  const width = isSd15Default ? 512 : rawWidth
  const height = isSd15Default ? 512 : rawHeight
  const steps = Math.max(1, Math.min(80, Math.round(input.steps ?? 20)))
  const cfgScale = Math.max(1, Math.min(25, input.cfgScale ?? 7))

  const outDir = defaultGeneratedImagesDir()
  await fs.mkdir(outDir, { recursive: true })
  const outPath = path.join(outDir, `sdcpp-${Date.now()}.png`)
  const lorasDir = path.join(modelsDir, "loras")

  const primary = await ensureSdCppBinary("vulkan")
  if (!primary.binPath) {
    return { ok: false, error: primary.error || "Failed to initialize built-in image engine" }
  }

  let run = await executeSdCppOnce({
    binPath: primary.binPath,
    checkpointPath: ckpt.checkpointPath,
    lorasDir,
    prompt: input.prompt.trim(),
    negativePrompt: input.negativePrompt,
    width,
    height,
    steps,
    cfgScale,
    seed,
    outPath,
  })

  if (!run.ok && process.platform === "win32") {
    const cpu = await ensureSdCppBinary("cpu")
    if (cpu.binPath) {
      run = await executeSdCppOnce({
        binPath: cpu.binPath,
        checkpointPath: ckpt.checkpointPath,
        lorasDir,
        prompt: input.prompt.trim(),
        negativePrompt: input.negativePrompt,
        width,
        height,
        steps,
        cfgScale,
        seed,
        outPath,
      })
    }
  }

  if (!run.ok) {
    return {
      ok: false,
      error: run.stderr.trim().split(/\r?\n/).slice(-3).join(" ") || "Built-in sd.cpp failed to generate image",
    }
  }

  const pngBytes = await fs.readFile(outPath)
  return {
    ok: true,
    engine: "sdcpp",
    seed,
    prompt: input.prompt.trim(),
    dataUrl: `data:image/png;base64,${pngBytes.toString("base64")}`,
    savedPath: outPath,
  }
}

/** Generates an image locally via Forge, ComfyUI, Ollama Image, or built-in auto-installed sd.cpp engine. */
export const generateLocalImage = (input: LocalImageGenerateInput): Effect.Effect<LocalImageGenerateResult> =>
  Effect.promise(async () => {
    const rawPrompt = input.prompt.trim()

    if (!rawPrompt) return { ok: false, error: "Enter a prompt to generate an image" }

    setGenerationState({ phase: "preparing", percent: 1, prompt: rawPrompt })

    const forgeUrl = normalizeHttpRoot(input.forgeUrl, DEFAULT_FORGE_URL)
    const comfyUrl = normalizeHttpRoot(input.comfyUrl, DEFAULT_COMFYUI_URL)
    const ollamaUrl = normalizeHttpRoot(input.ollamaUrl, DEFAULT_OLLAMA_URL)
    const modelsDir = input.modelsDir?.trim() || defaultImageModelsDir()

    const probe = await Effect.runPromise(probeImageGenRuntimes({ forgeUrl, comfyUrl, ollamaUrl, modelsDir }))
    const preferred = input.engine && input.engine !== "auto" ? input.engine : probe.activeEngine

    const isDiffusion = preferred !== "ollama"
    const prepared = await prepareDiffusionPrompts({
      prompt: rawPrompt,
      negativePrompt: input.negativePrompt,
      applyDefaults: isDiffusion,
    })

    if (prepared.blocked) {
      setGenerationState({ phase: "error", percent: 0, error: "Prompt blocked by safety policy" })
      return { ok: false, error: "Prompt blocked by safety policy" }
    }

    const effectiveInput: LocalImageGenerateInput = {
      ...input,
      prompt: prepared.prompt,
      negativePrompt: prepared.negativePrompt || undefined,
    }

    let result: LocalImageGenerateResult
    if (preferred === "forge") {
      if (!probe.forgeRunning) {
        result = { ok: false, error: `Forge WebUI is not responding at ${forgeUrl}` }
      } else {
        const requested = input.model?.trim()
        const matchedForge = requested
          ? probe.forgeModels.find((item) => item === requested || item.toLowerCase().includes(requested.toLowerCase()))
          : undefined
        const out = await runForgeTxt2Img({ ...effectiveInput, model: matchedForge }, forgeUrl)
        result = out.ok ? { ...out, prompt: prepared.prompt } : out
      }
    } else if (preferred === "comfyui") {
      if (!probe.comfyRunning) {
        result = { ok: false, error: `ComfyUI is not responding at ${comfyUrl}` }
      } else {
        const requested = input.model?.trim()
        const checkpoint =
          (requested &&
            probe.comfyModels.find((item) => item === requested || path.basename(item).toLowerCase() === requested.toLowerCase())) ||
          probe.comfyModels[0]
        if (!checkpoint) {
          result = { ok: false, error: "No checkpoints found in ComfyUI models/checkpoints" }
        } else {
          const out = await runComfyTxt2Img(effectiveInput, comfyUrl, checkpoint)
          result = out.ok ? { ...out, prompt: prepared.prompt } : out
        }
      }
    } else if (preferred === "ollama") {
      const requested = input.model?.trim()
      const model =
        (requested && probe.ollamaImageModels.find((item) => item === requested)) || probe.ollamaImageModels[0]
      if (!probe.ollamaRunning || !model) {
        result = { ok: false, error: "No local Ollama image model installed (e.g. x/z-image-turbo)" }
      } else {
        const out = await runOllamaImageGen(effectiveInput, ollamaUrl, model)
        result = out.ok ? { ...out, prompt: prepared.prompt } : out
      }
    } else {
      result = await runSdCppTxt2Img(effectiveInput, modelsDir)
    }

    if (result.ok) {
      if (result.savedPath) {
        const renderedEngine: GeneratedAlbumEngine = result.engine ?? "sdcpp"
        await writeGeneratedImageMetadata(result.savedPath, {
          prompt: rawPrompt,
          engine: renderedEngine,
          model: input.model?.trim() || undefined,
          seed: result.seed,
          width: input.width ? Math.round(input.width) : undefined,
          height: input.height ? Math.round(input.height) : undefined,
          nsfw: isAdultImageContent(rawPrompt, prepared.prompt, input.model),
          createdAt: Date.now(),
        }).catch(() => undefined)
      }
      setGenerationState({ phase: "done", engine: result.engine, percent: 100, prompt: prepared.prompt })
    } else {
      setGenerationState({ phase: "error", percent: 0, error: result.error })
    }
    return result
  })

const ADULT_IMAGE_PROMPT_RE =
  /\b(nsfw|18\+|r18|uncensored|nude|naked|explicit|erotic|porn|porno|hentai|ecchi|topless|lingerie|boobs|breasts|nipples|pussy|vagina|penis|dick|cock|cum|cumshot|anal|blowjob|sex|xxx|bdsm|fetish)\b/i

const RU_ADULT_IMAGE_PROMPT_RE =
  /(?:^|[^а-яА-ЯёЁ])(18\+|голая|голой|голую|голые|обнаж[её]н[а-яА-ЯёЁ]*|вагин[а-яА-ЯёЁ]*|сиськ[а-яА-ЯёЁ]*|груд[а-яА-ЯёЁ]*|соск[а-яА-ЯёЁ]*|порно[а-яА-ЯёЁ]*|хента[а-яА-ЯёЁ]*|эротик[а-яА-ЯёЁ]*|секс[а-яА-ЯёЁ]*|интим[а-яА-ЯёЁ]*|минет[а-яА-ЯёЁ]*|член[а-яА-ЯёЁ]*|киск[а-яА-ЯёЁ]*)(?=$|[^а-яА-ЯёЁ])/i

const ADULT_MODEL_HINTS_RE = /(urpm|uberrealisticporn|hassaku|expressiveh|perfect[_-]?world|hentai|nsfw|pony[_-]?v\d)/i

const GeneratedImageMetaSchema = Schema.Struct({
  prompt: Schema.optionalKey(Schema.String),
  engine: Schema.optionalKey(Schema.Literals(["sdcpp", "forge", "comfyui", "ollama", "unknown"])),
  model: Schema.optionalKey(Schema.String),
  seed: Schema.optionalKey(Schema.Number),
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.Number),
  nsfw: Schema.optionalKey(Schema.Boolean),
  createdAt: Schema.optionalKey(Schema.Number),
})

const decodeGeneratedImageMeta = Schema.decodeUnknownOption(Schema.fromJsonString(GeneratedImageMetaSchema))

/** Infers whether a generated image belongs under the 18+ NSFW blur guard. */
export function isAdultImageContent(...parts: (string | undefined)[]): boolean {
  return parts.some((part) => {
    if (!part) return false
    return ADULT_IMAGE_PROMPT_RE.test(part) || RU_ADULT_IMAGE_PROMPT_RE.test(part) || ADULT_MODEL_HINTS_RE.test(part)
  })
}

async function writeGeneratedImageMetadata(
  imagePath: string,
  meta: {
    readonly prompt?: string
    readonly engine: GeneratedAlbumEngine
    readonly model?: string
    readonly seed?: number
    readonly width?: number
    readonly height?: number
    readonly nsfw: boolean
    readonly createdAt: number
  },
): Promise<void> {
  const payload = {
    ...(meta.prompt ? { prompt: meta.prompt } : {}),
    engine: meta.engine,
    ...(meta.model ? { model: meta.model } : {}),
    ...(typeof meta.seed === "number" ? { seed: meta.seed } : {}),
    ...(typeof meta.width === "number" ? { width: meta.width } : {}),
    ...(typeof meta.height === "number" ? { height: meta.height } : {}),
    nsfw: meta.nsfw,
    createdAt: meta.createdAt,
  }
  await fs.writeFile(`${imagePath}.json`, JSON.stringify(payload, null, 2), "utf8")
}

function inferEngineFromFileName(fileName: string): GeneratedAlbumEngine {
  const lower = fileName.toLowerCase()
  if (lower.startsWith("sdcpp-")) return "sdcpp"
  if (lower.startsWith("forge-")) return "forge"
  if (lower.startsWith("comfy-")) return "comfyui"
  if (lower.startsWith("ollama-")) return "ollama"
  return "unknown"
}

function extractPngDetails(buffer: Buffer): { readonly width?: number; readonly height?: number; readonly textPrompt?: string } {
  if (buffer.length < 24 || buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) {
    return {}
  }

  let width: number | undefined
  let height: number | undefined
  let textPrompt: string | undefined
  let offset = 8

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString("ascii", offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd > buffer.length) break

    if (type === "IHDR" && length >= 8) {
      width = buffer.readUInt32BE(dataStart)
      height = buffer.readUInt32BE(dataStart + 4)
    }
    if (type === "tEXt" && !textPrompt && length > 2) {
      const zeroIdx = buffer.indexOf(0, dataStart)
      if (zeroIdx > dataStart && zeroIdx < dataEnd) {
        const key = buffer.toString("latin1", dataStart, zeroIdx).toLowerCase()
        if (key === "parameters" || key === "prompt" || key === "description") {
          const val = buffer.toString("utf8", zeroIdx + 1, dataEnd).split("\nNegative prompt:")[0]?.trim()
          if (val) textPrompt = val.slice(0, 400)
        }
      }
    }

    if (type === "IEND") break
    offset = dataEnd + 4
  }

  return { width, height, textPrompt }
}

function resolveSafeGeneratedImagePath(filePath: string): string | undefined {
  const dir = path.resolve(defaultGeneratedImagesDir())
  const resolved = path.resolve(filePath)
  const rel = path.relative(dir, resolved)
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return undefined
  return resolved
}

/** Lists locally generated AI album photos ordered newest-first, with sidecar metadata and 18+ blur classification. */
export const listGeneratedImages = (input?: { readonly limit?: number }): Effect.Effect<GeneratedAlbumListResult> =>
  Effect.promise(async () => {
    const dir = path.resolve(defaultGeneratedImagesDir())
    const limit = Math.max(1, Math.min(48, Math.round(input?.limit ?? 24)))
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    const candidates: Array<{ readonly fileName: string; readonly fullPath: string; readonly mtimeMs: number }> = []

    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (!/\.(png|jpg|jpeg|webp)$/i.test(entry.name)) continue
      const fullPath = path.join(dir, entry.name)
      const stat = await fs.stat(fullPath).catch(() => undefined)
      if (!stat) continue
      candidates.push({ fileName: entry.name, fullPath, mtimeMs: stat.mtimeMs })
    }

    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
    const slice = candidates.slice(0, limit)
    const items: GeneratedAlbumItem[] = []

    for (const candidate of slice) {
      const bytes = await fs.readFile(candidate.fullPath).catch(() => undefined)
      if (!bytes) continue

      const sidecarRaw = await fs.readFile(`${candidate.fullPath}.json`, "utf8").catch(() => "")
      const metaOpt = sidecarRaw ? decodeGeneratedImageMeta(sidecarRaw) : Option.none()
      const meta = Option.isSome(metaOpt) ? metaOpt.value : undefined

      const ext = path.extname(candidate.fileName).toLowerCase()
      const mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png"
      const pngInfo = mime === "image/png" ? extractPngDetails(bytes) : {}

      const prompt = meta?.prompt?.trim() || pngInfo.textPrompt || undefined
      const engine = meta?.engine ?? inferEngineFromFileName(candidate.fileName)
      const model = meta?.model?.trim() || undefined
      const nsfw =
        typeof meta?.nsfw === "boolean"
          ? meta.nsfw
          : isAdultImageContent(prompt, model, candidate.fileName)

      items.push({
        id: candidate.fileName,
        fileName: candidate.fileName,
        filePath: candidate.fullPath,
        dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
        ...(prompt ? { prompt } : {}),
        engine,
        ...(model ? { model } : {}),
        ...(typeof meta?.seed === "number" ? { seed: meta.seed } : {}),
        ...(pngInfo.width ?? meta?.width ? { width: pngInfo.width ?? meta?.width } : {}),
        ...(pngInfo.height ?? meta?.height ? { height: pngInfo.height ?? meta?.height } : {}),
        nsfw,
        createdAt: meta?.createdAt ?? Math.round(candidate.mtimeMs),
      })
    }

    return { items, dir }
  })

/** Sets or clears explicit 18+ blur metadata for a generated album image. */
export const setGeneratedImageNsfw = (input: {
  readonly filePath: string
  readonly nsfw: boolean
}): Effect.Effect<{ readonly ok: boolean }> =>
  Effect.promise(async () => {
    const safePath = resolveSafeGeneratedImagePath(input.filePath)
    if (!safePath) return { ok: false }

    const sidecarRaw = await fs.readFile(`${safePath}.json`, "utf8").catch(() => "")
    const existingOpt = sidecarRaw ? decodeGeneratedImageMeta(sidecarRaw) : Option.none()
    const existing = Option.isSome(existingOpt) ? existingOpt.value : undefined
    const stat = await fs.stat(safePath).catch(() => undefined)
    if (!stat) return { ok: false }

    await writeGeneratedImageMetadata(safePath, {
      prompt: existing?.prompt,
      engine: existing?.engine ?? inferEngineFromFileName(path.basename(safePath)),
      model: existing?.model,
      seed: existing?.seed,
      width: existing?.width,
      height: existing?.height,
      nsfw: Boolean(input.nsfw),
      createdAt: existing?.createdAt ?? Math.round(stat.mtimeMs),
    })

    return { ok: true }
  })

/** Deletes a generated album image and its metadata sidecar from the generated images folder. */
export const deleteGeneratedImage = (input: {
  readonly filePath: string
}): Effect.Effect<{ readonly ok: boolean; readonly error?: string }> =>
  Effect.promise(async () => {
    const safePath = resolveSafeGeneratedImagePath(input.filePath)
    if (!safePath) return { ok: false, error: "Invalid image path" }

    await fs.rm(safePath, { force: true })
    await fs.rm(`${safePath}.json`, { force: true }).catch(() => undefined)
    return { ok: true }
  })
