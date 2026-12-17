import type {
  LocalAiTaskSnapshot,
  LocalGpuInfo,
  LocalHardwareProfile,
  LocalLmStudioModelInfo,
  LocalOllamaModelInfo,
  LocalRuntimesProbe,
} from "@opencode/app/desktop"
import { execFile, spawn } from "node:child_process"
import fsSync from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Option, Schema } from "effect"
import { resolveOpencodeConfigDir } from "./tui-sync"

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

const WinGpuRowSchema = Schema.Struct({
  name: Schema.String,
  vramBytes: Schema.Number,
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
const decodeWinGpuArray = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(WinGpuRowSchema)))
const decodeWinGpuSingle = Schema.decodeUnknownOption(Schema.fromJsonString(WinGpuRowSchema))
const decodeMacDisplays = Schema.decodeUnknownOption(Schema.fromJsonString(MacDisplayOutputSchema))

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

function normalizeHttpRoot(raw: string | undefined, fallback: string) {
  const candidate = raw?.trim() || fallback
  if (!URL.canParse(candidate)) return fallback
  const parsed = new URL(candidate)
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return fallback
  parsed.pathname = parsed.pathname.replace(/\/+(?:api\/v1|v1|api)\/?$/, "")
  parsed.search = ""
  parsed.hash = ""
  return parsed.toString().replace(/\/+$/, "")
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

async function detectWindowsGpus(): Promise<LocalGpuInfo[]> {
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
      if (!gpuName || !Number.isFinite(memMib) || memMib <= 0) continue
      collected.push({
        name: gpuName,
        vramBytes: Math.round(memMib * 1024 * 1024),
        vendor: "nvidia",
        dedicated: true,
      })
    }
    if (collected.length > 0) break
  }

  const psScript = [
    "$reg = @{}",
    "Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | ForEach-Object {",
    "  $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue",
    "  if ($p.'DriverDesc' -and $p.'HardwareInformation.qwMemorySize') { $reg[$p.'DriverDesc'] = [double]$p.'HardwareInformation.qwMemorySize' }",
    "}",
    "$items = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object {",
    "  $vram = [double]0",
    "  if ($_.Name -and $reg.ContainsKey($_.Name)) { $vram = $reg[$_.Name] }",
    "  elseif ($_.AdapterRAM) { $vram = [double]$_.AdapterRAM }",
    "  [pscustomobject]@{ name = [string]$_.Name; vramBytes = $vram }",
    "}",
    "$items | ConvertTo-Json -Compress",
  ].join("\n")

  const psOut = await runPowerShell(psScript, 4_500)
  if (psOut) {
    const arrOpt = decodeWinGpuArray(psOut)
    const singleOpt = Option.isNone(arrOpt) ? decodeWinGpuSingle(psOut) : Option.none()
    const rows = Option.isSome(arrOpt) ? arrOpt.value : Option.isSome(singleOpt) ? [singleOpt.value] : []
    for (const row of rows) {
      const name = row.name.trim()
      if (!name) continue
      const alreadyFound = collected.some((item) => item.name.toLowerCase() === name.toLowerCase())
      if (alreadyFound) continue
      const vendor = classifyGpuVendor(name)
      const vramBytes = Number.isFinite(row.vramBytes) && row.vramBytes > 0 ? Math.round(row.vramBytes) : 0
      const dedicated =
        vendor === "nvidia" || (vendor === "amd" && vramBytes >= 1.5 * 1024 * 1024 * 1024) || /arc/i.test(name)
      collected.push({ name, vramBytes, vendor, dedicated })
    }
  }

  const physical = collected.filter((gpu) => !isVirtualAdapter(gpu.name))
  return physical.length > 0 ? physical : collected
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
      if (!name || !Number.isFinite(memMib) || memMib <= 0) continue
      gpus.push({ name, vramBytes: Math.round(memMib * 1024 * 1024), vendor: "nvidia", dedicated: true })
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
      gpus.push({ name: `Linux GPU (${card})`, vramBytes, vendor: "amd", dedicated: true })
    }
  }

  return gpus
}

/** Detects local CPU, RAM, disk space, and dedicated or unified GPU VRAM on the host PC. */
export const detectLocalHardware = (): Effect.Effect<LocalHardwareProfile> =>
  Effect.promise(async () => {
    const cpus = os.cpus()
    const ramTotalBytes = os.totalmem()
    const ramFreeBytes = os.freemem()
    const homeDir = os.homedir()
    const diskPath = process.platform === "win32" ? path.parse(homeDir).root : homeDir
    const stat = await fs.statfs(diskPath).catch(() => undefined)
    const diskFreeBytes = stat ? stat.bavail * stat.bsize : 0

  if (process.platform === "win32") return detectWindowsHardware(cpus, ramTotalBytes, ramFreeBytes, diskFreeBytes, diskPath)

  if (process.platform === "darwin") return detectMacHardware(cpus, ramTotalBytes, ramFreeBytes, diskFreeBytes, diskPath)

  const gpus = await detectLinuxGpus()
  const effectiveVramBytes = gpus.reduce(
    (max, gpu) => (gpu.dedicated || gpu.vendor === "apple" ? Math.max(max, gpu.vramBytes) : max),
    0,
  )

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
    effectiveVramBytes,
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
  const gpus = await detectWindowsGpus()
  const effectiveVramBytes = gpus.reduce(
    (max, gpu) => (gpu.dedicated ? Math.max(max, gpu.vramBytes) : max),
    0,
  )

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
    effectiveVramBytes,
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
  const effectiveVramBytes = mac.unified
    ? Math.round(ramTotalBytes * 0.72)
    : mac.gpus.reduce((max, gpu) => (gpu.dedicated || gpu.vendor === "apple" ? Math.max(max, gpu.vramBytes) : max), 0)

  return {
    platform: process.platform,
    arch: process.arch,
    cpuName: cpus[0]?.model.replace(/\s+/g, " ").trim() || "CPU",
    cpuCores: cpus.length,
    ramTotalBytes,
    ramFreeBytes,
    diskFreeBytes,
    diskPath,
    unifiedMemory: mac.unified,
    effectiveVramBytes,
    gpus: mac.gpus,
  }
}

const decodeOllamaVersionText = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaVersionSchema))
const decodeOllamaTagsText = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaTagsSchema))
const decodeOllamaPsText = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaPsSchema))
const decodeLmStudioV1Text = Schema.decodeUnknownOption(Schema.fromJsonString(LmStudioV1Schema))
const decodeOpenAiModelsText = Schema.decodeUnknownOption(Schema.fromJsonString(OpenAiModelsSchema))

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

/** Probes running/installed Ollama and LM Studio servers and retrieves local model inventories. */
export const probeLocalRuntimes = (input?: {
  readonly ollamaUrl?: string
  readonly lmstudioUrl?: string
}): Effect.Effect<LocalRuntimesProbe> =>
  Effect.promise(async () => {
    const ollamaUrl = normalizeHttpRoot(input?.ollamaUrl, DEFAULT_OLLAMA_URL)
    const lmstudioUrl = normalizeHttpRoot(input?.lmstudioUrl, DEFAULT_LMSTUDIO_URL)

    const [ollamaVerRaw, ollamaTagsRaw, ollamaPsRaw, ollamaBinary, lmV1Raw, lmBinary] = await Promise.all([
      fetchText(`${ollamaUrl}/api/version`),
      fetchText(`${ollamaUrl}/api/tags`),
      fetchText(`${ollamaUrl}/api/ps`),
      findOllamaBinary(),
      fetchText(`${lmstudioUrl}/api/v1/models`),
      findLmStudioBinary(),
    ])

    const ollamaVer = ollamaVerRaw ? decodeOllamaVersionText(ollamaVerRaw) : Option.none()
    const ollamaTags = ollamaTagsRaw ? decodeOllamaTagsText(ollamaTagsRaw) : Option.none()
    const ollamaPs = ollamaPsRaw ? decodeOllamaPsText(ollamaPsRaw) : Option.none()
    const ollamaOnline = Option.isSome(ollamaVer) || Option.isSome(ollamaTags)

    const ollamaModels: LocalOllamaModelInfo[] = Option.isSome(ollamaTags)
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
    }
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

function stripJsoncToJson(input: string) {
  let out = ""
  let inString = false
  let escaped = false
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    const next = input[i + 1]
    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
        i++
        continue
      }
      if (ch === "\\") {
        escaped = true
        i++
        continue
      }
      if (ch === '"') inString = false
      i++
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      i++
      continue
    }
    if (ch === "/" && next === "/") {
      while (i < input.length && input[i] !== "\n") i++
      continue
    }
    if (ch === "/" && next === "*") {
      i += 2
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) i++
      i += 2
      continue
    }
    out += ch
    i++
  }

  let noTrailing = ""
  inString = false
  escaped = false
  for (let j = 0; j < out.length; j++) {
    const ch = out[j]
    if (inString) {
      noTrailing += ch
      if (escaped) {
        escaped = false
        continue
      }
      if (ch === "\\") {
        escaped = true
        continue
      }
      if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      noTrailing += ch
      continue
    }
    if (ch === ",") {
      let k = j + 1
      while (k < out.length && /\s/.test(out[k])) k++
      if (out[k] === "}" || out[k] === "]") continue
    }
    noTrailing += ch
  }
  return noTrailing.trim() || "{}"
}

const decodeJsonConfigText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)))
const decodeJsonObject = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json))

function toJsonMap(value: Schema.Json | undefined) {
  if (value === undefined) return new Map<string, Schema.Json>()
  const decoded = decodeJsonObject(value)
  return Option.isSome(decoded) ? new Map(Object.entries(decoded.value)) : new Map<string, Schema.Json>()
}

/** Updates global opencode config for a local provider endpoint (and optional default model) cleanly. */
export const writeLocalProviderConfig = (input: {
  readonly providerID: "ollama" | "lmstudio"
  readonly baseURL: string
  readonly defaultModel?: string
}): Effect.Effect<{ readonly path: string }, Error> =>
  Effect.tryPromise({
    try: async () => {
      const configDir = resolveOpencodeConfigDir()
      await fs.mkdir(configDir, { recursive: true })
      const jsoncPath = path.join(configDir, "opencode.jsonc")
      const jsonPath = path.join(configDir, "opencode.json")
      const targetPath = fsSync.existsSync(jsoncPath) ? jsoncPath : fsSync.existsSync(jsonPath) ? jsonPath : jsoncPath

      const raw = await fs.readFile(targetPath, "utf8").catch(() => "{}")
      const cleaned = stripJsoncToJson(raw)
      const decoded = decodeJsonConfigText(cleaned)
      const rootMap = new Map<string, Schema.Json>(Option.isSome(decoded) ? Object.entries(decoded.value) : [])

      const providersMap = toJsonMap(rootMap.get("providers"))
      const entryMap = toJsonMap(providersMap.get(input.providerID))
      const settingsMap = toJsonMap(entryMap.get("settings"))

      const normalizedRoot = normalizeHttpRoot(
        input.baseURL,
        input.providerID === "lmstudio" ? DEFAULT_LMSTUDIO_URL : DEFAULT_OLLAMA_URL,
      )
      settingsMap.set("baseURL", `${normalizedRoot}/v1`)
      settingsMap.set("syncSeq", String(Date.now()))

      entryMap.set("settings", Object.fromEntries(settingsMap))
      providersMap.set(input.providerID, Object.fromEntries(entryMap))
      rootMap.set("providers", Object.fromEntries(providersMap))

      if (input.defaultModel?.trim()) {
        rootMap.set("model", input.defaultModel.trim())
      }

      const tmpPath = `${targetPath}.tmp`
      await fs.writeFile(tmpPath, JSON.stringify(Object.fromEntries(rootMap), null, 2) + "\n", "utf8")
      await fs.rename(tmpPath, targetPath)
      return { path: targetPath }
    },
    catch: (error) => new Error(error instanceof Error ? error.message : String(error)),
  })
