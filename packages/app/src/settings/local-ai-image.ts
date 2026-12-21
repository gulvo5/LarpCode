import { Option, Schema } from "effect"
import type {
  ImageBaseModelFilter,
  ImageCatalogSort,
  ImageModelKind,
  ImageModelSource,
  ImageWeightArch,
  LocalHardwareProfile,
  LocalImageModel,
} from "@/runtime/platform/platform"
import { formatBytesGiB } from "./local-ai"
import {
  isSdCppReadyCatalogItem,
  matchesImageBaseFilter,
  rankImageCatalogModels,
  scoreImageModel,
} from "./local-ai-image-catalog"

export { isSdCppReadyCatalogItem, matchesImageBaseFilter, rankImageCatalogModels, scoreImageModel }

export const DEFAULT_FORGE_ORIGIN = "http://127.0.0.1:7860"
export const DEFAULT_COMFYUI_ORIGIN = "http://127.0.0.1:8188"
const STORAGE_IMAGE_SETTINGS_KEY = "larpcode.localAi.image.v1"
const STORAGE_ENDPOINTS_KEY = "larpcode.localAi.endpoints.v1"
const STORAGE_CHAT_IMAGE_MODE_KEY = "larpcode.localAi.chatImageMode.v1"
export const CHAT_IMAGE_MODE_EVENT = "larpcode:chat-image-mode"
export const IMAGE_SETTINGS_EVENT = "larpcode:local-image-settings"

export type LocalImageEngineChoice = "auto" | "sdcpp" | "forge" | "comfyui" | "ollama"

export type LocalImageStoredSettings = {
  readonly forgeUrl: string
  readonly comfyUrl: string
  readonly modelsDir: string
  readonly engine: LocalImageEngineChoice
  readonly model: string
  readonly sizePresetId: string
  readonly steps: number
  readonly cfgScale: number
  readonly civitaiToken?: string
  readonly activeLora?: string
  readonly autoPreset?: boolean
  readonly autoUnloadVram?: boolean
  readonly externalDirs?: readonly string[]
}

const DEFAULT_IMAGE_STORED_SETTINGS: LocalImageStoredSettings = {
  forgeUrl: DEFAULT_FORGE_ORIGIN,
  comfyUrl: DEFAULT_COMFYUI_ORIGIN,
  modelsDir: "",
  engine: "auto",
  model: "",
  sizePresetId: "1024x1024",
  steps: 20,
  cfgScale: 7,
  civitaiToken: "",
  activeLora: "",
  autoPreset: true,
  autoUnloadVram: true,
  externalDirs: [],
}

const StoredImageSettingsSchema = Schema.Struct({
  forgeUrl: Schema.optionalKey(Schema.String),
  comfyUrl: Schema.optionalKey(Schema.String),
  modelsDir: Schema.optionalKey(Schema.String),
  engine: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(Schema.String),
  sizePresetId: Schema.optionalKey(Schema.String),
  steps: Schema.optionalKey(Schema.Number),
  cfgScale: Schema.optionalKey(Schema.Number),
  civitaiToken: Schema.optionalKey(Schema.String),
  activeLora: Schema.optionalKey(Schema.String),
  autoPreset: Schema.optionalKey(Schema.Boolean),
  autoUnloadVram: Schema.optionalKey(Schema.Boolean),
  externalDirs: Schema.optionalKey(Schema.Array(Schema.String)),
})

const decodeStoredImageSettings = Schema.decodeUnknownOption(Schema.fromJsonString(StoredImageSettingsSchema))

function readJsonStringField(raw: string, key: string): string | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const match = new RegExp(`"${escaped}":"((?:[^"\\\\]|\\\\.)*)"`).exec(raw)
  if (!match?.[1]) return undefined
  return match[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\")
}

/** Reads persisted local image engine settings shared between Settings and Chat. */
export function readStoredImageSettings(): LocalImageStoredSettings {
  const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_IMAGE_SETTINGS_KEY) : null
  if (!raw) return DEFAULT_IMAGE_STORED_SETTINGS

  const decoded = decodeStoredImageSettings(raw)
  if (Option.isNone(decoded)) return DEFAULT_IMAGE_STORED_SETTINGS
  const parsed = decoded.value
  const engine: LocalImageEngineChoice =
    parsed.engine === "sdcpp" || parsed.engine === "forge" || parsed.engine === "comfyui" || parsed.engine === "ollama"
      ? parsed.engine
      : "auto"

  return {
    forgeUrl: parsed.forgeUrl?.trim() || DEFAULT_FORGE_ORIGIN,
    comfyUrl: parsed.comfyUrl?.trim() || DEFAULT_COMFYUI_ORIGIN,
    modelsDir: parsed.modelsDir?.trim() || "",
    engine,
    model: parsed.model?.trim() || "",
    sizePresetId: parsed.sizePresetId?.trim() || "1024x1024",
    steps: parsed.steps && parsed.steps >= 1 && parsed.steps <= 80 ? Math.round(parsed.steps) : 20,
    cfgScale: parsed.cfgScale && parsed.cfgScale >= 1 && parsed.cfgScale <= 25 ? parsed.cfgScale : 7,
    civitaiToken: parsed.civitaiToken?.trim() || "",
    activeLora: parsed.activeLora?.trim() || "",
    autoPreset: parsed.autoPreset ?? true,
    autoUnloadVram: parsed.autoUnloadVram ?? true,
    externalDirs: [...(parsed.externalDirs ?? [])].map((dir) => dir.trim()).filter(Boolean),
  }
}

/** Persists local image engine settings so Chat uses the same engine/model configuration. */
export function saveStoredImageSettings(next: LocalImageStoredSettings): void {
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(STORAGE_IMAGE_SETTINGS_KEY, JSON.stringify(next))
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(IMAGE_SETTINGS_EVENT))
  }
}

/** Reads whether direct chat-to-local-image mode is currently enabled in composer. */
export function readChatImageMode(): boolean {
  if (typeof localStorage === "undefined") return false
  return localStorage.getItem(STORAGE_CHAT_IMAGE_MODE_KEY) === "1"
}

/** Enables or disables direct chat-to-local-image mode and notifies active composer listeners. */
export function saveChatImageMode(enabled: boolean): void {
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(STORAGE_CHAT_IMAGE_MODE_KEY, enabled ? "1" : "0")
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CHAT_IMAGE_MODE_EVENT))
  }
}

/** Reads configured Ollama base URL from persisted Local AI settings. */
export function readStoredOllamaUrl(): string {
  const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_ENDPOINTS_KEY) : null
  if (!raw) return "http://127.0.0.1:11434"
  return readJsonStringField(raw, "ollamaUrl") || "http://127.0.0.1:11434"
}

const GIB = 1024 * 1024 * 1024
const MIB = 1024 * 1024

const BLOCKED_MINOR_TERMS_RE =
  /\b(minor|minors|underage|loli|lolicon|shota|shotacon|child|children|kid|kids|preteen|toddler|infant|baby|teen|teens|teenager|youngster|juvenile|pedophil\w*|csam|schoolgirl|middle\s*school|elementary\s*school)\b/i

const RU_BLOCKED_MINOR_TERMS_RE =
  /(?:^|[^а-яА-ЯёЁa-zA-Z])(несовершеннолет[а-яА-ЯёЁ]*|малолет[а-яА-ЯёЁ]*|школьниц[а-яА-ЯёЁ]*|школьник[а-яА-ЯёЁ]*|лоли(?:кон[а-яА-ЯёЁ]*)?|шота(?:кон[а-яА-ЯёЁ]*)?|ребен(?:ок|ка|ку|ком|ке)|ребён(?:ок|ка|ку|ком|ке)|подрост(?:ок|ка|ки|ков|кам|ку)|девоч(?:ка|ки|ку|кой|ке|ек)|мальчик(?:а|и|у|ом|ов)?|младен[а-яА-ЯёЁ]*|пубертат[а-яА-ЯёЁ]*|педофил[а-яА-ЯёЁ]*)(?=$|[^а-яА-ЯёЁa-zA-Z])/i

export type ImageVramFit = "optimal" | "tight" | "heavy"

export type ImageSizePreset = {
  readonly id: string
  readonly label: string
  readonly width: number
  readonly height: number
}

export type OllamaImagePreset = {
  readonly tag: string
  readonly name: string
  readonly baseModel: string
  readonly minVramGb: number
  readonly summaryKey: string
}

export const IMAGE_SIZE_PRESETS: readonly ImageSizePreset[] = [
  { id: "1024x1024", label: "1024 × 1024 (1:1)", width: 1024, height: 1024 },
  { id: "832x1216", label: "832 × 1216 (2:3)", width: 832, height: 1216 },
  { id: "1216x832", label: "1216 × 832 (3:2)", width: 1216, height: 832 },
  { id: "768x768", label: "768 × 768 (1:1 Fast)", width: 768, height: 768 },
  { id: "512x512", label: "512 × 512 (SD 1.5)", width: 512, height: 512 },
]

export const OLLAMA_IMAGE_PRESETS: readonly OllamaImagePreset[] = [
  {
    tag: "x/z-image-turbo",
    name: "Tongyi Z-Image Turbo",
    baseModel: "Z-Image",
    minVramGb: 8,
    summaryKey: "settings.localAi.image.ollamaPreset.zImage",
  },
  {
    tag: "x/flux2-klein:4b",
    name: "FLUX.2 Klein 4B",
    baseModel: "FLUX.2",
    minVramGb: 6,
    summaryKey: "settings.localAi.image.ollamaPreset.fluxKlein4b",
  },
  {
    tag: "x/flux2-klein:9b",
    name: "FLUX.2 Klein 9B",
    baseModel: "FLUX.2",
    minVramGb: 10,
    summaryKey: "settings.localAi.image.ollamaPreset.fluxKlein9b",
  },
]

export const FALLBACK_IMAGE_MODELS: readonly LocalImageModel[] = [
  {
    id: "hf:black-forest-labs/FLUX.1-schnell",
    source: "huggingface",
    kind: "diffusion",
    name: "FLUX.1-schnell",
    author: "black-forest-labs",
    baseModel: "Flux.1",
    downloads: 1850000,
    likes: 4900,
    nsfw: false,
    pageUrl: "https://huggingface.co/black-forest-labs/FLUX.1-schnell",
    tags: ["flux", "text-to-image", "fast"],
  },
  {
    id: "hf:Tongyi-MAI/Z-Image-Turbo",
    source: "huggingface",
    kind: "diffusion",
    name: "Z-Image-Turbo",
    author: "Tongyi-MAI",
    baseModel: "Z-Image",
    downloads: 640000,
    likes: 2100,
    nsfw: false,
    pageUrl: "https://huggingface.co/Tongyi-MAI/Z-Image-Turbo",
    ollamaTag: "x/z-image-turbo",
    tags: ["turbo", "bilingual", "text-to-image"],
  },
  {
    id: "hf:Qwen/Qwen-Image",
    source: "huggingface",
    kind: "diffusion",
    name: "Qwen-Image",
    author: "Qwen",
    baseModel: "Qwen-Image",
    downloads: 420000,
    likes: 1850,
    nsfw: false,
    pageUrl: "https://huggingface.co/Qwen/Qwen-Image",
    tags: ["qwen", "typography", "text-to-image"],
  },
  {
    id: "hf:stabilityai/stable-diffusion-xl-base-1.0",
    source: "huggingface",
    kind: "checkpoint",
    name: "stable-diffusion-xl-base-1.0",
    author: "stabilityai",
    baseModel: "SDXL 1.0",
    downloads: 3200000,
    likes: 6100,
    nsfw: false,
    pageUrl: "https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0",
    tags: ["sdxl", "checkpoint", "diffusers"],
  },
  {
    id: "civitai:133005",
    source: "civitai",
    kind: "checkpoint",
    name: "Juggernaut XL",
    author: "KandooAI",
    baseModel: "SDXL 1.0",
    downloads: 1200000,
    likes: 34000,
    nsfw: false,
    pageUrl: "https://civitai.com/models/133005",
    tags: ["photorealistic", "sdxl", "checkpoint"],
  },
  {
    id: "civitai:4201",
    source: "civitai",
    kind: "checkpoint",
    name: "Realistic Vision V6.0 B1",
    author: "SG_161222",
    baseModel: "SD 1.5",
    downloads: 2900000,
    likes: 41000,
    nsfw: false,
    pageUrl: "https://civitai.com/models/4201",
    tags: ["photorealistic", "sd15", "portrait"],
  },
  {
    id: "civitai_red:827184",
    source: "civitai_red",
    kind: "checkpoint",
    name: "WAI-illustrious-SDXL",
    author: "WAI0731",
    baseModel: "Illustrious",
    downloads: 1655842,
    likes: 87445,
    nsfw: true,
    nsfwLevel: 60,
    pageUrl: "https://civitai.red/models/827184",
    tags: ["anime", "illustrious", "18+"],
  },
  {
    id: "civitai_red:6424",
    source: "civitai_red",
    kind: "checkpoint",
    name: "ChilloutMix",
    author: "wind_x",
    baseModel: "SD 1.5",
    downloads: 1170901,
    likes: 80219,
    nsfw: true,
    nsfwLevel: 60,
    pageUrl: "https://civitai.red/models/6424",
    tags: ["photorealistic", "sd15", "18+"],
  },
  {
    id: "civitai_red:2661",
    source: "civitai_red",
    kind: "checkpoint",
    name: "Uber Realistic Porn Merge (URPM-SD1.5)",
    author: "saftle",
    baseModel: "SD 1.5",
    downloads: 675002,
    likes: 35373,
    nsfw: true,
    nsfwLevel: 60,
    pageUrl: "https://civitai.red/models/2661",
    tags: ["photorealistic", "sd15", "18+"],
  },
  {
    id: "civitai_red:140272",
    source: "civitai_red",
    kind: "checkpoint",
    name: "Hassaku XL (Illustrious)",
    author: "Ikena",
    baseModel: "Illustrious",
    downloads: 534546,
    likes: 35235,
    nsfw: true,
    nsfwLevel: 61,
    pageUrl: "https://civitai.red/models/140272",
    tags: ["anime", "illustrious", "18+"],
  },
  {
    id: "civitai_red:341353",
    source: "civitai_red",
    kind: "lora",
    name: "ExpressiveH (Hentai LoRa Style)",
    author: "Expressive",
    baseModel: "Pony",
    downloads: 329982,
    likes: 52225,
    nsfw: true,
    nsfwLevel: 60,
    pageUrl: "https://civitai.red/models/341353",
    tags: ["anime", "pony", "18+"],
  },
  {
    id: "civitai_red:9025",
    source: "civitai_red",
    kind: "lora",
    name: "Nudify XL: Better Bodies",
    author: "creator",
    baseModel: "SDXL 1.0",
    downloads: 373229,
    likes: 19352,
    nsfw: true,
    nsfwLevel: 60,
    pageUrl: "https://civitai.red/models/9025",
    tags: ["sdxl", "style", "18+"],
  },
]

/** Checks strings against the mandatory minor/underage safety blocklist. */
export function hasBlockedImageTerm(...parts: (string | undefined)[]): boolean {
  return parts.some((part) => Boolean(part && (BLOCKED_MINOR_TERMS_RE.test(part) || RU_BLOCKED_MINOR_TERMS_RE.test(part))))
}

/** Filters and ranks image generation models by source, kind, architecture, fit, and safety rules. */
export function filterImageModels(
  items: readonly LocalImageModel[],
  opts: {
    readonly source: "all" | ImageModelSource
    readonly kind: "all" | ImageModelKind
    readonly allowAdult: boolean
    readonly search?: string
    readonly sort?: ImageCatalogSort
    readonly baseFilter?: ImageBaseModelFilter
    readonly fitOnly?: boolean
    readonly sdCppReadyOnly?: boolean
    readonly hardware?: LocalHardwareProfile
  },
): LocalImageModel[] {
  const needle = opts.search?.trim().toLowerCase() ?? ""

  if (needle && hasBlockedImageTerm(needle)) return []

  const baseFilter = opts.baseFilter ?? "all"
  const out: LocalImageModel[] = []

  for (const item of items) {
    if (hasBlockedImageTerm(item.id, item.name, item.author, item.summary, ...item.tags)) continue
    if (!opts.allowAdult && (item.source === "civitai_red" || item.nsfw)) continue
    if (opts.allowAdult && !item.nsfw) continue
    if (opts.source !== "all" && item.source !== opts.source) continue
    if (opts.kind !== "all" && item.kind !== opts.kind) continue
    if (!matchesImageBaseFilter(item, baseFilter)) continue
    if (opts.sdCppReadyOnly && !isSdCppReadyCatalogItem(item)) continue
    if (opts.fitOnly && estimateImageVramFit(opts.hardware, item.sizeBytes, item.baseModel) === "heavy") continue

    if (needle) {
      const hay = `${item.name} ${item.author} ${item.baseModel ?? ""} ${item.tags.join(" ")}`.toLowerCase()
      if (!hay.includes(needle)) continue
    }

    out.push(item)
  }

  return rankImageCatalogModels(out, opts.sort ?? "popular")
}

function estimateBaseModelGb(baseModel?: string): number {
  const lower = baseModel?.toLowerCase() ?? ""

  if (lower.includes("flux") || lower.includes("qwen")) return 8
  if (lower.includes("3.5") || lower.includes("sd3")) return 7
  if (lower.includes("sdxl") || lower.includes("pony") || lower.includes("illustrious")) return 6.5
  if (lower.includes("1.5") || lower.includes("sd15")) return 2.5
  return 5
}

/** Estimates whether an image model fits in detected GPU VRAM or system memory. */
export function estimateImageVramFit(
  hardware: LocalHardwareProfile | undefined,
  sizeBytes?: number,
  baseModel?: string,
): ImageVramFit {
  if (!hardware) return "tight"

  const budgetGb =
    hardware.effectiveVramBytes > 0
      ? hardware.effectiveVramBytes / GIB
      : hardware.ramTotalBytes > 0
        ? (hardware.ramTotalBytes * 0.55) / GIB
        : 0

  if (budgetGb <= 0) return "heavy"

  const weightGb = sizeBytes && sizeBytes > 0 ? sizeBytes / GIB : estimateBaseModelGb(baseModel)
  const neededGb = Math.max(1.5, weightGb * 1.35)

  if (budgetGb >= neededGb * 1.25) return "optimal"
  if (budgetGb >= neededGb * 0.85) return "tight"
  return "heavy"
}

export type ActiveLoraEntry = {
  readonly name: string
  readonly weight: number
}

export type ImageAutoPreset = {
  readonly sizePresetId: string
  readonly steps: number
  readonly cfgScale: number
  readonly profile: string
}

/** Formats a downloaded LoRA filename into a Forge / A1111 prompt tag. */
export function formatLoraPromptTag(fileName: string, weight = 0.8): string {
  const clean = fileName.replace(/\.(safetensors|ckpt|pt|bin|gguf)$/i, "").trim()
  if (!clean) return ""
  const clamped = Math.max(0.1, Math.min(1.5, Math.round(weight * 20) / 20))
  return `<lora:${clean}:${clamped}>`
}

/** Extracts the LoRA weight stem from either `<lora:name:weight>` or a raw filename. */
export function loraTagBaseName(tagOrFileName: string): string {
  const trimmed = tagOrFileName.trim()
  const match = /^<lora:([^:>]+)(?::[^>]*)?>$/i.exec(trimmed)
  const raw = (match?.[1] ?? trimmed).trim()
  return raw.replace(/\.(safetensors|ckpt|pt|bin|gguf)$/i, "").trim()
}

/** Parses single or multiple `<lora:name:weight>` entries from the persisted activeLora string. */
export function parseActiveLoraEntries(raw?: string): ActiveLoraEntry[] {
  const trimmed = raw?.trim() ?? ""
  if (!trimmed) return []

  const entries: ActiveLoraEntry[] = []
  const seen = new Set<string>()

  for (const match of trimmed.matchAll(/<lora:([^:>]+)(?::([0-9]+(?:\.[0-9]+)?))?>/gi)) {
    const name = match[1]?.trim() ?? ""
    const key = name.toLowerCase()
    if (!name || seen.has(key)) continue
    seen.add(key)
    const weightNum = match[2] ? Number(match[2]) : 0.8
    const weight = Number.isFinite(weightNum) ? Math.max(0.1, Math.min(1.5, weightNum)) : 0.8
    entries.push({ name, weight })
  }

  if (entries.length === 0) {
    const fallback = loraTagBaseName(trimmed)
    if (fallback) entries.push({ name: fallback, weight: 0.8 })
  }

  return entries
}

/** Serializes multiple active LoRA entries into a prompt-ready tag list. */
export function formatActiveLoraEntries(entries: readonly ActiveLoraEntry[]): string {
  return entries
    .map((entry) => formatLoraPromptTag(entry.name, entry.weight))
    .filter(Boolean)
    .join(" ")
}

/** Infers checkpoint architecture from metadata or model filename. */
export function inferCheckpointArchFromName(
  modelName: string,
  probedArch?: ImageWeightArch,
): ImageWeightArch | undefined {
  if (probedArch) return probedArch
  const lower = modelName.toLowerCase()
  if (/(flux|z-image|zimage|sd3|qwen|chroma|lumina|schnell)/i.test(lower)) return "dit"
  if (/(sdxl|illustrious|noobai|\bwai\b|pony|juggernaut[_ -]?xl|xl[_.\- ])/i.test(lower)) return "sdxl"
  if (/(sd15|sd1\.5|v1-5|dreamshaper|chillout|urpm|realistic_?vision|epicrealism|meinamix)/i.test(lower)) return "sd15"
  return undefined
}

/** Returns false only when both LoRA and checkpoint architectures are known and mismatch. */
export function isLoraCompatibleWithCheckpoint(
  loraArch: ImageWeightArch | undefined,
  ckptArch: ImageWeightArch | undefined,
): boolean {
  if (!loraArch || !ckptArch) return true
  return loraArch === ckptArch
}

/** Resolves optimal size, denoising steps, and CFG scale for a selected image checkpoint. */
export function resolveAutoPresetForModel(modelName: string, arch?: ImageWeightArch): ImageAutoPreset {
  const effectiveArch = inferCheckpointArchFromName(modelName, arch)
  const lower = modelName.toLowerCase()

  if (/(turbo|schnell|lightning|hyper)/i.test(lower)) {
    return {
      sizePresetId: effectiveArch === "sd15" ? "512x512" : "1024x1024",
      steps: 8,
      cfgScale: /(schnell|turbo)/i.test(lower) ? 1.5 : 2,
      profile: "Turbo",
    }
  }

  if (effectiveArch === "dit") {
    return { sizePresetId: "1024x1024", steps: 20, cfgScale: 2, profile: "Flux / DiT" }
  }

  if (effectiveArch === "sd15") {
    return { sizePresetId: "512x512", steps: 24, cfgScale: 7, profile: "SD 1.5" }
  }

  if (/(illustrious|noobai|\bwai\b|hassaku)/i.test(lower)) {
    return { sizePresetId: "1024x1024", steps: 26, cfgScale: 5.5, profile: "Illustrious" }
  }

  if (/\bpony\b/i.test(lower)) {
    return { sizePresetId: "1024x1024", steps: 25, cfgScale: 6.5, profile: "Pony" }
  }

  return { sizePresetId: "1024x1024", steps: 24, cfgScale: 6.5, profile: "SDXL" }
}

/** Removes any incompatible skipped LoRA tags from the persisted active LoRA string while keeping compatible ones. */
export function disableIncompatibleActiveLora(skippedLoras: readonly string[]): string | undefined {
  if (skippedLoras.length === 0) return undefined
  const stored = readStoredImageSettings()
  const entries = parseActiveLoraEntries(stored.activeLora)
  if (entries.length === 0) return undefined

  const skippedStems = new Set(skippedLoras.map((name) => loraTagBaseName(name).toLowerCase()))
  const removed = entries.filter((entry) => skippedStems.has(entry.name.toLowerCase()))
  if (removed.length === 0) return undefined

  const kept = entries.filter((entry) => !skippedStems.has(entry.name.toLowerCase()))
  saveStoredImageSettings({ ...stored, activeLora: formatActiveLoraEntries(kept) })
  return removed.map((entry) => entry.name).join(", ")
}

/** Formats model weight file size concisely in MB or GB. */
export function formatImageFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return ""
  if (bytes < GIB) return `${Math.max(1, Math.round(bytes / MIB))} MB`
  return formatBytesGiB(bytes)
}
