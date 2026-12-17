import type { LocalHardwareProfile } from "@/runtime/platform/platform"

export const DEFAULT_OLLAMA_ORIGIN = "http://127.0.0.1:11434"
export const DEFAULT_LMSTUDIO_ORIGIN = "http://127.0.0.1:1234"

const GIB = 1024 * 1024 * 1024

export type LocalModelCategory = "coding" | "reasoning" | "general"

export type LocalModelFit = "optimal" | "good" | "tight" | "too_heavy"

export type LocalExecutionMode = "gpu" | "unified" | "hybrid" | "cpu" | "insufficient"

export type LocalHardwareTier = "entry" | "laptop" | "midrange_gpu" | "high_gpu" | "workstation"

export type LocalModelCatalogEntry = {
  readonly id: string
  readonly name: string
  readonly family: "qwen" | "llama" | "deepseek" | "gemma" | "phi"
  readonly category: LocalModelCategory
  readonly paramsB: number
  readonly quantization: string
  readonly downloadBytes: number
  readonly requiredVramBytes: number
  readonly requiredRamBytes: number
  readonly contextLength: number
  readonly capabilities: {
    readonly coding: boolean
    readonly tools: boolean
    readonly reasoning: boolean
    readonly vision: boolean
  }
  readonly popularityRank: number
  readonly descriptionKey:
    | "settings.localAi.catalog.qwen25coder15b"
    | "settings.localAi.catalog.qwen25coder3b"
    | "settings.localAi.catalog.qwen25coder7b"
    | "settings.localAi.catalog.qwen3_8b"
    | "settings.localAi.catalog.llama31_8b"
    | "settings.localAi.catalog.deepseekr1_8b"
    | "settings.localAi.catalog.gemma3_12b"
    | "settings.localAi.catalog.qwen25coder14b"
    | "settings.localAi.catalog.phi4_14b"
    | "settings.localAi.catalog.deepseekr1_14b"
    | "settings.localAi.catalog.qwen3_32b"
    | "settings.localAi.catalog.qwen25coder32b"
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

export const LOCAL_MODEL_CATALOG: readonly LocalModelCatalogEntry[] = [
  {
    id: "qwen2.5-coder:1.5b",
    name: "Qwen 2.5 Coder 1.5B",
    family: "qwen",
    category: "coding",
    paramsB: 1.5,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(1.0 * GIB),
    requiredVramBytes: Math.round(2.0 * GIB),
    requiredRamBytes: Math.round(4.0 * GIB),
    contextLength: 32768,
    capabilities: { coding: true, tools: true, reasoning: false, vision: false },
    popularityRank: 75,
    descriptionKey: "settings.localAi.catalog.qwen25coder15b",
  },
  {
    id: "qwen2.5-coder:3b",
    name: "Qwen 2.5 Coder 3B",
    family: "qwen",
    category: "coding",
    paramsB: 3,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(1.9 * GIB),
    requiredVramBytes: Math.round(3.1 * GIB),
    requiredRamBytes: Math.round(7.0 * GIB),
    contextLength: 32768,
    capabilities: { coding: true, tools: true, reasoning: false, vision: false },
    popularityRank: 84,
    descriptionKey: "settings.localAi.catalog.qwen25coder3b",
  },
  {
    id: "qwen2.5-coder:7b",
    name: "Qwen 2.5 Coder 7B",
    family: "qwen",
    category: "coding",
    paramsB: 7,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(4.7 * GIB),
    requiredVramBytes: Math.round(5.8 * GIB),
    requiredRamBytes: Math.round(11.0 * GIB),
    contextLength: 32768,
    capabilities: { coding: true, tools: true, reasoning: false, vision: false },
    popularityRank: 100,
    descriptionKey: "settings.localAi.catalog.qwen25coder7b",
  },
  {
    id: "qwen3:8b",
    name: "Qwen 3 8B",
    family: "qwen",
    category: "general",
    paramsB: 8,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(5.2 * GIB),
    requiredVramBytes: Math.round(6.2 * GIB),
    requiredRamBytes: Math.round(12.0 * GIB),
    contextLength: 40960,
    capabilities: { coding: true, tools: true, reasoning: true, vision: false },
    popularityRank: 96,
    descriptionKey: "settings.localAi.catalog.qwen3_8b",
  },
  {
    id: "llama3.1:8b",
    name: "Meta Llama 3.1 8B",
    family: "llama",
    category: "general",
    paramsB: 8,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(4.9 * GIB),
    requiredVramBytes: Math.round(6.0 * GIB),
    requiredRamBytes: Math.round(12.0 * GIB),
    contextLength: 131072,
    capabilities: { coding: false, tools: true, reasoning: false, vision: false },
    popularityRank: 91,
    descriptionKey: "settings.localAi.catalog.llama31_8b",
  },
  {
    id: "deepseek-r1:8b",
    name: "DeepSeek-R1 8B",
    family: "deepseek",
    category: "reasoning",
    paramsB: 8,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(5.2 * GIB),
    requiredVramBytes: Math.round(6.2 * GIB),
    requiredRamBytes: Math.round(12.0 * GIB),
    contextLength: 65536,
    capabilities: { coding: true, tools: false, reasoning: true, vision: false },
    popularityRank: 90,
    descriptionKey: "settings.localAi.catalog.deepseekr1_8b",
  },
  {
    id: "gemma3:12b",
    name: "Google Gemma 3 12B",
    family: "gemma",
    category: "general",
    paramsB: 12,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(8.1 * GIB),
    requiredVramBytes: Math.round(9.4 * GIB),
    requiredRamBytes: Math.round(15.5 * GIB),
    contextLength: 131072,
    capabilities: { coding: true, tools: false, reasoning: false, vision: true },
    popularityRank: 89,
    descriptionKey: "settings.localAi.catalog.gemma3_12b",
  },
  {
    id: "qwen2.5-coder:14b",
    name: "Qwen 2.5 Coder 14B",
    family: "qwen",
    category: "coding",
    paramsB: 14,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(9.0 * GIB),
    requiredVramBytes: Math.round(10.5 * GIB),
    requiredRamBytes: Math.round(18.0 * GIB),
    contextLength: 32768,
    capabilities: { coding: true, tools: true, reasoning: false, vision: false },
    popularityRank: 99,
    descriptionKey: "settings.localAi.catalog.qwen25coder14b",
  },
  {
    id: "phi4:14b",
    name: "Microsoft Phi-4 14B",
    family: "phi",
    category: "reasoning",
    paramsB: 14,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(9.1 * GIB),
    requiredVramBytes: Math.round(10.5 * GIB),
    requiredRamBytes: Math.round(18.0 * GIB),
    contextLength: 16384,
    capabilities: { coding: true, tools: false, reasoning: true, vision: false },
    popularityRank: 86,
    descriptionKey: "settings.localAi.catalog.phi4_14b",
  },
  {
    id: "deepseek-r1:14b",
    name: "DeepSeek-R1 14B",
    family: "deepseek",
    category: "reasoning",
    paramsB: 14,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(9.0 * GIB),
    requiredVramBytes: Math.round(10.5 * GIB),
    requiredRamBytes: Math.round(18.0 * GIB),
    contextLength: 65536,
    capabilities: { coding: true, tools: false, reasoning: true, vision: false },
    popularityRank: 92,
    descriptionKey: "settings.localAi.catalog.deepseekr1_14b",
  },
  {
    id: "qwen3:32b",
    name: "Qwen 3 32B",
    family: "qwen",
    category: "reasoning",
    paramsB: 32,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(20.0 * GIB),
    requiredVramBytes: Math.round(21.2 * GIB),
    requiredRamBytes: Math.round(31.0 * GIB),
    contextLength: 40960,
    capabilities: { coding: true, tools: true, reasoning: true, vision: false },
    popularityRank: 94,
    descriptionKey: "settings.localAi.catalog.qwen3_32b",
  },
  {
    id: "qwen2.5-coder:32b",
    name: "Qwen 2.5 Coder 32B",
    family: "qwen",
    category: "coding",
    paramsB: 32,
    quantization: "Q4_K_M",
    downloadBytes: Math.round(20.0 * GIB),
    requiredVramBytes: Math.round(21.2 * GIB),
    requiredRamBytes: Math.round(31.0 * GIB),
    contextLength: 32768,
    capabilities: { coding: true, tools: true, reasoning: false, vision: false },
    popularityRank: 98,
    descriptionKey: "settings.localAi.catalog.qwen25coder32b",
  },
]

export function formatBytesGiB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 GB"
  const gib = bytes / GIB
  if (gib >= 100) return `${Math.round(gib)} GB`
  return `${gib.toFixed(1)} GB`
}

export function isModelTagInstalled(tag: string, installedTags: readonly string[]): boolean {
  const lower = tag.trim().toLowerCase()
  return installedTags.some((item) => {
    const candidate = item.trim().toLowerCase()
    if (candidate === lower) return true
    if (candidate === `${lower}:latest` || `${candidate}:latest` === lower) return true
    return false
  })
}

export function isValidModelTag(tag: string): boolean {
  const trimmed = tag.trim()
  if (trimmed.length < 2 || trimmed.length > 120) return false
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
  const usableCpuRam = ram * 0.72
  const installed = isModelTagInstalled(entry.id, installedTags)
  const hasDiskSpace = hardware.diskFreeBytes <= 0 || hardware.diskFreeBytes >= entry.downloadBytes * 1.15
  const capBonus = (entry.category === "coding" ? 14 : 0) + (entry.capabilities.coding ? 16 : 0) + (entry.capabilities.tools ? 18 : 0)
  const sizeValue = entry.paramsB * 4

  if (vram > 0 && vram >= entry.requiredVramBytes) {
    const headroomRatio = vram / entry.requiredVramBytes
    const minOptimalParams = vram >= 21 * GIB ? 14 : vram >= 10.2 * GIB ? 12 : vram >= 5.5 * GIB ? 7 : 3
    const isOptimal = headroomRatio >= 1.08 && entry.paramsB >= minOptimalParams
    const fit: LocalModelFit = isOptimal ? "optimal" : "good"
    const executionMode: LocalExecutionMode = hardware.unifiedMemory ? "unified" : "gpu"
    const score = (fit === "optimal" ? 300 : 220) + sizeValue + capBonus + entry.popularityRank * 0.2

    return { entry, fit, executionMode, hasDiskSpace, installed, score }
  }

  if (vram >= 3.5 * GIB && vram >= entry.requiredVramBytes * 0.5 && ram >= entry.requiredRamBytes) {
    const score = 140 + sizeValue * 0.5 + capBonus * 0.6 + entry.popularityRank * 0.1
    return { entry, fit: "tight", executionMode: "hybrid", hasDiskSpace, installed, score }
  }

  if (usableCpuRam >= entry.requiredVramBytes && ram >= entry.requiredRamBytes) {
    const cpuFriendly = entry.paramsB <= 8 && ram >= entry.requiredRamBytes * 1.2
    const fit: LocalModelFit = cpuFriendly ? "good" : "tight"
    const score = (fit === "good" ? 185 : 120) + sizeValue * 0.7 + capBonus + entry.popularityRank * 0.15
    return { entry, fit, executionMode: "cpu", hasDiskSpace, installed, score }
  }

  if (ram >= entry.requiredRamBytes * 0.9 && entry.paramsB <= 3.5) {
    return {
      entry,
      fit: "tight",
      executionMode: "cpu",
      hasDiskSpace,
      installed,
      score: 110 + sizeValue + capBonus,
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
): LocalHardwareAdvice {
  const tier = classifyHardwareTier(hardware)
  const evaluations = LOCAL_MODEL_CATALOG.map((entry) => evaluateLocalModel(entry, hardware, installedTags)).toSorted(
    (a, b) => {
      const fitDiff = fitOrder(a.fit) - fitOrder(b.fit)
      if (fitDiff !== 0) return fitDiff
      return b.score - a.score
    },
  )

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
