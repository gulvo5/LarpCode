import type {
  LocalAiTaskSnapshot,
  LocalGgufFileInfo,
  LocalGpuInfo,
  LocalHardwareProfile,
  LocalHuggingFaceModel,
  LocalLmStudioModelInfo,
  LocalModelEnsureReadyInput,
  LocalModelEnsureReadyResult,
  LocalOllamaModelInfo,
  LocalRuntimesProbe,
} from "@opencode/app/desktop"
import { execFile, spawn } from "node:child_process"
import fsSync from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Option, Schema } from "effect"
import { normalizeHttpRoot, toJsonMap, updateGlobalOpencodeConfig } from "./config-file"

const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"
const DEFAULT_LMSTUDIO_URL = "http://127.0.0.1:1234"
const OLLAMA_WIN_SETUP_URL = "https://ollama.com/download/OllamaSetup.exe"
const PROBE_TIMEOUT_MS = 2_500

const OllamaVersionSchema = Schema.Struct({
  version: Schema.optionalKey(Schema.String),
})

const OllamaTagDetailsSchema = Schema.Struct({
  parameter_size: Schema.optionalKey(Schema.String),
  quantization_level: Schema.optionalKey(Schema.String),
  family: Schema.optionalKey(Schema.String),
})

const OllamaTagsSchema = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      model: Schema.optionalKey(Schema.String),
      size: Schema.optionalKey(Schema.Number),
      modified_at: Schema.optionalKey(Schema.String),
      details: Schema.optionalKey(OllamaTagDetailsSchema),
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

const LmStudioV1Schema = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      type: Schema.optionalKey(Schema.String),
      key: Schema.optionalKey(Schema.String),
      display_name: Schema.optionalKey(Schema.String),
      architecture: Schema.optionalKey(Schema.NullOr(Schema.String)),
      max_context_length: Schema.optionalKey(Schema.NullOr(Schema.Number)),
      loaded_instances: Schema.optionalKey(Schema.Array(Schema.Struct({}))),
    }),
  ),
})

const OpenAiModelsSchema = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
    }),
  ),
})

const OllamaManifestSchema = Schema.Struct({
  layers: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        mediaType: Schema.optionalKey(Schema.String),
        size: Schema.optionalKey(Schema.Number),
      }),
    ),
  ),
})

const WinGpuRowSchema = Schema.Struct({
  name: Schema.String,
  vramBytes: Schema.Number,
})

const WinGpuProbeSchema = Schema.Struct({
  adapters: Schema.optionalKey(Schema.Array(WinGpuRowSchema)),
  commitLimitPercent: Schema.optionalKey(Schema.NullOr(Schema.Number)),
})

const MacDisplayOutputSchema = Schema.Struct({
  SPDisplaysDataType: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        sppci_model: Schema.optionalKey(Schema.String),
        _spdisplays_vram: Schema.optionalKey(Schema.String),
        spdisplays_vram: Schema.optionalKey(Schema.String),
        spdisplays_vendor: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
})

const decodePullChunk = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaPullChunkSchema))
const decodeWinGpuProbe = Schema.decodeUnknownOption(Schema.fromJsonString(WinGpuProbeSchema))
const decodeWinGpuArray = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(WinGpuRowSchema)))
const decodeWinGpuSingle = Schema.decodeUnknownOption(Schema.fromJsonString(WinGpuRowSchema))
const decodeMacDisplays = Schema.decodeUnknownOption(Schema.fromJsonString(MacDisplayOutputSchema))

const HfModelItemSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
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
  siblings: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        rfilename: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
})

const decodeHfModelsText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(HfModelItemSchema)))

const ACTIVE_PHASES = new Set<LocalAiTaskSnapshot["phase"]>([
  "checking",
  "downloading_runtime",
  "installing_runtime",
  "starting_runtime",
  "pulling_model",
  "configuring",
])

let taskState: LocalAiTaskSnapshot = {
  taskId: "idle",
  phase: "idle",
  updatedAt: 0,
}

let activeAbort: AbortController | undefined

function setTaskState(next: Omit<LocalAiTaskSnapshot, "updatedAt">) {
  taskState = {
    ...next,
    updatedAt: Date.now(),
  }
  return taskState
}

function makeTaskId(prefix: string) {
  return `${prefix}-${Date.now()}`
}

function runProcess(command: string, args: string[], timeoutMs: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) {
        resolve(undefined)
        return
      }
      resolve(stdout.trim())
    })
  })
}

function runPowerShell(script: string, timeoutMs: number) {
  return runProcess("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], timeoutMs)
}

function classifyGpuVendor(name: string): LocalGpuInfo["vendor"] {
  const lower = name.toLowerCase()
  if (/nvidia|geforce|rtx|gtx|quadro|tesla/.test(lower)) return "nvidia"
  if (/\bamd\b|radeon|\brx\b|vega|instinct/.test(lower)) return "amd"
  if (/intel|\barc\b|uhd|iris/.test(lower)) return "intel"
  if (/apple|\bm[1-9]\b/.test(lower)) return "apple"
  return "other"
}

function isVirtualAdapter(name: string) {
  const lower = name.toLowerCase()
  return /microsoft basic|remote display|indirect display|parsec|virtual desktop|spacedesk|citrix|luminon/.test(lower)
}

function isMobileGpuName(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    lower.includes("laptop") ||
    lower.includes("mobile") ||
    lower.includes("max-q") ||
    /\b\d{3,4}m\b/.test(lower)
  )
}

function estimateFallbackVramBytesFromName(name: string): number {
  const lower = name.toLowerCase()
  const gib = 1024 * 1024 * 1024
  if (isMobileGpuName(lower)) {
    if (lower.includes("rtx")) return 8 * gib
    if (lower.includes("gtx")) return 4 * gib
    if (lower.includes("rx ") || lower.includes("radeon")) return 8 * gib
    return 0
  }
  if (lower.includes("5090")) return 32 * gib
  if (lower.includes("5080") || lower.includes("5070 ti") || lower.includes("5060 ti")) return 16 * gib
  if (lower.includes("5070")) return 12 * gib
  if (lower.includes("5060")) return 8 * gib
  if (lower.includes("4090")) return 24 * gib
  if (lower.includes("4080") || lower.includes("4060 ti")) return 16 * gib
  if (lower.includes("4070")) return 12 * gib
  if (lower.includes("4060")) return 8 * gib
  if (lower.includes("3090")) return 24 * gib
  if (lower.includes("3080 ti") || lower.includes("3060")) return 12 * gib
  if (lower.includes("3080")) return 10 * gib
  if (lower.includes("3070") || lower.includes("3060 ti")) return 8 * gib
  if (lower.includes("h100") || lower.includes("a100")) return 80 * gib
  if (lower.includes("l40") || lower.includes("a6000")) return 48 * gib
  if (lower.includes("a5500") || lower.includes("a5000") || lower.includes("a10")) return 24 * gib
  if (lower.includes("a4500")) return 20 * gib
  if (lower.includes("a4000") || lower.includes("t4")) return 16 * gib
  if (lower.includes("a2000")) return 12 * gib
  if (lower.includes("r9700")) return 32 * gib
  if (lower.includes("9070 xt") || lower.includes("9060 xt")) return 16 * gib
  if (lower.includes("9070")) return 12 * gib
  if (lower.includes("9060")) return 8 * gib
  if (lower.includes("7900 xtx")) return 24 * gib
  if (lower.includes("7900")) return 20 * gib
  if (lower.includes("7800")) return 16 * gib
  if (lower.includes("7700")) return 12 * gib
  if (lower.includes("7600")) return 8 * gib
  if (lower.includes("6950") || lower.includes("6900") || lower.includes("6800")) return 16 * gib
  if (lower.includes("6750") || lower.includes("6700")) return 12 * gib
  if (lower.includes("6650") || lower.includes("6600")) return 8 * gib
  if (lower.includes("8060s")) return 32 * gib
  if (lower.includes("8050s")) return 24 * gib
  if (lower.includes("890m")) return 16 * gib
  if (lower.includes("880m")) return 12 * gib
  if (lower.includes("rtx") || lower.includes("rx ")) return 8 * gib
  if (lower.includes("gtx")) return 4 * gib
  return 0
}

function resolveGpuMemoryBandwidthGbps(name: string): number | undefined {
  const lower = name.toLowerCase()
  if (isMobileGpuName(lower)) return undefined
  if (lower.includes("5090")) return 1792
  if (lower.includes("5080")) return 960
  if (lower.includes("5070 ti")) return 896
  if (lower.includes("5070")) return 672
  if (lower.includes("5060 ti")) return 448
  if (lower.includes("5060")) return 256
  if (lower.includes("4090")) return 1008
  if (lower.includes("4080 super")) return 736
  if (lower.includes("4080")) return 717
  if (lower.includes("4070 ti super")) return 672
  if (lower.includes("4070")) return 504
  if (lower.includes("4060 ti")) return 288
  if (lower.includes("4060")) return 272
  if (lower.includes("3090 ti")) return 1008
  if (lower.includes("3090")) return 936
  if (lower.includes("3080 ti")) return 912
  if (lower.includes("3080")) return 760
  if (lower.includes("3070 ti")) return 608
  if (lower.includes("3070") || lower.includes("3060 ti")) return 448
  if (lower.includes("3060")) return 360
  if (lower.includes("2080 ti")) return 616
  if (lower.includes("2080 super")) return 496
  if (lower.includes("2080") || lower.includes("2070") || lower.includes("2060 super")) return 448
  if (lower.includes("2060") || lower.includes("1660 super")) return 336
  if (lower.includes("1660 ti")) return 288
  if (lower.includes("1660") || lower.includes("1650 super")) return 192
  if (lower.includes("1650")) return 128
  if (lower.includes("8060s") || lower.includes("8050s") || lower.includes("strix halo") || lower.includes("ryzen ai max")) return 256
  if (lower.includes("9070 xt") || lower.includes("7800 xt")) return 624
  if (lower.includes("9070")) return 488
  if (lower.includes("7900 xtx")) return 960
  if (lower.includes("7900 xt")) return 800
  if (lower.includes("7900 gre") || lower.includes("6950 xt")) return 576
  if (lower.includes("7700 xt")) return 432
  if (lower.includes("7600")) return 288
  if (lower.includes("6900 xt") || lower.includes("6800")) return 512
  if (lower.includes("6700 xt")) return 384
  if (lower.includes("6600 xt")) return 256
  if (lower.includes("6600")) return 224
  if (lower.includes("m5 max")) return 614
  if (lower.includes("m5 pro")) return 307
  if (lower.includes("m5")) return 153.6
  if (lower.includes("m4 ultra")) return 819
  if (lower.includes("m4 max")) return 546
  if (lower.includes("m4 pro")) return 273
  if (lower.includes("m4")) return 120
  if (lower.includes("m3 ultra") || lower.includes("m2 ultra") || lower.includes("m1 ultra")) return 800
  if (lower.includes("m3 max") || lower.includes("m2 max") || lower.includes("m1 max")) return 400
  if (lower.includes("m2 pro") || lower.includes("m1 pro")) return 200
  if (lower.includes("m3 pro")) return 150
  if (lower.includes("m3") || lower.includes("m2")) return 100
  if (lower.includes("m1")) return 68
  return undefined
}

function resolvePrimaryBackend(gpus: readonly LocalGpuInfo[], unifiedMemory: boolean): LocalHardwareProfile["backend"] {
  const primary = gpus.find((gpu) => gpu.dedicated) ?? gpus[0]
  if (!primary) return unifiedMemory && process.platform === "darwin" ? "metal" : "cpu"
  if (primary.vendor === "nvidia") return "cuda"
  if (primary.vendor === "apple" || (unifiedMemory && process.platform === "darwin")) return "metal"
  if (primary.vendor === "amd") return primary.dedicated ? "rocm" : "vulkan"
  if (primary.vendor === "intel") return primary.dedicated ? "sycl" : "vulkan"
  return primary.dedicated ? "vulkan" : "cpu"
}

function poolDiscreteVramBytes(gpus: readonly LocalGpuInfo[]): number {
  const dedicated = gpus.filter((gpu) => gpu.dedicated && gpu.vramBytes > 0)
  if (dedicated.length === 0) return 0
  // Homogeneous multi-GPU pooling mirrors llmfit tensor-split pooling.
  const byModel = new Map<string, number>()
  for (const gpu of dedicated) {
    const key = gpu.name.trim().toLowerCase()
    byModel.set(key, (byModel.get(key) ?? 0) + gpu.vramBytes)
  }
  return Math.max(...byModel.values())
}

async function detectWindowsGpus(): Promise<{ readonly gpus: LocalGpuInfo[]; readonly commitLimitPercent?: number }> {
  const collected: LocalGpuInfo[] = []
  const smiCommands = [
    "nvidia-smi",
    path.join(process.env.SystemRoot || "C:\\Windows", "System32", "nvidia-smi.exe"),
    path.join(process.env.ProgramFiles || "C:\\Program Files", "NVIDIA Corporation", "NVSMI", "nvidia-smi.exe"),
  ]

  for (const cmd of smiCommands) {
    if (cmd.includes(path.sep) && !fsSync.existsSync(cmd)) continue
    const out = await runProcess(cmd, ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], 2_500)
    if (!out) continue
    for (const line of out.split(/\r?\n/)) {
      const parts = line.split(",")
      const gpuName = parts[0]?.trim()
      const memMib = Number(parts[1]?.trim())
      if (!gpuName) continue
      const reportedBytes = Number.isFinite(memMib) && memMib > 0 ? Math.round(memMib * 1024 * 1024) : 0
      const vramBytes = reportedBytes > 0 ? reportedBytes : estimateFallbackVramBytesFromName(gpuName)
      if (vramBytes <= 0) continue
      collected.push({
        name: gpuName,
        vramBytes,
        vendor: "nvidia",
        dedicated: true,
      })
    }
    if (collected.length > 0) break
  }

  const psScript = [
    "$reg = @{}",
    "$regId = @{}",
    "Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | ForEach-Object {",
    "  $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue",
    "  $desc = $p.'DriverDesc'",
    "  $matchId = $p.'MatchingDeviceId'",
    "  $qw = $p.'HardwareInformation.qwMemorySize'",
    "  if ($null -eq $qw) { $qw = $p.'HardwareInformation.MemorySize' }",
    "  if ($null -ne $qw) {",
    "    $bytes = [double]0",
    "    if ($qw -is [byte[]] -and $qw.Length -ge 8) { $bytes = [double][BitConverter]::ToUInt64($qw, 0) }",
    "    if ($bytes -le 0 -and $qw -is [byte[]] -and $qw.Length -eq 4) { $bytes = [double][BitConverter]::ToUInt32($qw, 0) }",
    "    if ($bytes -le 0 -and $qw -isnot [byte[]]) { try { $bytes = [double]$qw } catch {} }",
    "    if ($bytes -gt 0 -and $desc) { $reg[$desc.Trim().ToLowerInvariant()] = $bytes }",
    "    if ($bytes -gt 0 -and $matchId) { $regId[$matchId.Trim().ToLowerInvariant()] = $bytes }",
    "  }",
    "}",
    "$commitPct = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers\\MemoryManager' -ErrorAction SilentlyContinue).SystemPartitionCommitLimitPercentage",
    "$adapters = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object {",
    "  $vram = [double]0",
    "  $key = ''",
    "  if ($_.Name) { $key = $_.Name.Trim().ToLowerInvariant() }",
    "  if ($key -and $reg.ContainsKey($key)) { $vram = $reg[$key] }",
    "  if ($vram -le 0 -and $_.PNPDeviceID) {",
    "    $pnp = $_.PNPDeviceID.ToLowerInvariant()",
    "    foreach ($k in $regId.Keys) { if ($pnp.Contains($k)) { $vram = $regId[$k]; break } }",
    "  }",
    "  if ($vram -le 0 -and $_.AdapterRAM) { $vram = [double]$_.AdapterRAM }",
    "  [pscustomobject]@{ name = [string]$_.Name; vramBytes = $vram }",
    "})",
    "[pscustomobject]@{ adapters = $adapters; commitLimitPercent = if ($null -ne $commitPct) { [int]$commitPct } else { $null } } | ConvertTo-Json -Depth 3 -Compress",
  ].join("\n")

  let commitLimitPercent: number | undefined
  const psOut = await runPowerShell(psScript, 4_500)
  if (psOut) {
    const probeOpt = decodeWinGpuProbe(psOut)
    const arrOpt = Option.isNone(probeOpt) ? decodeWinGpuArray(psOut) : Option.none()
    const singleOpt = Option.isNone(probeOpt) && Option.isNone(arrOpt) ? decodeWinGpuSingle(psOut) : Option.none()
    const rows = Option.isSome(probeOpt)
      ? (probeOpt.value.adapters ?? [])
      : Option.isSome(arrOpt)
        ? arrOpt.value
        : Option.isSome(singleOpt)
          ? [singleOpt.value]
          : []
    if (Option.isSome(probeOpt) && typeof probeOpt.value.commitLimitPercent === "number") {
      const pct = Math.round(probeOpt.value.commitLimitPercent)
      if (pct >= 1 && pct <= 100) commitLimitPercent = pct
    }
    for (const row of rows) {
      const name = row.name.trim()
      if (!name) continue
      const alreadyFound = collected.some((item) => item.name.toLowerCase() === name.toLowerCase())
      if (alreadyFound) continue
      const vendor = classifyGpuVendor(name)
      const reportedVram = Number.isFinite(row.vramBytes) && row.vramBytes > 0 ? Math.round(row.vramBytes) : 0
      const vramBytes = reportedVram > 0 ? reportedVram : estimateFallbackVramBytesFromName(name)
      const dedicated =
        vendor === "nvidia" || (vendor === "amd" && vramBytes >= 1.5 * 1024 * 1024 * 1024) || /arc/i.test(name)
      collected.push({ name, vramBytes, vendor, dedicated })
    }
  }

  const physical = collected.filter((gpu) => !isVirtualAdapter(gpu.name))
  return { gpus: physical.length > 0 ? physical : collected, commitLimitPercent }
}

async function detectMacGpus(ramTotalBytes: number): Promise<{ gpus: LocalGpuInfo[]; unified: boolean }> {
  const out = await runProcess("system_profiler", ["SPDisplaysDataType", "-json"], 4_000)
  const parsed = out ? decodeMacDisplays(out) : Option.none()
  const displays = Option.isSome(parsed) ? (parsed.value.SPDisplaysDataType ?? []) : []
  const isAppleArm = process.arch === "arm64"
  const unifiedBudget = isAppleArm ? Math.round(ramTotalBytes * 0.72) : 0
  const gpus: LocalGpuInfo[] = []

  for (const item of displays) {
    const name = item.sppci_model?.trim()
    if (!name) continue
    const vendor = classifyGpuVendor(name)
    const rawVram = item._spdisplays_vram ?? item.spdisplays_vram ?? ""
    const vramMatch = rawVram.match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i)
    const parsedBytes = vramMatch
      ? Math.round(Number(vramMatch[1]) * (vramMatch[2].toUpperCase() === "GB" ? 1024 ** 3 : 1024 ** 2))
      : 0
    const isAppleGpu = vendor === "apple" || isAppleArm
    gpus.push({
      name,
      vramBytes: parsedBytes > 0 ? parsedBytes : isAppleGpu ? unifiedBudget : 0,
      vendor: isAppleGpu ? "apple" : vendor,
      dedicated: true,
    })
  }

  if (gpus.length === 0 && isAppleArm) {
    gpus.push({ name: "Apple Silicon GPU", vramBytes: unifiedBudget, vendor: "apple", dedicated: true })
  }

  return { gpus, unified: isAppleArm }
}

async function detectLinuxGpus(): Promise<LocalGpuInfo[]> {
  const gpus: LocalGpuInfo[] = []
  const smi = await runProcess("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], 2_500)
  if (smi) {
    for (const line of smi.split(/\r?\n/)) {
      const parts = line.split(",")
      const name = parts[0]?.trim()
      const memMib = Number(parts[1]?.trim())
      if (!name) continue
      const reported = Number.isFinite(memMib) && memMib > 0 ? Math.round(memMib * 1024 * 1024) : 0
      const vramBytes = reported > 0 ? reported : estimateFallbackVramBytesFromName(name)
      if (vramBytes <= 0) continue
      gpus.push({ name, vramBytes, vendor: "nvidia", dedicated: true })
    }
  }
  if (gpus.length > 0) return gpus

  const drmDir = "/sys/class/drm"
  if (fsSync.existsSync(drmDir)) {
    const cards = await fs.readdir(drmDir).catch(() => [])
    for (const card of cards) {
      if (!/^card\d+$/.test(card)) continue
      const vramRaw = await fs.readFile(path.join(drmDir, card, "device", "mem_info_vram_total"), "utf8").catch(() => "")
      const vramBytes = Number(vramRaw.trim())
      if (!Number.isFinite(vramBytes) || vramBytes <= 0) continue
      const productName = await fs
        .readFile(path.join(drmDir, card, "device", "product_name"), "utf8")
        .then((text) => text.trim())
        .catch(() => "")
      const name = productName || `AMD Radeon (${card})`
      gpus.push({ name, vramBytes, vendor: classifyGpuVendor(name), dedicated: true })
    }
  }

  return gpus
}

/** Detects local CPU, RAM, disk space, GPU bandwidth, and pooled VRAM on the host PC (llmfit hardware engine). */
export const detectLocalHardware = (): Effect.Effect<LocalHardwareProfile> =>
  Effect.promise(async () => {
    const cpus = os.cpus()
    const ramTotalBytes = os.totalmem()
    const ramFreeBytes = os.freemem()
    const homeDir = os.homedir()
    const diskPath = process.platform === "win32" ? path.parse(homeDir).root : homeDir
    const stat = await fs.statfs(diskPath).catch(() => undefined)
    const diskFreeBytes = stat ? stat.bavail * stat.bsize : 0

    if (process.platform === "win32") {
      return detectWindowsHardware(cpus, ramTotalBytes, ramFreeBytes, diskFreeBytes, diskPath)
    }

    if (process.platform === "darwin") {
      return detectMacHardware(cpus, ramTotalBytes, ramFreeBytes, diskFreeBytes, diskPath)
    }

    const gpus = await detectLinuxGpus()
    const totalVramBytes = poolDiscreteVramBytes(gpus)
    const primaryGpu = gpus.find((gpu) => gpu.dedicated) ?? gpus[0]
    const gpuBandwidthGbps = primaryGpu ? resolveGpuMemoryBandwidthGbps(primaryGpu.name) : undefined

    return {
      platform: process.platform,
      arch: process.arch,
      cpuName: cpus[0]?.model.replace(/\s+/g, " ").trim() || "CPU",
      cpuCores: cpus.length,
      ramTotalBytes,
      ramFreeBytes,
      diskFreeBytes,
      diskPath,
      unifiedMemory: false,
      effectiveVramBytes: totalVramBytes,
      totalVramBytes: totalVramBytes > 0 ? totalVramBytes : undefined,
      backend: resolvePrimaryBackend(gpus, false),
      gpuBandwidthGbps,
      gpus,
    }
  })

async function detectWindowsHardware(
  cpus: os.CpuInfo[],
  ramTotalBytes: number,
  ramFreeBytes: number,
  diskFreeBytes: number,
  diskPath: string,
): Promise<LocalHardwareProfile> {
  const probe = await detectWindowsGpus()
  const gpus = probe.gpus
  const cpuName = cpus[0]?.model.replace(/\s+/g, " ").trim() || "CPU"
  const isStrixHaloApu = /strix halo|ryzen ai max/i.test(cpuName) || gpus.some((gpu) => /8060s|8050s/i.test(gpu.name))
  const totalVramBytes = poolDiscreteVramBytes(gpus)
  const sharedPct = probe.commitLimitPercent ?? 50
  const sharedGpuPoolBytes = Math.round((ramTotalBytes * sharedPct) / 100)
  const hasDedicated = totalVramBytes > 0
  const unifiedMemory = !hasDedicated && isStrixHaloApu
  const effectiveVramBytes = hasDedicated ? totalVramBytes : gpus.length > 0 ? sharedGpuPoolBytes : 0
  const primaryGpu = gpus.find((gpu) => gpu.dedicated) ?? gpus[0]
  const gpuBandwidthGbps =
    (primaryGpu ? resolveGpuMemoryBandwidthGbps(primaryGpu.name) : undefined) ??
    (unifiedMemory ? resolveGpuMemoryBandwidthGbps(cpuName) : undefined)

  return {
    platform: process.platform,
    arch: process.arch,
    cpuName,
    cpuCores: cpus.length,
    ramTotalBytes,
    ramFreeBytes,
    diskFreeBytes,
    diskPath,
    unifiedMemory,
    effectiveVramBytes,
    totalVramBytes: hasDedicated ? totalVramBytes : undefined,
    sharedGpuPoolBytes: !hasDedicated && gpus.length > 0 ? sharedGpuPoolBytes : undefined,
    backend: resolvePrimaryBackend(gpus, unifiedMemory),
    gpuBandwidthGbps,
    gpus,
  }
}

async function detectMacHardware(
  cpus: os.CpuInfo[],
  ramTotalBytes: number,
  ramFreeBytes: number,
  diskFreeBytes: number,
  diskPath: string,
): Promise<LocalHardwareProfile> {
  const mac = await detectMacGpus(ramTotalBytes)
  const cpuName = cpus[0]?.model.replace(/\s+/g, " ").trim() || "CPU"
  const effectiveVramBytes = mac.unified
    ? Math.round(ramTotalBytes * 0.72)
    : mac.gpus.reduce((max, gpu) => (gpu.dedicated || gpu.vendor === "apple" ? Math.max(max, gpu.vramBytes) : max), 0)
  const primaryGpu = mac.gpus.find((gpu) => gpu.dedicated) ?? mac.gpus[0]
  const gpuBandwidthGbps =
    (primaryGpu ? resolveGpuMemoryBandwidthGbps(primaryGpu.name) : undefined) ?? resolveGpuMemoryBandwidthGbps(cpuName)

  return {
    platform: process.platform,
    arch: process.arch,
    cpuName,
    cpuCores: cpus.length,
    ramTotalBytes,
    ramFreeBytes,
    diskFreeBytes,
    diskPath,
    unifiedMemory: mac.unified,
    effectiveVramBytes,
    totalVramBytes: mac.unified ? effectiveVramBytes : poolDiscreteVramBytes(mac.gpus) || undefined,
    backend: resolvePrimaryBackend(mac.gpus, mac.unified),
    gpuBandwidthGbps,
    gpus: mac.gpus,
  }
}

const decodeOllamaVersionText = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaVersionSchema))
const decodeOllamaTagsText = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaTagsSchema))
const decodeOllamaPsText = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaPsSchema))
const decodeLmStudioV1Text = Schema.decodeUnknownOption(Schema.fromJsonString(LmStudioV1Schema))
const decodeOpenAiModelsText = Schema.decodeUnknownOption(Schema.fromJsonString(OpenAiModelsSchema))
const decodeOllamaManifestText = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaManifestSchema))

async function fetchText(url: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<string | undefined> {
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => undefined)
  if (!res || !res.ok) return undefined
  return res.text().catch(() => undefined)
}

async function resolveExecutable(candidates: string[], whichCmd: string): Promise<string | undefined> {
  for (const candidate of candidates) {
    if (candidate && fsSync.existsSync(candidate)) return candidate
  }
  const locator = process.platform === "win32" ? "where.exe" : "which"
  const found = await runProcess(locator, [whichCmd], 1_500)
  if (!found) return undefined
  const first = found.split(/\r?\n/)[0]?.trim()
  return first && fsSync.existsSync(first) ? first : undefined
}

async function findOllamaBinary() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
  const programFiles = process.env.ProgramFiles || "C:\\Program Files"
  const candidates =
    process.platform === "win32"
      ? [
          path.join(localAppData, "Programs", "Ollama", "ollama.exe"),
          path.join(programFiles, "Ollama", "ollama.exe"),
        ]
      : [
          "/usr/local/bin/ollama",
          "/opt/homebrew/bin/ollama",
          "/Applications/Ollama.app/Contents/Resources/ollama",
        ]
  return resolveExecutable(candidates, "ollama")
}

async function findLmStudioBinary() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
  const candidates =
    process.platform === "win32"
      ? [
          path.join(localAppData, "Programs", "LM Studio", "LM Studio.exe"),
          path.join(localAppData, "LM-Studio", "LM Studio.exe"),
        ]
      : ["/Applications/LM Studio.app"]
  return resolveExecutable(candidates, "lms")
}

async function findLmStudioCli() {
  const home = os.homedir()
  const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local")
  const candidates =
    process.platform === "win32"
      ? [
          path.join(home, ".lmstudio", "bin", "lms.exe"),
          path.join(localAppData, "Programs", "LM Studio", "resources", "app", ".webpack", "lms.exe"),
          path.join(localAppData, "LM-Studio", "resources", "app", ".webpack", "lms.exe"),
        ]
      : [
          path.join(home, ".lmstudio", "bin", "lms"),
          "/Applications/LM Studio.app/Contents/Resources/app/.webpack/lms",
        ]
  return resolveExecutable(candidates, "lms")
}

export function isPrimaryGgufFilename(fileName: string): boolean {
  if (!/\.gguf$/i.test(fileName) || /mmproj/i.test(fileName)) return false
  if (/-\d{5}-of-\d{5}\.gguf$/i.test(fileName)) return /-00001-of-\d{5}\.gguf$/i.test(fileName)
  return true
}

export function parseOllamaManifestSegments(segments: readonly string[]): string | undefined {
  if (segments.length < 3) return undefined
  const tag = segments[segments.length - 1]?.trim()
  const model = segments[segments.length - 2]?.trim()
  const namespace = segments[segments.length - 3]?.trim()
  const registry = segments.length >= 4 ? segments.slice(0, segments.length - 3).join("/") : "registry.ollama.ai"

  if (!tag || !model || !namespace) return undefined
  if (registry === "registry.ollama.ai" && namespace === "library") return `${model}:${tag}`
  if (registry === "registry.ollama.ai") return `${namespace}/${model}:${tag}`
  return `${registry}/${namespace}/${model}:${tag}`
}

async function scanOfflineOllamaModels(): Promise<LocalOllamaModelInfo[]> {
  const customRoot = process.env.OLLAMA_MODELS?.trim()
  const modelsRoot = customRoot || path.join(os.homedir(), ".ollama", "models")
  const manifestsRoot = path.join(modelsRoot, "manifests")
  if (!fsSync.existsSync(manifestsRoot)) return []

  const results: LocalOllamaModelInfo[] = []
  const deadline = Date.now() + 900

  const walk = async (dir: string, segments: string[]) => {
    if (segments.length > 5 || results.length >= 60 || Date.now() > deadline) return
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (results.length >= 60 || Date.now() > deadline) break
      const full = path.join(dir, entry.name)
      const nextSegments = [...segments, entry.name]
      if (entry.isDirectory()) {
        await walk(full, nextSegments)
        continue
      }
      if (!entry.isFile()) continue
      const modelTag = parseOllamaManifestSegments(nextSegments)
      if (!modelTag || /(?:embed|rerank|bge-)/i.test(modelTag)) continue
      const stat = await fs.stat(full).catch(() => undefined)
      if (!stat || stat.size <= 0 || stat.size > 256 * 1024) continue
      const raw = await fs.readFile(full, "utf8").catch(() => undefined)
      if (!raw) continue
      const parsed = decodeOllamaManifestText(raw)
      if (Option.isNone(parsed)) continue
      const sizeBytes = (parsed.value.layers ?? []).reduce(
        (sum, layer) => sum + (typeof layer.size === "number" ? layer.size : 0),
        0,
      )
      results.push({
        name: modelTag,
        model: modelTag,
        sizeBytes,
        modifiedAt: stat.mtime.toISOString(),
      })
    }
  }

  await walk(manifestsRoot, [])
  return results.toSorted((a, b) => (b.modifiedAt ?? "").localeCompare(a.modifiedAt ?? ""))
}

const MIN_GGUF_BYTES = 50 * 1024 * 1024
const MAX_SCANNED_GGUF_FILES = 60

async function scanLocalGgufFiles(): Promise<LocalGgufFileInfo[]> {
  const home = os.homedir()
  const roots = [
    path.join(home, "Downloads"),
    path.join(home, ".lmstudio", "models"),
    path.join(home, ".cache", "lm-studio", "models"),
    path.join(home, ".larpcode", "models"),
    path.join(home, ".cache", "huggingface", "hub"),
    path.join(home, "Models"),
    ...(process.platform === "win32" ? ["D:\\Models", "D:\\LMStudio", "D:\\AI\\Models", "C:\\Models"] : []),
  ]

  const found: LocalGgufFileInfo[] = []
  const seenPaths = new Set<string>()
  const deadline = Date.now() + 1_200

  const walk = async (dir: string, depth: number) => {
    if (depth > 4 || found.length >= MAX_SCANNED_GGUF_FILES || Date.now() > deadline) return

    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])

    for (const entry of entries) {
      if (found.length >= MAX_SCANNED_GGUF_FILES || Date.now() > deadline) break

      const full = path.join(dir, entry.name)

      if (entry.isDirectory()) {
        if (entry.name.startsWith("node_modules") || entry.name === ".git") continue
        await walk(full, depth + 1)
        continue
      }

      if (!entry.isFile() || !isPrimaryGgufFilename(entry.name)) continue

      const real = await fs.realpath(full).catch(() => full)

      if (seenPaths.has(real)) continue

      const stat = await fs.stat(real).catch(() => undefined)

      if (!stat || !stat.isFile() || stat.size < MIN_GGUF_BYTES) continue

      seenPaths.add(real)
      found.push({
        name: entry.name,
        path: real,
        sizeBytes: stat.size,
      })
    }
  }

  for (const root of roots) {
    if (fsSync.existsSync(root)) {
      await walk(root, 0)
    }
  }

  return found.toSorted((a, b) => b.sizeBytes - a.sizeBytes)
}

function sanitizeOllamaModelNameFromPath(filePath: string, overrideName?: string) {
  const base = overrideName?.trim() || path.basename(filePath).replace(/\.gguf$/i, "")
  const normalized = base
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72)

  return normalized || `local-gguf-${Date.now()}`
}

/** Probes running/installed Ollama and LM Studio servers and retrieves local model inventories and GGUF files. */
export const probeLocalRuntimes = (input?: {
  readonly ollamaUrl?: string
  readonly lmstudioUrl?: string
}): Effect.Effect<LocalRuntimesProbe> =>
  Effect.promise(async () => {
    const ollamaUrl = normalizeHttpRoot(input?.ollamaUrl, DEFAULT_OLLAMA_URL)
    const lmstudioUrl = normalizeHttpRoot(input?.lmstudioUrl, DEFAULT_LMSTUDIO_URL)

    const [ollamaVerRaw, ollamaTagsRaw, ollamaPsRaw, ollamaBinary, lmV1Raw, lmBinary, ggufFiles, offlineOllamaModels] =
      await Promise.all([
        fetchText(`${ollamaUrl}/api/version`),
        fetchText(`${ollamaUrl}/api/tags`),
        fetchText(`${ollamaUrl}/api/ps`),
        findOllamaBinary(),
        fetchText(`${lmstudioUrl}/api/v1/models`),
        findLmStudioBinary(),
        scanLocalGgufFiles(),
        scanOfflineOllamaModels(),
      ])

    const ollamaVer = ollamaVerRaw ? decodeOllamaVersionText(ollamaVerRaw) : Option.none()
    const ollamaTags = ollamaTagsRaw ? decodeOllamaTagsText(ollamaTagsRaw) : Option.none()
    const ollamaPs = ollamaPsRaw ? decodeOllamaPsText(ollamaPsRaw) : Option.none()
    const ollamaOnline = Option.isSome(ollamaVer) || Option.isSome(ollamaTags)

    const liveOllamaModels: LocalOllamaModelInfo[] = Option.isSome(ollamaTags)
      ? ollamaTags.value.models.flatMap((m) => {
          const name = (m.name || m.model || "").trim()
          if (!name) return []
          return [
            {
              name,
              model: m.model || name,
              sizeBytes: typeof m.size === "number" ? m.size : 0,
              parameterSize: m.details?.parameter_size,
              quantization: m.details?.quantization_level,
              family: m.details?.family,
              modifiedAt: m.modified_at,
            },
          ]
        })
      : []
    const ollamaModels = liveOllamaModels.length > 0 ? liveOllamaModels : offlineOllamaModels

    const runningModels = Option.isSome(ollamaPs)
      ? ollamaPs.value.models.flatMap((m) => {
          const id = (m.model || m.name || "").trim()
          return id ? [id] : []
        })
      : []

    let lmModels: LocalLmStudioModelInfo[] = []
    let lmOnline = false
    const decodedLmV1 = lmV1Raw ? decodeLmStudioV1Text(lmV1Raw) : Option.none()
    if (Option.isSome(decodedLmV1)) {
      lmOnline = true
      lmModels = decodedLmV1.value.models.flatMap((m) => {
        const key = (m.key || "").trim()
        if (!key) return []
        if (m.type && m.type !== "llm" && m.type !== "decision") return []
        return [
          {
            id: key,
            name: m.display_name || key,
            architecture: m.architecture ?? undefined,
            contextLength: m.max_context_length ?? undefined,
            loaded: (m.loaded_instances?.length ?? 0) > 0,
          },
        ]
      })
    }

    if (!lmOnline) {
      const openAiRaw = await fetchText(`${lmstudioUrl}/v1/models`)
      const decodedOai = openAiRaw ? decodeOpenAiModelsText(openAiRaw) : Option.none()
      if (Option.isSome(decodedOai)) {
        lmOnline = true
        lmModels = decodedOai.value.data.map((item) => ({ id: item.id, name: item.id }))
      }
    }

    return {
      ollama: {
        status: ollamaOnline ? "running" : ollamaBinary ? "stopped" : "not_installed",
        url: ollamaUrl,
        version: Option.isSome(ollamaVer) ? ollamaVer.value.version : undefined,
        binaryPath: ollamaBinary,
        models: ollamaModels,
        runningModels,
      },
      lmstudio: {
        status: lmOnline ? "running" : lmBinary ? "stopped" : "not_installed",
        url: lmstudioUrl,
        binaryPath: lmBinary,
        models: lmModels,
      },
      ggufFiles,
    }
  })

const HF_TRUSTED_AUTHORS = new Set([
  "unsloth",
  "qwen",
  "deepseek-ai",
  "bartowski",
  "lmstudio-community",
  "ggml-org",
  "google",
  "meta-llama",
  "mistralai",
  "nanbeige",
  "microsoft",
  "zai-org",
])

const HF_NOISY_REPO_RE =
  /(abliterated|heretic|uncensored|obliterat|lora\b|-asr\b|-tts\b|whisper|embed|rerank|bge-|medgemma|-qat-gguf$|-mtp-gguf$|prism-ml\/ternary)/i
const HF_NON_LLM_ARCH_RE = /(whisper|wav2vec|clap|clip|bert|t5encoder)/i
const HF_QUANT_RE = /(UD-IQ\d_[A-Z0-9]+|UD-Q\d_K_[A-Z0-9]+|UD-Q\d_[0-9A-Z]+|IQ\d_[A-Z0-9]+|Q\d_K_[A-Z0-9]+|Q\d_K|Q\d_[01]|MXFP4_MOE|MXFP4)/i

let cachedHfDefault: { expiresAt: number; items: LocalHuggingFaceModel[] } | undefined

function parseParamsFromRepoName(repoId: string): number {
  const match = repoId.match(/(?:^|[-_/.])(\d+(?:\.\d+)?)b(?:[-_.]|$)/i)
  if (!match) return 0
  const num = Number(match[1])
  if (!Number.isFinite(num) || num <= 0) return 0
  return Math.round(num * 1e9)
}

function parseActiveParamsFromRepoName(repoId: string): number | undefined {
  const match = repoId.match(/[-_](?:A|E)(\d+(?:\.\d+)?)B(?:[-_.]|$)/i)
  if (!match) return undefined
  const num = Number(match[1])
  if (!Number.isFinite(num) || num <= 0) return undefined
  return Math.round(num * 1e9)
}

function extractQuantsFromSiblings(
  siblings: readonly { readonly rfilename?: string }[] | undefined,
): string[] {
  if (!siblings) return []
  const seen = new Set<string>()
  const result: string[] = []

  for (const item of siblings) {
    const file = item.rfilename?.trim() ?? ""
    if (!file || !/\.gguf$/i.test(file)) continue
    if (/mmproj|imatrix|\bmtp\b|lora|bf16|fp16|f16|f32/i.test(file)) continue
    const match = HF_QUANT_RE.exec(file)
    if (!match) continue
    const quant = match[1].toUpperCase()
    if (seen.has(quant)) continue
    seen.add(quant)
    result.push(quant)
  }

  return result
}

function baseRepoKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/-gguf$/i, "")
    .replace(/^[^/]+\//, "")
    .replace(/^(qwen|meta-llama|nvidia|google|zai-org)_/i, "")
    .replace(/[^a-z0-9.]+/g, "")
}

async function fetchHfApiList(url: string): Promise<LocalHuggingFaceModel[]> {
  const raw = await fetchText(url, 7_500)
  if (!raw) return []
  const decoded = decodeHfModelsText(raw)
  if (Option.isNone(decoded)) return []

  const parsed: LocalHuggingFaceModel[] = []
  for (const item of decoded.value) {
    const id = item.id?.trim() ?? ""
    if (!id || !id.includes("/")) continue
    const slash = id.indexOf("/")
    const author = id.slice(0, slash)
    const name = id.slice(slash + 1)
    const arch = item.gguf?.architecture?.trim()
    if (arch && HF_NON_LLM_ARCH_RE.test(arch)) continue
    const quants = extractQuantsFromSiblings(item.siblings)
    if (quants.length === 0) continue
    const paramsTotal =
      typeof item.gguf?.total === "number" && item.gguf.total > 0
        ? item.gguf.total
        : parseParamsFromRepoName(name)
    if (paramsTotal <= 0) continue

    parsed.push({
      id,
      author,
      name,
      downloads: typeof item.downloads === "number" ? item.downloads : 0,
      likes: typeof item.likes === "number" ? item.likes : 0,
      paramsTotal,
      activeParamsTotal: parseActiveParamsFromRepoName(name),
      architecture: arch,
      contextLength:
        typeof item.gguf?.context_length === "number" && item.gguf.context_length > 0
          ? item.gguf.context_length
          : undefined,
      tags: [...(item.tags ?? [])].slice(0, 12),
      quants,
    })
  }

  return parsed
}

/** Fetches popular or searched GGUF LLM repositories from HuggingFace Hub. */
export const fetchHuggingFaceModels = (input?: {
  readonly search?: string
  readonly sort?: "trending" | "downloads"
  readonly limit?: number
}): Effect.Effect<LocalHuggingFaceModel[]> =>
  Effect.promise(async () => {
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

    if (cachedHfDefault && cachedHfDefault.expiresAt > Date.now()) {
      return cachedHfDefault.items.slice(0, limit)
    }

    const urls = [
      `https://huggingface.co/api/models?author=unsloth&filter=gguf,conversational&sort=trendingScore&direction=-1&limit=40&${expand}`,
      `https://huggingface.co/api/models?filter=gguf,conversational&sort=downloads&direction=-1&limit=40&${expand}`,
      `https://huggingface.co/api/models?filter=gguf,conversational&sort=likes&direction=-1&limit=32&${expand}`,
      `https://huggingface.co/api/models?author=unsloth&search=qwen3&filter=gguf,conversational&sort=downloads&direction=-1&limit=24&${expand}`,
      `https://huggingface.co/api/models?author=unsloth&search=deepseek&filter=gguf,conversational&sort=downloads&direction=-1&limit=20&${expand}`,
    ]

    const batches = await Promise.all(urls.map((u) => fetchHfApiList(u)))
    const byId = new Map<string, LocalHuggingFaceModel>()

    for (const batch of batches) {
      for (const item of batch) {
        if (HF_NOISY_REPO_RE.test(item.id)) continue
        const trusted = HF_TRUSTED_AUTHORS.has(item.author.toLowerCase())
        if (!trusted && item.downloads < 250_000) continue
        const existing = byId.get(item.id)
        if (!existing || item.downloads > existing.downloads) {
          byId.set(item.id, item)
        }
      }
    }

    // Deduplicate overlapping mirror repos of the same model while ranking highest downloads and likes first.
    const bestByModel = new Map<string, LocalHuggingFaceModel>()
    const scoreModel = (m: LocalHuggingFaceModel) =>
      (HF_TRUSTED_AUTHORS.has(m.author.toLowerCase()) ? 250_000 : 0) + m.downloads + m.likes * 200

    for (const item of byId.values()) {
      const key = baseRepoKey(item.id)
      const prev = bestByModel.get(key)
      if (!prev || scoreModel(item) > scoreModel(prev)) {
        bestByModel.set(key, item)
      }
    }

    const items = [...bestByModel.values()].toSorted((a, b) => scoreModel(b) - scoreModel(a)).slice(0, 96)
    if (items.length > 0) {
      cachedHfDefault = { expiresAt: Date.now() + 5 * 60_000, items }
    }
    return items.slice(0, limit)
  })

async function downloadFileWithProgress(
  url: string,
  destPath: string,
  taskId: string,
  phase: LocalAiTaskSnapshot["phase"],
  signal: AbortSignal,
) {
  const response = await fetch(url, {
    headers: { "User-Agent": "LarpCode-Desktop" },
    redirect: "follow",
    signal,
  })
  if (!response.ok || !response.body) {
    throw new Error(`HTTP ${response.status} while downloading ${url}`)
  }

  const total = Number(response.headers.get("content-length") || "0")
  const reader = response.body.getReader()
  const stream = fsSync.createWriteStream(destPath)
  let downloaded = 0

  try {
    for (;;) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError")
      const chunk = await reader.read()
      if (chunk.done) break
      if (chunk.value) {
        downloaded += chunk.value.byteLength
        stream.write(chunk.value)
        const percent = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : undefined
        setTaskState({
          taskId,
          phase,
          downloadedBytes: downloaded,
          totalBytes: total > 0 ? total : undefined,
          percent,
          detail: "downloading_ollama",
        })
      }
    }
  } finally {
    stream.end()
  }
}

async function waitForOllamaReady(ollamaUrl: string, signal: AbortSignal) {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError")
    const version = await fetchText(`${ollamaUrl}/api/version`, 1_200)
    if (version) return true
    await new Promise((resolve) => setTimeout(resolve, 450))
  }
  return false
}

async function installOllamaBinary(taskId: string, signal: AbortSignal, modelTag?: string) {
  if (process.platform === "win32") {
    const setupPath = path.join(os.tmpdir(), `larpcode-ollama-setup-${Date.now()}.exe`)
    setTaskState({ taskId, phase: "downloading_runtime", modelTag, percent: 0, detail: "downloading_ollama" })
    let installed = false
    try {
      await downloadFileWithProgress(OLLAMA_WIN_SETUP_URL, setupPath, taskId, "downloading_runtime", signal)
      setTaskState({ taskId, phase: "installing_runtime", modelTag, percent: 100, detail: "installing_ollama" })
      const silentOut = await runProcess(setupPath, ["/VERYSILENT", "/NORESTART"], 240_000)
      const detected = await findOllamaBinary()
      installed = silentOut !== undefined || detected !== undefined
    } finally {
      await fs.unlink(setupPath).catch(() => undefined)
    }

    if (!installed && !signal.aborted) {
      setTaskState({ taskId, phase: "installing_runtime", modelTag, detail: "winget_ollama" })
      await runProcess(
        "winget.exe",
        ["install", "-e", "--id", "Ollama.Ollama", "--silent", "--accept-package-agreements", "--accept-source-agreements"],
        240_000,
      )
    }
    return findOllamaBinary()
  }

  if (process.platform === "darwin") {
    setTaskState({ taskId, phase: "installing_runtime", modelTag, detail: "brew_ollama" })
    await runProcess("brew", ["install", "ollama"], 240_000)
    return findOllamaBinary()
  }

  return undefined
}

async function ensureOllamaInternal(ollamaUrl: string, taskId: string, signal: AbortSignal, modelTag?: string) {
  setTaskState({ taskId, phase: "checking", modelTag, percent: 0, detail: "probing" })
  const alreadyUp = await fetchText(`${ollamaUrl}/api/version`, 1_500)
  if (alreadyUp) return

  const resolved = (await findOllamaBinary()) ?? (await installOllamaBinary(taskId, signal, modelTag))
  if (!resolved) {
    throw new Error("Ollama could not be installed automatically. Install from ollama.com and click Scan again.")
  }

  setTaskState({ taskId, phase: "starting_runtime", modelTag, detail: "starting_ollama" })
  const parsed = new URL(ollamaUrl)
  const customHost =
    parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost"
      ? parsed.host
      : parsed.port && parsed.port !== "11434"
        ? parsed.host
        : undefined
  const child = spawn(resolved, ["serve"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: customHost ? { ...process.env, OLLAMA_HOST: customHost } : process.env,
  })
  child.unref()

  const online = await waitForOllamaReady(ollamaUrl, signal)
  if (!online) {
    throw new Error(`Ollama did not respond on ${ollamaUrl} after starting`)
  }
}

/** Ensures Ollama is installed and running locally, launching it if stopped. */
export const ensureOllamaReady = (input?: { readonly ollamaUrl?: string }): Effect.Effect<LocalAiTaskSnapshot> =>
  Effect.promise(async () => {
    if (ACTIVE_PHASES.has(taskState.phase)) return taskState
    const taskId = makeTaskId("ollama")
    const ollamaUrl = normalizeHttpRoot(input?.ollamaUrl, DEFAULT_OLLAMA_URL)
    const controller = new AbortController()
    activeAbort = controller

    try {
      await ensureOllamaInternal(ollamaUrl, taskId, controller.signal)
      return setTaskState({ taskId, phase: "completed", percent: 100, detail: "ready" })
    } catch (error) {
      if (controller.signal.aborted) {
        return setTaskState({ taskId, phase: "cancelled", detail: "cancelled" })
      }
      return setTaskState({
        taskId,
        phase: "error",
        error: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (activeAbort === controller) activeAbort = undefined
    }
  })

/** Installs/starts Ollama if necessary and pulls an Ollama model while updating task progress. */
export const pullLocalModel = (input: {
  readonly modelTag: string
  readonly ollamaUrl?: string
}): Effect.Effect<LocalAiTaskSnapshot> =>
  Effect.promise(async () => {
    if (ACTIVE_PHASES.has(taskState.phase)) return taskState
    const modelTag = input.modelTag.trim()
    if (!modelTag) {
      return setTaskState({ taskId: makeTaskId("pull"), phase: "error", error: "Model tag is empty" })
    }

    const taskId = makeTaskId("pull")
    const ollamaUrl = normalizeHttpRoot(input.ollamaUrl, DEFAULT_OLLAMA_URL)
    const controller = new AbortController()
    activeAbort = controller

    try {
      await ensureOllamaInternal(ollamaUrl, taskId, controller.signal, modelTag)
      setTaskState({ taskId, phase: "pulling_model", modelTag, percent: 0, detail: "pulling manifest" })

      const res = await fetch(`${ollamaUrl}/api/pull`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: modelTag, name: modelTag, stream: true }),
        signal: controller.signal,
      })
      if (!res.ok || !res.body) {
        throw new Error(`Ollama /api/pull returned HTTP ${res.status}`)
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
          const parsedOpt = decodePullChunk(line)
          if (Option.isNone(parsedOpt)) continue
          const parsed = parsedOpt.value
          if (parsed.error) throw new Error(parsed.error)
          const completed = parsed.completed
          const total = parsed.total
          const percent =
            typeof completed === "number" && typeof total === "number" && total > 0
              ? Math.min(100, Math.round((completed / total) * 100))
              : undefined
          setTaskState({
            taskId,
            phase: "pulling_model",
            modelTag,
            downloadedBytes: completed,
            totalBytes: total,
            percent,
            detail: parsed.status ?? "downloading",
          })
        }
      }

      if (buffer.trim()) {
        const tail = decodePullChunk(buffer.trim())
        if (Option.isSome(tail) && tail.value.error) throw new Error(tail.value.error)
      }

      return setTaskState({ taskId, phase: "completed", modelTag, percent: 100, detail: "success" })
    } catch (error) {
      if (controller.signal.aborted) {
        return setTaskState({ taskId, phase: "cancelled", modelTag, detail: "cancelled" })
      }
      return setTaskState({
        taskId,
        phase: "error",
        modelTag,
        error: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (activeAbort === controller) activeAbort = undefined
    }
  })

async function resolveMatchingOllamaTag(ollamaUrl: string, targetTag: string): Promise<string | undefined> {
  const raw = await fetchText(`${ollamaUrl}/api/tags`, 2_500)
  if (!raw) return undefined
  const parsed = decodeOllamaTagsText(raw)
  if (Option.isNone(parsed)) return undefined
  const lower = targetTag.toLowerCase()
  for (const entry of parsed.value.models) {
    const name = (entry.name || entry.model || "").trim()
    if (!name) continue
    const nameLower = name.toLowerCase()
    if (nameLower === lower || nameLower === `${lower}:latest` || `${nameLower}:latest` === lower) {
      return name
    }
  }
  return undefined
}

async function listRunningOllamaModels(ollamaUrl: string): Promise<string[]> {
  const raw = await fetchText(`${ollamaUrl}/api/ps`, 2_000)
  if (!raw) return []
  const parsed = decodeOllamaPsText(raw)
  if (Option.isNone(parsed)) return []
  return parsed.value.models.flatMap((item) => {
    const id = (item.model || item.name || "").trim()
    return id ? [id] : []
  })
}

async function warmOllamaModel(ollamaUrl: string, modelID: string): Promise<void> {
  const running = await listRunningOllamaModels(ollamaUrl)
  const lower = modelID.toLowerCase()
  if (running.some((name) => name.toLowerCase() === lower || `${name.toLowerCase()}:latest` === lower)) return

  await fetch(`${ollamaUrl}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: modelID, prompt: "", keep_alive: "15m", stream: false }),
    signal: AbortSignal.timeout(22_000),
  }).catch(() => undefined)
}

async function importLocalGgufInternal(input: {
  readonly filePath: string
  readonly modelName?: string
  readonly ollamaUrl: string
  readonly taskId: string
  readonly signal: AbortSignal
}): Promise<string> {
  const resolvedPath = path.resolve(input.filePath.trim())
  const baseTag = sanitizeOllamaModelNameFromPath(resolvedPath, input.modelName)
  await ensureOllamaInternal(input.ollamaUrl, input.taskId, input.signal, baseTag)

  const alreadyImported = await resolveMatchingOllamaTag(input.ollamaUrl, baseTag)
  if (alreadyImported) return alreadyImported

  const ollamaBinary = await findOllamaBinary()
  if (!ollamaBinary) {
    throw new Error("Ollama CLI binary not found on disk. Install or repair Ollama first.")
  }

  setTaskState({
    taskId: input.taskId,
    phase: "configuring",
    modelTag: baseTag,
    percent: 35,
    detail: "importing_gguf",
  })

  const modelfilePath = path.join(os.tmpdir(), `larpcode-modelfile-${Date.now()}.txt`)
  await fs.writeFile(modelfilePath, `FROM "${resolvedPath}"\n`, "utf8")

  const parsedUrl = new URL(input.ollamaUrl)
  const env = { ...process.env, OLLAMA_HOST: parsedUrl.host }

  await new Promise<void>((resolve, reject) => {
    const child = spawn(ollamaBinary, ["create", baseTag, "-f", modelfilePath], {
      windowsHide: true,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    })

    let stderrText = ""
    const onAbort = () => {
      child.kill()
      reject(new DOMException("Aborted", "AbortError"))
    }

    input.signal.addEventListener("abort", onAbort, { once: true })
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrText = `${stderrText}${chunk.toString()}`.slice(-1000)
    })
    child.on("error", (err) => {
      input.signal.removeEventListener("abort", onAbort)
      reject(err)
    })
    child.on("close", (code) => {
      input.signal.removeEventListener("abort", onAbort)

      if (code === 0) {
        resolve()
        return
      }

      reject(new Error(stderrText.trim() || `ollama create exited with status ${String(code)}`))
    })
  }).finally(() => fs.unlink(modelfilePath).catch(() => undefined))

  return (await resolveMatchingOllamaTag(input.ollamaUrl, baseTag)) ?? `${baseTag}:latest`
}

async function isLmStudioOnline(lmstudioUrl: string): Promise<boolean> {
  const v1 = await fetchText(`${lmstudioUrl}/api/v1/models`, 1_500)
  if (v1) return true
  const oai = await fetchText(`${lmstudioUrl}/v1/models`, 1_500)
  return Boolean(oai)
}

async function ensureLmStudioInternal(lmstudioUrl: string, modelID?: string) {
  const cli = await findLmStudioCli()
  const alreadyOnline = await isLmStudioOnline(lmstudioUrl)

  if (!alreadyOnline) {
    const port = new URL(lmstudioUrl).port
    if (cli) {
      const args = port && port !== "1234" ? ["server", "start", "--port", port] : ["server", "start"]
      await runProcess(cli, args, 15_000)
    }

    if (!(await isLmStudioOnline(lmstudioUrl))) {
      const bin = await findLmStudioBinary()
      if (bin && !bin.toLowerCase().endsWith("lms") && !bin.toLowerCase().endsWith("lms.exe")) {
        const child = spawn(bin, process.platform === "win32" ? ["--minimized"] : [], {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        })
        child.unref()
      }
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        if (cli && !(await isLmStudioOnline(lmstudioUrl))) {
          const args = port && port !== "1234" ? ["server", "start", "--port", port] : ["server", "start"]
          await runProcess(cli, args, 4_000)
        }
        if (await isLmStudioOnline(lmstudioUrl)) break
        await new Promise((resolve) => setTimeout(resolve, 600))
      }
    }

    if (!(await isLmStudioOnline(lmstudioUrl))) {
      throw new Error(`LM Studio server did not respond on ${lmstudioUrl}. Open LM Studio and enable Local Server.`)
    }
  }

  if (modelID && cli) {
    const v1Raw = await fetchText(`${lmstudioUrl}/api/v1/models`, 1_500)
    const parsed = v1Raw ? decodeLmStudioV1Text(v1Raw) : Option.none()
    const loaded =
      Option.isSome(parsed) &&
      parsed.value.models.some((item) => item.key === modelID && (item.loaded_instances?.length ?? 0) > 0)
    if (!loaded) {
      await runProcess(cli, ["load", modelID, "--yes"], 30_000)
    }
  }
}

/** Registers a local .gguf model file into Ollama via a generated Modelfile and returns its Ollama tag. */
export const importLocalGgufModel = (input: {
  readonly filePath: string
  readonly modelName?: string
  readonly ollamaUrl?: string
}): Effect.Effect<LocalAiTaskSnapshot> =>
  Effect.promise(async () => {
    if (ACTIVE_PHASES.has(taskState.phase)) return taskState

    const resolvedPath = path.resolve(input.filePath.trim())

    if (!resolvedPath || !/\.gguf$/i.test(resolvedPath) || /[\r\n"]/.test(resolvedPath)) {
      return setTaskState({ taskId: makeTaskId("gguf"), phase: "error", error: "Invalid GGUF file path" })
    }

    const stat = await fs.stat(resolvedPath).catch(() => undefined)

    if (!stat || !stat.isFile()) {
      return setTaskState({ taskId: makeTaskId("gguf"), phase: "error", error: "GGUF file does not exist on disk" })
    }

    const initialTag = sanitizeOllamaModelNameFromPath(resolvedPath, input.modelName)
    const taskId = makeTaskId("gguf")
    const ollamaUrl = normalizeHttpRoot(input.ollamaUrl, DEFAULT_OLLAMA_URL)
    const controller = new AbortController()
    activeAbort = controller

    return importLocalGgufInternal({
      filePath: resolvedPath,
      modelName: input.modelName,
      ollamaUrl,
      taskId,
      signal: controller.signal,
    })
      .then((exactTag) => setTaskState({ taskId, phase: "completed", modelTag: exactTag, percent: 100, detail: "success" }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return setTaskState({ taskId, phase: "cancelled", modelTag: initialTag, detail: "cancelled" })
        }

        return setTaskState({
          taskId,
          phase: "error",
          modelTag: initialTag,
          error: error instanceof Error ? error.message : String(error),
        })
      })
      .finally(() => {
        if (activeAbort === controller) activeAbort = undefined
      })
  })

const inFlightModelActivations = new Map<string, Promise<LocalModelEnsureReadyResult>>()

/** Automatically ensures local runtime (Ollama / LM Studio) and model weights are ready to answer chat prompts. */
export const ensureLocalModelReady = (
  input: LocalModelEnsureReadyInput,
): Effect.Effect<LocalModelEnsureReadyResult> =>
  Effect.promise(async () => {
    const dedupeKey = `${input.source}:${input.filePath?.trim() || input.modelID?.trim() || ""}`
    const existing = inFlightModelActivations.get(dedupeKey)
    if (existing) return existing

    const run = (async (): Promise<LocalModelEnsureReadyResult> => {
      const ollamaUrl = normalizeHttpRoot(input.ollamaUrl, DEFAULT_OLLAMA_URL)
      const lmstudioUrl = normalizeHttpRoot(input.lmstudioUrl, DEFAULT_LMSTUDIO_URL)
      const controller = new AbortController()

      if (input.source === "gguf") {
        const filePath = input.filePath?.trim()
        if (!filePath) return { ok: false, error: "GGUF file path is missing" }
        const resolvedPath = path.resolve(filePath)
        if (!/\.gguf$/i.test(resolvedPath) || /[\r\n"]/.test(resolvedPath)) {
          return { ok: false, error: "Invalid GGUF file path" }
        }
        const stat = await fs.stat(resolvedPath).catch(() => undefined)
        if (!stat || !stat.isFile()) {
          return { ok: false, error: `Model file not found on disk: ${resolvedPath}` }
        }

        const taskId = makeTaskId("auto-gguf")
        const tag = await importLocalGgufInternal({
          filePath: resolvedPath,
          ollamaUrl,
          taskId,
          signal: controller.signal,
        })
        await Effect.runPromise(writeLocalProviderConfig({ providerID: "ollama", baseURL: ollamaUrl }))
        await warmOllamaModel(ollamaUrl, tag)
        setTaskState({ taskId, phase: "completed", modelTag: tag, percent: 100, detail: "success" })
        return { ok: true, providerID: "ollama", modelID: tag }
      }

      if (input.source === "ollama") {
        const modelID = input.modelID?.trim()
        if (!modelID) return { ok: false, error: "Ollama model ID is missing" }
        const taskId = makeTaskId("auto-ollama")
        await ensureOllamaInternal(ollamaUrl, taskId, controller.signal, modelID)
        const resolvedTag = (await resolveMatchingOllamaTag(ollamaUrl, modelID)) ?? modelID
        await Effect.runPromise(writeLocalProviderConfig({ providerID: "ollama", baseURL: ollamaUrl }))
        await warmOllamaModel(ollamaUrl, resolvedTag)
        setTaskState({ taskId, phase: "completed", modelTag: resolvedTag, percent: 100, detail: "success" })
        return { ok: true, providerID: "ollama", modelID: resolvedTag }
      }

      if (input.source === "lmstudio") {
        const modelID = input.modelID?.trim()
        if (!modelID) return { ok: false, error: "LM Studio model ID is missing" }
        await ensureLmStudioInternal(lmstudioUrl, modelID)
        await Effect.runPromise(writeLocalProviderConfig({ providerID: "lmstudio", baseURL: lmstudioUrl }))
        return { ok: true, providerID: "lmstudio", modelID }
      }

      return { ok: true, modelID: input.modelID }
    })()
      .catch((error: unknown): LocalModelEnsureReadyResult => ({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }))
      .finally(() => {
        if (inFlightModelActivations.get(dedupeKey) === run) {
          inFlightModelActivations.delete(dedupeKey)
        }
      })

    inFlightModelActivations.set(dedupeKey, run)
    return run
  })

/** Deletes an installed Ollama model from local storage. */
export const deleteLocalOllamaModel = (input: {
  readonly modelTag: string
  readonly ollamaUrl?: string
}): Effect.Effect<{ readonly ok: boolean; readonly error?: string }> =>
  Effect.promise(async () => {
    const ollamaUrl = normalizeHttpRoot(input.ollamaUrl, DEFAULT_OLLAMA_URL)
    const modelTag = input.modelTag.trim()
    if (!modelTag) return { ok: false, error: "Empty model tag" }
    const res = await fetch(`${ollamaUrl}/api/delete`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelTag, name: modelTag }),
      signal: AbortSignal.timeout(10_000),
    }).catch((error) => (error instanceof Error ? error : new Error(String(error))))
    if (res instanceof Error) return { ok: false, error: res.message }
    if (!res.ok) return { ok: false, error: `Ollama /api/delete returned HTTP ${res.status}` }
    return { ok: true }
  })

/** Returns the current Local AI runtime installation / model download task state. */
export const getLocalAiTaskStatus = (): Effect.Effect<LocalAiTaskSnapshot> => Effect.sync(() => taskState)

/** Cancels the currently running Ollama download / model pull task if any. */
export const cancelLocalAiTask = (): Effect.Effect<{ readonly cancelled: boolean }> =>
  Effect.sync(() => {
    if (!activeAbort) return { cancelled: false }
    activeAbort.abort()
    return { cancelled: true }
  })

/** Updates global opencode config for a local provider endpoint and/or default model cleanly. */
export const writeLocalProviderConfig = (input: {
  readonly providerID: string
  readonly baseURL?: string
  readonly defaultModel?: string
}): Effect.Effect<{ readonly path: string }, Error> =>
  updateGlobalOpencodeConfig((rootMap) => {
    if (input.baseURL?.trim()) {
      const providersMap = toJsonMap(rootMap.get("providers"))
      const entryMap = toJsonMap(providersMap.get(input.providerID))
      const settingsMap = toJsonMap(entryMap.get("settings"))

      const fallback = input.providerID === "lmstudio" ? DEFAULT_LMSTUDIO_URL : DEFAULT_OLLAMA_URL
      const normalizedRoot = normalizeHttpRoot(input.baseURL, fallback)
      settingsMap.set("baseURL", `${normalizedRoot}/v1`)
      settingsMap.set("syncSeq", String(Date.now()))

      entryMap.set("settings", Object.fromEntries(settingsMap))
      providersMap.set(input.providerID, Object.fromEntries(entryMap))
      rootMap.set("providers", Object.fromEntries(providersMap))
    }

    if (input.defaultModel?.trim()) {
      rootMap.set("model", input.defaultModel.trim())
    }
  })
