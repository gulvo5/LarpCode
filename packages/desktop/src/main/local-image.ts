import {
  matchesImageBaseFilter,
  rankImageCatalogModels,
  scoreImageModel,
} from "@opencode/app/image-catalog"
import type {
  GeneratedAlbumEngine,
  GeneratedAlbumItem,
  GeneratedAlbumListResult,
  ImageBaseModelFilter,
  ImageCatalogSort,
  ImageModelKind,
  ImageModelSource,
  ImageWeightArch,
  LocalImageDownloadedFile,
  LocalImageDownloadSnapshot,
  LocalImageGenerateInput,
  LocalImageGenerateResult,
  LocalImageGenStatusSnapshot,
  LocalImageLoraRecommendResult,
  LocalImageModel,
  LocalImageRuntimeProbe,
} from "@opencode/app/desktop"
import { createHash } from "node:crypto"
import { execFile, spawn } from "node:child_process"
import { once } from "node:events"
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
  primary: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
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

const CivitaiVersionByHashSchema = Schema.Struct({
  baseModel: Schema.optionalKey(Schema.NullOr(Schema.String)),
  model: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        name: Schema.optionalKey(Schema.NullOr(Schema.String)),
        nsfw: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
        minor: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
      }),
    ),
  ),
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
const decodeCivitaiVersionByHash = Schema.decodeUnknownOption(Schema.fromJsonString(CivitaiVersionByHashSchema))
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
let activeGenerationAbort: AbortController | undefined

function setDownloadState(next: Omit<LocalImageDownloadSnapshot, "updatedAt">): LocalImageDownloadSnapshot {
  downloadState = {
    ...next,
    updatedAt: Date.now(),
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

function createLinkedSignal(timeoutMs: number, outerSignal?: AbortSignal): {
  readonly signal: AbortSignal
  readonly dispose: () => void
} {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs)
  const onAbort = () => controller.abort(outerSignal?.reason ?? new DOMException("Aborted", "AbortError"))
  if (outerSignal?.aborted) {
    onAbort()
  }
  if (outerSignal && !outerSignal.aborted) {
    outerSignal.addEventListener("abort", onAbort, { once: true })
  }
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer)
      outerSignal?.removeEventListener("abort", onAbort)
    },
  }
}

export async function writeStreamChunk(stream: fsSync.WriteStream, chunk: Uint8Array): Promise<void> {
  if (!stream.write(Buffer.from(chunk))) {
    await once(stream, "drain")
  }
}

export function closeStreamAndRemove(stream: fsSync.WriteStream, partPath: string): Promise<void> {
  return new Promise((resolve) => {
    const cleanup = () => {
      void fs.rm(partPath, { force: true }).catch(() => undefined).finally(resolve)
    }
    if (stream.closed) {
      cleanup()
      return
    }
    stream.once("close", cleanup)
    stream.destroy()
  })
}

/** Cancels active local image generation if running. */
export const cancelImageGeneration = (): Effect.Effect<{ readonly cancelled: boolean }> =>
  Effect.sync(() => {
    if (!activeGenerationAbort) return { cancelled: false }
    activeGenerationAbort.abort()
    return { cancelled: true }
  })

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
  readonly modelName?: string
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

  const isAnimeModel = Boolean(
    input.modelName && /(wai|illustrious|hassaku|pony|counterfeit|meina|revanimated|anime|hentai)/i.test(input.modelName),
  )
  const qualitySuffix = isAnimeModel ? "masterpiece, best quality, high detail" : "photorealistic, high detail, sharp focus"
  const bodyWithQuality = needsQualitySuffix ? `${translatedBody}, ${qualitySuffix}` : translatedBody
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

function mapBaseFilterToHfQuery(filter?: ImageBaseModelFilter): string | undefined {
  if (filter === "sdxl") return "sdxl"
  if (filter === "illustrious") return "illustrious"
  if (filter === "pony") return "pony"
  if (filter === "sd15") return "stable-diffusion-v1-5"
  if (filter === "dit") return "flux"
  return undefined
}

function mapBaseFilterToCivitaiBaseModels(filter?: ImageBaseModelFilter): readonly string[] | undefined {
  if (filter === "sdxl") return ["SDXL 1.0", "SDXL 0.9", "SDXL Turbo", "SDXL Lightning", "SDXL Hyper"]
  if (filter === "illustrious") return ["Illustrious", "NoobAI"]
  if (filter === "pony") return ["Pony"]
  if (filter === "sd15") return ["SD 1.5", "SD 1.5 LCM", "SD 1.5 Hyper"]
  if (filter === "dit") return ["Flux.1 D", "Flux.1 S", "Flux.1 Krea", "SD 3.5 Large", "SD 3.5 Medium", "AuraFlow"]
  return undefined
}

async function fetchHfImagePage(input: {
  readonly search?: string
  readonly sort: "downloads" | "likes"
  readonly limit: number
}) {
  const searchPart = input.search ? `&search=${encodeURIComponent(input.search)}` : ""
  const url = `https://huggingface.co/api/models?pipeline_tag=text-to-image${searchPart}&sort=${input.sort}&direction=-1&limit=${input.limit}&expand[]=downloads&expand[]=likes&expand[]=tags&expand[]=siblings`

  const res = await fetch(url, {
    headers: { "User-Agent": "LarpCode-Desktop" },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => undefined)

  if (!res?.ok) return []

  const text = await res.text().catch(() => "")
  const decoded = decodeHfImageList(text)

  if (Option.isNone(decoded)) return []

  return decoded.value
}

async function fetchHfImageModels(input: {
  readonly search?: string
  readonly kind?: "all" | ImageModelKind
  readonly baseFilter?: ImageBaseModelFilter
  readonly sort?: ImageCatalogSort
  readonly limit: number
}): Promise<LocalImageModel[]> {
  const query = input.search?.trim() ?? ""
  const kindToken = input.kind === "lora" ? "lora" : undefined
  const baseToken = !query ? mapBaseFilterToHfQuery(input.baseFilter) : undefined
  const combinedQuery = [query, kindToken, baseToken].filter(Boolean).join(" ").trim()
  const sort = input.sort ?? "popular"
  const poolLimit = Math.min(100, Math.max(input.limit, 48))

  // Fetch both download-heavy and like-heavy pools for "popular" so high-rated community weights surface together.
  const pages =
    sort === "popular"
      ? await Promise.all([
          fetchHfImagePage({ search: combinedQuery || undefined, sort: "downloads", limit: poolLimit }),
          fetchHfImagePage({ search: combinedQuery || undefined, sort: "likes", limit: poolLimit }),
        ])
      : [
          await fetchHfImagePage({
            search: combinedQuery || undefined,
            sort: sort === "rating" ? "likes" : "downloads",
            limit: poolLimit,
          }),
        ]

  const byId = new Map<string, LocalImageModel>()

  for (const rows of pages) {
    for (const row of rows) {
      const id = row.id?.trim()

      if (!id || byId.has(`hf:${id}`)) continue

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

      const item: LocalImageModel = {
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
      }

      if (input.baseFilter && input.baseFilter !== "all" && !matchesImageBaseFilter(item, input.baseFilter)) continue

      byId.set(item.id, item)
    }
  }

  return rankImageCatalogModels([...byId.values()], sort).slice(0, input.limit)
}

function mapCivitaiKind(rawType: string | null | undefined): ImageModelKind {
  if (rawType === "LORA" || rawType === "LoCon" || rawType === "DoRA") return "lora"
  return "checkpoint"
}

function civitaiThumbsAdjustment(likes: number, thumbsDown: number): number {
  const up = Math.max(0, likes)
  const down = Math.max(0, thumbsDown)
  if (up + down <= 0) return 1
  return Math.max(0.25, (up + 2) / (up + down + 6))
}

async function fetchCivitaiPage(input: {
  readonly origin: string
  readonly types: string
  readonly baseModelParam: string
  readonly sortParam: string
  readonly nsfwFlag: string
  readonly searchParam: string
  readonly fetchLimit: number
  readonly headers: { [key: string]: string }
}) {
  const url = `${input.origin}/api/v1/models?limit=${input.fetchLimit}&types=${input.types}${input.baseModelParam}${input.sortParam}&nsfw=${input.nsfwFlag}${input.searchParam}`

  const res = await fetch(url, {
    headers: input.headers,
    signal: AbortSignal.timeout(10_000),
  }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

  if (res instanceof Error) return { items: [], error: res.message }

  const text = await res.text().catch(() => "")

  if (!res.ok) return { items: [], error: `${input.origin} returned HTTP ${res.status}` }

  const decoded = decodeCivitaiResponse(text)

  if (Option.isNone(decoded)) return { items: [], error: `Invalid response from ${input.origin}` }

  return { items: decoded.value.items }
}

async function fetchCivitaiModels(input: {
  readonly source: "civitai" | "civitai_red"
  readonly kind?: "all" | ImageModelKind
  readonly baseModels?: readonly string[]
  readonly sort?: ImageCatalogSort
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
  const baseModelParam = (input.baseModels ?? []).map((b) => `&baseModels=${encodeURIComponent(b)}`).join("")
  const nsfwOnly = input.source === "civitai_red" && input.allowAdult
  const nsfwFlag = nsfwOnly ? "true" : "false"
  const searchQuery = input.search?.trim()
  const searchParam = searchQuery ? `&query=${encodeURIComponent(searchQuery)}` : ""
  const sort = input.sort ?? "popular"
  const fetchLimit = Math.min(100, Math.max(input.limit, baseModelParam ? 80 : 60))

  const headers: { [key: string]: string } = {
    Accept: "application/json",
    "User-Agent": "LarpCode-Desktop",
  }

  if (input.civitaiToken?.trim()) {
    headers.Authorization = `Bearer ${input.civitaiToken.trim()}`
  }

  // Pull both Most Downloaded and Highest Rated when using blended popularity without a search term.
  const sortQueries =
    searchQuery && !nsfwOnly
      ? [""]
      : sort === "popular"
        ? ["&sort=Most%20Downloaded", "&sort=Highest%20Rated"]
        : [sort === "rating" ? "&sort=Highest%20Rated" : "&sort=Most%20Downloaded"]

  const pages = await Promise.all(
    sortQueries.map((sortParam) =>
      fetchCivitaiPage({
        origin,
        types,
        baseModelParam,
        sortParam,
        nsfwFlag,
        searchParam,
        fetchLimit,
        headers,
      }),
    ),
  )

  const seenRows = new Set<number>()
  const ranked: { readonly item: LocalImageModel; readonly score: number }[] = []

  for (const page of pages) {
    for (const row of page.items) {
      if (seenRows.has(row.id)) continue
      seenRows.add(row.id)

      if (row.minor === true) continue

      const tags = [...(row.tags ?? [])]

      if (hasBlockedMinorContent(row.name, ...tags)) continue

      const isExplicitAdult = Boolean(row.nsfw)
      const nsfw = isExplicitAdult || (row.nsfwLevel ?? 0) > 1

      if (!input.allowAdult && nsfw) continue

      if (nsfwOnly && !isExplicitAdult) continue

      const latest = row.modelVersions?.[0]
      const files = latest?.files ?? []
      const primaryFile =
        files.find((f) => f.primary && /\.(safetensors|ckpt|gguf)$/i.test(f.name ?? "")) ??
        files.find((f) => /\.(safetensors|ckpt|gguf)$/i.test(f.name ?? "")) ??
        files[0]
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

      const item: LocalImageModel = {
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
      }

      const approvalFactor = sort === "downloads" ? 1 : civitaiThumbsAdjustment(likes, thumbsDown)

      ranked.push({
        score: scoreImageModel(item, sort) * approvalFactor,
        item,
      })
    }
  }

  if (ranked.length === 0) {
    const firstError = pages.find((page) => page.error)?.error
    if (firstError) return { items: [], error: firstError }
  }

  ranked.sort((a, b) => b.score - a.score)

  return { items: ranked.slice(0, input.limit).map((entry) => entry.item) }
}

/** Searches HuggingFace, Civitai, and 18+-gated Civitai Red image generation models. */
export const fetchImageGenModels = (input: {
  readonly source: "all" | ImageModelSource
  readonly kind?: "all" | ImageModelKind
  readonly baseFilter?: ImageBaseModelFilter
  readonly sort?: ImageCatalogSort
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

    const limit = Math.max(12, Math.min(120, input.limit ?? 48))
    const sort = input.sort ?? "popular"
    const baseFilter = input.baseFilter ?? "all"
    const baseModels = mapBaseFilterToCivitaiBaseModels(baseFilter)

    if (input.source === "civitai_red" || (input.source === "all" && allowAdult)) {
      const res = await fetchCivitaiModels({
        source: "civitai_red",
        kind: input.kind,
        baseModels,
        sort,
        search,
        allowAdult: true,
        civitaiToken: input.civitaiToken,
        limit,
      })

      return {
        ...res,
        items: res.items.filter((item) => matchesImageBaseFilter(item, baseFilter)),
      }
    }

    if (input.source === "huggingface") {
      const items = await fetchHfImageModels({ search, kind: input.kind, baseFilter, sort, limit })
      return { items }
    }

    if (input.source === "civitai") {
      const res = await fetchCivitaiModels({
        source: "civitai",
        kind: input.kind,
        baseModels,
        sort,
        search,
        allowAdult: false,
        civitaiToken: input.civitaiToken,
        limit,
      })

      return {
        ...res,
        items: res.items.filter((item) => matchesImageBaseFilter(item, baseFilter)),
      }
    }

    const [hfItems, civitaiRes] = await Promise.all([
      fetchHfImageModels({ search, kind: input.kind, baseFilter, sort, limit }),
      fetchCivitaiModels({
        source: "civitai",
        kind: input.kind,
        baseModels,
        sort,
        search,
        allowAdult: false,
        civitaiToken: input.civitaiToken,
        limit,
      }),
    ])

    const byId = new Map<string, LocalImageModel>()

    for (const item of [...hfItems, ...civitaiRes.items]) {
      if (!matchesImageBaseFilter(item, baseFilter)) continue
      if (!byId.has(item.id)) byId.set(item.id, item)
    }

    const ranked = rankImageCatalogModels([...byId.values()], sort).slice(0, limit)

    return {
      items: ranked,
      error: ranked.length === 0 ? civitaiRes.error : undefined,
    }
  })

const MIN_EXT_CHECKPOINT_BYTES = 200 * 1024 * 1024
const MIN_EXT_LORA_BYTES = 2 * 1024 * 1024
const SKIP_AUX_WEIGHT_RE = /(?:^|[_\-/\\])(vae|clip|text_encoder|t5xxl|controlnet|ipadapter|embedding)(?:[_\-.]|$)/i

function inferExternalSourceLabel(dirPath: string): string {
  const lower = dirPath.toLowerCase()
  if (lower.includes("comfyui")) return "ComfyUI"
  if (lower.includes("forge")) return "Forge"
  if (lower.includes("webui") || lower.includes("a1111")) return "A1111"
  if (lower.includes("invokeai")) return "InvokeAI"
  const leaf = path.basename(dirPath)
  return leaf || "External"
}

function inferExternalKindFromDir(dirPath: string): ImageModelKind {
  const lower = dirPath.toLowerCase()
  if (/[/\\]loras?(?:[/\\]|$)/.test(lower)) return "lora"
  if (/[/\\](diffusion|diffusion_models|unet)(?:[/\\]|$)/.test(lower)) return "diffusion"
  return "checkpoint"
}

function detectStandardExternalModelDirs(): string[] {
  const home = os.homedir()
  const bases = [
    path.join(home, "stable-diffusion-webui"),
    path.join(home, "stable-diffusion-webui-forge"),
    path.join(home, "ComfyUI"),
    path.join(home, "Documents", "ComfyUI"),
    path.join(home, "InvokeAI"),
    path.join(home, "AI", "ComfyUI"),
    path.join(home, "AI", "Forge"),
    ...(process.platform === "win32"
      ? [
          "C:\\stable-diffusion-webui",
          "D:\\stable-diffusion-webui",
          "C:\\stable-diffusion-webui-forge",
          "D:\\stable-diffusion-webui-forge",
          "C:\\Forge",
          "D:\\Forge",
          "C:\\ComfyUI",
          "D:\\ComfyUI",
          "D:\\AI\\ComfyUI",
          "D:\\AI\\Forge",
          "D:\\Models",
          "C:\\Models",
        ]
      : []),
  ]

  const subPaths = [
    "models/Stable-diffusion",
    "models/checkpoints",
    "models/Lora",
    "models/loras",
    "models/diffusion_models",
    "models/unet",
    "checkpoints",
    "loras",
  ]

  const resolved: string[] = []
  const seen = new Set<string>()
  for (const base of bases) {
    if (!fsSync.existsSync(base)) continue
    for (const sub of subPaths) {
      const candidate = path.resolve(base, sub)
      if (!seen.has(candidate) && fsSync.existsSync(candidate)) {
        seen.add(candidate)
        resolved.push(candidate)
      }
    }
  }
  return resolved
}

async function scanWeightDirectory(input: {
  readonly dir: string
  readonly kind: ImageModelKind
  readonly external: boolean
  readonly sourceLabel?: string
  readonly seenPaths: Set<string>
  readonly entriesWithMtime: Array<{ readonly item: LocalImageDownloadedFile; readonly mtimeMs: number }>
  readonly depth?: number
}): Promise<void> {
  const depth = input.depth ?? 0
  if (depth > 2) return

  const entries = await fs.readdir(input.dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const fullPath = path.join(input.dir, entry.name)
    if (entry.isDirectory()) {
      if (input.external && !entry.name.startsWith(".")) {
        const childKind = inferExternalKindFromDir(fullPath) === "lora" ? "lora" : input.kind
        await scanWeightDirectory({ ...input, dir: fullPath, kind: childKind, depth: depth + 1 })
      }
      continue
    }
    if (!entry.isFile() || entry.name.endsWith(".part")) continue
    if (!/\.(safetensors|ckpt|gguf)$/i.test(entry.name)) continue
    if (input.external && SKIP_AUX_WEIGHT_RE.test(entry.name)) continue

    const realPath = await fs.realpath(fullPath).catch(() => fullPath)
    if (input.seenPaths.has(realPath)) continue

    const stat = await fs.stat(realPath).catch(() => undefined)
    if (!stat || !stat.isFile()) continue

    const minSize = input.external ? (input.kind === "lora" ? MIN_EXT_LORA_BYTES : MIN_EXT_CHECKPOINT_BYTES) : 1024
    if (stat.size < minSize) continue

    input.seenPaths.add(realPath)
    const arch = await readWeightArch(realPath)
    input.entriesWithMtime.push({
      mtimeMs: stat.mtimeMs,
      item: {
        name: entry.name,
        path: realPath,
        sizeBytes: stat.size,
        kind: input.kind,
        ...(arch ? { arch } : {}),
        ...(input.external ? { external: true } : {}),
        ...(input.sourceLabel ? { sourceLabel: input.sourceLabel } : {}),
      },
    })
  }
}

async function listDownloadedWeights(
  modelsDir: string,
  extraDirs?: readonly string[],
): Promise<LocalImageDownloadedFile[]> {
  const entriesWithMtime: { readonly item: LocalImageDownloadedFile; readonly mtimeMs: number }[] = []
  const seenPaths = new Set<string>()
  const subdirs: readonly { readonly dir: string; readonly kind: ImageModelKind }[] = [
    { dir: "checkpoints", kind: "checkpoint" },
    { dir: "diffusion", kind: "diffusion" },
    { dir: "loras", kind: "lora" },
  ]

  for (const sub of subdirs) {
    const folder = path.join(modelsDir, sub.dir)
    await scanWeightDirectory({
      dir: folder,
      kind: sub.kind,
      external: false,
      seenPaths,
      entriesWithMtime,
    })
  }

  for (const rawDir of extraDirs ?? []) {
    const clean = rawDir.trim()
    if (!clean || !fsSync.existsSync(clean)) continue
    await scanWeightDirectory({
      dir: path.resolve(clean),
      kind: inferExternalKindFromDir(clean),
      external: true,
      sourceLabel: inferExternalSourceLabel(clean),
      seenPaths,
      entriesWithMtime,
    })
  }

  // Keep user-downloaded checkpoints ahead of the starter fallback, newest-first within each group.
  entriesWithMtime.sort((a, b) => {
    const aLora = a.item.kind === "lora" ? 1 : 0
    const bLora = b.item.kind === "lora" ? 1 : 0
    if (aLora !== bLora) return aLora - bLora
    const aExt = a.item.external ? 1 : 0
    const bExt = b.item.external ? 1 : 0
    if (aExt !== bExt) return aExt - bExt
    const aStarter = a.item.name === STARTER_CHECKPOINT_NAME ? 1 : 0
    const bStarter = b.item.name === STARTER_CHECKPOINT_NAME ? 1 : 0
    if (aStarter !== bStarter) return aStarter - bStarter
    return b.mtimeMs - a.mtimeMs
  })

  return entriesWithMtime.map((entry) => entry.item)
}

/** Scans standard local Forge / A1111 / ComfyUI / InvokeAI and user directories without copying files. */
export const discoverExternalImageModels = (input?: {
  readonly extraDirs?: readonly string[]
}): Effect.Effect<{ readonly dirs: string[]; readonly files: LocalImageDownloadedFile[] }> =>
  Effect.promise(async () => {
    const candidateSet = new Set<string>()
    for (const dir of detectStandardExternalModelDirs()) candidateSet.add(dir)

    const userSubPaths = ["", "models/Stable-diffusion", "models/checkpoints", "models/Lora", "models/loras"]
    for (const rawDir of input?.extraDirs ?? []) {
      const clean = rawDir.trim()
      if (!clean || !fsSync.existsSync(clean)) continue
      for (const sub of userSubPaths) {
        const candidate = sub ? path.resolve(clean, sub) : path.resolve(clean)
        if (fsSync.existsSync(candidate)) candidateSet.add(candidate)
      }
    }

    const entriesWithMtime: { readonly item: LocalImageDownloadedFile; readonly mtimeMs: number }[] = []
    const seenPaths = new Set<string>()
    const populatedDirs = new Set<string>()

    for (const dir of candidateSet) {
      const before = entriesWithMtime.length
      await scanWeightDirectory({
        dir,
        kind: inferExternalKindFromDir(dir),
        external: true,
        sourceLabel: inferExternalSourceLabel(dir),
        seenPaths,
        entriesWithMtime,
      })
      if (entriesWithMtime.length > before) populatedDirs.add(dir)
    }

    return {
      dirs: [...populatedDirs],
      files: entriesWithMtime.map((entry) => entry.item),
    }
  })

/** Deletes a downloaded weight inside LarpCode's managed image-models folder without touching external directories. */
export const deleteImageGenModel = (input: {
  readonly filePath: string
  readonly modelsDir?: string
}): Effect.Effect<{ readonly ok: boolean; readonly error?: string }> =>
  Effect.promise(async () => {
    const baseDir = path.resolve(input.modelsDir?.trim() || defaultImageModelsDir())
    const target = path.resolve(input.filePath)
    const rel = path.relative(baseDir, target)

    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      return { ok: false, error: "External files outside LarpCode folder are not deleted from disk" }
    }

    if (!/\.(safetensors|ckpt|gguf)$/i.test(target)) {
      return { ok: false, error: "Only weight files can be deleted" }
    }

    await fs.rm(target, { force: true })
    return { ok: true }
  })

/** Probes local Forge / A1111, ComfyUI, and Ollama image-generation runtimes plus downloaded weights. */
export const probeImageGenRuntimes = (input?: {
  readonly forgeUrl?: string
  readonly comfyUrl?: string
  readonly ollamaUrl?: string
  readonly modelsDir?: string
  readonly extraDirs?: readonly string[]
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
      listDownloadedWeights(modelsDir, input?.extraDirs),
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
  readonly mode?: "user" | "runtime"
  readonly signal?: AbortSignal
}): Promise<LocalImageDownloadSnapshot> {
  const mode = input.mode ?? "user"
  const targetDir = path.dirname(input.destPath)
  await fs.mkdir(targetDir, { recursive: true })
  const partPath = `${input.destPath}.part`
  const safeFileName = path.basename(input.label)

  const taskId = `imgdl-${Date.now()}`
  const controller = new AbortController()
  const onOuterAbort = () => controller.abort(input.signal?.reason ?? new DOMException("Aborted", "AbortError"))
  if (input.signal?.aborted) {
    onOuterAbort()
  }
  if (input.signal && !input.signal.aborted) {
    input.signal.addEventListener("abort", onOuterAbort, { once: true })
  }

  if (mode === "user") {
    activeDownloadAbort?.abort()
    activeDownloadAbort = controller
    setDownloadState({ taskId, phase: "downloading", fileName: safeFileName, percent: 0, downloadedBytes: 0 })
  }
  if (mode === "runtime") {
    setGenerationState({ phase: "downloading", engine: "sdcpp", percent: 0, prompt: safeFileName })
  }

  const updateProgress = (downloadedBytes: number, totalBytes: number | undefined, percent: number | undefined) => {
    if (mode === "user") {
      setDownloadState({ taskId, phase: "downloading", fileName: safeFileName, downloadedBytes, totalBytes, percent })
      return
    }
    setGenerationState({
      phase: "downloading",
      engine: "sdcpp",
      percent: typeof percent === "number" ? percent : generationState.percent,
      prompt: safeFileName,
    })
  }

  const res = await fetchModelBinaryWithRedirects(input.url, input.token, controller.signal)

  if (res instanceof Error || !res.ok || !res.body) {
    input.signal?.removeEventListener("abort", onOuterAbort)
    if (mode === "user" && activeDownloadAbort === controller) activeDownloadAbort = undefined
    const rawErrBody = !(res instanceof Error) ? await res.text().catch(() => "") : ""
    await fs.rm(partPath, { force: true }).catch(() => undefined)
    if (controller.signal.aborted) {
      const snap = { taskId, phase: "cancelled" as const, fileName: safeFileName }
      return mode === "user" ? setDownloadState(snap) : { ...snap, updatedAt: Date.now() }
    }
    if (res instanceof Error) {
      const snap = { taskId, phase: "error" as const, fileName: safeFileName, error: res.message }
      return mode === "user" ? setDownloadState(snap) : { ...snap, updatedAt: Date.now() }
    }
    const parsedErr = decodeCivitaiError(rawErrBody)
    const apiMessage = Option.isSome(parsedErr) ? parsedErr.value.message?.trim() : undefined
    const errText =
      res.status === 401
        ? `HTTP 401 (Civitai API token required): ${apiMessage || "Creator requires login to download this asset."}`
        : apiMessage
          ? `HTTP ${res.status}: ${apiMessage}`
          : `HTTP ${res.status}`
    const snap = { taskId, phase: "error" as const, fileName: safeFileName, error: errText }
    return mode === "user" ? setDownloadState(snap) : { ...snap, updatedAt: Date.now() }
  }

  const totalBytes = Number(res.headers.get("content-length") || "0") || undefined
  const reader = res.body.getReader()
  const stream = fsSync.createWriteStream(partPath)
  let streamError: Error | undefined
  stream.on("error", (err) => {
    streamError = err instanceof Error ? err : new Error(String(err))
  })
  let downloadedBytes = 0

  const outcome = await (async () => {
    for (;;) {
      if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError")
      if (streamError) throw streamError
      const chunk = await reader.read()
      if (chunk.done) break
      await writeStreamChunk(stream, chunk.value)
      downloadedBytes += chunk.value.byteLength
      const percent = totalBytes && totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : undefined
      updateProgress(downloadedBytes, totalBytes, percent)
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

  input.signal?.removeEventListener("abort", onOuterAbort)
  if (mode === "user" && activeDownloadAbort === controller) activeDownloadAbort = undefined

  if (outcome instanceof Error) {
    await reader.cancel().catch(() => undefined)
    await closeStreamAndRemove(stream, partPath)
    if (controller.signal.aborted) {
      const snap = { taskId, phase: "cancelled" as const, fileName: safeFileName }
      return mode === "user" ? setDownloadState(snap) : { ...snap, updatedAt: Date.now() }
    }
    const snap = { taskId, phase: "error" as const, fileName: safeFileName, error: outcome.message }
    return mode === "user" ? setDownloadState(snap) : { ...snap, updatedAt: Date.now() }
  }

  const doneSnap = {
    taskId,
    phase: "completed" as const,
    fileName: safeFileName,
    downloadedBytes,
    totalBytes: totalBytes ?? downloadedBytes,
    percent: 100,
    savedPath: input.destPath,
  }
  return mode === "user" ? setDownloadState(doneSnap) : { ...doneSnap, updatedAt: Date.now() }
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

function clampImg2ImgStrength(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0.65
  return Math.max(0.05, Math.min(0.98, value))
}

async function resolveInitImageFile(input: {
  readonly initImagePath?: string
  readonly initImageDataUrl?: string
}): Promise<{ readonly path?: string; readonly cleanup?: () => Promise<void> }> {
  const direct = input.initImagePath?.trim()
  if (direct && fsSync.existsSync(direct)) {
    const stat = await fs.stat(direct).catch(() => undefined)
    if (stat?.isFile()) return { path: direct }
  }

  const dataUrl = input.initImageDataUrl?.trim()
  const match = dataUrl ? /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(dataUrl) : null
  if (!match?.[1] || !match?.[2]) return {}

  const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase()
  const tmpPath = path.join(os.tmpdir(), `larpcode-init-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`)
  const bytes = Buffer.from(match[2].replace(/\s+/g, ""), "base64")
  if (bytes.byteLength === 0) return {}

  await fs.writeFile(tmpPath, bytes)
  return {
    path: tmpPath,
    cleanup: () => fs.rm(tmpPath, { force: true }).catch(() => undefined),
  }
}

async function saveGeneratedPng(base64: string, prefix: string): Promise<string> {
  const dir = defaultGeneratedImagesDir()
  await fs.mkdir(dir, { recursive: true })
  const outPath = path.join(dir, `${prefix}-${Date.now()}.png`)
  await fs.writeFile(outPath, Buffer.from(base64, "base64"))
  return outPath
}

async function runForgeTxt2Img(
  input: LocalImageGenerateInput,
  forgeUrl: string,
  outerSignal?: AbortSignal,
): Promise<LocalImageGenerateResult> {
  const hasInit = Boolean(input.initImagePath && fsSync.existsSync(input.initImagePath))
  const seed =
    typeof input.seed === "number" && input.seed >= 0 ? Math.round(input.seed) : -1
  const body: { [key: string]: Schema.Json } = {
    prompt: input.prompt.trim(),
    negative_prompt: input.negativePrompt?.trim() || "",
    width: Math.max(256, Math.min(2048, Math.round(input.width ?? 1024))),
    height: Math.max(256, Math.min(2048, Math.round(input.height ?? 1024))),
    steps: Math.max(1, Math.min(80, Math.round(input.steps ?? 20))),
    cfg_scale: Math.max(1, Math.min(25, input.cfgScale ?? 7)),
    seed,
  }

  if (hasInit && input.initImagePath) {
    const initBytes = await fs.readFile(input.initImagePath)
    body.init_images = [`data:image/png;base64,${initBytes.toString("base64")}`]
    body.denoising_strength = clampImg2ImgStrength(input.strength)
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

  const endpoint = hasInit ? "img2img" : "txt2img"
  const reqSig = createLinkedSignal(180_000, outerSignal)
  const res = await fetch(`${forgeUrl}/sdapi/v1/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: reqSig.signal,
  })
    .catch((error) => (error instanceof Error ? error : new Error(String(error))))
    .finally(() => {
      reqSig.dispose()
      clearInterval(pollTimer)
    })

  if (outerSignal?.aborted) return { ok: false, error: "Image generation cancelled" }

  if (res instanceof Error) return { ok: false, error: res.message }

  if (!res.ok) return { ok: false, error: `Forge WebUI /sdapi/v1/${endpoint} returned HTTP ${res.status}` }

  const decoded = decodeForgeTxt2Img(await res.text().catch(() => ""))
  const imageB64 = Option.isSome(decoded) ? decoded.value.images?.[0] : undefined

  if (!imageB64) return { ok: false, error: "Forge WebUI returned no image payload" }

  const cleanB64 = imageB64.replace(/^data:image\/[^;]+;base64,/, "")
  const savedPath = await saveGeneratedPng(cleanB64, "forge")

  return {
    ok: true,
    engine: "forge",
    ...(seed >= 0 ? { seed } : {}),
    dataUrl: `data:image/png;base64,${cleanB64}`,
    savedPath,
  }
}

const ComfyUploadSchema = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ name: Schema.optionalKey(Schema.String) })),
)

async function uploadComfyInitImage(comfyUrl: string, filePath: string, outerSignal?: AbortSignal): Promise<string | undefined> {
  const bytes = await fs.readFile(filePath).catch(() => undefined)
  if (!bytes) return undefined

  const form = new FormData()
  form.append("image", new Blob([bytes], { type: "image/png" }), `larpcode-${Date.now()}.png`)
  form.append("overwrite", "true")

  const sig = createLinkedSignal(15_000, outerSignal)
  const res = await fetch(`${comfyUrl}/upload/image`, {
    method: "POST",
    body: form,
    signal: sig.signal,
  })
    .catch(() => undefined)
    .finally(() => sig.dispose())

  if (!res?.ok) return undefined
  const parsed = ComfyUploadSchema(await res.text().catch(() => ""))
  return Option.isSome(parsed) ? parsed.value.name : undefined
}

async function runComfyTxt2Img(
  input: LocalImageGenerateInput,
  comfyUrl: string,
  checkpointName: string,
  outerSignal?: AbortSignal,
): Promise<LocalImageGenerateResult> {
  const seed = typeof input.seed === "number" && input.seed >= 0 ? Math.round(input.seed) : Math.floor(Math.random() * 1_000_000_000)
  const uploadedInit =
    input.initImagePath && fsSync.existsSync(input.initImagePath)
      ? await uploadComfyInitImage(comfyUrl, input.initImagePath, outerSignal)
      : undefined
  const useImg2Img = Boolean(uploadedInit)
  const promptNodes: Record<string, Schema.Json> = {
    "3": {
      class_type: "KSampler",
      inputs: {
        cfg: Math.max(1, Math.min(25, input.cfgScale ?? 7)),
        denoise: useImg2Img ? clampImg2ImgStrength(input.strength) : 1,
        latent_image: useImg2Img ? ["10", 0] : ["5", 0],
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
    "6": { class_type: "CLIPTextEncode", inputs: { clip: ["4", 1], text: input.prompt.trim() } },
    "7": { class_type: "CLIPTextEncode", inputs: { clip: ["4", 1], text: input.negativePrompt?.trim() || "" } },
    "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["4", 2] } },
    "9": { class_type: "SaveImage", inputs: { filename_prefix: "larpcode", images: ["8", 0] } },
  }

  if (useImg2Img && uploadedInit) {
    promptNodes["5"] = { class_type: "LoadImage", inputs: { image: uploadedInit } }
    promptNodes["10"] = { class_type: "VAEEncode", inputs: { pixels: ["5", 0], vae: ["4", 2] } }
  } else {
    promptNodes["5"] = {
      class_type: "EmptyLatentImage",
      inputs: {
        batch_size: 1,
        height: Math.max(256, Math.min(2048, Math.round(input.height ?? 1024))),
        width: Math.max(256, Math.min(2048, Math.round(input.width ?? 1024))),
      },
    }
  }

  const workflow = { prompt: promptNodes }

  const queueSig = createLinkedSignal(15_000, outerSignal)
  const queueRes = await fetch(`${comfyUrl}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(workflow),
    signal: queueSig.signal,
  })
    .catch((error) => (error instanceof Error ? error : new Error(String(error))))
    .finally(() => queueSig.dispose())

  if (outerSignal?.aborted) return { ok: false, error: "Image generation cancelled" }

  if (queueRes instanceof Error) return { ok: false, error: queueRes.message }

  const queued = decodeComfyQueue(await queueRes.text().catch(() => ""))
  const promptId = Option.isSome(queued) ? queued.value.prompt_id : undefined

  if (!queueRes.ok || !promptId) {
    return { ok: false, error: Option.isSome(queued) && queued.value.error ? queued.value.error : `ComfyUI HTTP ${queueRes.status}` }
  }

  const targetSteps = Math.max(1, Math.min(80, Math.round(input.steps ?? 20)))
  setGenerationState({ phase: "generating", engine: "comfyui", percent: 4, totalSteps: targetSteps, prompt: input.prompt })

  for (let i = 0; i < 90; i++) {
    if (outerSignal?.aborted) return { ok: false, error: "Image generation cancelled" }
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    if (outerSignal?.aborted) return { ok: false, error: "Image generation cancelled" }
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
  outerSignal?: AbortSignal,
): Promise<LocalImageGenerateResult> {
  const totalSteps = Math.max(1, Math.min(80, Math.round(input.steps ?? 20)))
  let tick = 0
  setGenerationState({ phase: "generating", engine: "ollama", percent: 4, totalSteps, prompt: input.prompt })
  const timer = setInterval(() => {
    tick += 1
    const pct = Math.min(95, Math.max(4, Math.round(95 * (1 - Math.exp(-tick / 14)))))
    setGenerationState({ phase: "generating", engine: "ollama", percent: pct, totalSteps, prompt: input.prompt })
  }, 450)

  const reqSig = createLinkedSignal(180_000, outerSignal)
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
    signal: reqSig.signal,
  })
    .catch((error) => (error instanceof Error ? error : new Error(String(error))))
    .finally(() => {
      reqSig.dispose()
      clearInterval(timer)
    })

  if (outerSignal?.aborted) return { ok: false, error: "Image generation cancelled" }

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

async function ensureSdCppBinary(
  variant: "vulkan" | "cpu",
  signal?: AbortSignal,
): Promise<{ readonly binPath?: string; readonly error?: string }> {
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
      mode: "runtime",
      signal,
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

export function detectModelArchFromHeader(headerText: string, fileName: string): ImageWeightArch | undefined {
  if (
    headerText.includes("diffusion_model.blocks.") ||
    headerText.includes("double_blocks.") ||
    headerText.includes("single_blocks.") ||
    headerText.includes("transformer.transformer_blocks.")
  ) {
    return "dit"
  }
  if (
    headerText.includes("conditioner.embedders.1.") ||
    headerText.includes("input_blocks.7.1.transformer_blocks.") ||
    headerText.includes("lora_te2_") ||
    headerText.includes("lora_unet_down_blocks_2_attentions_1_transformer_blocks_2_")
  ) {
    return "sdxl"
  }
  if (headerText.includes("cond_stage_model.transformer.") || headerText.includes("lora_te_") || headerText.includes("lora_unet_")) {
    return "sd15"
  }

  const lower = fileName.toLowerCase()
  if (/(flux|z-image|sd3|qwen|wan)/i.test(lower)) return "dit"
  if (/(sdxl|xl|pony|illustrious|wai|hassaku[^()]*(xl|illustrious))/i.test(lower)) return "sdxl"
  if (isSd15CheckpointFile(fileName)) return "sd15"
  return undefined
}

async function readWeightHeaderInfo(filePath: string): Promise<{
  readonly arch?: ImageWeightArch
  readonly ssBaseModelVersion?: string
}> {
  const fileName = path.basename(filePath)
  if (!fileName.toLowerCase().endsWith(".safetensors")) {
    return { arch: detectModelArchFromHeader("", fileName) }
  }

  const handle = await fs.open(filePath, "r").catch(() => undefined)
  if (!handle) return { arch: detectModelArchFromHeader("", fileName) }
  try {
    const lenBuf = Buffer.alloc(8)
    const lenRead = await handle.read(lenBuf, 0, 8, 0)
    if (lenRead.bytesRead < 8) return { arch: detectModelArchFromHeader("", fileName) }
    const headerLen = Number(lenBuf.readBigUInt64LE(0))
    const take = Math.min(Math.max(0, headerLen), 262_144)
    if (take <= 0) return { arch: detectModelArchFromHeader("", fileName) }
    const hdrBuf = Buffer.alloc(take)
    const hdrRead = await handle.read(hdrBuf, 0, take, 8)
    const text = hdrBuf.subarray(0, hdrRead.bytesRead).toString("utf8")
    const baseMatch = /"ss_base_model_version"\s*:\s*"([^"]+)"/.exec(text)
    return {
      arch: detectModelArchFromHeader(text, fileName),
      ...(baseMatch?.[1] ? { ssBaseModelVersion: baseMatch[1].trim() } : {}),
    }
  } catch {
    return { arch: detectModelArchFromHeader("", fileName) }
  } finally {
    await handle.close().catch(() => undefined)
  }
}

async function readWeightArch(filePath: string): Promise<ImageWeightArch | undefined> {
  return (await readWeightHeaderInfo(filePath)).arch
}

export function mapBaseModelToArch(baseModel?: string, ssBaseModel?: string): ImageWeightArch | undefined {
  const combined = `${baseModel ?? ""} ${ssBaseModel ?? ""}`.toLowerCase().trim()
  if (!combined) return undefined
  if (/(krea|flux|z-image|sd3|sd\s*3|qwen|wan|chroma|lumina)/.test(combined)) return "dit"
  if (/(sdxl|pony|illustrious|noobai|kolors)/.test(combined)) return "sdxl"
  if (/(sd\s*1\.|sd15|v1-5|sd\s*2\.)/.test(combined)) return "sd15"
  return undefined
}

export function normalizeBaseModelFromHeader(ssBaseModel?: string, arch?: ImageWeightArch): string | undefined {
  const clean = ssBaseModel?.toLowerCase().trim()
  if (clean) {
    if (clean.includes("krea2")) return "Krea 2"
    if (clean.includes("krea")) return "Krea 2"
    if (clean.includes("pony")) return "Pony"
    if (clean.includes("illustrious")) return "Illustrious"
    if (clean.includes("noobai")) return "NoobAI"
    if (clean.includes("sdxl")) return "SDXL 1.0"
    if (clean.includes("flux")) return "Flux.1 D"
    if (clean.includes("sd15") || clean.includes("v1-5")) return "SD 1.5"
  }
  if (arch === "sdxl") return "SDXL 1.0"
  if (arch === "sd15") return "SD 1.5"
  if (arch === "dit") return "Flux.1 D"
  return undefined
}

export function isSdCppCompatibleCheckpointCandidate(fileName?: string): boolean {
  const lower = (fileName ?? "").trim().toLowerCase()
  if (!lower || !/\.(safetensors|ckpt|gguf)$/.test(lower)) return false
  if (/(nvfp4|svdquant|w4a4)/.test(lower)) return false
  return true
}

export function pickCompatibleLocalCheckpoint(
  files: readonly LocalImageDownloadedFile[],
  targetArch?: ImageWeightArch,
  targetBaseModel?: string,
): LocalImageDownloadedFile | undefined {
  const checkpoints = files.filter((file) => file.kind !== "lora")
  if (checkpoints.length === 0 || !targetArch) return undefined

  const baseLower = targetBaseModel?.toLowerCase() ?? ""
  const familyToken = baseLower.includes("pony")
    ? "pony"
    : baseLower.includes("illustrious")
      ? "illustrious"
      : baseLower.includes("krea")
        ? "krea"
        : baseLower.includes("noob")
          ? "noob"
          : undefined

  const sameArch = checkpoints.filter((file) => file.arch === targetArch)
  if (sameArch.length === 0) return undefined

  const nonStarter = sameArch.filter((file) => file.name !== STARTER_CHECKPOINT_NAME)
  const pool = nonStarter.length > 0 ? nonStarter : sameArch
  if (familyToken) {
    const exactFamily = pool.find((file) => file.name.toLowerCase().includes(familyToken))
    if (exactFamily) return exactFamily
  }
  return pool[0]
}

async function computeFileSha256(filePath: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const hash = createHash("sha256")
    const stream = fsSync.createReadStream(filePath)
    stream.on("data", (chunk) => hash.update(chunk))
    stream.on("end", () => resolve(hash.digest("hex")))
    stream.on("error", () => resolve(undefined))
  })
}

async function lookupCivitaiByFileHash(
  filePath: string,
  civitaiToken?: string,
): Promise<{ readonly baseModel?: string; readonly nsfw?: boolean } | undefined> {
  const sha = await computeFileSha256(filePath)
  if (!sha) return undefined

  const headers: { [key: string]: string } = {
    Accept: "application/json",
    "User-Agent": "LarpCode-Desktop",
  }
  if (civitaiToken?.trim()) headers.Authorization = `Bearer ${civitaiToken.trim()}`

  for (const origin of ["https://civitai.red", "https://civitai.com"]) {
    const res = await fetch(`${origin}/api/v1/model-versions/by-hash/${sha}`, {
      headers,
      signal: AbortSignal.timeout(6_000),
    }).catch(() => undefined)
    if (!res?.ok) continue
    const text = await res.text().catch(() => "")
    const parsed = decodeCivitaiVersionByHash(text)
    if (Option.isNone(parsed)) continue
    if (parsed.value.model?.minor === true) return undefined
    const baseModel = parsed.value.baseModel?.trim() || undefined
    return {
      baseModel,
      nsfw: Boolean(parsed.value.model?.nsfw),
    }
  }
  return undefined
}

export async function findOrProvisionCheckpoint(
  modelsDir: string,
  requestedModel?: string,
  extraDirs?: readonly string[],
  signal?: AbortSignal,
): Promise<{ readonly checkpointPath?: string; readonly error?: string }> {
  const files = await listDownloadedWeights(modelsDir, extraDirs)
  const checkpoints = files.filter((file) => file.kind !== "lora")
  const cleanReq = requestedModel?.trim()

  if (cleanReq) {
    if (path.isAbsolute(cleanReq) && fsSync.existsSync(cleanReq)) {
      return { checkpointPath: cleanReq }
    }
    const lowerReq = cleanReq.toLowerCase()
    const matched =
      checkpoints.find((file) => file.name.toLowerCase() === lowerReq) ??
      checkpoints.find((file) => file.name.toLowerCase().includes(lowerReq))
    if (matched) return { checkpointPath: matched.path }
    return {
      error: `Selected image model "${cleanReq}" was not found in ${modelsDir}. Pick an installed checkpoint in Settings -> Local AI -> Image Generation.`,
    }
  }

  if (checkpoints.length > 0) return { checkpointPath: checkpoints[0].path }

  const starterPath = path.join(modelsDir, "checkpoints", STARTER_CHECKPOINT_NAME)
  const dl = await downloadBinaryStreamToFile({
    url: STARTER_CHECKPOINT_URL,
    destPath: starterPath,
    label: STARTER_CHECKPOINT_NAME,
    token: "",
    mode: "runtime",
    signal,
  })
  if (dl.phase !== "completed") {
    return { error: dl.error || `Failed to download starter model ${STARTER_CHECKPOINT_NAME}` }
  }
  return { checkpointPath: starterPath }
}

function isSd15CheckpointFile(filePath: string): boolean {
  const name = path.basename(filePath).toLowerCase()
  if (/(sdxl|xl|pony|illustrious|flux|sd3)/.test(name)) return false
  return /(dreamshaper_[0-9]|sd15|sd1\.5|chillout|urpm|v1-5|hassaku\(sd1\.5\)|realistic_?vision|majicmix|epicrealism|perfect[_ ]?world|counterfeit|meinamix|revanimated)/.test(
    name,
  )
}

function isFlowDistilledCheckpointFile(filePath: string): boolean {
  return /(flux|z-image|sd3|qwen|wan|lcm|hyper|turbo|lightning|schnell)/i.test(path.basename(filePath))
}

function scaleSd15Dimensions(rawWidth: number, rawHeight: number): { readonly width: number; readonly height: number } {
  if (rawWidth === 1024 && rawHeight === 1024) return { width: 512, height: 512 }
  if (rawWidth === 832 && rawHeight === 1216) return { width: 512, height: 768 }
  if (rawWidth === 1216 && rawHeight === 832) return { width: 768, height: 512 }
  return { width: rawWidth, height: rawHeight }
}

function resolveSdCppSamplingParams(
  checkpointPath: string,
  arch: ImageWeightArch | undefined,
  rawWidth: number,
  rawHeight: number,
  rawSteps: number,
  rawCfg: number,
): { readonly width: number; readonly height: number; readonly steps: number; readonly cfgScale: number } {
  const isSd15 = arch === "sd15" || (arch === undefined && isSd15CheckpointFile(checkpointPath))
  const dims = isSd15 ? scaleSd15Dimensions(rawWidth, rawHeight) : { width: rawWidth, height: rawHeight }

  const base = path.basename(checkpointPath)
  const isFastDistilled = /(turbo|schnell|lightning|hyper)/i.test(base)
  if (isFastDistilled && rawSteps === 20 && rawCfg === 7) {
    return {
      width: dims.width,
      height: dims.height,
      steps: 8,
      cfgScale: /(schnell|turbo)/i.test(base) ? 1 : 2,
    }
  }
  return { width: dims.width, height: dims.height, steps: rawSteps, cfgScale: rawCfg }
}

export function isLoraMismatchFailure(stderr: string): boolean {
  return /has no matching model weights|failed to (?:load|apply) lora|error loading lora/i.test(stderr)
}

export function extractIncompatibleLoraNames(stderr: string): string[] {
  const names = new Set<string>()
  for (const match of stderr.matchAll(/LoRA\s+['"]([^'"]+)['"]\s+has no matching model weights/gi)) {
    const stem = path.basename(match[1], path.extname(match[1])).trim()
    if (stem) names.add(stem)
  }
  for (const match of stderr.matchAll(/failed to (?:load|apply) lora[:\s]+['"]?([^\r\n'"]+)['"]?/gi)) {
    const raw = match[1].trim()
    const stem = path.basename(raw, path.extname(raw)).trim()
    if (stem) names.add(stem)
  }
  return [...names]
}

export function stripLoraTagsFromPrompt(
  prompt: string,
  targetNames?: readonly string[],
): { readonly prompt: string; readonly removed: string[] } {
  const targets = new Set(
    (targetNames ?? []).map((name) => name.replace(/\.(safetensors|ckpt|pt|bin)$/i, "").trim().toLowerCase()).filter(Boolean),
  )
  const removed: string[] = []
  const cleaned = prompt.replace(/<lora:([^:>]+)(?::[^>]*)?>/gi, (full, rawName: string) => {
    const trimmed = rawName.trim()
    const stem = path.basename(trimmed, path.extname(trimmed)).toLowerCase()
    if (targets.size > 0 && !targets.has(stem) && !targets.has(trimmed.toLowerCase())) {
      return full
    }
    if (trimmed) removed.push(trimmed)
    return ""
  })
  const normalized = cleaned
    .replace(/\s*,\s*(?:,\s*)+/g, ", ")
    .replace(/^[\s,]+|[\s,]+$/g, "")
    .replace(/\s{2,}/g, " ")
  return {
    prompt: normalized || prompt.replace(/<lora:[^>]+>/gi, "").trim(),
    removed: [...new Set(removed)],
  }
}

export function formatSdCppError(stderr: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const errorLines = lines.filter((line) => /\[E\]|error:|failed:/i.test(line))
  const picked = errorLines.length > 0 ? errorLines.slice(-2) : lines.slice(-3)
  return picked.join(" ") || "Built-in sd.cpp failed to generate image"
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
  readonly initImagePath?: string
  readonly strength?: number
  readonly outPath: string
  readonly signal?: AbortSignal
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
    "-o",
    input.outPath,
  ]

  if (input.width >= 768 || input.height >= 768) {
    args.push("--vae-tiling")
  }
  if (!isFlowDistilledCheckpointFile(input.checkpointPath)) {
    args.push("--sampling-method", "dpm++2m", "--scheduler", "karras")
  }
  if (hasNeg) args.push("--negative-prompt-file", negFile)
  if (input.initImagePath && fsSync.existsSync(input.initImagePath)) {
    args.push("--init-img", input.initImagePath, "--strength", String(clampImg2ImgStrength(input.strength)))
  }
  const usesLora = /<lora:[^>]+>/i.test(input.prompt) || /<lora:[^>]+>/i.test(input.negativePrompt ?? "")
  if (usesLora && fsSync.existsSync(input.lorasDir)) args.push("--lora-model-dir", input.lorasDir)

  if (input.signal?.aborted) {
    await fs.rm(promptFile, { force: true }).catch(() => undefined)
    if (hasNeg) await fs.rm(negFile, { force: true }).catch(() => undefined)
    return { ok: false, stderr: "Image generation cancelled" }
  }

  try {
    const run = await new Promise<{ readonly ok: boolean; readonly stderr: string }>((resolve) => {
      let settled = false
      let stderr = ""
      let lastPercent = 3
      const child = spawn(input.binPath, args, {
        cwd: path.dirname(input.binPath),
        windowsHide: true,
      })
      const finish = (result: { readonly ok: boolean; readonly stderr: string }) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        input.signal?.removeEventListener("abort", onAbort)
        resolve(result)
      }
      const onAbort = () => {
        child.kill()
        finish({ ok: false, stderr: "Image generation cancelled" })
      }
      input.signal?.addEventListener("abort", onAbort, { once: true })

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
        child.kill()
        finish({ ok: false, stderr: stderr || "sd-cli timed out" })
      }, 360_000)

      child.stdout?.on("data", (buf: Buffer) => parseProgressChunk(buf.toString("utf8")))
      child.stderr?.on("data", (buf: Buffer) => {
        const chunk = buf.toString("utf8")
        stderr = (stderr + chunk).slice(-8192)
        parseProgressChunk(chunk)
      })
      child.on("error", (err) => {
        finish({ ok: false, stderr: err.message })
      })
      child.on("close", (code) => {
        finish({ ok: code === 0 && fsSync.existsSync(input.outPath), stderr })
      })
    })
    return run
  } finally {
    await fs.rm(promptFile, { force: true }).catch(() => undefined)
    if (hasNeg) await fs.rm(negFile, { force: true }).catch(() => undefined)
  }
}

async function runSdCppWithLoraRecovery(input: {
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
  readonly initImagePath?: string
  readonly strength?: number
  readonly outPath: string
  readonly signal?: AbortSignal
}): Promise<{
  readonly ok: boolean
  readonly stderr: string
  readonly prompt: string
  readonly skippedLoras: string[]
}> {
  let currentPrompt = input.prompt
  const skipped: string[] = []

  for (let attempt = 0; attempt <= 3; attempt++) {
    if (input.signal?.aborted) {
      return { ok: false, stderr: "Image generation cancelled", prompt: currentPrompt, skippedLoras: skipped }
    }
    const run = await executeSdCppOnce({
      ...input,
      prompt: currentPrompt,
    })
    if (run.ok) return { ok: true, stderr: run.stderr, prompt: currentPrompt, skippedLoras: skipped }
    if (attempt === 3 || !isLoraMismatchFailure(run.stderr) || !/<lora:[^>]+>/i.test(currentPrompt)) {
      return { ok: false, stderr: run.stderr, prompt: currentPrompt, skippedLoras: skipped }
    }

    const names = extractIncompatibleLoraNames(run.stderr)
    const firstPass = stripLoraTagsFromPrompt(currentPrompt, names.length > 0 ? names : undefined)
    const stripped = firstPass.removed.length > 0 ? firstPass : stripLoraTagsFromPrompt(currentPrompt)
    if (stripped.removed.length === 0 || !stripped.prompt) {
      return { ok: false, stderr: run.stderr, prompt: currentPrompt, skippedLoras: skipped }
    }
    skipped.push(...stripped.removed)
    currentPrompt = stripped.prompt
  }

  return { ok: false, stderr: "Built-in sd.cpp failed to generate image", prompt: currentPrompt, skippedLoras: skipped }
}

async function unloadOllamaVram(ollamaUrl: string): Promise<void> {
  const psRes = await fetch(`${ollamaUrl}/api/ps`, {
    signal: AbortSignal.timeout(1_500),
  }).catch(() => undefined)
  if (!psRes?.ok) return

  const parsed = decodeOllamaTags(await psRes.text().catch(() => ""))
  if (Option.isNone(parsed) || parsed.value.models.length === 0) return

  await Promise.all(
    parsed.value.models.map((item) => {
      const modelName = (item.name || item.model || "").trim()
      if (!modelName) return Promise.resolve()
      return fetch(`${ollamaUrl}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: modelName, keep_alive: 0 }),
        signal: AbortSignal.timeout(2_500),
      }).catch(() => undefined)
    }),
  )
}

export async function resolveEffectiveLorasDir(
  modelsDir: string,
  prompt: string,
  extraDirs?: readonly string[],
): Promise<{ readonly dir: string; readonly cleanup?: () => Promise<void> }> {
  const defaultDir = path.join(modelsDir, "loras")
  const matches = [...prompt.matchAll(/<lora:([^:>]+)(?::[^>]*)?>/gi)]
  if (matches.length === 0 || !extraDirs?.length) return { dir: defaultDir }

  const stems = [...new Set(matches.map((m) => m[1]?.trim().toLowerCase()).filter((s): s is string => Boolean(s)))]
  if (stems.length === 0) return { dir: defaultDir }

  const weights = await listDownloadedWeights(modelsDir, extraDirs)
  const resolvedFiles = stems
    .map((stem) => {
      const matchStem = (file: LocalImageDownloadedFile) =>
        file.kind === "lora" && path.basename(file.name, path.extname(file.name)).toLowerCase() === stem
      return weights.find((file) => !file.external && matchStem(file)) ?? weights.find(matchStem)
    })
    .filter((file): file is LocalImageDownloadedFile => Boolean(file))

  const dirs = [...new Set(resolvedFiles.map((file) => path.dirname(file.path)))]
  if (dirs.length === 0) return { dir: defaultDir }
  if (dirs.length === 1) return { dir: dirs[0]! }

  const stagingDir = path.join(os.tmpdir(), `larpcode-loras-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
  await fs.mkdir(stagingDir, { recursive: true })
  await Promise.all(
    resolvedFiles.map((file) => {
      const target = path.join(stagingDir, file.name)
      return fs.link(file.path, target).catch(() => fs.copyFile(file.path, target)).catch(() => undefined)
    }),
  )
  return {
    dir: stagingDir,
    cleanup: () => fs.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined),
  }
}

async function runSdCppTxt2Img(
  input: LocalImageGenerateInput,
  modelsDir: string,
  signal?: AbortSignal,
): Promise<LocalImageGenerateResult> {
  const seed =
    typeof input.seed === "number" && input.seed >= 0 ? Math.round(input.seed) : Math.floor(Math.random() * 1_000_000_000)

  const ckpt = await findOrProvisionCheckpoint(modelsDir, input.model, input.extraModelDirs, signal)
  if (!ckpt.checkpointPath) {
    return { ok: false, error: ckpt.error || "No checkpoint available for built-in image engine" }
  }

  const rawWidth = Math.max(256, Math.min(2048, Math.round(input.width ?? 1024)))
  const rawHeight = Math.max(256, Math.min(2048, Math.round(input.height ?? 1024)))
  const rawSteps = Math.max(1, Math.min(80, Math.round(input.steps ?? 20)))
  const rawCfg = Math.max(1, Math.min(25, input.cfgScale ?? 7))
  const ckptArch = await readWeightArch(ckpt.checkpointPath)
  const { width, height, steps, cfgScale } = resolveSdCppSamplingParams(
    ckpt.checkpointPath,
    ckptArch,
    rawWidth,
    rawHeight,
    rawSteps,
    rawCfg,
  )

  const outDir = defaultGeneratedImagesDir()
  await fs.mkdir(outDir, { recursive: true })
  const outPath = path.join(outDir, `sdcpp-${Date.now()}.png`)
  const lorasResolution = await resolveEffectiveLorasDir(modelsDir, input.prompt, input.extraModelDirs)

  try {
    const primary = await ensureSdCppBinary("vulkan", signal)
    if (!primary.binPath) {
      return { ok: false, error: primary.error || "Failed to initialize built-in image engine" }
    }

    const sharedParams = {
      checkpointPath: ckpt.checkpointPath,
      lorasDir: lorasResolution.dir,
      negativePrompt: input.negativePrompt,
      width,
      height,
      steps,
      cfgScale,
      seed,
      initImagePath: input.initImagePath,
      strength: input.strength,
      outPath,
      signal,
    }
    let run = await runSdCppWithLoraRecovery({
      ...sharedParams,
      binPath: primary.binPath,
      prompt: input.prompt.trim(),
    })

    if (!signal?.aborted && !run.ok && !isLoraMismatchFailure(run.stderr) && process.platform === "win32") {
      const cpu = await ensureSdCppBinary("cpu", signal)
      if (cpu.binPath && !signal?.aborted) {
        const cpuRun = await runSdCppWithLoraRecovery({
          ...sharedParams,
          binPath: cpu.binPath,
          prompt: run.prompt,
        })
        run = {
          ...cpuRun,
          skippedLoras: [...new Set([...run.skippedLoras, ...cpuRun.skippedLoras])],
        }
      }
    }

    if (signal?.aborted) {
      await fs.rm(outPath, { force: true }).catch(() => undefined)
      return { ok: false, error: "Image generation cancelled" }
    }

    if (!run.ok) {
      return {
        ok: false,
        error: formatSdCppError(run.stderr),
      }
    }

    const pngBytes = await fs.readFile(outPath)
    const uniqueSkipped = [...new Set(run.skippedLoras)]
    return {
      ok: true,
      engine: "sdcpp",
      seed,
      prompt: run.prompt,
      dataUrl: `data:image/png;base64,${pngBytes.toString("base64")}`,
      savedPath: outPath,
      model: path.basename(ckpt.checkpointPath),
      ...(uniqueSkipped.length > 0 ? { skippedLoras: uniqueSkipped } : {}),
    }
  } finally {
    await lorasResolution.cleanup?.()
  }
}

/** Generates an image locally via Forge, ComfyUI, Ollama Image, or built-in auto-installed sd.cpp engine. */
export const generateLocalImage = (input: LocalImageGenerateInput): Effect.Effect<LocalImageGenerateResult> =>
  Effect.promise(async () => {
    const rawPrompt = input.prompt.trim()
    if (!rawPrompt) return { ok: false, error: "Enter a prompt to generate an image" }
    if (activeGenerationAbort && !activeGenerationAbort.signal.aborted) {
      return { ok: false, error: "Image generation is already in progress" }
    }

    const controller = new AbortController()
    activeGenerationAbort = controller
    setGenerationState({ phase: "preparing", percent: 1, prompt: rawPrompt })

    let initImageCleanup: (() => Promise<void>) | undefined
    try {
      const resolvedInit = await resolveInitImageFile(input)
      initImageCleanup = resolvedInit.cleanup
      const forgeUrl = normalizeHttpRoot(input.forgeUrl, DEFAULT_FORGE_URL)
      const comfyUrl = normalizeHttpRoot(input.comfyUrl, DEFAULT_COMFYUI_URL)
      const ollamaUrl = normalizeHttpRoot(input.ollamaUrl, DEFAULT_OLLAMA_URL)
      const modelsDir = input.modelsDir?.trim() || defaultImageModelsDir()

      const probe = await Effect.runPromise(
        probeImageGenRuntimes({ forgeUrl, comfyUrl, ollamaUrl, modelsDir, extraDirs: input.extraModelDirs }),
      )
      if (controller.signal.aborted) {
        return { ok: false, error: "Image generation cancelled" }
      }
      const preferred = input.engine && input.engine !== "auto" ? input.engine : probe.activeEngine

      if (preferred !== "ollama" && input.autoUnloadVram !== false) {
        await unloadOllamaVram(ollamaUrl)
      }

      const isDiffusion = preferred !== "ollama"
      const prepared = await prepareDiffusionPrompts({
        prompt: rawPrompt,
        negativePrompt: input.negativePrompt,
        applyDefaults: isDiffusion,
        modelName: input.model,
      })

      if (prepared.blocked) {
        setGenerationState({ phase: "error", percent: 0, error: "Prompt blocked by safety policy" })
        return { ok: false, error: "Prompt blocked by safety policy" }
      }
      if (controller.signal.aborted) {
        return { ok: false, error: "Image generation cancelled" }
      }

      const effectiveInput: LocalImageGenerateInput = {
        ...input,
        ...(resolvedInit.path ? { initImagePath: resolvedInit.path } : {}),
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
          const out = await runForgeTxt2Img({ ...effectiveInput, model: matchedForge }, forgeUrl, controller.signal)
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
            const out = await runComfyTxt2Img(effectiveInput, comfyUrl, checkpoint, controller.signal)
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
          const out = await runOllamaImageGen(effectiveInput, ollamaUrl, model, controller.signal)
          result = out.ok ? { ...out, prompt: prepared.prompt } : out
        }
      } else {
        result = await runSdCppTxt2Img(effectiveInput, modelsDir, controller.signal)
      }

      if (result.ok) {
        const actualModel = result.model || input.model?.trim() || undefined
        if (result.savedPath) {
          const renderedEngine: GeneratedAlbumEngine = result.engine ?? "sdcpp"
          await writeGeneratedImageMetadata(result.savedPath, {
            prompt: rawPrompt,
            engine: renderedEngine,
            model: actualModel,
            seed: result.seed,
            width: input.width ? Math.round(input.width) : undefined,
            height: input.height ? Math.round(input.height) : undefined,
            nsfw: isAdultImageContent(rawPrompt, prepared.prompt, actualModel),
            createdAt: Date.now(),
          }).catch(() => undefined)
        }
        setGenerationState({ phase: "done", engine: result.engine, percent: 100, prompt: result.prompt ?? prepared.prompt })
      } else {
        setGenerationState({ phase: "error", percent: 0, error: result.error })
      }
      return result
    } catch (error) {
      const message = controller.signal.aborted
        ? "Image generation cancelled"
        : error instanceof Error
          ? error.message
          : String(error)
      setGenerationState({ phase: "error", percent: 0, error: message })
      return { ok: false, error: message }
    } finally {
      await initImageCleanup?.()
      if (activeGenerationAbort === controller) activeGenerationAbort = undefined
      if (
        generationState.phase === "preparing" ||
        generationState.phase === "downloading" ||
        generationState.phase === "generating"
      ) {
        setGenerationState({ phase: "error", percent: 0, error: "Image generation did not complete" })
      }
    }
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

function createAlbumThumbnailDataUrl(
  nativeImage: { createFromBuffer(buf: Buffer): { getSize(): { width: number }; resize(opts: { width: number; quality?: "good" | "better" | "best" }): { toJPEG(q: number): Buffer } } } | undefined,
  bytes: Buffer,
): string | undefined {
  if (!nativeImage) return undefined
  const img = nativeImage.createFromBuffer(bytes)
  if (img.getSize().width <= 480) return undefined
  const resizedJpg = img.resize({ width: 480, quality: "good" }).toJPEG(82)
  if (resizedJpg.byteLength <= 0 || resizedJpg.byteLength >= bytes.byteLength) return undefined
  return `data:image/jpeg;base64,${resizedJpg.toString("base64")}`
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
    const electronMod = await import("electron").catch(() => undefined)
    const nativeImage = electronMod?.nativeImage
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

      const thumbDataUrl = createAlbumThumbnailDataUrl(nativeImage, bytes)

      items.push({
        id: candidate.fileName,
        fileName: candidate.fileName,
        filePath: candidate.fullPath,
        dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
        ...(thumbDataUrl ? { thumbDataUrl } : {}),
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

/** Finds matching local and downloadable checkpoints compatible with a downloaded LoRA file. */
export const recommendCheckpointsForLora = (input: {
  readonly loraFileName: string
  readonly baseModel?: string
  readonly arch?: ImageWeightArch
  readonly modelsDir?: string
  readonly extraModelDirs?: readonly string[]
  readonly allowAdult?: boolean
  readonly civitaiToken?: string
  readonly limit?: number
}): Effect.Effect<LocalImageLoraRecommendResult> =>
  Effect.promise(async () => {
    const loraName = path.basename(input.loraFileName.trim())
    const modelsDir = input.modelsDir?.trim() || defaultImageModelsDir()
    const weights = await listDownloadedWeights(modelsDir, input.extraModelDirs)
    const directLoraPath = path.join(modelsDir, "loras", loraName)
    const matchedLora = fsSync.existsSync(directLoraPath)
      ? undefined
      : weights.find((file) => file.kind === "lora" && file.name.toLowerCase() === loraName.toLowerCase())
    const loraPath = fsSync.existsSync(directLoraPath) ? directLoraPath : (matchedLora?.path ?? directLoraPath)
    const header = fsSync.existsSync(loraPath) ? await readWeightHeaderInfo(loraPath) : {}
    const civitaiMeta =
      !input.baseModel?.trim() && fsSync.existsSync(loraPath)
        ? await lookupCivitaiByFileHash(loraPath, input.civitaiToken)
        : undefined

    const baseModel =
      input.baseModel?.trim() ||
      civitaiMeta?.baseModel ||
      normalizeBaseModelFromHeader(header.ssBaseModelVersion, input.arch ?? header.arch)
    const arch = input.arch ?? mapBaseModelToArch(baseModel, header.ssBaseModelVersion) ?? header.arch
    const nsfw = Boolean(input.allowAdult || civitaiMeta?.nsfw)
    const localCheckpoint = pickCompatibleLocalCheckpoint(weights, arch, baseModel)?.name
    const limit = Math.max(4, Math.min(16, input.limit ?? 8))
    const baseModels = baseModel ? [baseModel] : undefined

    const primaryRes = baseModels
      ? await fetchCivitaiModels({
          source: nsfw ? "civitai_red" : "civitai",
          kind: "checkpoint",
          baseModels,
          allowAdult: nsfw,
          civitaiToken: input.civitaiToken,
          limit,
        })
      : { items: [] }

    const collected = [...primaryRes.items]
    const runnableCount = collected.filter((item) => isSdCppCompatibleCheckpointCandidate(item.fileName)).length
    if (baseModels && nsfw && runnableCount < 4) {
      const sfwFallback = await fetchCivitaiModels({
        source: "civitai",
        kind: "checkpoint",
        baseModels,
        allowAdult: false,
        civitaiToken: input.civitaiToken,
        limit,
      })
      const seenNames = new Set(collected.map((item) => item.name.toLowerCase()))
      for (const item of sfwFallback.items) {
        if (!seenNames.has(item.name.toLowerCase())) {
          seenNames.add(item.name.toLowerCase())
          collected.push(item)
        }
      }
    }

    if (collected.length === 0 && baseModel) {
      const hfFallback = await fetchHfImageModels({
        search: baseModel,
        kind: "checkpoint",
        limit: 6,
      })
      collected.push(...hfFallback)
    }

    const weightOnly = collected.filter((item) => /\.(safetensors|ckpt|gguf)$/i.test(item.fileName ?? ""))
    weightOnly.sort((a, b) => {
      const aCompat = isSdCppCompatibleCheckpointCandidate(a.fileName) ? 1 : 0
      const bCompat = isSdCppCompatibleCheckpointCandidate(b.fileName) ? 1 : 0
      if (aCompat !== bCompat) return bCompat - aCompat
      return b.downloads - a.downloads
    })

    return {
      loraName,
      ...(baseModel ? { baseModel } : {}),
      ...(arch ? { arch } : {}),
      nsfw,
      ...(localCheckpoint ? { localCheckpoint } : {}),
      items: weightOnly.slice(0, limit),
      ...(primaryRes.error && weightOnly.length === 0 ? { error: primaryRes.error } : {}),
    }
  })
