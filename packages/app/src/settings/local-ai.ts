import type {
  LocalGgufFileInfo,
  LocalHardwareProfile,
  LocalHuggingFaceModel,
  LocalRuntimesProbe,
} from "@/runtime/platform/platform"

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
}

export type LocalHardwareAdvice = {
  readonly tier: LocalHardwareTier
  readonly primaryGpuName: string | undefined
  readonly recommendedId: string
  readonly evaluations: readonly EvaluatedLocalModel[]
  readonly topPick: EvaluatedLocalModel
}

const QUANT_BPW = new Map<string, number>([
  ["Q8_0", 8.5],
  ["UD-Q8_K_XL", 8.5],
  ["Q6_K", 6.6],
  ["UD-Q6_K_XL", 6.6],
  ["Q5_K_M", 5.7],
  ["UD-Q5_K_XL", 5.7],
  ["Q5_K_S", 5.4],
  ["Q5_0", 5.4],
  ["Q5_1", 5.6],
  ["UD-Q4_K_XL", 5.05],
  ["Q4_K_M", 4.85],
  ["Q4_K_S", 4.6],
  ["IQ4_NL", 4.55],
  ["Q4_0", 4.5],
  ["MXFP4_MOE", 4.5],
  ["MXFP4", 4.5],
  ["IQ4_XS", 4.28],
  ["Q3_K_L", 4.15],
  ["Q3_K_M", 3.9],
  ["UD-IQ3_S", 3.55],
  ["IQ3_M", 3.7],
  ["IQ3_S", 3.5],
  ["Q3_K_S", 3.5],
  ["UD-IQ2_M", 2.85],
  ["IQ2_M", 2.85],
  ["IQ2_S", 2.65],
  ["UD-IQ2_XS", 2.55],
  ["IQ2_XS", 2.55],
  ["Q2_K", 2.75],
  ["UD-IQ1_M", 2.0],
  ["UD-IQ1_S", 1.85],
])

const QUANT_PREFERENCE = [
  "Q4_K_M",
  "UD-Q4_K_XL",
  "IQ4_NL",
  "Q4_0",
  "IQ4_XS",
  "MXFP4_MOE",
  "Q5_K_M",
  "Q3_K_M",
  "UD-IQ3_S",
  "IQ3_S",
  "Q6_K",
  "UD-IQ2_M",
  "IQ2_M",
  "Q8_0",
  "UD-IQ2_XS",
  "IQ2_XS",
] as const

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

function estimateBytesForQuant(paramsB: number, quant: string): {
  readonly downloadBytes: number
  readonly requiredVramBytes: number
  readonly requiredRamBytes: number
} {
  const bpw = QUANT_BPW.get(quant.toUpperCase()) ?? 4.85
  const downloadBytes = Math.max(Math.round(0.4 * GIB), Math.round(((paramsB * 1e9 * bpw) / 8) * 1.04))
  const overhead = paramsB >= 20 ? 1.4 * GIB : 0.7 * GIB
  const requiredVramBytes = Math.round(downloadBytes * 1.12 + overhead)
  const requiredRamBytes = Math.round(downloadBytes * 1.24 + 2.0 * GIB)

  return { downloadBytes, requiredVramBytes, requiredRamBytes }
}

function chooseQuantForHardware(quants: readonly string[], paramsB: number, hardware: LocalHardwareProfile): string {
  const available = new Set(quants.map((q) => q.toUpperCase()))
  const ordered = QUANT_PREFERENCE.filter((q) => available.has(q))
  const candidates = ordered.length > 0 ? ordered : quants
  const healthy = candidates.filter((q) => !/(?:IQ[12]|Q2_K)/i.test(q))
  const primaryList = healthy.length > 0 ? healthy : candidates
  const vram = hardware.effectiveVramBytes
  const hybridBudget = vram >= 3.5 * GIB ? vram * 0.85 + hardware.ramTotalBytes * 0.56 : hardware.ramTotalBytes * 0.65

  for (const quant of primaryList) {
    const est = estimateBytesForQuant(paramsB, quant)

    if (vram > 0 && est.requiredVramBytes <= vram) return quant
  }

  for (const quant of primaryList) {
    const est = estimateBytesForQuant(paramsB, quant)

    if (est.requiredVramBytes <= hybridBudget) return quant
  }

  for (const quant of candidates) {
    const est = estimateBytesForQuant(paramsB, quant)

    if ((vram > 0 && est.requiredVramBytes <= vram) || est.requiredVramBytes <= hybridBudget) return quant
  }

  return primaryList[0] ?? "Q4_K_M"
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
  const paramsB = Math.max(0.5, Number((hf.paramsTotal / 1e9).toFixed(1)))
  const activeParamsB = hf.activeParamsTotal ? Math.max(0.5, Number((hf.activeParamsTotal / 1e9).toFixed(1))) : paramsB
  const isMoe = activeParamsB < paramsB * 0.7 || /-A\d+B/i.test(hf.name)
  const quant = chooseQuantForHardware(hf.quants, paramsB, hardware)
  const mem = estimateBytesForQuant(paramsB, quant)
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
    downloadBytes: mem.downloadBytes,
    requiredVramBytes: mem.requiredVramBytes,
    requiredRamBytes: mem.requiredRamBytes,
    contextLength: hf.contextLength ?? 131_072,
    downloads: hf.downloads,
    likes: hf.likes,
    architecture: hf.architecture,
    source: "huggingface",
    capabilities: { coding, tools, reasoning, vision },
    popularityRank: Math.min(100, Math.round(Math.log10(Math.max(10, hf.downloads)) * 13)),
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

export function evaluateLocalModel(
  entry: LocalModelCatalogEntry,
  hardware: LocalHardwareProfile,
  installedTags: readonly string[],
): EvaluatedLocalModel {
  const vram = hardware.effectiveVramBytes
  const ram = hardware.ramTotalBytes
  const usableCpuRam = ram * 0.74
  const hybridTotalBudget = vram * 0.92 + ram * 0.68
  const installed = isModelTagInstalled(entry.id, installedTags)
  const hasDiskSpace = hardware.diskFreeBytes <= 0 || hardware.diskFreeBytes >= entry.downloadBytes * 1.15
  const capBonus =
    (entry.capabilities.coding ? 16 : 0) +
    (entry.capabilities.tools ? 16 : 0) +
    (entry.capabilities.reasoning ? 10 : 0)
  const effectiveSpeedParams = entry.isMoe ? entry.activeParamsB * 1.45 : entry.paramsB
  const capabilityScore = Math.min(36, entry.paramsB * 1.5) + entry.popularityRank * 0.35

  if (vram > 0 && vram >= entry.requiredVramBytes) {
    const headroomRatio = vram / entry.requiredVramBytes
    const minOptimalParams = vram >= 21 * GIB ? 14 : vram >= 10.2 * GIB ? 9 : vram >= 5.5 * GIB ? 7 : 3
    const isOptimal = headroomRatio >= 1.05 && entry.paramsB >= minOptimalParams
    const fit: LocalModelFit = isOptimal ? "optimal" : "good"
    const executionMode: LocalExecutionMode = hardware.unifiedMemory ? "unified" : "gpu"
    const score = (fit === "optimal" ? 330 : 245) + capabilityScore + capBonus

    return { entry, fit, executionMode, hasDiskSpace, installed, score }
  }

  if (vram >= 3.5 * GIB && hybridTotalBudget >= entry.requiredVramBytes && ram >= entry.downloadBytes * 0.85) {
    const moeFriendly = entry.isMoe && vram >= 5.5 * GIB && entry.activeParamsB <= 6
    const denseFriendly = vram >= entry.requiredVramBytes * 0.4 && ram >= entry.requiredRamBytes * 0.85
    const fit: LocalModelFit = moeFriendly || denseFriendly ? "good" : "tight"
    const moeBonus = entry.isMoe ? 28 : 0
    const score = (fit === "good" ? 265 : 170) + moeBonus + capabilityScore * 0.85 + capBonus * 0.7

    return { entry, fit, executionMode: "hybrid", hasDiskSpace, installed, score }
  }

  if (usableCpuRam >= entry.requiredVramBytes && ram >= entry.requiredRamBytes * 0.9) {
    const fastOnCpu = effectiveSpeedParams <= 9.5 && ram >= entry.requiredRamBytes * 1.1
    const fit: LocalModelFit = fastOnCpu ? "good" : "tight"
    const score = (fit === "good" ? 210 : 140) + capabilityScore * 0.7 + capBonus

    return { entry, fit, executionMode: "cpu", hasDiskSpace, installed, score }
  }

  if (ram >= entry.requiredRamBytes * 0.88 && effectiveSpeedParams <= 4.5) {
    return {
      entry,
      fit: "tight",
      executionMode: "cpu",
      hasDiskSpace,
      installed,
      score: 120 + capabilityScore,
    }
  }

  return {
    entry,
    fit: "too_heavy",
    executionMode: "insufficient",
    hasDiskSpace,
    installed,
    score: entry.popularityRank * 0.05,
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
