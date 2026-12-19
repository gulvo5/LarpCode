import type { LocalHardwareProfile, LocalHuggingFaceModel } from "@/runtime/platform/platform"

const GIB = 1024 * 1024 * 1024

export const LLMFIT_DEFAULT_ESTIMATION_CTX = 8_192
export const LLMFIT_RUNTIME_OVERHEAD_GB = 0.5
export const LLMFIT_PERFECT_MAX_RATIO = 0.6
export const LLMFIT_GOOD_MAX_RATIO = 0.85
export const LLMFIT_MARGINAL_MAX_RATIO = 0.98
export const LLMFIT_EFFICIENCY = 0.55
export const LLMFIT_DEFAULT_DDR_BW_GBPS = 50

export type LlmFitGpuBackend = "cuda" | "metal" | "rocm" | "vulkan" | "sycl" | "cpu"
export type LlmFitLevel = "perfect" | "good" | "marginal" | "too_tight"
export type LlmFitRunMode = "gpu" | "moe_offload" | "cpu_offload" | "cpu_only"
export type LlmFitRuntime = "llamacpp" | "mlx" | "vllm" | "bitnet" | "unsupported"
export type LlmFitUseCase = "general" | "coding" | "reasoning" | "chat" | "multimodal" | "embedding"

export type LlmFitScoreComponents = {
  readonly quality: number
  readonly speed: number
  readonly fit: number
  readonly context: number
}

export type LlmFitAnalysis = {
  readonly bestQuant: string
  readonly fitLevel: LlmFitLevel
  readonly runMode: LlmFitRunMode
  readonly runtime: LlmFitRuntime
  readonly useCase: LlmFitUseCase
  readonly memoryRequiredGb: number
  readonly memoryAvailableGb: number
  readonly moeOffloadedGb?: number
  readonly utilizationPct: number
  readonly estimatedTps: number
  readonly downloadBytes: number
  readonly requiredVramBytes: number
  readonly requiredRamBytes: number
  readonly score: number
  readonly scoreComponents: LlmFitScoreComponents
  readonly usableContext: number
  readonly notes: readonly string[]
}

export const LLMFIT_QUANT_HIERARCHY = ["Q8_0", "Q6_K", "Q5_K_M", "Q4_K_M", "Q3_K_M", "Q2_K"] as const
export const LLMFIT_MLX_QUANT_HIERARCHY = ["mlx-8bit", "mlx-4bit"] as const
export const LLMFIT_TERNARY_QUANT_HIERARCHY = ["I2_S"] as const
export const LLMFIT_MXFP4_QUANT_HIERARCHY = ["MXFP4"] as const

const QUANT_BPP_TABLE: Record<string, number> = {
  F32: 4.0,
  F16: 2.0,
  BF16: 2.0,
  Q8_0: 1.05,
  Q6_K: 0.8,
  Q5_K_M: 0.68,
  Q4_K_M: 0.58,
  Q4_0: 0.58,
  Q3_K_M: 0.48,
  Q2_K: 0.37,
  I2_S: 0.42,
  TQ2_0: 0.42,
  TQ1_0: 0.42,
  MXFP4: 0.55,
  MXFP4_MOE: 0.55,
  MXFP8: 1.06,
  FP8: 1.0,
  IQ4_NL: 0.56,
  IQ4_XS: 0.53,
  IQ3_S: 0.43,
  IQ2_M: 0.35,
  IQ2_XS: 0.3,
  IQ1_S: 0.23,
  "UD-Q8_K_XL": 1.05,
  "UD-Q8_K_L": 1.05,
  "UD-Q8_K_M": 1.05,
  "UD-Q8_K_S": 1.05,
  "UD-Q6_K_XL": 0.8,
  "UD-Q6_K_L": 0.8,
  "UD-Q6_K_M": 0.8,
  "UD-Q6_K_S": 0.8,
  "UD-Q5_K_XL": 0.68,
  "UD-Q5_K_L": 0.68,
  "UD-Q5_K_M": 0.68,
  "UD-Q5_K_S": 0.68,
  "UD-Q4_K_XL": 0.58,
  "UD-Q4_K_L": 0.58,
  "UD-Q4_K_M": 0.58,
  "UD-Q4_K_S": 0.58,
  "UD-Q3_K_XL": 0.48,
  "UD-Q3_K_L": 0.48,
  "UD-Q3_K_M": 0.48,
  "UD-Q3_K_S": 0.48,
  "UD-IQ3_S": 0.43,
  "UD-Q2_K_XL": 0.37,
  "UD-Q2_K_L": 0.37,
  "UD-Q2_K_M": 0.37,
  "UD-Q2_K_S": 0.37,
  "UD-IQ2_M": 0.35,
  "UD-IQ2_XS": 0.3,
  "UD-IQ1_S": 0.23,
  "MLX-4BIT": 0.55,
  "MLX-8BIT": 1.0,
  "AWQ-4BIT": 0.5,
  "AWQ-8BIT": 1.0,
  "GPTQ-INT4": 0.5,
  "GPTQ-INT8": 1.0,
  "AUTOROUND-4BIT": 0.5,
  "AUTOROUND-6BIT": 0.75,
  "AUTOROUND-8BIT": 1.0,
  NVFP4: 0.58,
}

const QUANT_SPEED_MULTIPLIER_TABLE: Record<string, number> = {
  F32: 0.3,
  F16: 0.6,
  BF16: 0.6,
  Q8_0: 0.8,
  Q6_K: 0.95,
  Q5_K_M: 1.0,
  Q4_K_M: 1.15,
  Q4_0: 1.15,
  Q3_K_M: 1.25,
  Q2_K: 1.35,
  I2_S: 1.3,
  TQ2_0: 1.3,
  TQ1_0: 1.3,
  MXFP4: 1.15,
  MXFP4_MOE: 1.15,
  MXFP8: 0.8,
  FP8: 0.85,
  IQ4_NL: 1.15,
  IQ4_XS: 1.18,
  IQ3_S: 1.27,
  IQ2_M: 1.35,
  IQ2_XS: 1.4,
  IQ1_S: 1.45,
  "UD-Q8_K_XL": 0.8,
  "UD-Q8_K_L": 0.8,
  "UD-Q8_K_M": 0.8,
  "UD-Q8_K_S": 0.8,
  "UD-Q6_K_XL": 0.95,
  "UD-Q6_K_L": 0.95,
  "UD-Q6_K_M": 0.95,
  "UD-Q6_K_S": 0.95,
  "UD-Q5_K_XL": 1.0,
  "UD-Q5_K_L": 1.0,
  "UD-Q5_K_M": 1.0,
  "UD-Q5_K_S": 1.0,
  "UD-Q4_K_XL": 1.15,
  "UD-Q4_K_L": 1.15,
  "UD-Q4_K_M": 1.15,
  "UD-Q4_K_S": 1.15,
  "UD-Q3_K_XL": 1.25,
  "UD-Q3_K_L": 1.25,
  "UD-Q3_K_M": 1.25,
  "UD-Q3_K_S": 1.25,
  "UD-IQ3_S": 1.27,
  "UD-Q2_K_XL": 1.35,
  "UD-Q2_K_L": 1.35,
  "UD-Q2_K_M": 1.35,
  "UD-Q2_K_S": 1.35,
  "UD-IQ2_M": 1.35,
  "UD-IQ2_XS": 1.4,
  "UD-IQ1_S": 1.45,
  "MLX-4BIT": 1.15,
  "MLX-8BIT": 0.85,
  "AWQ-4BIT": 1.2,
  "AWQ-8BIT": 0.85,
  "GPTQ-INT4": 1.2,
  "GPTQ-INT8": 0.85,
  "AUTOROUND-4BIT": 1.2,
  "AUTOROUND-8BIT": 0.85,
  NVFP4: 1.15,
}

const QUANT_QUALITY_PENALTY_TABLE: Record<string, number> = {
  F32: 0,
  F16: 0,
  BF16: 0,
  Q8_0: 0,
  Q6_K: -1,
  Q5_K_M: -2,
  Q4_K_M: -5,
  Q4_0: -5,
  Q3_K_M: -8,
  Q2_K: -12,
  I2_S: -6,
  TQ2_0: -6,
  TQ1_0: -6,
  MXFP4: 0,
  MXFP4_MOE: 0,
  MXFP8: 0,
  FP8: 0,
  IQ4_NL: -4,
  IQ4_XS: -5,
  IQ3_S: -8,
  IQ2_M: -11,
  IQ2_XS: -13,
  IQ1_S: -16,
  "UD-Q8_K_XL": 0,
  "UD-Q8_K_L": 0,
  "UD-Q8_K_M": 0,
  "UD-Q8_K_S": 0,
  "UD-Q6_K_XL": -1,
  "UD-Q6_K_L": -1,
  "UD-Q6_K_M": -1,
  "UD-Q6_K_S": -1,
  "UD-Q5_K_XL": -2,
  "UD-Q5_K_L": -2,
  "UD-Q5_K_M": -2,
  "UD-Q5_K_S": -2,
  "UD-Q4_K_XL": -5,
  "UD-Q4_K_L": -5,
  "UD-Q4_K_M": -5,
  "UD-Q4_K_S": -5,
  "UD-Q3_K_XL": -8,
  "UD-Q3_K_L": -8,
  "UD-Q3_K_M": -8,
  "UD-Q3_K_S": -8,
  "UD-IQ3_S": -8,
  "UD-Q2_K_XL": -12,
  "UD-Q2_K_L": -12,
  "UD-Q2_K_M": -12,
  "UD-Q2_K_S": -12,
  "UD-IQ2_M": -11,
  "UD-IQ2_XS": -13,
  "UD-IQ1_S": -16,
  "MLX-4BIT": -4,
  "MLX-8BIT": 0,
  "AWQ-4BIT": -3,
  "AWQ-8BIT": 0,
  "GPTQ-INT4": -3,
  "GPTQ-INT8": 0,
  "AUTOROUND-4BIT": -3,
  "AUTOROUND-6BIT": -1,
  "AUTOROUND-8BIT": 0,
  NVFP4: -3,
}

const USE_CASE_WEIGHTS: Record<LlmFitUseCase, readonly [number, number, number, number]> = {
  general: [0.45, 0.3, 0.15, 0.1],
  coding: [0.5, 0.2, 0.15, 0.15],
  reasoning: [0.55, 0.15, 0.15, 0.15],
  chat: [0.4, 0.35, 0.15, 0.1],
  multimodal: [0.5, 0.2, 0.15, 0.15],
  embedding: [0.3, 0.4, 0.2, 0.1],
}

const RUN_MODE_SPEED_FACTOR: Record<LlmFitRunMode, number> = {
  gpu: 1.0,
  moe_offload: 0.8,
  cpu_offload: 0.5,
  cpu_only: 0.3,
}

const BACKEND_SPEED_CONSTANTS: Record<LlmFitGpuBackend | "cpu_arm" | "cpu_x86", number> = {
  cuda: 220,
  metal: 160,
  rocm: 180,
  vulkan: 150,
  sycl: 100,
  cpu: 70,
  cpu_arm: 90,
  cpu_x86: 70,
}

const MLA_ARCHITECTURES = new Set([
  "deepseek_v2",
  "deepseek_v3",
  "kimi_k2",
  "kimi_k25",
  "kimi_vl",
  "glm4_moe_lite",
])

type BenchmarkFamily = {
  readonly patterns: readonly string[]
  readonly scores: Partial<Record<"coding" | "reasoning" | "chat", number>>
}

// Curated per-family leaderboard table ported directly from llmfit-core/data/use_case_benchmarks.json.
const LLMFIT_BENCHMARKS: readonly BenchmarkFamily[] = [
  { patterns: ["qwen3.5-coder", "qwen3-coder", "qwen2.5-coder"], scores: { coding: 90, reasoning: 78, chat: 72 } },
  { patterns: ["qwen3.8", "qwen4"], scores: { coding: 88, reasoning: 89, chat: 86 } },
  { patterns: ["qwen3.6", "qwen3.5"], scores: { coding: 82, reasoning: 84, chat: 82 } },
  { patterns: ["qwen3"], scores: { coding: 78, reasoning: 80, chat: 78 } },
  { patterns: ["deepseek-v4"], scores: { coding: 90, reasoning: 92, chat: 84 } },
  { patterns: ["deepseek-v3"], scores: { coding: 86, reasoning: 88, chat: 82 } },
  { patterns: ["deepseek-r1", "deepseek-r2"], scores: { coding: 84, reasoning: 93, chat: 76 } },
  { patterns: ["llama-4", "llama4"], scores: { coding: 74, reasoning: 80, chat: 84 } },
  { patterns: ["llama-3.3", "llama3.3"], scores: { coding: 70, reasoning: 76, chat: 82 } },
  { patterns: ["gemma-4", "gemma4"], scores: { coding: 72, reasoning: 76, chat: 84 } },
  { patterns: ["gemma-3", "gemma3"], scores: { coding: 68, reasoning: 72, chat: 80 } },
  { patterns: ["phi-4", "phi4"], scores: { coding: 74, reasoning: 82, chat: 72 } },
  { patterns: ["codestral"], scores: { coding: 84, reasoning: 68, chat: 62 } },
  { patterns: ["devstral"], scores: { coding: 86, reasoning: 70, chat: 60 } },
  { patterns: ["mixtral"], scores: { coding: 66, reasoning: 72, chat: 74 } },
  { patterns: ["mistral"], scores: { coding: 68, reasoning: 70, chat: 76 } },
  { patterns: ["glm-4", "glm4"], scores: { coding: 80, reasoning: 82, chat: 78 } },
  { patterns: ["kimi"], scores: { coding: 78, reasoning: 84, chat: 80 } },
  { patterns: ["granite"], scores: { coding: 70, reasoning: 72, chat: 70 } },
  { patterns: ["starcoder"], scores: { coding: 78, reasoning: 55, chat: 50 } },
  { patterns: ["olmo"], scores: { coding: 62, reasoning: 66, chat: 70 } },
]

export function quantBpp(quant: string): number {
  return QUANT_BPP_TABLE[quant.toUpperCase()] ?? 0.58
}

export function quantBytesPerParam(quant: string): number {
  const upper = quant.toUpperCase()
  if (upper === "Q8_0" || upper.startsWith("UD-Q8")) return 1.0
  if (upper === "Q6_K" || upper.startsWith("UD-Q6")) return 0.75
  if (upper === "Q5_K_M" || upper.startsWith("UD-Q5")) return 0.625
  if (upper === "Q4_K_M" || upper === "Q4_0" || upper.startsWith("UD-Q4")) return 0.5
  if (upper === "Q3_K_M" || upper.startsWith("UD-Q3")) return 0.375
  if (upper === "Q2_K" || upper.startsWith("UD-Q2")) return 0.25
  if (upper === "F32") return 4.0
  if (upper === "F16" || upper === "BF16") return 2.0
  if (upper.includes("IQ4")) return 0.5
  if (upper.includes("IQ3")) return 0.39
  if (upper.includes("IQ2")) return 0.3
  if (upper.includes("IQ1")) return 0.2
  if (upper.includes("MXFP4") || upper === "NVFP4") return 0.55
  return quantBpp(quant) * 0.9
}

export function quantSpeedMultiplier(quant: string): number {
  return QUANT_SPEED_MULTIPLIER_TABLE[quant.toUpperCase()] ?? 1.0
}

export function quantQualityPenalty(quant: string): number {
  return QUANT_QUALITY_PENALTY_TABLE[quant.toUpperCase()] ?? -5.0
}

export function isMobileGpuName(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    lower.includes("laptop") ||
    lower.includes("mobile") ||
    lower.includes("max-q") ||
    /\b\d{3,4}m\b/.test(lower)
  )
}

/** Look up peak GPU memory bandwidth (GB/s) from llmfit-core/src/hardware.rs. */
export function resolveGpuMemoryBandwidthGbps(name: string): number | undefined {
  const lower = name.toLowerCase()
  if (isMobileGpuName(lower)) return undefined

  // NVIDIA Blackwell / RTX 50 series
  if (lower.includes("5090")) return 1792
  if (lower.includes("5080")) return 960
  if (lower.includes("5070 ti")) return 896
  if (lower.includes("5070")) return 672
  if (lower.includes("5060 ti")) return 448
  if (lower.includes("5060")) return 256

  // NVIDIA Ada / RTX 40 series
  if (lower.includes("4090")) return 1008
  if (lower.includes("4080 super")) return 736
  if (lower.includes("4080")) return 717
  if (lower.includes("4070 ti super")) return 672
  if (lower.includes("4070 ti") || lower.includes("4070 super") || lower.includes("4070")) return 504
  if (lower.includes("4060 ti")) return 288
  if (lower.includes("4060")) return 272

  // NVIDIA Ampere / RTX 30 series
  if (lower.includes("3090 ti")) return 1008
  if (lower.includes("3090")) return 936
  if (lower.includes("3080 ti")) return 912
  if (lower.includes("3080")) return 760
  if (lower.includes("3070 ti")) return 608
  if (lower.includes("3070") || lower.includes("3060 ti")) return 448
  if (lower.includes("3060")) return 360

  // NVIDIA Turing / RTX 20 & GTX 16 series
  if (lower.includes("2080 ti")) return 616
  if (lower.includes("2080 super")) return 496
  if (lower.includes("2080") || lower.includes("2070") || lower.includes("2060 super")) return 448
  if (lower.includes("2060")) return 336
  if (lower.includes("1660 super")) return 336
  if (lower.includes("1660 ti")) return 288
  if (lower.includes("1660") || lower.includes("1650 super")) return 192
  if (lower.includes("1650")) return 128

  // NVIDIA Data Center & Workstation
  if (lower.includes("b300")) return 9600
  if (lower.includes("b200") || lower.includes("b100")) return 8000
  if (lower.includes("gb10")) return 273
  if (lower.includes("h200")) return 4800
  if (lower.includes("h100 sxm")) return 3350
  if (lower.includes("h100")) return 2039
  if (lower.includes("a100 sxm")) return 2039
  if (lower.includes("a100")) return 1555
  if (lower.includes("l40")) return 864
  if (lower.includes("l4")) return 300
  if (lower.includes("a6000") || lower.includes("a5000")) return 768
  if (lower.includes("a4000")) return 448
  if (lower.includes("a10")) return 600
  if (lower.includes("t4")) return 320

  // AMD Strix Halo + RDNA 2/3/4 + CDNA
  if (lower.includes("8060s") || lower.includes("8050s") || lower.includes("strix halo") || lower.includes("ryzen ai max")) {
    return 256
  }
  if (lower.includes("9070 xt")) return 624
  if (lower.includes("9070")) return 488
  if (lower.includes("7900 xtx")) return 960
  if (lower.includes("7900 xt")) return 800
  if (lower.includes("7900 gre")) return 576
  if (lower.includes("7800 xt")) return 624
  if (lower.includes("7700 xt")) return 432
  if (lower.includes("7600")) return 288
  if (lower.includes("6950 xt")) return 576
  if (lower.includes("6900 xt") || lower.includes("6800")) return 512
  if (lower.includes("6700 xt")) return 384
  if (lower.includes("6600 xt")) return 256
  if (lower.includes("6600")) return 224
  if (lower.includes("mi300")) return 5300
  if (lower.includes("mi250")) return 3277
  if (lower.includes("mi210")) return 1638
  if (lower.includes("mi100")) return 1229

  // Apple Silicon unified memory bandwidth
  if (lower.includes("m5 max")) return 614
  if (lower.includes("m5 pro")) return 307
  if (lower.includes("m5")) return 153.6
  if (lower.includes("m4 ultra")) return 819
  if (lower.includes("m4 max")) return 546
  if (lower.includes("m4 pro")) return 273
  if (lower.includes("m4")) return 120
  if (lower.includes("m3 ultra")) return 800
  if (lower.includes("m3 max")) return 400
  if (lower.includes("m3 pro")) return 150
  if (lower.includes("m3")) return 100
  if (lower.includes("m2 ultra") || lower.includes("m1 ultra")) return 800
  if (lower.includes("m2 max") || lower.includes("m1 max")) return 400
  if (lower.includes("m2 pro") || lower.includes("m1 pro")) return 200
  if (lower.includes("m2")) return 100
  if (lower.includes("m1")) return 68

  return undefined
}

/** Fallback GPU VRAM size (GB) by product name when OS probes fail to report VRAM. */
export function estimateVramGbFromName(name: string): number {
  const lower = name.toLowerCase()
  if (isMobileGpuName(lower)) {
    if (lower.includes("rtx")) return 8
    if (lower.includes("gtx")) return 4
    if (lower.includes("rx ") || lower.includes("radeon")) return 8
    return 0
  }
  if (lower.includes("5090")) return 32
  if (lower.includes("5080") || lower.includes("5070 ti") || lower.includes("5060 ti")) return 16
  if (lower.includes("5070")) return 12
  if (lower.includes("5060")) return 8
  if (lower.includes("4090")) return 24
  if (lower.includes("4080") || lower.includes("4060 ti")) return 16
  if (lower.includes("4070")) return 12
  if (lower.includes("4060")) return 8
  if (lower.includes("3090")) return 24
  if (lower.includes("3080 ti") || lower.includes("3060")) return 12
  if (lower.includes("3080")) return 10
  if (lower.includes("3070") || lower.includes("3060 ti")) return 8
  if (lower.includes("h100") || lower.includes("a100")) return 80
  if (lower.includes("l40") || lower.includes("a6000")) return 48
  if (lower.includes("a5500") || lower.includes("a5000") || lower.includes("a10")) return 24
  if (lower.includes("a4500")) return 20
  if (lower.includes("a4000") || lower.includes("t4")) return 16
  if (lower.includes("a2000")) return 12
  if (lower.includes("gb10") || lower.includes("2e12") || lower.includes("gb20")) return 128
  if (lower.includes("r9700")) return 32
  if (lower.includes("9070 xt") || lower.includes("9060 xt")) return 16
  if (lower.includes("9070")) return 12
  if (lower.includes("9060")) return 8
  if (lower.includes("7900 xtx")) return 24
  if (lower.includes("7900")) return 20
  if (lower.includes("7800")) return 16
  if (lower.includes("7700")) return 12
  if (lower.includes("7600")) return 8
  if (lower.includes("6950") || lower.includes("6900") || lower.includes("6800")) return 16
  if (lower.includes("6750") || lower.includes("6700")) return 12
  if (lower.includes("6650") || lower.includes("6600")) return 8
  if (lower.includes("6500")) return 4
  if (lower.includes("5700")) return 8
  if (lower.includes("5600")) return 6
  if (lower.includes("5500")) return 4
  if (lower.includes("8060s")) return 32
  if (lower.includes("8050s")) return 24
  if (lower.includes("890m") || (lower.includes("8060") && !lower.includes("8060s"))) return 16
  if (lower.includes("880m") || (lower.includes("8050") && !lower.includes("8050s"))) return 12
  if (lower.includes("870m") || lower.includes("860m")) return 8
  if (
    (lower.includes("radeon") || lower.includes("amd")) &&
    !lower.includes("rx ") &&
    !lower.includes("hd ") &&
    (lower.includes("graphics") || lower.includes("igpu"))
  ) {
    return 0.5
  }
  if (lower.includes("rtx") || lower.includes("rx ") || lower.includes("radeon")) return 8
  if (lower.includes("gtx")) return 4
  return 0
}

export function inferGpuBackend(hardware: LocalHardwareProfile): LlmFitGpuBackend {
  if (hardware.backend) return hardware.backend
  const primary = hardware.gpus.find((gpu) => gpu.dedicated) ?? hardware.gpus[0]
  if (!primary) return hardware.unifiedMemory && hardware.platform === "darwin" ? "metal" : "cpu"
  if (primary.vendor === "nvidia") return "cuda"
  if (primary.vendor === "apple" || (hardware.unifiedMemory && hardware.platform === "darwin")) return "metal"
  if (primary.vendor === "amd") return primary.dedicated ? "rocm" : "vulkan"
  if (primary.vendor === "intel") return primary.dedicated ? "sycl" : "vulkan"
  return primary.dedicated ? "vulkan" : "cpu"
}

export function parseGeneration(architecture: string | undefined, name: string): number | undefined {
  const arch = architecture?.toLowerCase() ?? ""
  const nameLower = name.toLowerCase()

  const qwenMinorMatch = nameLower.match(/qwen3\.([0-9]+)/)
  const qwenMinor = qwenMinorMatch ? Number(`3.${qwenMinorMatch[1]}`) : undefined

  if (arch) {
    if (arch.startsWith("deepseek")) {
      if (arch.includes("v4")) return 4.0
      if (arch.includes("v3")) return 3.0
      if (arch.includes("v2")) return 2.0
      return 1.0
    }
    if (arch.startsWith("qwen")) {
      if (nameLower.includes("qwen4")) return 4.0
      if (qwenMinor && Number.isFinite(qwenMinor)) return qwenMinor
      const suffix = arch.slice(4)
      if (suffix.startsWith("4")) return 4.0
      if (suffix.startsWith("3_5") || suffix.startsWith("3.5")) return 3.5
      if (suffix.startsWith("3_next") || suffix.startsWith("3next")) return 3.8
      if (suffix.startsWith("3")) return 3.0
      if (suffix.startsWith("2")) return 2.0
      return 1.0
    }
    if (arch.startsWith("gemma")) {
      const suffix = arch.slice(5)
      if (suffix.startsWith("4")) return 4.0
      if (suffix.startsWith("3")) return 3.0
      if (suffix.startsWith("2")) return 2.0
      return 1.0
    }
    if (arch.startsWith("phi")) {
      const suffix = arch.slice(3)
      if (suffix.startsWith("4")) return 4.0
      if (suffix.startsWith("3") || suffix.startsWith("moe")) return 3.0
      if (suffix.startsWith("2")) return 2.0
      return 1.0
    }
  }

  if (nameLower.includes("qwen4")) return 4.0
  if (qwenMinor && Number.isFinite(qwenMinor)) return qwenMinor
  if (nameLower.includes("qwen3")) return 3.0
  if (nameLower.includes("qwen2")) return 2.0
  if (nameLower.includes("llama-4") || nameLower.includes("llama4")) return 4.0
  if (nameLower.includes("llama-3.3") || nameLower.includes("llama3.3")) return 3.3
  if (nameLower.includes("llama-3.2") || nameLower.includes("llama3.2")) return 3.2
  if (nameLower.includes("llama-3.1") || nameLower.includes("llama3.1")) return 3.1
  if (nameLower.includes("llama-3") || nameLower.includes("llama3")) return 3.0
  if (nameLower.includes("gemma-4") || nameLower.includes("gemma4")) return 4.0
  if (nameLower.includes("gemma-3") || nameLower.includes("gemma3")) return 3.0
  if (nameLower.includes("deepseek-v4") || nameLower.includes("deepseekv4")) return 4.0
  if (nameLower.includes("deepseek-v3") || nameLower.includes("deepseekv3")) return 3.0
  if (nameLower.includes("deepseek-v2") || nameLower.includes("deepseekv2")) return 2.0
  if (nameLower.includes("phi-4") || nameLower.includes("phi4")) return 4.0
  if (nameLower.includes("phi-3") || nameLower.includes("phi3")) return 3.0
  return undefined
}

export function generationQualityBonus(architecture: string | undefined, name: string): number {
  const gen = parseGeneration(architecture, name)
  if (gen === undefined) return 0
  return Math.max(0, Math.min(9, (gen - 1.0) * 3.0))
}

function taskBenchmarkScore(nameLower: string, task: "coding" | "reasoning" | "chat"): number | undefined {
  let bestLen = -1
  let bestScore: number | undefined
  for (const entry of LLMFIT_BENCHMARKS) {
    const score = entry.scores[task]
    if (score === undefined) continue
    for (const pattern of entry.patterns) {
      if (nameLower.includes(pattern) && pattern.length > bestLen) {
        bestLen = pattern.length
        bestScore = score
      }
    }
  }
  return bestScore
}

export function estimateKvCacheGb(input: {
  readonly paramsB: number
  readonly ctx: number
  readonly architecture?: string
  readonly numHiddenLayers?: number
}): number {
  const arch = input.architecture?.toLowerCase() ?? ""
  if (MLA_ARCHITECTURES.has(arch)) {
    const layers = input.numHiddenLayers ?? Math.max(24, Math.min(80, Math.round(input.paramsB * 1.4)))
    return (576 * input.ctx * 2 * layers) / 1_073_741_824
  }
  return 0.000008 * input.paramsB * input.ctx
}

export function estimateModelMemoryGb(input: {
  readonly paramsB: number
  readonly quant: string
  readonly ctx: number
  readonly architecture?: string
}): number {
  const weightsGb = input.paramsB * quantBpp(input.quant)
  const kvGb = estimateKvCacheGb({ paramsB: input.paramsB, ctx: input.ctx, architecture: input.architecture })
  return weightsGb + kvGb + LLMFIT_RUNTIME_OVERHEAD_GB
}

export function moeMemoryForQuant(input: {
  readonly paramsB: number
  readonly activeParamsB: number
  readonly isMoe: boolean
  readonly quant: string
}): { readonly activeVramGb: number; readonly offloadedRamGb: number } | undefined {
  if (!input.isMoe) return undefined
  const bpp = quantBpp(input.quant)
  const activeVramGb = Math.max(0.5, input.activeParamsB * bpp * 1.1)
  const inactiveParamsB = Math.max(0, input.paramsB - input.activeParamsB)
  const offloadedRamGb = inactiveParamsB * bpp
  return { activeVramGb, offloadedRamGb }
}

function quantBudgetGb(poolGb: number): number {
  return poolGb * LLMFIT_MARGINAL_MAX_RATIO
}

function pureRatioVerdict(ratio: number): LlmFitLevel {
  if (!Number.isFinite(ratio) || ratio > LLMFIT_MARGINAL_MAX_RATIO) return "too_tight"
  if (ratio <= LLMFIT_PERFECT_MAX_RATIO) return "perfect"
  if (ratio <= LLMFIT_GOOD_MAX_RATIO) return "good"
  return "marginal"
}

function capForRunMode(level: LlmFitLevel, runMode: LlmFitRunMode): LlmFitLevel {
  if (runMode === "gpu") return level
  return level === "perfect" ? "good" : level
}

function scoreFitHeadroom(memRequiredGb: number, memAvailableGb: number): number {
  if (memAvailableGb <= 0 || memRequiredGb > memAvailableGb) return 0
  const ratio = memRequiredGb / memAvailableGb
  const z = Math.max(0, (ratio - 0.7) / 0.2)
  return Math.max(0, Math.min(100, 100 * Math.exp(-0.5 * z * z)))
}

function speedScore(tps: number, useCase: LlmFitUseCase): number {
  const target = useCase === "reasoning" ? 25 : useCase === "embedding" ? 200 : 40
  return Math.max(0, Math.min(100, (tps / target) * 100))
}

function contextScore(contextLength: number, useCase: LlmFitUseCase): number {
  const target = useCase === "coding" || useCase === "reasoning" ? 8192 : useCase === "embedding" ? 512 : 4096
  if (contextLength >= target) return 100
  if (contextLength >= target / 2) return 70
  return 30
}

function qualityScore(input: {
  readonly name: string
  readonly paramsB: number
  readonly activeParamsB: number
  readonly architecture?: string
  readonly quant: string
  readonly useCase: LlmFitUseCase
}): number {
  const qParams = input.activeParamsB > 0 ? input.activeParamsB : input.paramsB
  const base =
    qParams < 1
      ? 30
      : qParams < 3
        ? 45
        : qParams < 7
          ? 60
          : qParams < 10
            ? 75
            : qParams < 20
              ? 82
              : qParams < 40
                ? 89
                : 95

  const lower = input.name.toLowerCase()
  const familyBump = lower.includes("deepseek")
    ? 3
    : lower.includes("qwen") || lower.includes("llama")
      ? 2
      : lower.includes("mistral") || lower.includes("mixtral") || lower.includes("gemma") || lower.includes("starcoder")
        ? 1
        : 0

  const genBonus = generationQualityBonus(input.architecture, input.name)
  const qPenalty = quantQualityPenalty(input.quant)

  const benchKey =
    input.useCase === "coding" || input.useCase === "reasoning" || input.useCase === "chat" ? input.useCase : undefined
  const bench = benchKey ? taskBenchmarkScore(lower, benchKey) : undefined
  let taskBump = 0
  if (bench !== undefined) {
    taskBump = Math.max(-8, Math.min(9, (bench - 72) * 0.4))
  } else if (input.useCase === "coding" && (lower.includes("code") || lower.includes("starcoder") || lower.includes("wizard"))) {
    taskBump = 6
  } else if (input.useCase === "reasoning" && input.paramsB >= 13) {
    taskBump = 5
  } else if (input.useCase === "multimodal" && (lower.includes("vision") || lower.includes("-vl"))) {
    taskBump = 6
  }

  return Math.max(0, Math.min(100, base + familyBump + genBonus + qPenalty + taskBump))
}

function buildQuantHierarchy(availableQuants: readonly string[], runtime: LlmFitRuntime, isMxfp4: boolean): string[] {
  const baseLadder: readonly string[] =
    runtime === "mlx"
      ? LLMFIT_MLX_QUANT_HIERARCHY
      : runtime === "bitnet"
        ? LLMFIT_TERNARY_QUANT_HIERARCHY
        : isMxfp4
          ? LLMFIT_MXFP4_QUANT_HIERARCHY
          : LLMFIT_QUANT_HIERARCHY

  const cleanAvail = availableQuants.map((q) => q.trim()).filter(Boolean)
  if (cleanAvail.length === 0) return [...baseLadder]

  // Map llmfit's canonical hierarchy onto actually published GGUF quants (e.g. UD-Q4_K_XL -> Q4 tier).
  const picked: string[] = []
  const used = new Set<string>()
  const tierGroups: readonly string[][] = [
    ["Q8_0", "UD-Q8_K_XL", "UD-Q8_K_L", "UD-Q8_K_M", "UD-Q8_K_S"],
    ["Q6_K", "UD-Q6_K_XL", "UD-Q6_K_L", "UD-Q6_K_M", "UD-Q6_K_S"],
    ["Q5_K_M", "UD-Q5_K_XL", "UD-Q5_K_L", "UD-Q5_K_M", "UD-Q5_K_S"],
    ["Q4_K_M", "UD-Q4_K_XL", "Q4_0", "IQ4_NL", "IQ4_XS", "MXFP4", "MXFP4_MOE", "UD-Q4_K_L", "UD-Q4_K_M", "UD-Q4_K_S"],
    ["Q3_K_M", "UD-Q3_K_XL", "UD-IQ3_S", "IQ3_S", "UD-Q3_K_L", "UD-Q3_K_M", "UD-Q3_K_S"],
    ["Q2_K", "UD-Q2_K_XL", "UD-IQ2_M", "IQ2_M", "UD-IQ2_XS", "IQ2_XS", "UD-Q2_K_L", "UD-Q2_K_M", "UD-Q2_K_S"],
  ]

  const upperToRaw = new Map<string, string>()
  for (const q of cleanAvail) {
    upperToRaw.set(q.toUpperCase(), q)
  }

  for (const group of tierGroups) {
    for (const candidate of group) {
      const hit = upperToRaw.get(candidate)
      if (hit && !used.has(hit)) {
        picked.push(hit)
        used.add(hit)
        break
      }
    }
  }

  for (const q of cleanAvail) {
    if (!used.has(q) && !/IQ1/i.test(q)) {
      picked.push(q)
      used.add(q)
    }
  }

  return picked.length > 0 ? picked : [...LLMFIT_QUANT_HIERARCHY]
}

function chooseBestQuantForBudget(input: {
  readonly budgetGb: number
  readonly ctx: number
  readonly hierarchy: readonly string[]
  readonly paramsB: number
  readonly architecture?: string
}): { readonly quant: string; readonly memoryGb: number; readonly ctx: number } | undefined {
  for (const q of input.hierarchy) {
    const mem = estimateModelMemoryGb({
      paramsB: input.paramsB,
      quant: q,
      ctx: input.ctx,
      architecture: input.architecture,
    })
    if (mem <= input.budgetGb) return { quant: q, memoryGb: mem, ctx: input.ctx }
  }
  const halfCtx = Math.floor(input.ctx / 2)
  if (halfCtx >= 1024) {
    for (const q of input.hierarchy) {
      const mem = estimateModelMemoryGb({
        paramsB: input.paramsB,
        quant: q,
        ctx: halfCtx,
        architecture: input.architecture,
      })
      if (mem <= input.budgetGb) return { quant: q, memoryGb: mem, ctx: halfCtx }
    }
  }
  return undefined
}

function estimateBandwidthTps(input: {
  readonly modelName: string
  readonly paramsB: number
  readonly activeParamsB: number
  readonly isMoe: boolean
  readonly quant: string
  readonly runMode: LlmFitRunMode
  readonly hardware: LocalHardwareProfile
  readonly vramPoolGb: number
  readonly estimationCtx: number
  readonly architecture?: string
}): number {
  const activeParams = input.isMoe ? input.activeParamsB : input.paramsB
  const bppWeights = quantBytesPerParam(input.quant)
  const activeGb = Math.max(0.1, activeParams) * bppWeights
  const backend = inferGpuBackend(input.hardware)
  const primaryGpu = input.hardware.gpus.find((gpu) => gpu.dedicated) ?? input.hardware.gpus[0]
  const gpuBw =
    input.hardware.gpuBandwidthGbps ?? (primaryGpu ? resolveGpuMemoryBandwidthGbps(primaryGpu.name) : undefined)

  if (input.runMode !== "cpu_only" && gpuBw && gpuBw > 0) {
    if (input.runMode === "moe_offload" && input.isMoe) {
      const expertReadTime = activeGb / LLMFIT_DEFAULT_DDR_BW_GBPS
      const gpuComputeTime = activeGb / (gpuBw * LLMFIT_EFFICIENCY)
      const totalTime = expertReadTime + gpuComputeTime
      if (totalTime > 0) {
        return Math.max(0.1, (1 / totalTime) * RUN_MODE_SPEED_FACTOR.moe_offload)
      }
    }

    if (input.runMode === "gpu" && input.isMoe) {
      const totalModelGb = input.paramsB * quantBpp(input.quant)
      const util = input.vramPoolGb > 0 ? totalModelGb / input.vramPoolGb : 0
      const vramPressure = util > 0.6 && util <= 1.0 ? Math.max(0.3, 1 - (util - 0.6) * 0.75) : 1.0
      const rawTps = (gpuBw / Math.max(0.25, activeGb * 1.15)) * LLMFIT_EFFICIENCY
      return Math.max(0.1, rawTps * RUN_MODE_SPEED_FACTOR.gpu * vramPressure)
    }

    if (input.runMode === "cpu_offload" && !input.isMoe) {
      const kvGb = estimateKvCacheGb({
        paramsB: input.paramsB,
        ctx: input.estimationCtx,
        architecture: input.architecture,
      })
      const vramForWeights = Math.max(0, input.vramPoolGb - kvGb - LLMFIT_RUNTIME_OVERHEAD_GB)
      const gpuGb = Math.min(activeGb, vramForWeights)
      const ramGb = Math.max(0, activeGb - gpuGb)
      if (ramGb === 0) {
        return Math.max(0.1, (gpuBw / Math.max(0.1, activeGb)) * LLMFIT_EFFICIENCY)
      }
      const gpuRate = gpuBw * LLMFIT_EFFICIENCY
      const gpuTime = gpuGb > 0 && gpuRate > 0 ? gpuGb / gpuRate : 0
      const ramTime = ramGb / LLMFIT_DEFAULT_DDR_BW_GBPS
      const total = gpuTime + ramTime
      return total > 0 && Number.isFinite(total) ? Math.max(0.1, 1 / total) : 0.1
    }

    const rawTps = (gpuBw / Math.max(0.1, activeGb)) * LLMFIT_EFFICIENCY
    return Math.max(0.1, rawTps * RUN_MODE_SPEED_FACTOR[input.runMode])
  }

  const speedConstant =
    input.runMode === "cpu_only"
      ? input.hardware.arch === "arm64"
        ? BACKEND_SPEED_CONSTANTS.cpu_arm
        : BACKEND_SPEED_CONSTANTS.cpu_x86
      : BACKEND_SPEED_CONSTANTS[backend]

  const baseTps = (speedConstant / Math.max(0.1, activeParams)) * quantSpeedMultiplier(input.quant)
  return Math.max(0.1, baseTps * RUN_MODE_SPEED_FACTOR[input.runMode])
}

/**
 * Runs the ported AlexsJones/llmfit hardware analysis, quant selection,
 * MoE offloading, bandwidth tok/s prediction, and 4D scoring pipeline.
 */
export function analyzeWithLlmFit(input: {
  readonly hf: LocalHuggingFaceModel
  readonly hardware: LocalHardwareProfile
  readonly availableRamGb?: number
}): LlmFitAnalysis {
  const paramsB = Math.max(0.5, Number((input.hf.paramsTotal / 1e9).toFixed(2)))
  const activeParamsB = input.hf.activeParamsTotal
    ? Math.max(0.5, Number((input.hf.activeParamsTotal / 1e9).toFixed(2)))
    : paramsB
  const isMoe = activeParamsB < paramsB * 0.7 || /-A\d+(?:\.\d+)?B/i.test(input.hf.name)
  const lower = `${input.hf.id} ${input.hf.tags.join(" ")}`.toLowerCase()
  const contextLength = input.hf.contextLength ?? 131_072
  const estimationCtx = Math.min(contextLength, LLMFIT_DEFAULT_ESTIMATION_CTX)

  const useCase: LlmFitUseCase =
    lower.includes("embed") || lower.includes("bge")
      ? "embedding"
      : /coder|code|devstral|codestral|starcoder/.test(lower)
        ? "coding"
        : /vision|-vl\b/.test(lower)
          ? "multimodal"
          : /deepseek-r|qwq|think|reason/.test(lower)
            ? "reasoning"
            : "chat"

  const runtime: LlmFitRuntime =
    input.hardware.unifiedMemory && inferGpuBackend(input.hardware) === "metal" ? "mlx" : "llamacpp"
  const isMxfp4 = /gpt-oss|mxfp4/i.test(lower)
  const hierarchy = buildQuantHierarchy(input.hf.quants, runtime === "mlx" ? "llamacpp" : runtime, isMxfp4)

  const totalRamGb = input.hardware.ramTotalBytes / GIB
  const availableRamGb =
    input.availableRamGb ?? Math.max(totalRamGb * 0.78, input.hardware.ramFreeBytes / GIB, 0.5)
  const discreteTotalVramBytes =
    input.hardware.totalVramBytes ??
    input.hardware.gpus.reduce((sum, gpu) => (gpu.dedicated ? sum + gpu.vramBytes : sum), 0)
  const vramPoolGb =
    input.hardware.unifiedMemory || input.hardware.effectiveVramBytes > 0
      ? Math.max(input.hardware.effectiveVramBytes, discreteTotalVramBytes) / GIB
      : 0
  const hasGpu = vramPoolGb > 0

  let runMode: LlmFitRunMode = "cpu_only"
  let bestQuant = hierarchy.find((q) => /Q4_K_M|UD-Q4_K_XL/i.test(q)) ?? hierarchy[0] ?? "Q4_K_M"
  let memRequiredGb = estimateModelMemoryGb({
    paramsB,
    quant: bestQuant,
    ctx: estimationCtx,
    architecture: input.hf.architecture,
  })
  let memAvailableGb = availableRamGb
  let usableContext = estimationCtx
  let moeOffloadedGb: number | undefined
  const notes: string[] = []

  if (hasGpu && input.hardware.unifiedMemory) {
    const unifiedPick = chooseBestQuantForBudget({
      budgetGb: quantBudgetGb(vramPoolGb),
      ctx: estimationCtx,
      hierarchy,
      paramsB,
      architecture: input.hf.architecture,
    })
    if (unifiedPick) {
      runMode = "gpu"
      bestQuant = unifiedPick.quant
      memRequiredGb = unifiedPick.memoryGb
      memAvailableGb = vramPoolGb
      usableContext = unifiedPick.ctx
      notes.push("Unified memory pool")
    } else {
      const cpuPick = chooseBestQuantForBudget({
        budgetGb: quantBudgetGb(availableRamGb),
        ctx: estimationCtx,
        hierarchy,
        paramsB,
        architecture: input.hf.architecture,
      })
      if (cpuPick) {
        runMode = "cpu_only"
        bestQuant = cpuPick.quant
        memRequiredGb = cpuPick.memoryGb
        memAvailableGb = availableRamGb
        usableContext = cpuPick.ctx
        notes.push("CPU fallback")
      } else {
        runMode = "gpu"
        memAvailableGb = vramPoolGb
      }
    }
  } else if (hasGpu) {
    const gpuPick = chooseBestQuantForBudget({
      budgetGb: quantBudgetGb(vramPoolGb),
      ctx: estimationCtx,
      hierarchy,
      paramsB,
      architecture: input.hf.architecture,
    })

    if (gpuPick) {
      runMode = "gpu"
      bestQuant = gpuPick.quant
      memRequiredGb = gpuPick.memoryGb
      memAvailableGb = vramPoolGb
      usableContext = gpuPick.ctx
      notes.push(isMoe ? "MoE: all experts fit in VRAM" : "Full GPU")
    } else if (isMoe) {
      let offloadedHit = false
      for (const q of hierarchy) {
        const moe = moeMemoryForQuant({ paramsB, activeParamsB, isMoe: true, quant: q })
        if (moe && moe.activeVramGb <= quantBudgetGb(vramPoolGb) && moe.offloadedRamGb <= availableRamGb) {
          runMode = "moe_offload"
          bestQuant = q
          memRequiredGb = moe.activeVramGb
          memAvailableGb = vramPoolGb
          moeOffloadedGb = moe.offloadedRamGb
          offloadedHit = true
          notes.push(`MoE offload: ${moe.activeVramGb.toFixed(1)} GB VRAM + ${moe.offloadedRamGb.toFixed(1)} GB RAM`)
          break
        }
      }
      if (!offloadedHit) {
        const ramPick = chooseBestQuantForBudget({
          budgetGb: quantBudgetGb(availableRamGb),
          ctx: estimationCtx,
          hierarchy,
          paramsB,
          architecture: input.hf.architecture,
        })
        if (ramPick) {
          runMode = "cpu_offload"
          bestQuant = ramPick.quant
          memRequiredGb = ramPick.memoryGb
          memAvailableGb = availableRamGb
          usableContext = ramPick.ctx
        } else {
          runMode = "gpu"
          memAvailableGb = vramPoolGb
        }
      }
    } else {
      const hybridPoolGb = vramPoolGb * 0.85 + availableRamGb * 0.85
      const offloadPick = chooseBestQuantForBudget({
        budgetGb: quantBudgetGb(hybridPoolGb),
        ctx: estimationCtx,
        hierarchy,
        paramsB,
        architecture: input.hf.architecture,
      })
      if (offloadPick) {
        runMode = "cpu_offload"
        bestQuant = offloadPick.quant
        memRequiredGb = offloadPick.memoryGb
        memAvailableGb = hybridPoolGb
        usableContext = offloadPick.ctx
        notes.push("GPU + DDR offload")
      } else {
        runMode = "gpu"
        memAvailableGb = vramPoolGb
      }
    }
  } else {
    const cpuPick = chooseBestQuantForBudget({
      budgetGb: quantBudgetGb(availableRamGb),
      ctx: estimationCtx,
      hierarchy,
      paramsB,
      architecture: input.hf.architecture,
    })
    runMode = "cpu_only"
    memAvailableGb = availableRamGb
    if (cpuPick) {
      bestQuant = cpuPick.quant
      memRequiredGb = cpuPick.memoryGb
      usableContext = cpuPick.ctx
    }
  }

  const ratio = memAvailableGb > 0 ? memRequiredGb / memAvailableGb : Number.POSITIVE_INFINITY
  const fitLevel = capForRunMode(pureRatioVerdict(ratio), runMode)
  const utilizationPct = memAvailableGb > 0 ? (memRequiredGb / memAvailableGb) * 100 : Number.POSITIVE_INFINITY

  const estimatedTps =
    fitLevel === "too_tight"
      ? 0
      : estimateBandwidthTps({
          modelName: input.hf.name,
          paramsB,
          activeParamsB,
          isMoe,
          quant: bestQuant,
          runMode,
          hardware: input.hardware,
          vramPoolGb,
          estimationCtx: usableContext,
          architecture: input.hf.architecture,
        })

  const scoreComponents: LlmFitScoreComponents = {
    quality: qualityScore({
      name: input.hf.name,
      paramsB,
      activeParamsB,
      architecture: input.hf.architecture,
      quant: bestQuant,
      useCase,
    }),
    speed: speedScore(estimatedTps, useCase),
    fit: fitLevel === "too_tight" ? 0 : scoreFitHeadroom(memRequiredGb, memAvailableGb),
    context: contextScore(contextLength, useCase),
  }

  const weights = USE_CASE_WEIGHTS[useCase]
  const rawComposite =
    scoreComponents.quality * weights[0] +
    scoreComponents.speed * weights[1] +
    scoreComponents.fit * weights[2] +
    scoreComponents.context * weights[3]
  const score = fitLevel === "too_tight" ? 0 : Math.round(rawComposite * 10) / 10

  const weightsGb = paramsB * quantBpp(bestQuant)
  const downloadBytes = Math.max(Math.round(0.4 * GIB), Math.round(weightsGb * GIB * 1.04))
  const requiredVramBytes = Math.round(memRequiredGb * GIB)
  const requiredRamBytes = Math.round(
    (moeOffloadedGb !== undefined ? moeOffloadedGb + memRequiredGb : Math.max(memRequiredGb, weightsGb * 1.15 + 1.5)) *
      GIB,
  )

  return {
    bestQuant,
    fitLevel,
    runMode,
    runtime,
    useCase,
    memoryRequiredGb: memRequiredGb,
    memoryAvailableGb: memAvailableGb,
    moeOffloadedGb,
    utilizationPct,
    estimatedTps: Number(estimatedTps.toFixed(1)),
    downloadBytes,
    requiredVramBytes,
    requiredRamBytes,
    score,
    scoreComponents,
    usableContext,
    notes,
  }
}
