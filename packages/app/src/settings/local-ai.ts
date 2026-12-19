import type {
  LocalGgufFileInfo,
  LocalHardwareProfile,
  LocalHuggingFaceModel,
  LocalRuntimesProbe,
} from "@/runtime/platform/platform"
import { analyzeWithLlmFit, type LlmFitAnalysis, type LlmFitScoreComponents } from "./llmfit-engine"

export type DownloadedLocalModel = {
  readonly key: string
  readonly source: "ollama" | "lmstudio" | "provider" | "gguf"
  readonly label: string
  readonly providerID?: string
  readonly modelID?: string
  readonly providerName?: string
  readonly sizeBytes?: number
  readonly detail?: string
  readonly filePath?: string
  readonly connected?: boolean
  readonly loaded?: boolean
}

export const DEFAULT_OLLAMA_ORIGIN = "http://127.0.0.1:11434"
export const DEFAULT_LMSTUDIO_ORIGIN = "http://127.0.0.1:1234"

const GIB = 1024 * 1024 * 1024

export type LocalModelCategory = "all" | "qwen" | "deepseek" | "coding" | "reasoning"

export type LocalModelFamily = "qwen" | "deepseek" | "gemma" | "llama" | "gpt" | "other"

export type LocalModelFit = "optimal" | "good" | "tight" | "too_heavy"

export type LocalExecutionMode = "gpu" | "unified" | "hybrid" | "cpu" | "insufficient"

export type LocalHardwareTier = "entry" | "laptop" | "midrange_gpu" | "high_gpu" | "workstation"

export type LocalModelCatalogEntry = {
  readonly id: string
  readonly hfRepo?: string
  readonly name: string
  readonly author: string
  readonly family: LocalModelFamily
  readonly category: Exclude<LocalModelCategory, "all" | "qwen" | "deepseek"> | "general"
  readonly paramsB: number
  readonly activeParamsB: number
  readonly isMoe: boolean
  readonly quantization: string
  readonly downloadBytes: number
  readonly requiredVramBytes: number
  readonly requiredRamBytes: number
  readonly contextLength: number
  readonly downloads: number
  readonly likes: number
  readonly architecture?: string
  readonly source: "huggingface" | "builtin"
  readonly capabilities: {
    readonly coding: boolean
    readonly tools: boolean
    readonly reasoning: boolean
    readonly vision: boolean
  }
  readonly popularityRank: number
  readonly summaryText?: string
  readonly llmfitAnalysis?: LlmFitAnalysis
  readonly descriptionKey?:
    | "settings.localAi.catalog.qwen35_4b"
    | "settings.localAi.catalog.gemma4_e4b"
    | "settings.localAi.catalog.qwen35_9b"
    | "settings.localAi.catalog.gemma4_12b"
    | "settings.localAi.catalog.gemma4_26b"
    | "settings.localAi.catalog.qwen38_27b"
    | "settings.localAi.catalog.qwen36_35b"
    | "settings.localAi.catalog.qwen4_35b"
    | "settings.localAi.catalog.deepseek_v41"
    | "settings.localAi.catalog.deepseek_r1_8b"
}

export type EvaluatedLocalModel = {
  readonly entry: LocalModelCatalogEntry
  readonly fit: LocalModelFit
  readonly executionMode: LocalExecutionMode
  readonly hasDiskSpace: boolean
  readonly installed: boolean
  readonly score: number
  readonly estimatedTps?: number
  readonly utilizationPct?: number
  readonly scoreComponents?: LlmFitScoreComponents
  readonly usableContext?: number
}

export type LocalHardwareAdvice = {
  readonly tier: LocalHardwareTier
  readonly primaryGpuName: string | undefined
  readonly recommendedId: string
  readonly evaluations: readonly EvaluatedLocalModel[]
  readonly topPick: EvaluatedLocalModel
}

const FALLBACK_HF_MODELS: readonly LocalHuggingFaceModel[] = [
  {
    id: "unsloth/Qwen4-35B-A3B-GGUF",
    author: "unsloth",
    name: "Qwen4-35B-A3B-GGUF",
    downloads: 36_286_946,
    likes: 4249,
    paramsTotal: 35_896_231_808,
    activeParamsTotal: 3_000_000_000,
    architecture: "qwen4exp",
    contextLength: 1_048_576,
    tags: ["gguf", "qwen", "conversational"],
    quants: ["Q4_K_M", "UD-IQ3_S", "UD-IQ2_M", "Q8_0"],
  },
  {
    id: "unsloth/Qwen3.8-27B-GGUF",
    author: "unsloth",
    name: "Qwen3.8-27B-GGUF",
    downloads: 9_234_485,
    likes: 6232,
    paramsTotal: 27_320_697_856,
    architecture: "qwen35",
    contextLength: 262_144,
    tags: ["gguf", "qwen3_5", "conversational"],
    quants: ["Q4_0", "Q4_K_M", "Q8_0", "IQ4_XS", "Q3_K_M"],
  },
  {
    id: "unsloth/Qwen3.6-35B-A3B-GGUF",
    author: "unsloth",
    name: "Qwen3.6-35B-A3B-GGUF",
    downloads: 2_299_399,
    likes: 1883,
    paramsTotal: 34_700_000_000,
    activeParamsTotal: 3_000_000_000,
    architecture: "qwen35moe",
    contextLength: 262_144,
    tags: ["gguf", "qwen", "conversational"],
    quants: ["MXFP4_MOE", "UD-IQ4_NL", "UD-IQ3_S", "UD-IQ2_M", "Q8_0"],
  },
  {
    id: "unsloth/gemma-4-26B-A4B-it-GGUF",
    author: "unsloth",
    name: "gemma-4-26B-A4B-it-GGUF",
    downloads: 6_185_830,
    likes: 1417,
    paramsTotal: 25_200_000_000,
    activeParamsTotal: 4_000_000_000,
    architecture: "gemma4",
    contextLength: 262_144,
    tags: ["gguf", "gemma4", "conversational"],
    quants: ["Q4_K_M", "IQ4_XS", "Q3_K_M", "Q8_0"],
  },
  {
    id: "unsloth/Qwen3.5-9B-GGUF",
    author: "unsloth",
    name: "Qwen3.5-9B-GGUF",
    downloads: 3_487_165,
    likes: 1207,
    paramsTotal: 9_000_000_000,
    architecture: "qwen35",
    contextLength: 262_144,
    tags: ["gguf", "qwen3_5", "conversational"],
    quants: ["Q4_K_M", "Q4_0", "IQ4_XS", "Q5_K_M", "Q8_0"],
  },
  {
    id: "unsloth/gemma-4-12b-it-GGUF",
    author: "unsloth",
    name: "gemma-4-12b-it-GGUF",
    downloads: 2_278_273,
    likes: 1012,
    paramsTotal: 11_900_000_000,
    architecture: "gemma4",
    contextLength: 131_072,
    tags: ["gguf", "gemma4", "conversational"],
    quants: ["Q4_K_M", "IQ4_XS", "Q5_K_M", "Q3_K_M"],
  },
  {
    id: "unsloth/gemma-4-E4B-it-GGUF",
    author: "unsloth",
    name: "gemma-4-E4B-it-GGUF",
    downloads: 1_052_054,
    likes: 728,
    paramsTotal: 7_500_000_000,
    activeParamsTotal: 4_000_000_000,
    architecture: "gemma4",
    contextLength: 131_072,
    tags: ["gguf", "gemma4", "conversational"],
    quants: ["Q4_K_M", "Q5_K_M", "Q8_0"],
  },
  {
    id: "unsloth/Qwen3.5-4B-GGUF",
    author: "unsloth",
    name: "Qwen3.5-4B-GGUF",
    downloads: 1_957_580,
    likes: 659,
    paramsTotal: 4_200_000_000,
    architecture: "qwen35",
    contextLength: 262_144,
    tags: ["gguf", "qwen3_5", "conversational"],
    quants: ["Q4_K_M", "Q5_K_M", "Q8_0"],
  },
  {
    id: "unsloth/DeepSeek-V4.1-Flash-1214-GGUF",
    author: "unsloth",
    name: "DeepSeek-V4.1-Flash-1214-GGUF",
    downloads: 1_274_213,
    likes: 400,
    paramsTotal: 748_494_643_824,
    architecture: "deepseek41",
    contextLength: 1_048_576,
    tags: ["gguf", "deepseek", "conversational"],
    quants: ["UD-IQ2_M", "Q4_K_M", "Q8_0"],
  },
  {
    id: "unsloth/DeepSeek-R1-0528-Qwen3-8B-GGUF",
    author: "unsloth",
    name: "DeepSeek-R1-0528-Qwen3-8B-GGUF",
    downloads: 890_000,
    likes: 420,
    paramsTotal: 8_200_000_000,
    architecture: "qwen3",
    contextLength: 131_072,
    tags: ["gguf", "deepseek", "reasoning", "conversational"],
    quants: ["Q4_K_M", "Q5_K_M", "Q8_0"],
  },
]

function detectModelFamily(id: string, arch?: string): LocalModelFamily {
  const lower = `${id} ${arch ?? ""}`.toLowerCase()

  if (lower.includes("deepseek")) return "deepseek"

  if (lower.includes("qwen")) return "qwen"

  if (lower.includes("gemma")) return "gemma"

  if (lower.includes("llama")) return "llama"

  if (lower.includes("gpt-oss") || lower.includes("gpt")) return "gpt"

  return "other"
}

function formatDisplayTitle(repoName: string): string {
  return repoName.replace(/-GGUF$/i, "").replace(/-/g, " ")
}

function buildDescriptionKey(id: string): LocalModelCatalogEntry["descriptionKey"] {
  const lower = id.toLowerCase()

  if (lower.includes("qwen4-35b")) return "settings.localAi.catalog.qwen4_35b"

  if (lower.includes("qwen3.8")) return "settings.localAi.catalog.qwen38_27b"

  if (lower.includes("qwen3.6")) return "settings.localAi.catalog.qwen36_35b"

  if (lower.includes("qwen3.5-9b")) return "settings.localAi.catalog.qwen35_9b"

  if (lower.includes("qwen3.5-4b")) return "settings.localAi.catalog.qwen35_4b"

  if (lower.includes("gemma-4-26b")) return "settings.localAi.catalog.gemma4_26b"

  if (lower.includes("gemma-4-12b")) return "settings.localAi.catalog.gemma4_12b"

  if (lower.includes("gemma-4-e4b")) return "settings.localAi.catalog.gemma4_e4b"

  if (lower.includes("deepseek-v4")) return "settings.localAi.catalog.deepseek_v41"

  if (lower.includes("deepseek")) return "settings.localAi.catalog.deepseek_r1_8b"

  return undefined
}

export function buildCatalogEntryFromHfModel(
  hf: LocalHuggingFaceModel,
  hardware: LocalHardwareProfile,
): LocalModelCatalogEntry {
  const analysis = analyzeWithLlmFit({ hf, hardware })
  const paramsB = Math.max(0.5, Number((hf.paramsTotal / 1e9).toFixed(1)))
  const activeParamsB = hf.activeParamsTotal ? Math.max(0.5, Number((hf.activeParamsTotal / 1e9).toFixed(1))) : paramsB
  const isMoe = activeParamsB < paramsB * 0.7 || /-A\d+B/i.test(hf.name)
  const quant = analysis.bestQuant
  const family = detectModelFamily(hf.id, hf.architecture)
  const lower = `${hf.id} ${hf.tags.join(" ")}`.toLowerCase()
  const coding = /coder|code|qwen|deepseek|gpt|devstral|codestral/.test(lower)
  const reasoning = /deepseek|r1|qwen3|qwen4|qwq|gemma-4|think|reason/.test(lower)
  const vision = /vl\b|vision|gemma-4|qwen3\.5|qwen3\.8|qwen4/.test(lower)
  const tools = family === "qwen" || family === "gemma" || family === "gpt" || coding

  return {
    id: `hf.co/${hf.id}:${quant}`,
    hfRepo: hf.id,
    name: formatDisplayTitle(hf.name),
    author: hf.author,
    family,
    category: reasoning && !coding ? "reasoning" : coding ? "coding" : "general",
    paramsB,
    activeParamsB,
    isMoe,
    quantization: quant,
    downloadBytes: analysis.downloadBytes,
    requiredVramBytes: analysis.requiredVramBytes,
    requiredRamBytes: analysis.requiredRamBytes,
    contextLength: hf.contextLength ?? 131_072,
    downloads: hf.downloads,
    likes: hf.likes,
    architecture: hf.architecture,
    source: "huggingface",
    capabilities: { coding, tools, reasoning, vision },
    popularityRank: Math.min(100, Math.round(Math.log10(Math.max(10, hf.downloads)) * 13)),
    llmfitAnalysis: analysis,
    descriptionKey: buildDescriptionKey(hf.id),
  }
}

export const DEFAULT_LOCAL_HARDWARE_PLACEHOLDER: LocalHardwareProfile = {
  platform: "win32",
  arch: "x64",
  cpuName: "CPU",
  cpuCores: 8,
  ramTotalBytes: 16 * GIB,
  ramFreeBytes: 8 * GIB,
  diskFreeBytes: 100 * GIB,
  diskPath: "C:\\",
  unifiedMemory: false,
  effectiveVramBytes: 8 * GIB,
  gpus: [],
}

export const LOCAL_MODEL_CATALOG: readonly LocalModelCatalogEntry[] = FALLBACK_HF_MODELS.map((item) =>
  buildCatalogEntryFromHfModel(item, DEFAULT_LOCAL_HARDWARE_PLACEHOLDER),
)

export function formatBytesGiB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 GB"

  const gib = bytes / GIB

  if (gib >= 100) return `${Math.round(gib)} GB`

  return `${gib.toFixed(1)} GB`
}

export function formatDownloadCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0"

  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`

  if (count >= 1_000) return `${Math.round(count / 1_000)}K`

  return String(Math.round(count))
}

export function isModelTagInstalled(tag: string, installedTags: readonly string[]): boolean {
  const lower = tag.trim().toLowerCase()
  const baseNoQuant = lower.replace(/:[^/]+$/, "")

  return installedTags.some((item) => {
    const candidate = item.trim().toLowerCase()

    if (candidate === lower) return true

    if (candidate === `${lower}:latest` || `${candidate}:latest` === lower) return true

    const candidateBase = candidate.replace(/:[^/]+$/, "")

    if (baseNoQuant.startsWith("hf.co/") && candidateBase === baseNoQuant) return true

    return false
  })
}

export function isValidModelTag(tag: string): boolean {
  const trimmed = tag.trim()

  if (trimmed.length < 2 || trimmed.length > 160) return false

  return /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*(?::[a-zA-Z0-9._-]+)?$/.test(trimmed)
}

export function classifyHardwareTier(hardware: LocalHardwareProfile): LocalHardwareTier {
  const vram = hardware.effectiveVramBytes
  const ram = hardware.ramTotalBytes

  if (vram >= 22 * GIB) return "workstation"

  if (vram >= 10.5 * GIB) return "high_gpu"

  if (vram >= 5.5 * GIB) return "midrange_gpu"

  if (ram >= 11 * GIB) return "laptop"

  return "entry"
}

function fitOrder(fit: LocalModelFit): number {
  switch (fit) {
    case "optimal":
      return 0
    case "good":
      return 1
    case "tight":
      return 2
    case "too_heavy":
      return 3
  }
}

function mapLlmFitLevel(level: LlmFitAnalysis["fitLevel"]): LocalModelFit {
  switch (level) {
    case "perfect":
      return "optimal"
    case "good":
      return "good"
    case "marginal":
      return "tight"
    case "too_tight":
      return "too_heavy"
  }
}

function mapLlmFitExecutionMode(analysis: LlmFitAnalysis, hardware: LocalHardwareProfile): LocalExecutionMode {
  if (analysis.fitLevel === "too_tight") return "insufficient"
  if (analysis.runMode === "gpu") return hardware.unifiedMemory ? "unified" : "gpu"
  if (analysis.runMode === "moe_offload" || analysis.runMode === "cpu_offload") return "hybrid"
  return "cpu"
}

export function evaluateLocalModel(
  entry: LocalModelCatalogEntry,
  hardware: LocalHardwareProfile,
  installedTags: readonly string[],
): EvaluatedLocalModel {
  const analysis =
    entry.llmfitAnalysis ??
    analyzeWithLlmFit({
      hf: {
        id: entry.hfRepo ?? entry.id.replace(/^hf\.co\//i, "").replace(/:[^/]+$/, ""),
        author: entry.author,
        name: entry.name,
        downloads: entry.downloads,
        likes: entry.likes,
        paramsTotal: Math.round(entry.paramsB * 1e9),
        activeParamsTotal: entry.isMoe ? Math.round(entry.activeParamsB * 1e9) : undefined,
        architecture: entry.architecture,
        contextLength: entry.contextLength,
        tags: [
          entry.capabilities.coding ? "coding" : "",
          entry.capabilities.reasoning ? "reasoning" : "",
          entry.capabilities.vision ? "vision" : "",
        ].filter(Boolean),
        quants: [entry.quantization],
      },
      hardware,
    })

  const fit = mapLlmFitLevel(analysis.fitLevel)
  const executionMode = mapLlmFitExecutionMode(analysis, hardware)
  const installed = isModelTagInstalled(entry.id, installedTags)
  const hasDiskSpace = hardware.diskFreeBytes <= 0 || hardware.diskFreeBytes >= entry.downloadBytes * 1.15
  const score = analysis.score + entry.popularityRank * 0.05

  return {
    entry,
    fit,
    executionMode,
    hasDiskSpace,
    installed,
    score,
    estimatedTps: analysis.estimatedTps,
    utilizationPct: Number.isFinite(analysis.utilizationPct) ? Math.round(analysis.utilizationPct) : undefined,
    scoreComponents: analysis.scoreComponents,
    usableContext: analysis.usableContext,
  }
}

export function evaluateLocalHardwareCatalog(
  hardware: LocalHardwareProfile,
  installedTags: readonly string[],
  hfModels?: readonly LocalHuggingFaceModel[],
): LocalHardwareAdvice {
  const tier = classifyHardwareTier(hardware)
  const sourceModels = hfModels && hfModels.length > 0 ? hfModels : FALLBACK_HF_MODELS
  const catalog = sourceModels.map((item) => buildCatalogEntryFromHfModel(item, hardware))
  const evaluations = catalog
    .map((entry) => evaluateLocalModel(entry, hardware, installedTags))
    .toSorted((a, b) => {
      const fitDiff = fitOrder(a.fit) - fitOrder(b.fit)

      if (fitDiff !== 0) return fitDiff

      return b.score - a.score
    })

  const diskEligible = evaluations.find((item) => item.fit !== "too_heavy" && item.hasDiskSpace)
  const runnable = evaluations.find((item) => item.fit !== "too_heavy")
  const topPick = diskEligible ?? runnable ?? evaluations[0]
  const primaryGpu = hardware.gpus.find((gpu) => gpu.dedicated) ?? hardware.gpus[0]

  return {
    tier,
    primaryGpuName: primaryGpu?.name,
    recommendedId: topPick.entry.id,
    evaluations,
    topPick,
  }
}

export function isLocalProviderEndpoint(input: {
  readonly providerID: string
  readonly providerName?: string
  readonly apiUrl?: string
}): boolean {
  const id = input.providerID.toLowerCase()

  if (id === "ollama" || id === "lmstudio") return true

  const name = (input.providerName ?? "").toLowerCase()

  if (/\b(?:local|ollama|lm studio|lmstudio|llama\.cpp|llamacpp)\b/.test(name)) return true

  const url = (input.apiUrl ?? "").toLowerCase()

  return /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?/i.test(url)
}

export function collectDownloadedLocalModels(input: {
  readonly probe?: LocalRuntimesProbe
  readonly connectedLocal?: readonly {
    readonly providerID: string
    readonly providerName: string
    readonly modelID: string
    readonly modelName: string
  }[]
  readonly extraGgufFiles?: readonly LocalGgufFileInfo[]
}): readonly DownloadedLocalModel[] {
  const results: DownloadedLocalModel[] = []
  const connectedKeys = new Set(
    (input.connectedLocal ?? []).map((item) => `${item.providerID}:${item.modelID}`),
  )

  for (const model of input.probe?.ollama.models ?? []) {
    const key = `ollama:${model.name}`
    const detail = [model.parameterSize, model.quantization].filter(Boolean).join(" · ")
    results.push({
      key,
      source: "ollama",
      label: model.name,
      providerID: "ollama",
      modelID: model.name,
      providerName: "Ollama",
      sizeBytes: model.sizeBytes > 0 ? model.sizeBytes : undefined,
      detail: detail || undefined,
      connected: connectedKeys.has(key),
      loaded: input.probe?.ollama.runningModels.includes(model.name) ?? false,
    })
  }

  for (const model of input.probe?.lmstudio.models ?? []) {
    const key = `lmstudio:${model.id}`
    const detail = [
      model.architecture,
      model.contextLength ? `${Math.round(model.contextLength / 1024)}K ctx` : undefined,
    ]
      .filter(Boolean)
      .join(" · ")
    results.push({
      key,
      source: "lmstudio",
      label: model.name || model.id,
      providerID: "lmstudio",
      modelID: model.id,
      providerName: "LM Studio",
      detail: detail || model.id,
      connected: connectedKeys.has(key),
      loaded: model.loaded,
    })
  }

  const knownKeys = new Set(results.map((item) => item.key))

  for (const item of input.connectedLocal ?? []) {
    const key = `${item.providerID}:${item.modelID}`

    if (knownKeys.has(key)) continue

    knownKeys.add(key)
    results.push({
      key,
      source: "provider",
      label: item.modelName || item.modelID,
      providerID: item.providerID,
      modelID: item.modelID,
      providerName: item.providerName,
      detail: item.modelID !== item.modelName ? item.modelID : item.providerName,
      connected: true,
    })
  }

  const seenPaths = new Set<string>()
  const ggufs = [...(input.extraGgufFiles ?? []), ...(input.probe?.ggufFiles ?? [])]

  for (const file of ggufs) {
    const normalizedPath = file.path.trim()

    if (!normalizedPath || seenPaths.has(normalizedPath)) continue

    seenPaths.add(normalizedPath)
    results.push({
      key: `gguf:${normalizedPath}`,
      source: "gguf",
      label: file.name,
      sizeBytes: file.sizeBytes > 0 ? file.sizeBytes : undefined,
      filePath: normalizedPath,
      detail: normalizedPath,
    })
  }

  return results
}
