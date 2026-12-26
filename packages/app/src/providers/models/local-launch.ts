import type { Accessor } from "solid-js"
import { createSignal } from "solid-js"
import type {
  LocalModelEnsureReadyInput,
  LocalRuntimesProbe,
  Platform,
} from "@/runtime/platform/platform"
import {
  collectDownloadedLocalModels,
  DEFAULT_LMSTUDIO_ORIGIN,
  DEFAULT_OLLAMA_ORIGIN,
  type DownloadedLocalModel,
  isLocalProviderEndpoint,
} from "@/settings/local-ai"

const STORAGE_URLS_KEY = "larpcode.localAi.endpoints.v1"
const PROBE_TTL_MS = 6_000

export type StoredLocalEndpoints = {
  readonly ollamaUrl: string
  readonly lmstudioUrl: string
}

export function readStoredLocalEndpoints(): StoredLocalEndpoints {
  const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_URLS_KEY) : null
  if (!raw) return { ollamaUrl: DEFAULT_OLLAMA_ORIGIN, lmstudioUrl: DEFAULT_LMSTUDIO_ORIGIN }
  const matchOllama = raw.match(/"ollamaUrl":"([^"]+)"/)
  const matchLm = raw.match(/"lmstudioUrl":"([^"]+)"/)
  return {
    ollamaUrl: matchOllama?.[1] || DEFAULT_OLLAMA_ORIGIN,
    lmstudioUrl: matchLm?.[1] || DEFAULT_LMSTUDIO_ORIGIN,
  }
}

export function saveStoredLocalEndpoints(ollamaUrl: string, lmstudioUrl: string): void {
  if (typeof localStorage === "undefined") return
  localStorage.setItem(STORAGE_URLS_KEY, JSON.stringify({ ollamaUrl, lmstudioUrl }))
}

export function localSourceBadgeLabel(source: DownloadedLocalModel["source"], providerName?: string): string {
  if (source === "ollama") return "Ollama"
  if (source === "lmstudio") return "LM Studio"
  if (source === "gguf") return "GGUF"
  return providerName || "Local"
}

export function matchesOllamaTag(candidate: string, target: string): boolean {
  const a = candidate.trim().toLowerCase()
  const b = target.trim().toLowerCase()
  if (!a || !b) return false
  return a === b || a === `${b}:latest` || `${a}:latest` === b
}

function normalizeGgufStem(fileName: string): string {
  return fileName
    .replace(/\.gguf$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72)
}

export function filterUnstartedLocalModels(
  probe: LocalRuntimesProbe | undefined,
  connectedLocal: readonly {
    readonly providerID: string
    readonly providerName: string
    readonly modelID: string
    readonly modelName: string
  }[],
): readonly DownloadedLocalModel[] {
  if (!probe) return []

  const downloaded = collectDownloadedLocalModels({ probe, connectedLocal })
  const liveOllamaStems = new Set(
    connectedLocal.flatMap((item) =>
      item.providerID === "ollama" ? [item.modelID.replace(/:latest$/i, "").toLowerCase()] : [],
    ),
  )

  return downloaded.filter((item) => {
    if (item.source === "provider" || item.connected) return false
    if (item.source === "gguf") {
      return !liveOllamaStems.has(normalizeGgufStem(item.label))
    }
    return true
  })
}

const [pendingLocal, setPendingLocal] = createSignal<DownloadedLocalModel | undefined>(undefined)
const [runtimeProbe, setRuntimeProbe] = createSignal<LocalRuntimesProbe | undefined>(undefined)
let lastProbeAt = 0
let inFlightProbe: Promise<LocalRuntimesProbe | undefined> | undefined

export const pendingLocalModel: Accessor<DownloadedLocalModel | undefined> = pendingLocal

export function selectPendingLocalModel(item: DownloadedLocalModel): void {
  setPendingLocal(item)
}

export function clearPendingLocalModel(): void {
  setPendingLocal(undefined)
}

export const cachedLocalRuntimeProbe: Accessor<LocalRuntimesProbe | undefined> = runtimeProbe

export type LocalLaunchPlatform = Pick<Platform, "probeLocalRuntimes" | "ensureLocalModelReady">

export function refreshLocalRuntimeProbe(
  platform: LocalLaunchPlatform,
  force = false,
): Promise<LocalRuntimesProbe | undefined> {
  if (!platform.probeLocalRuntimes) return Promise.resolve(undefined)
  if (!force && runtimeProbe() && Date.now() - lastProbeAt < PROBE_TTL_MS) {
    return Promise.resolve(runtimeProbe())
  }
  if (inFlightProbe) return inFlightProbe

  const endpoints = readStoredLocalEndpoints()
  const promise = platform
    .probeLocalRuntimes(endpoints)
    .then((probe) => {
      setRuntimeProbe(probe)
      lastProbeAt = Date.now()
      return probe
    })
    .catch(() => runtimeProbe())
    .finally(() => {
      if (inFlightProbe === promise) inFlightProbe = undefined
    })

  inFlightProbe = promise
  return promise
}

export async function waitForLocalProviderModel(input: {
  readonly syncProvider: (location?: { directory: string }) => Promise<unknown>
  readonly syncModel: (location?: { directory: string }) => Promise<unknown>
  readonly listModels: () => readonly { readonly id: string; readonly provider: { readonly id: string } }[]
  readonly showModels: (keys: { providerID: string; modelID: string }[]) => void
  readonly providerID: string
  readonly targetModelID?: string
  readonly location?: { directory: string }
  readonly attempts?: number
}): Promise<string | undefined> {
  const maxAttempts = input.attempts ?? 18

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await Promise.all([
      input.syncProvider(input.location).catch(() => undefined),
      input.syncModel(input.location).catch(() => undefined),
    ])

    const list = input.listModels().filter((item) => item.provider.id === input.providerID)
    const matched = input.targetModelID
      ? list.find((item) =>
          input.providerID === "ollama"
            ? matchesOllamaTag(item.id, input.targetModelID!)
            : item.id === input.targetModelID,
        )
      : list[0]

    if (matched) {
      input.showModels(list.map((item) => ({ providerID: input.providerID, modelID: item.id })))
      return matched.id
    }

    await new Promise((resolve) => setTimeout(resolve, 380))
  }

  return undefined
}

export type LocalEnsurePromptResult =
  | { readonly ok: true; readonly activated: boolean }
  | { readonly ok: false; readonly error: string }

export async function ensureLocalModelReadyForPrompt(input: {
  readonly platform: LocalLaunchPlatform
  readonly pending?: DownloadedLocalModel
  readonly currentModel?: {
    readonly id: string
    readonly name: string
    readonly api?: { readonly url?: string }
    readonly provider: { readonly id: string; readonly name: string }
  }
  readonly selectedKey?: { readonly providerID: string; readonly modelID: string }
  readonly syncProvider: (location?: { directory: string }) => Promise<unknown>
  readonly syncModel: (location?: { directory: string }) => Promise<unknown>
  readonly syncConfig: (location?: { directory: string }) => Promise<unknown>
  readonly listModels: () => readonly { readonly id: string; readonly provider: { readonly id: string } }[]
  readonly showModels: (keys: { providerID: string; modelID: string }[]) => void
  readonly selectModel: (key: { providerID: string; modelID: string }) => void
  readonly location?: { directory: string }
  readonly discoveryAttempts?: number
  readonly onProgressStart?: (label: string) => void
  readonly onProgressEnd?: () => void
}): Promise<LocalEnsurePromptResult> {
  const ensureFn = input.platform.ensureLocalModelReady
  if (!ensureFn) return { ok: true, activated: false }

  const target = await resolveLocalPromptTarget(input)
  if (!target) return { ok: true, activated: false }

  input.onProgressStart?.(target.displayLabel)
  const outcome = await ensureFn(target.request).catch((error) => ({
    ok: false as const,
    error: error instanceof Error ? error.message : String(error),
  }))

  if (!outcome.ok) {
    input.onProgressEnd?.()
    return { ok: false, error: outcome.error || `Failed to start ${target.displayLabel}` }
  }

  const targetProviderID = outcome.providerID
  const targetModelID = outcome.modelID
  if (!targetProviderID || !targetModelID) {
    input.onProgressEnd?.()
    return { ok: true, activated: false }
  }

  const resolvedId = await waitForLocalProviderModel({
    syncProvider: input.syncProvider,
    syncModel: input.syncModel,
    listModels: input.listModels,
    showModels: input.showModels,
    providerID: targetProviderID,
    targetModelID,
    location: input.location,
    attempts: input.discoveryAttempts,
  })
  await input.syncConfig(input.location).catch(() => undefined)

  if (!resolvedId) {
    input.onProgressEnd?.()
    return { ok: false, error: `${targetProviderID}/${targetModelID} was not discovered after runtime startup` }
  }

  clearPendingLocalModel()
  input.selectModel({ providerID: targetProviderID, modelID: resolvedId })
  void refreshLocalRuntimeProbe(input.platform, true)
  input.onProgressEnd?.()
  return { ok: true, activated: true }
}

async function resolveLocalPromptTarget(input: {
  readonly platform: LocalLaunchPlatform
  readonly pending?: DownloadedLocalModel
  readonly currentModel?: {
    readonly id: string
    readonly name: string
    readonly api?: { readonly url?: string }
    readonly provider: { readonly id: string; readonly name: string }
  }
  readonly selectedKey?: { readonly providerID: string; readonly modelID: string }
}): Promise<{ request: LocalModelEnsureReadyInput; displayLabel: string } | undefined> {
  const endpoints = readStoredLocalEndpoints()
  const pending = input.pending
  if (pending) {
    return {
      request: {
        source: pending.source,
        modelID: pending.modelID,
        filePath: pending.filePath,
        ollamaUrl: endpoints.ollamaUrl,
        lmstudioUrl: endpoints.lmstudioUrl,
      },
      displayLabel: pending.label,
    }
  }

  const cur = input.currentModel
  const key = cur ? { providerID: cur.provider.id, modelID: cur.id } : input.selectedKey
  if (!key) return undefined

  const isLocal = isLocalProviderEndpoint({
    providerID: key.providerID,
    providerName: cur?.provider.name,
    apiUrl: cur?.api?.url,
  })
  if (!isLocal) return undefined
  if (key.providerID !== "ollama" && key.providerID !== "lmstudio") return undefined

  const probe = await refreshLocalRuntimeProbe(input.platform, true)
  if (key.providerID === "ollama" && probe?.ollama.status === "running") {
    const hot = probe.ollama.runningModels.some((item) => matchesOllamaTag(item, key.modelID))
    if (hot) return undefined
  }
  if (key.providerID === "lmstudio" && probe?.lmstudio.status === "running") {
    const hot = probe.lmstudio.models.some((item) => item.id === key.modelID && item.loaded)
    if (hot) return undefined
  }

  return {
    request: {
      source: key.providerID,
      modelID: key.modelID,
      ollamaUrl: endpoints.ollamaUrl,
      lmstudioUrl: endpoints.lmstudioUrl,
    },
    displayLabel: cur?.name || key.modelID,
  }
}
