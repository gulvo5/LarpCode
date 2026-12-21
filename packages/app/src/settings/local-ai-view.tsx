import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { type Component, createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js"
import { useConfiguredModel } from "@/providers/models/configured"
import { useModels } from "@/providers/models/models"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import {
  type LocalAiTaskSnapshot,
  type LocalGgufFileInfo,
  type LocalHardwareProfile,
  type LocalHuggingFaceModel,
  type LocalRuntimesProbe,
  usePlatform,
} from "@/runtime/platform/platform"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { ServerConnection } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { useSettingsSurface } from "@/settings/surface"
import { clearNotchLiveTask, setNotchLiveTask } from "@/shell/notifications/notch-store"
import { showToast } from "@/shell/notifications/toast"
import { useTabs } from "@/shell/tabs/tabs"
import { LocalAiImageSection } from "./local-ai-image-view"
import { saveChatImageMode } from "./local-ai-image"
import {
  collectDownloadedLocalModels,
  DEFAULT_LMSTUDIO_ORIGIN,
  DEFAULT_OLLAMA_ORIGIN,
  type DownloadedLocalModel,
  type EvaluatedLocalModel,
  evaluateLocalHardwareCatalog,
  formatBytesGiB,
  formatDownloadCount,
  isLocalProviderEndpoint,
  isValidModelTag,
  type LocalExecutionMode,
  type LocalHardwareTier,
  type LocalModelCategory,
  type LocalModelFit,
} from "./local-ai"
import "@/settings/settings.css"
import "./local-ai.css"

const ACTIVE_PHASES = new Set<LocalAiTaskSnapshot["phase"]>([
  "checking",
  "downloading_runtime",
  "installing_runtime",
  "starting_runtime",
  "pulling_model",
  "configuring",
])

const STORAGE_URLS_KEY = "larpcode.localAi.endpoints.v1"

function readStoredEndpoints() {
  const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_URLS_KEY) : null
  if (!raw) return { ollamaUrl: DEFAULT_OLLAMA_ORIGIN, lmstudioUrl: DEFAULT_LMSTUDIO_ORIGIN }
  const matchOllama = raw.match(/"ollamaUrl":"([^"]+)"/)
  const matchLm = raw.match(/"lmstudioUrl":"([^"]+)"/)
  return {
    ollamaUrl: matchOllama?.[1] || DEFAULT_OLLAMA_ORIGIN,
    lmstudioUrl: matchLm?.[1] || DEFAULT_LMSTUDIO_ORIGIN,
  }
}

function saveStoredEndpoints(ollamaUrl: string, lmstudioUrl: string) {
  if (typeof localStorage === "undefined") return
  localStorage.setItem(STORAGE_URLS_KEY, JSON.stringify({ ollamaUrl, lmstudioUrl }))
}

function tierLabelKey(tier: LocalHardwareTier) {
  switch (tier) {
    case "workstation":
      return "settings.localAi.tier.workstation" as const
    case "high_gpu":
      return "settings.localAi.tier.highGpu" as const
    case "midrange_gpu":
      return "settings.localAi.tier.midrangeGpu" as const
    case "laptop":
      return "settings.localAi.tier.laptop" as const
    case "entry":
      return "settings.localAi.tier.entry" as const
  }
}

function fitLabelKey(fit: LocalModelFit) {
  switch (fit) {
    case "optimal":
      return "settings.localAi.fit.optimal" as const
    case "good":
      return "settings.localAi.fit.good" as const
    case "tight":
      return "settings.localAi.fit.tight" as const
    case "too_heavy":
      return "settings.localAi.fit.tooHeavy" as const
  }
}

function modeLabelKey(mode: LocalExecutionMode) {
  switch (mode) {
    case "gpu":
      return "settings.localAi.mode.gpu" as const
    case "unified":
      return "settings.localAi.mode.unified" as const
    case "hybrid":
      return "settings.localAi.mode.hybrid" as const
    case "cpu":
      return "settings.localAi.mode.cpu" as const
    case "insufficient":
      return "settings.localAi.mode.insufficient" as const
  }
}

function taskPhaseKey(phase: LocalAiTaskSnapshot["phase"]) {
  switch (phase) {
    case "idle":
      return "settings.localAi.task.idle" as const
    case "checking":
      return "settings.localAi.task.checking" as const
    case "downloading_runtime":
      return "settings.localAi.task.downloadingRuntime" as const
    case "installing_runtime":
      return "settings.localAi.task.installingRuntime" as const
    case "starting_runtime":
      return "settings.localAi.task.startingRuntime" as const
    case "pulling_model":
      return "settings.localAi.task.pullingModel" as const
    case "configuring":
      return "settings.localAi.task.configuring" as const
    case "completed":
      return "settings.localAi.task.completed" as const
    case "cancelled":
      return "settings.localAi.task.cancelled" as const
    case "error":
      return "settings.localAi.task.error" as const
  }
}

export const SettingsLocalAi: Component<{
  directory?: string
  headerAction?: JSX.Element
}> = (props) => {
  const language = useLanguage()
  const platform = usePlatform()
  const serverSdk = useServerSDK()
  const data = useData()
  const global = useGlobal()
  const models = useModels()
  const tabs = useTabs()
  const surface = useSettingsSurface()
  const configuredModel = useConfiguredModel(() => props.directory)

  const stored = readStoredEndpoints()
  const [ollamaUrl, setOllamaUrl] = createSignal(stored.ollamaUrl)
  const [lmstudioUrl, setLmstudioUrl] = createSignal(stored.lmstudioUrl)
  const [hardware, setHardware] = createSignal<LocalHardwareProfile | undefined>()
  const [probe, setProbe] = createSignal<LocalRuntimesProbe | undefined>()
  const [extraGgufFiles, setExtraGgufFiles] = createSignal<LocalGgufFileInfo[]>([])
  const [selectedDownloadedKey, setSelectedDownloadedKey] = createSignal("")
  const [hfModels, setHfModels] = createSignal<LocalHuggingFaceModel[] | undefined>()
  const [hfLoading, setHfLoading] = createSignal(false)
  const [hfLive, setHfLive] = createSignal(false)
  const [hfSearch, setHfSearch] = createSignal("")
  const [scanning, setScanning] = createSignal(false)
  const [category, setCategory] = createSignal<LocalModelCategory>("all")
  const [mode, setMode] = createSignal<"llm" | "image">("llm")
  const [showTooHeavy, setShowTooHeavy] = createSignal(false)
  const [customTag, setCustomTag] = createSignal("")
  const [syncingProvider, setSyncingProvider] = createSignal<string | undefined>()
  const [activatingKey, setActivatingKey] = createSignal<string | undefined>()
  const [deletingTag, setDeletingTag] = createSignal<string | undefined>()
  const [task, setTask] = createSignal<LocalAiTaskSnapshot>({ taskId: "idle", phase: "idle", updatedAt: 0 })

  let pollTimer: ReturnType<typeof setInterval> | undefined

  const stopPolling = () => {
    if (pollTimer === undefined) return
    clearInterval(pollTimer)
    pollTimer = undefined
  }

  const startPolling = () => {
    stopPolling()
    if (!platform.getLocalAiTaskStatus) return
    pollTimer = setInterval(() => {
      void platform
        .getLocalAiTaskStatus?.()
        .then((snapshot) => {
          if (snapshot) setTask(snapshot)
        })
        .catch(() => undefined)
    }, 350)
  }

  const taskBusy = createMemo(() => ACTIVE_PHASES.has(task().phase))

  createEffect(() => {
    const current = task()
    if (!ACTIVE_PHASES.has(current.phase)) {
      clearNotchLiveTask("local-ai:ollama")
      return
    }
    setNotchLiveTask({
      id: "local-ai:ollama",
      label: language.t(taskPhaseKey(current.phase)),
      detail: current.modelTag || current.detail,
      percent: typeof current.percent === "number" ? current.percent : undefined,
      variant: "loading",
    })
  })

  onCleanup(() => clearNotchLiveTask("local-ai:ollama"))

  const loadHuggingFaceModels = async (query?: string) => {
    if (!platform.fetchHuggingFaceModels) return
    setHfLoading(true)
    try {
      const clean = query?.trim() || undefined
      const items = await platform.fetchHuggingFaceModels({
        search: clean,
        sort: clean ? "downloads" : "trending",
        limit: 48,
      })
      if (items.length > 0 || clean) {
        setHfModels(items)
        setHfLive(true)
      }
    } catch {
      if (!query?.trim()) setHfLive(false)
    } finally {
      setHfLoading(false)
    }
  }

  const scanSystem = async () => {
    if (scanning()) return
    setScanning(true)
    saveStoredEndpoints(ollamaUrl(), lmstudioUrl())
    try {
      const [hw, rt, currentTask] = await Promise.all([
        platform.detectLocalHardware?.(),
        platform.probeLocalRuntimes?.({ ollamaUrl: ollamaUrl(), lmstudioUrl: lmstudioUrl() }),
        platform.getLocalAiTaskStatus?.(),
        loadHuggingFaceModels(hfSearch()),
      ])
      if (hw) setHardware(hw)
      if (rt) setProbe(rt)
      if (currentTask) setTask(currentTask)
    } finally {
      setScanning(false)
    }
  }

  onMount(() => {
    void scanSystem()
    onCleanup(stopPolling)
  })

  const waitForModelDiscovery = async (providerID: string, targetModelID?: string) => {
    const location = props.directory ? { directory: props.directory } : data.location.default()

    for (let attempt = 0; attempt < 14; attempt++) {
      await Promise.all([
        data.location.provider.sync(location).catch(() => undefined),
        data.location.model.sync(location).catch(() => undefined),
      ])
      const list = models.list().filter((item) => item.provider.id === providerID)
      const matched = targetModelID ? list.find((item) => item.id === targetModelID) : list[0]

      if (matched) {
        global.models.show(list.map((item) => ({ providerID, modelID: item.id })))
        return true
      }

      await new Promise((resolve) => setTimeout(resolve, 400))
    }

    return false
  }

  const syncProviderIntoLarpCode = async (
    providerID: string,
    baseURL?: string,
    targetModelID?: string,
    makeDefault = false,
  ): Promise<boolean> => {
    setSyncingProvider(providerID)

    try {
      const defaultModel = makeDefault && targetModelID ? `${providerID}/${targetModelID}` : undefined
      await platform.writeLocalProviderConfig?.({ providerID, baseURL, defaultModel })

      const discovered = baseURL ? await waitForModelDiscovery(providerID, targetModelID) : true

      const location = props.directory ? { directory: props.directory } : data.location.default()
      await data.location.config.sync(location).catch(() => undefined)
      return discovered
    } finally {
      setSyncingProvider(undefined)
    }
  }

  const startOllamaRuntime = async () => {
    if (!platform.ensureOllamaReady || taskBusy()) return
    setTask({ taskId: "ui-ollama", phase: "starting_runtime", updatedAt: Date.now() })
    startPolling()
    try {
      const outcome = await platform.ensureOllamaReady({ ollamaUrl: ollamaUrl() })
      setTask(outcome)
      if (outcome.phase === "error") {
        showToast({ variant: "error", title: language.t("common.requestFailed"), description: outcome.error })
        return
      }
      if (outcome.phase === "completed") {
        await syncProviderIntoLarpCode("ollama", ollamaUrl())
        await scanSystem()
        showToast({ variant: "success", title: language.t("settings.localAi.toast.ollamaReady") })
      }
    } finally {
      stopPolling()
    }
  }

  const installAndConfigureModel = async (modelTag: string, makeDefault = false) => {
    const clean = modelTag.trim()
    if (!clean || !isValidModelTag(clean)) {
      showToast({ variant: "error", title: language.t("settings.localAi.error.invalidTag") })
      return
    }
    if (!platform.pullLocalModel || taskBusy()) return

    setTask({
      taskId: "ui-pull",
      phase: "checking",
      modelTag: clean,
      percent: 0,
      error: undefined,
      updatedAt: Date.now(),
    })
    startPolling()
    try {
      const outcome = await platform.pullLocalModel({ modelTag: clean, ollamaUrl: ollamaUrl() })
      setTask(outcome)
      if (outcome.phase === "cancelled") {
        showToast({ variant: "default", title: language.t("settings.localAi.toast.cancelled") })
        return
      }
      if (outcome.phase === "error") {
        showToast({ variant: "error", title: language.t("common.requestFailed"), description: outcome.error })
        return
      }
      const downloadedOnlyOnMobile = outcome.detail === "downloaded_gguf_mobile"
      setTask({ taskId: outcome.taskId, phase: "configuring", modelTag: clean, percent: 100, updatedAt: Date.now() })
      const synced = downloadedOnlyOnMobile
        ? true
        : await syncProviderIntoLarpCode("ollama", ollamaUrl(), clean, makeDefault)
      await scanSystem()
      setTask({ taskId: outcome.taskId, phase: "completed", modelTag: clean, percent: 100, updatedAt: Date.now() })
      if (!synced) {
        showToast({ variant: "error", title: language.t("common.requestFailed"), description: clean })
        return
      }
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("settings.localAi.toast.modelReady", { model: clean }),
      })
    } finally {
      stopPolling()
    }
  }

  const pullOllamaImageModel = async (modelTag: string) => {
    if (!platform.ensureOllamaReady || !platform.pullLocalModel || taskBusy()) return
    startPolling()
    try {
      const ready = await platform.ensureOllamaReady({ ollamaUrl: ollamaUrl() })
      setTask(ready)
      if (ready.phase === "error" || ready.phase === "cancelled") {
        showToast({ variant: "error", title: language.t("common.requestFailed"), description: ready.error })
        return
      }
      const pulled = await platform.pullLocalModel({ modelTag, ollamaUrl: ollamaUrl() })
      setTask(pulled)
      if (pulled.phase === "error") {
        showToast({ variant: "error", title: language.t("common.requestFailed"), description: pulled.error })
        return
      }
      await scanSystem()
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("settings.localAi.toast.modelReady", { model: modelTag }),
      })
    } finally {
      stopPolling()
    }
  }

  const handleDeleteModel = async (modelTag: string) => {
    if (!platform.deleteLocalOllamaModel || deletingTag()) return
    setDeletingTag(modelTag)
    try {
      const res = await platform.deleteLocalOllamaModel({ modelTag, ollamaUrl: ollamaUrl() })
      if (!res.ok) {
        showToast({ variant: "error", title: language.t("common.requestFailed"), description: res.error })
        return
      }
      await syncProviderIntoLarpCode("ollama", ollamaUrl())
      await scanSystem()
      showToast({ variant: "default", title: language.t("settings.localAi.toast.deleted", { model: modelTag }) })
    } finally {
      setDeletingTag(undefined)
    }
  }

  const activateModelInChat = async (providerID: string, modelID: string) => {
    const dir = props.directory ?? data.location.default()?.directory
    const busyKey = `${providerID}:${modelID}`

    if (!dir || activatingKey()) return

    setActivatingKey(busyKey)
    try {
      const key = { providerID, modelID }
      global.models.show([key])
      const found = models.find(key)

      if (!found && (providerID === "ollama" || providerID === "lmstudio")) {
        const synced = await syncProviderIntoLarpCode(
          providerID,
          providerID === "ollama" ? ollamaUrl() : lmstudioUrl(),
          modelID,
        )
        if (!synced) {
          showToast({ variant: "error", title: language.t("common.requestFailed"), description: `${providerID}/${modelID}` })
          return
        }
      }

      surface.close()
      await tabs.newDraft(
        { server: ServerConnection.key(serverSdk.server), directory: dir },
        undefined,
        key,
      )
    } finally {
      setActivatingKey(undefined)
    }
  }

  const providerBaseUrl = (providerID: string) => {
    if (providerID === "ollama") return ollamaUrl()

    if (providerID === "lmstudio") return lmstudioUrl()

    return undefined
  }

  const setAsDefaultModel = async (providerID: string, modelID: string) => {
    const synced = await syncProviderIntoLarpCode(providerID, providerBaseUrl(providerID), modelID, true)
    if (!synced) {
      showToast({ variant: "error", title: language.t("common.requestFailed"), description: `${providerID}/${modelID}` })
      return
    }
    showToast({
      variant: "success",
      title: language.t("settings.localAi.toast.defaultSet", { model: `${providerID}/${modelID}` }),
    })
  }

  const setDefaultForDownloaded = async (item: DownloadedLocalModel) => {
    if (!item.providerID || !item.modelID) return

    await setAsDefaultModel(item.providerID, item.modelID)
  }

  const importGgufFromPath = async (filePath: string, openInChat = false) => {
    if (!platform.importLocalGgufModel || taskBusy()) return

    setTask({ taskId: "ui-gguf", phase: "configuring", modelTag: filePath, percent: 15, updatedAt: Date.now() })
    startPolling()

    try {
      const outcome = await platform.importLocalGgufModel({ filePath, ollamaUrl: ollamaUrl() })
      setTask(outcome)

      if (outcome.phase === "error") {
        showToast({ variant: "error", title: language.t("common.requestFailed"), description: outcome.error })
        return
      }

      if (outcome.phase === "cancelled") {
        showToast({ variant: "default", title: language.t("settings.localAi.toast.cancelled") })
        return
      }

      const tag = outcome.modelTag

      if (!tag) return

      const synced = await syncProviderIntoLarpCode("ollama", ollamaUrl(), tag, true)
      await scanSystem()
      setSelectedDownloadedKey(`ollama:${tag}`)
      if (!synced) {
        showToast({ variant: "error", title: language.t("common.requestFailed"), description: tag })
        return
      }
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("settings.localAi.toast.modelReady", { model: tag }),
      })

      if (openInChat) {
        await activateModelInChat("ollama", tag)
      }
    } finally {
      stopPolling()
    }
  }

  const pickLocalGgufFile = async () => {
    if (!platform.openFilePathPickerDialog || taskBusy()) return

    const picked = await platform.openFilePathPickerDialog({
      multiple: false,
      extensions: ["gguf"],
      title: language.t("settings.localAi.installed.pickGgufTitle"),
    })
    const filePath = picked?.[0]

    if (!filePath) return

    const parts = filePath.split(/[\\/]/)
    const name = parts[parts.length - 1] || filePath
    setExtraGgufFiles((prev) =>
      prev.some((entry) => entry.path === filePath) ? prev : [{ name, path: filePath, sizeBytes: 0 }, ...prev],
    )
    setSelectedDownloadedKey(`gguf:${filePath}`)
    await importGgufFromPath(filePath, false)
  }

  const connectedLocalModels = createMemo(() =>
    models
      .list()
      .filter((item) =>
        isLocalProviderEndpoint({
          providerID: item.provider.id,
          providerName: item.provider.name,
          apiUrl: item.api.url,
        }),
      )
      .map((item) => ({
        providerID: item.provider.id,
        providerName: item.provider.name,
        modelID: item.id,
        modelName: item.name,
      })),
  )

  const downloadedModels = createMemo(() =>
    collectDownloadedLocalModels({
      probe: probe(),
      connectedLocal: connectedLocalModels(),
      extraGgufFiles: extraGgufFiles(),
    }),
  )

  const isDefaultLocalModel = (providerID?: string, modelID?: string) => {
    const active = configuredModel()

    if (!active || !providerID || !modelID) return false

    return active.providerID === providerID && active.modelID === modelID
  }

  createEffect(() => {
    const list = downloadedModels()

    if (list.length === 0) {
      setSelectedDownloadedKey("")
      return
    }

    const currentKey = selectedDownloadedKey()

    if (currentKey && list.some((item) => item.key === currentKey)) return

    const matchedDefault = list.find((item) => isDefaultLocalModel(item.providerID, item.modelID))
    setSelectedDownloadedKey((matchedDefault ?? list[0]).key)
  })

  const selectedDownloadedModel = createMemo(() =>
    downloadedModels().find((item) => item.key === selectedDownloadedKey()) ?? downloadedModels()[0],
  )

  const activateDownloadedSelection = async (item: DownloadedLocalModel) => {
    if (item.source === "gguf" && item.filePath) {
      await importGgufFromPath(item.filePath, true)
      return
    }

    if (item.providerID && item.modelID) {
      await activateModelInChat(item.providerID, item.modelID)
    }
  }

  const downloadedSourceLabel = (source: DownloadedLocalModel["source"], providerName?: string) => {
    if (source === "ollama") return "Ollama"

    if (source === "lmstudio") return "LM Studio"

    if (source === "gguf") return "GGUF"

    return providerName || "Local"
  }

  const installedTags = createMemo(() => (probe()?.ollama.models ?? []).map((item) => item.name))

  const advice = createMemo(() => {
    const hw = hardware()
    if (!hw) return undefined
    return evaluateLocalHardwareCatalog(hw, installedTags(), hfModels())
  })

  const larpRegisteredIds = createMemo(
    () => new Set(models.list().flatMap((item) => (item.provider.id === "ollama" ? [item.id] : []))),
  )

  const filteredEvaluations = createMemo<EvaluatedLocalModel[]>(() => {
    const current = advice()
    if (!current) return []
    const cat = category()
    const includeHeavy = showTooHeavy()
    return current.evaluations.filter((item) => {
      if (!includeHeavy && item.fit === "too_heavy") return false
      if (cat === "qwen" && item.entry.family !== "qwen") return false
      if (cat === "deepseek" && item.entry.family !== "deepseek") return false
      if (cat === "coding" && !item.entry.capabilities.coding) return false
      if (cat === "reasoning" && !item.entry.capabilities.reasoning) return false
      return true
    })
  })

  const topPick = createMemo(() => advice()?.topPick)

  const modelSummary = (item: EvaluatedLocalModel) => {
    if (item.entry.descriptionKey) return language.t(item.entry.descriptionKey)

    const ctxK = Math.round(item.entry.contextLength / 1024)
    return language.t("settings.localAi.hf.stats", {
      author: item.entry.author,
      downloads: formatDownloadCount(item.entry.downloads),
      context: `${ctxK}K`,
    })
  }

  const progressText = createMemo(() => {
    const snap = task()
    if (typeof snap.downloadedBytes === "number" && typeof snap.totalBytes === "number" && snap.totalBytes > 0) {
      return `${formatBytesGiB(snap.downloadedBytes)} / ${formatBytesGiB(snap.totalBytes)}`
    }
    return ""
  })

  const gpuSummary = createMemo(() => {
    const hw = hardware()
    if (!hw) return language.t("common.loading")
    const dedicated = hw.gpus.find((gpu) => gpu.dedicated) ?? hw.gpus[0]
    if (!dedicated) return language.t("settings.localAi.hardware.integratedOnly")
    const bw = hw.gpuBandwidthGbps ? ` · ${Math.round(hw.gpuBandwidthGbps)} GB/s` : ""
    const vramPool = hw.totalVramBytes ?? hw.effectiveVramBytes
    if (hw.unifiedMemory) return `${dedicated.name} · ${formatBytesGiB(hw.effectiveVramBytes)} Unified${bw}`
    if (dedicated.vramBytes > 0) return `${dedicated.name} · ${formatBytesGiB(vramPool)} VRAM${bw}`
    return `${dedicated.name}${bw}`
  })

  return (
    <>
      <div class="settings-tab-header">
        <div class="flex min-w-0 flex-col gap-1">
          <h2 class="settings-tab-title">{language.t("settings.localAi.title")}</h2>
          <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.localAi.description")}</span>
        </div>
        <div class="settings-tab-header-actions">
          <Button
            size="normal"
            variant="neutral"
            icon="refresh"
            disabled={scanning()}
            onClick={() => void scanSystem()}
          >
            {language.t(scanning() ? "settings.localAi.action.scanning" : "settings.localAi.action.rescan")}
          </Button>
          {props.headerAction}
        </div>
      </div>

      <div class="settings-tab-body local-ai-body">
        <div class="local-ai-tabs" role="tablist" data-settings-target="settings-local-ai-image-btn">
          <button
            type="button"
            data-active={mode() === "llm" ? "true" : undefined}
            class={`local-ai-tab ${mode() === "llm" ? "local-ai-tab--active" : ""}`}
            onClick={() => setMode("llm")}
          >
            {language.t("settings.localAi.modeTab.llm")}
          </button>
          <button
            type="button"
            data-action="settings-local-ai-image-tab"
            data-active={mode() === "image" ? "true" : undefined}
            class={`local-ai-tab ${mode() === "image" ? "local-ai-tab--active" : ""}`}
            onClick={() => setMode("image")}
          >
            {language.t("settings.localAi.image.headerButton")}
          </button>
        </div>

        <Show when={mode() === "image"}>
          <Show when={taskBusy()}>
            <div class="local-ai-progress-card">
              <div class="local-ai-progress-row">
                <span class="text-12-medium text-v2-text-text-strong">
                  {language.t(taskPhaseKey(task().phase))}
                  <Show when={task().modelTag}>
                    {(tag) => <span class="text-v2-text-text-muted"> · {tag()}</span>}
                  </Show>
                </span>
                <div class="flex items-center gap-2">
                  <Show when={progressText()}>
                    <span class="text-11-regular text-v2-text-text-muted">{progressText()}</span>
                  </Show>
                  <Show when={typeof task().percent === "number"}>
                    <span class="text-12-medium text-v2-text-text-strong">{task().percent}%</span>
                  </Show>
                </div>
              </div>
              <div class="local-ai-progress-bar">
                <div class="local-ai-progress-fill" style={{ width: `${task().percent ?? 0}%` }} />
              </div>
            </div>
          </Show>
          <LocalAiImageSection
            hardware={hardware()}
            ollamaUrl={ollamaUrl()}
            ollamaBusy={taskBusy()}
            onPullOllamaImage={pullOllamaImageModel}
            onOpenChatImageMode={() => {
              saveChatImageMode(true)
              surface.close()
            }}
          />
        </Show>

        <Show when={mode() === "llm"}>
          <Show when={!platform.detectLocalHardware}>
          <div class="local-ai-card" data-settings-target="settings-local-ai-hardware">
            <div class="local-ai-card-title">{language.t("settings.localAi.webNotice.title")}</div>
            <p class="local-ai-card-desc">{language.t("settings.localAi.webNotice.description")}</p>
          </div>
        </Show>

        <Show when={platform.detectLocalHardware}>
          <div class="local-ai-card" data-settings-target="settings-local-ai-hardware">
            <div class="local-ai-card-header">
              <div class="local-ai-card-title-row">
                <Icon name="brain" size="small" />
                <span class="local-ai-card-title">{language.t("settings.localAi.hardware.title")}</span>
                <Show when={advice()}>
                  {(adv) => <Badge>{language.t(tierLabelKey(adv().tier))}</Badge>}
                </Show>
              </div>
            </div>

            <Show
              when={hardware()}
              fallback={<p class="local-ai-card-desc">{language.t("settings.localAi.hardware.detecting")}</p>}
            >
              {(hw) => (
                <div class="local-ai-spec-grid">
                  <div class="local-ai-spec-item">
                    <span class="local-ai-spec-label">{language.t("settings.localAi.hardware.gpu")}</span>
                    <span class="local-ai-spec-value">{gpuSummary()}</span>
                  </div>
                  <div class="local-ai-spec-item">
                    <span class="local-ai-spec-label">{language.t("settings.localAi.hardware.ram")}</span>
                    <span class="local-ai-spec-value">{formatBytesGiB(hw().ramTotalBytes)}</span>
                    <span class="local-ai-spec-sub">
                      {language.t("settings.localAi.hardware.ramFree", { size: formatBytesGiB(hw().ramFreeBytes) })}
                    </span>
                  </div>
                  <div class="local-ai-spec-item">
                    <span class="local-ai-spec-label">{language.t("settings.localAi.hardware.cpu")}</span>
                    <span class="local-ai-spec-value">{hw().cpuName}</span>
                    <span class="local-ai-spec-sub">
                      {language.t("settings.localAi.hardware.cpuCores", { count: hw().cpuCores })}
                    </span>
                  </div>
                  <div class="local-ai-spec-item">
                    <span class="local-ai-spec-label">{language.t("settings.localAi.hardware.disk")}</span>
                    <span class="local-ai-spec-value">
                      {hw().diskFreeBytes > 0 ? formatBytesGiB(hw().diskFreeBytes) : "—"}
                    </span>
                    <span class="local-ai-spec-sub">{hw().diskPath}</span>
                  </div>
                </div>
              )}
            </Show>
          </div>

          <div class="local-ai-card" data-settings-target="settings-local-ai-installed">
            <div class="local-ai-card-header">
              <div class="local-ai-card-lead">
                <div class="local-ai-card-title-row">
                  <Icon name="models" size="small" />
                  <span class="local-ai-card-title">{language.t("settings.localAi.installed.title")}</span>
                  <Badge>{downloadedModels().length}</Badge>
                  <Show when={configuredModel()}>
                    {(active) => (
                      <Badge variant="accent">
                        {language.t("settings.localAi.installed.defaultBadge", {
                          model: `${active().providerID}/${active().modelID}`,
                        })}
                      </Badge>
                    )}
                  </Show>
                </div>
                <p class="local-ai-card-desc">{language.t("settings.localAi.installed.description")}</p>
              </div>
              <div class="local-ai-model-actions">
                <Show when={platform.openFilePathPickerDialog}>
                  <Button
                    size="small"
                    variant="neutral"
                    icon="folder"
                    disabled={taskBusy()}
                    onClick={() => void pickLocalGgufFile()}
                  >
                    {language.t("settings.localAi.installed.pickGguf")}
                  </Button>
                </Show>
              </div>
            </div>

            <Show
              when={downloadedModels().length > 0}
              fallback={<p class="local-ai-card-desc">{language.t("settings.localAi.installed.empty")}</p>}
            >
              <div class="local-ai-installed-picker-row">
                <select
                  class="local-ai-installed-select"
                  value={selectedDownloadedKey()}
                  onChange={(event) => setSelectedDownloadedKey(event.currentTarget.value)}
                >
                  <For each={downloadedModels()}>
                    {(item) => (
                      <option value={item.key}>
                        [{downloadedSourceLabel(item.source, item.providerName)}] {item.label}
                        {item.sizeBytes ? ` (${formatBytesGiB(item.sizeBytes)})` : ""}
                      </option>
                    )}
                  </For>
                </select>
                <Show when={selectedDownloadedModel()}>
                  {(picked) => (
                    <div class="local-ai-model-actions">
                      <Button
                        size="small"
                        variant="contrast"
                        icon="arrow-right"
                        disabled={taskBusy() || activatingKey() !== undefined}
                        onClick={() => void activateDownloadedSelection(picked())}
                      >
                        {picked().source === "gguf"
                          ? language.t("settings.localAi.installed.importAndUse")
                          : language.t("settings.localAi.action.useInChat")}
                      </Button>
                      <Show when={picked().providerID && picked().modelID}>
                        <Button
                          size="small"
                          variant="neutral"
                          disabled={syncingProvider() !== undefined || taskBusy()}
                          onClick={() => void setDefaultForDownloaded(picked())}
                        >
                          {language.t("settings.localAi.action.setDefault")}
                        </Button>
                      </Show>
                    </div>
                  )}
                </Show>
              </div>

              <div class="local-ai-installed-list">
                <For each={downloadedModels()}>
                  {(item) => {
                    const isDefault = () => isDefaultLocalModel(item.providerID, item.modelID)

                    return (
                      <div
                        class="local-ai-installed-item"
                        data-active={selectedDownloadedKey() === item.key || isDefault() ? "true" : undefined}
                        onClick={() => setSelectedDownloadedKey(item.key)}
                      >
                        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                          <div class="local-ai-card-title-row">
                            <span class="text-12-medium text-v2-text-text-strong truncate">{item.label}</span>
                            <Badge>{downloadedSourceLabel(item.source, item.providerName)}</Badge>
                            <Show when={isDefault()}>
                              <Badge variant="accent">{language.t("settings.localAi.installed.activeTag")}</Badge>
                            </Show>
                            <Show when={item.loaded}>
                              <Badge>{language.t("settings.localAi.runtime.running")}</Badge>
                            </Show>
                          </div>
                          <span class="text-11-regular text-v2-text-text-muted truncate">
                            {item.sizeBytes ? formatBytesGiB(item.sizeBytes) : ""}
                            <Show when={item.sizeBytes && item.detail}> · </Show>
                            {item.detail}
                            <Show when={item.connected}>
                              {" "}
                              · {language.t("settings.localAi.runtime.connectedToApp")}
                            </Show>
                          </span>
                        </div>
                        <div class="local-ai-model-actions" onClick={(event) => event.stopPropagation()}>
                          <Button
                            size="small"
                            variant={isDefault() ? "contrast" : "neutral"}
                            disabled={taskBusy() || activatingKey() !== undefined}
                            onClick={() => void activateDownloadedSelection(item)}
                          >
                            {item.source === "gguf"
                              ? language.t("settings.localAi.installed.importAndUse")
                              : language.t("settings.localAi.action.useInChat")}
                          </Button>
                          <Show when={item.providerID && item.modelID}>
                            <Button
                              size="small"
                              variant="ghost-muted"
                              disabled={syncingProvider() !== undefined || taskBusy()}
                              onClick={() => void setDefaultForDownloaded(item)}
                            >
                              {language.t("settings.localAi.action.setDefault")}
                            </Button>
                          </Show>
                          <Show
                            when={
                              (item.source === "ollama" && item.modelID) ||
                              (item.source === "gguf" && item.filePath && platform.isMobileNative)
                            }
                          >
                            <Button
                              size="small"
                              variant="ghost-muted"
                              icon="trash"
                              disabled={deletingTag() === (item.modelID ?? item.filePath) || taskBusy()}
                              aria-label={language.t("common.delete")}
                              onClick={() => void handleDeleteModel(item.modelID ?? item.filePath ?? "")}
                            />
                          </Show>
                        </div>
                      </div>
                    )
                  }}
                </For>
              </div>
            </Show>
          </div>

          <Show when={taskBusy() || task().phase === "error"}>
            <div class="local-ai-progress-card">
              <div class="local-ai-progress-top">
                <span>
                  {language.t(taskPhaseKey(task().phase))}
                  <Show when={task().modelTag}>{(tag) => ` · ${tag()}`}</Show>
                  <Show when={progressText()}>{(bytes) => ` (${bytes()})`}</Show>
                </span>
                <div class="local-ai-actions-row">
                  <Show when={typeof task().percent === "number"}>
                    <span>{task().percent}%</span>
                  </Show>
                  <Show when={taskBusy()}>
                    <Button
                      size="small"
                      variant="ghost-muted"
                      onClick={() => void platform.cancelLocalAiTask?.()}
                    >
                      {language.t("common.cancel")}
                    </Button>
                  </Show>
                </div>
              </div>
              <Show when={taskBusy()}>
                <div class="local-ai-progress-track">
                  <div class="local-ai-progress-fill" style={{ width: `${task().percent ?? 15}%` }} />
                </div>
              </Show>
              <Show when={task().error}>
                {(err) => <div class="text-12-regular text-[var(--v2-state-fg-error)]">{err()}</div>}
              </Show>
            </div>
          </Show>

          <Show when={topPick()}>
            {(pick) => (
              <div class="local-ai-card local-ai-card--featured" data-settings-target="settings-local-ai-advisor">
                <div class="local-ai-card-header">
                  <div class="local-ai-card-lead">
                    <div class="local-ai-card-title-row">
                      <Badge>{language.t("settings.localAi.topPick.badge")}</Badge>
                      <span class="local-ai-card-title">{pick().entry.name}</span>
                      <span class="local-ai-tag-mono">{pick().entry.quantization}</span>
                      <Show when={pick().entry.hfRepo}>
                        {(repo) => (
                          <ExternalLink
                            class="text-11-regular text-v2-text-text-accent hover:underline"
                            href={`https://huggingface.co/${repo()}`}
                          >
                            HuggingFace ↗
                          </ExternalLink>
                        )}
                      </Show>
                    </div>
                    <p class="local-ai-card-desc">{modelSummary(pick())}</p>
                    <div class="local-ai-badges mt-1">
                      <Badge>{language.t(fitLabelKey(pick().fit))}</Badge>
                      <Badge>{language.t(modeLabelKey(pick().executionMode))}</Badge>
                      <Show when={pick().estimatedTps && pick().estimatedTps! > 0}>
                        <Badge>~{pick().estimatedTps} tok/s</Badge>
                      </Show>
                      <Badge>~{formatBytesGiB(pick().entry.downloadBytes)}</Badge>
                      <Badge>↓ {formatDownloadCount(pick().entry.downloads)}</Badge>
                      <Show when={pick().entry.isMoe}>
                        <Badge>
                          MoE {pick().entry.activeParamsB}B act.
                        </Badge>
                      </Show>
                      <Show when={pick().entry.capabilities.tools}>
                        <Badge>Tools</Badge>
                      </Show>
                      <Show when={pick().entry.capabilities.coding}>
                        <Badge>{language.t("settings.localAi.badge.coding")}</Badge>
                      </Show>
                    </div>
                  </div>
                  <div class="local-ai-model-actions">
                    <Show
                      when={pick().installed}
                      fallback={
                        <Button
                          size="normal"
                          variant="contrast"
                          icon="download"
                          disabled={taskBusy()}
                          onClick={() => void installAndConfigureModel(pick().entry.id, true)}
                        >
                          {language.t("settings.localAi.action.autoSetup")}
                        </Button>
                      }
                    >
                      <Button
                        size="normal"
                        variant="contrast"
                        icon="arrow-right"
                        onClick={() => void activateModelInChat("ollama", pick().entry.id)}
                      >
                        {language.t("settings.localAi.action.useInChat")}
                      </Button>
                    </Show>
                  </div>
                </div>
              </div>
            )}
          </Show>

          <div class="settings-section" data-settings-target="settings-local-ai-runtimes">
            <h3 class="settings-section-title">{language.t("settings.localAi.runtimes.title")}</h3>
            <div class="local-ai-runtime-grid">
              <div class="local-ai-card">
                <div class="local-ai-card-header">
                  <div class="local-ai-card-title-row">
                    <Icon name="server" size="small" />
                    <span class="local-ai-card-title">Ollama</span>
                    <Show when={probe()}>
                      {(rt) => (
                        <Badge>
                          {rt().ollama.status === "running"
                            ? `${language.t("settings.localAi.runtime.running")}${rt().ollama.version ? ` v${rt().ollama.version}` : ""}`
                            : language.t(
                                rt().ollama.status === "stopped"
                                  ? "settings.localAi.runtime.stopped"
                                  : "settings.localAi.runtime.notInstalled",
                              )}
                        </Badge>
                      )}
                    </Show>
                  </div>
                  <ExternalLink class="text-11-regular text-v2-text-text-muted hover:underline" href="https://ollama.com">
                    ollama.com
                  </ExternalLink>
                </div>

                <div class="local-ai-url-row">
                  <TextInput
                    class="local-ai-url-input"
                    appearance="small"
                    surface="base"
                    value={ollamaUrl()}
                    onInput={(e) => setOllamaUrl(e.currentTarget.value)}
                    placeholder={DEFAULT_OLLAMA_ORIGIN}
                  />
                  <Button
                    size="small"
                    variant="neutral"
                    disabled={syncingProvider() === "ollama" || scanning()}
                    onClick={() =>
                      void syncProviderIntoLarpCode("ollama", ollamaUrl()).then(() => scanSystem())
                    }
                  >
                    {language.t("settings.localAi.action.connect")}
                  </Button>
                </div>

                <Show when={probe()?.ollama.status !== "running"}>
                  <Button
                    size="small"
                    variant="contrast"
                    icon="download"
                    disabled={taskBusy()}
                    onClick={() => void startOllamaRuntime()}
                  >
                    {language.t(
                      probe()?.ollama.status === "stopped"
                        ? "settings.localAi.action.startOllama"
                        : "settings.localAi.action.installOllama",
                    )}
                  </Button>
                </Show>

                <Show when={(probe()?.ollama.models.length ?? 0) > 0}>
                  <div class="local-ai-installed-list">
                    <For each={probe()?.ollama.models ?? []}>
                      {(item) => (
                        <div class="local-ai-installed-item">
                          <div class="flex min-w-0 flex-col gap-0.5">
                            <span class="text-12-medium text-v2-text-text-strong truncate">{item.name}</span>
                            <span class="text-11-regular text-v2-text-text-muted">
                              {formatBytesGiB(item.sizeBytes)}
                              <Show when={item.parameterSize}> · {item.parameterSize}</Show>
                              <Show when={item.quantization}> · {item.quantization}</Show>
                              <Show when={larpRegisteredIds().has(item.name)}>
                                {" "}
                                · {language.t("settings.localAi.runtime.connectedToApp")}
                              </Show>
                            </span>
                          </div>
                          <div class="local-ai-model-actions">
                            <Button
                              size="small"
                              variant="neutral"
                              onClick={() => void activateModelInChat("ollama", item.name)}
                            >
                              {language.t("settings.localAi.action.useInChat")}
                            </Button>
                            <Button
                              size="small"
                              variant="ghost-muted"
                              onClick={() => void setAsDefaultModel("ollama", item.name)}
                            >
                              {language.t("settings.localAi.action.setDefault")}
                            </Button>
                            <Button
                              size="small"
                              variant="ghost-muted"
                              icon="trash"
                              disabled={deletingTag() === item.name || taskBusy()}
                              aria-label={language.t("common.delete")}
                              onClick={() => void handleDeleteModel(item.name)}
                            />
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>

              <div class="local-ai-card">
                <div class="local-ai-card-header">
                  <div class="local-ai-card-title-row">
                    <Icon name="server" size="small" />
                    <span class="local-ai-card-title">LM Studio</span>
                    <Show when={probe()}>
                      {(rt) => (
                        <Badge>
                          {language.t(
                            rt().lmstudio.status === "running"
                              ? "settings.localAi.runtime.running"
                              : rt().lmstudio.status === "stopped"
                                ? "settings.localAi.runtime.stopped"
                                : "settings.localAi.runtime.notInstalled",
                          )}
                        </Badge>
                      )}
                    </Show>
                  </div>
                  <ExternalLink class="text-11-regular text-v2-text-text-muted hover:underline" href="https://lmstudio.ai">
                    lmstudio.ai
                  </ExternalLink>
                </div>

                <div class="local-ai-url-row">
                  <TextInput
                    class="local-ai-url-input"
                    appearance="small"
                    surface="base"
                    value={lmstudioUrl()}
                    onInput={(e) => setLmstudioUrl(e.currentTarget.value)}
                    placeholder={DEFAULT_LMSTUDIO_ORIGIN}
                  />
                  <Button
                    size="small"
                    variant="neutral"
                    disabled={syncingProvider() === "lmstudio" || scanning()}
                    onClick={() =>
                      void syncProviderIntoLarpCode("lmstudio", lmstudioUrl()).then(() => scanSystem())
                    }
                  >
                    {language.t("settings.localAi.action.connect")}
                  </Button>
                </div>

                <p class="local-ai-card-desc">
                  {language.t(
                    probe()?.lmstudio.status === "running"
                      ? "settings.localAi.lmstudio.runningHint"
                      : "settings.localAi.lmstudio.idleHint",
                  )}
                </p>

                <Show when={(probe()?.lmstudio.models.length ?? 0) > 0}>
                  <div class="local-ai-installed-list">
                    <For each={probe()?.lmstudio.models ?? []}>
                      {(item) => (
                        <div class="local-ai-installed-item">
                          <div class="flex min-w-0 flex-col gap-0.5">
                            <span class="text-12-medium text-v2-text-text-strong truncate">{item.name}</span>
                            <span class="text-11-regular text-v2-text-text-muted">{item.id}</span>
                          </div>
                          <div class="local-ai-model-actions">
                            <Button
                              size="small"
                              variant="neutral"
                              onClick={() => void activateModelInChat("lmstudio", item.id)}
                            >
                              {language.t("settings.localAi.action.useInChat")}
                            </Button>
                            <Button
                              size="small"
                              variant="ghost-muted"
                              onClick={() => void setAsDefaultModel("lmstudio", item.id)}
                            >
                              {language.t("settings.localAi.action.setDefault")}
                            </Button>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </div>
          </div>

          <div class="settings-section" data-settings-target="settings-local-ai-catalog">
            <div class="local-ai-card-header">
              <div class="local-ai-card-title-row">
                <h3 class="settings-section-title">{language.t("settings.localAi.catalog.title")}</h3>
                <Badge>
                  {language.t(hfLive() ? "settings.localAi.hf.liveBadge" : "settings.localAi.hf.fallbackBadge")}
                </Badge>
              </div>
              <ExternalLink class="text-11-regular text-v2-text-text-muted hover:underline" href="https://huggingface.co/models?library=gguf">
                huggingface.co ↗
              </ExternalLink>
            </div>

            <form
              class="local-ai-custom-row"
              data-action="local-ai-hf-search"
              onSubmit={(event) => {
                event.preventDefault()
                void loadHuggingFaceModels(hfSearch())
              }}
            >
              <TextInput
                class="local-ai-custom-input"
                appearance="small"
                surface="layer-1"
                value={hfSearch()}
                showClearButton={hfSearch().length > 0}
                clearLabel={language.t("common.cancel")}
                onClearClick={() => {
                  setHfSearch("")
                  void loadHuggingFaceModels(undefined)
                }}
                onInput={(e) => setHfSearch(e.currentTarget.value)}
                placeholder={language.t("settings.localAi.hf.searchPlaceholder")}
              />
              <Button type="submit" size="small" variant="neutral" disabled={hfLoading()}>
                {language.t(hfLoading() ? "settings.localAi.hf.searching" : "settings.localAi.hf.searchButton")}
              </Button>
            </form>

            <div class="local-ai-filters">
              <div class="local-ai-tabs" role="tablist">
                <For
                  each={[
                    { id: "all" as const, label: "settings.localAi.filter.all" as const },
                    { id: "qwen" as const, label: "settings.localAi.filter.qwen" as const },
                    { id: "deepseek" as const, label: "settings.localAi.filter.deepseek" as const },
                    { id: "coding" as const, label: "settings.localAi.filter.coding" as const },
                    { id: "reasoning" as const, label: "settings.localAi.filter.reasoning" as const },
                  ]}
                >
                  {(tab) => (
                    <button
                      type="button"
                      role="tab"
                      class="local-ai-tab"
                      data-active={category() === tab.id}
                      onClick={() => setCategory(tab.id)}
                    >
                      {language.t(tab.label)}
                    </button>
                  )}
                </For>
              </div>

              <label class="flex items-center gap-2 text-12-regular text-v2-text-text-muted">
                <Switch checked={showTooHeavy()} onChange={setShowTooHeavy} hideLabel>
                  {language.t("settings.localAi.filter.showHeavy")}
                </Switch>
                <span>{language.t("settings.localAi.filter.showHeavy")}</span>
              </label>
            </div>

            <div class="local-ai-model-list">
              <For
                each={filteredEvaluations()}
                fallback={<div class="local-ai-card-desc py-3">{language.t("settings.localAi.hf.empty")}</div>}
              >
                {(item) => (
                  <div class="local-ai-model-row" data-fit={item.fit}>
                    <div class="local-ai-model-info">
                      <div class="local-ai-card-title-row">
                        <span class="local-ai-card-title">{item.entry.name}</span>
                        <span class="local-ai-tag-mono">{item.entry.quantization}</span>
                        <Badge>{language.t(fitLabelKey(item.fit))}</Badge>
                        <Show when={item.installed}>
                          <Badge>{language.t("settings.localAi.badge.installed")}</Badge>
                        </Show>
                        <Show when={item.entry.hfRepo}>
                          {(repo) => (
                            <ExternalLink
                              class="text-11-regular text-v2-text-text-muted hover:underline"
                              href={`https://huggingface.co/${repo()}`}
                            >
                              HF ↗
                            </ExternalLink>
                          )}
                        </Show>
                      </div>
                      <p class="local-ai-card-desc">{modelSummary(item)}</p>
                      <div class="local-ai-badges">
                        <Badge>{formatBytesGiB(item.entry.downloadBytes)}</Badge>
                        <Badge>{language.t(modeLabelKey(item.executionMode))}</Badge>
                        <Show when={item.estimatedTps && item.estimatedTps > 0}>
                          <Badge>~{item.estimatedTps} tok/s</Badge>
                        </Show>
                        <Show when={item.utilizationPct !== undefined && item.utilizationPct <= 120}>
                          <Badge>{item.utilizationPct}% mem</Badge>
                        </Show>
                        <Badge>
                          {language.t("settings.localAi.vramNeeded", {
                            size: formatBytesGiB(item.entry.requiredVramBytes),
                          })}
                        </Badge>
                        <Badge>↓ {formatDownloadCount(item.entry.downloads)}</Badge>
                        <Show when={item.entry.isMoe}>
                          <Badge>MoE {item.entry.activeParamsB}B</Badge>
                        </Show>
                        <Show when={!item.hasDiskSpace}>
                          <Badge>{language.t("settings.localAi.badge.lowDisk")}</Badge>
                        </Show>
                        <Show when={item.entry.capabilities.tools}>
                          <Badge>Tools</Badge>
                        </Show>
                        <Show when={item.entry.capabilities.reasoning}>
                          <Badge>Reasoning</Badge>
                        </Show>
                        <Show when={item.entry.capabilities.vision}>
                          <Badge>Vision</Badge>
                        </Show>
                      </div>
                    </div>

                    <div class="local-ai-model-actions">
                      <Show
                        when={item.installed}
                        fallback={
                          <Button
                            size="small"
                            variant={item.fit === "too_heavy" ? "ghost-muted" : "neutral"}
                            icon="download"
                            disabled={taskBusy()}
                            onClick={() => void installAndConfigureModel(item.entry.id, false)}
                          >
                            {language.t("settings.localAi.action.downloadAndSetup")}
                          </Button>
                        }
                      >
                        <Button
                          size="small"
                          variant="contrast"
                          onClick={() => void activateModelInChat("ollama", item.entry.id)}
                        >
                          {language.t("settings.localAi.action.useInChat")}
                        </Button>
                        <Button
                          size="small"
                          variant="ghost-muted"
                          onClick={() => void setAsDefaultModel("ollama", item.entry.id)}
                        >
                          {language.t("settings.localAi.action.setDefault")}
                        </Button>
                      </Show>
                    </div>
                  </div>
                )}
              </For>
            </div>

            <form
              class="local-ai-custom-row"
              onSubmit={(event) => {
                event.preventDefault()
                void installAndConfigureModel(customTag(), false)
              }}
            >
              <TextInput
                class="local-ai-custom-input"
                appearance="base"
                surface="layer-1"
                value={customTag()}
                onInput={(e) => setCustomTag(e.currentTarget.value)}
                placeholder={language.t("settings.localAi.customTag.placeholder")}
              />
              <Button
                type="submit"
                size="normal"
                variant="neutral"
                icon="download"
                disabled={taskBusy() || !customTag().trim()}
              >
                {language.t("settings.localAi.customTag.action")}
              </Button>
            </form>
          </div>
          </Show>
        </Show>
      </div>
    </>
  )
}
