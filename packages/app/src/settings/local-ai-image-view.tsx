import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import {
  type ImageBaseModelFilter,
  type ImageCatalogSort,
  type ImageModelKind,
  type ImageModelSource,
  type ImageWeightArch,
  type LocalHardwareProfile,
  type LocalImageDownloadedFile,
  type LocalImageDownloadSnapshot,
  type LocalImageLoraRecommendResult,
  type LocalImageModel,
  type LocalImageRuntimeProbe,
  usePlatform,
} from "@/runtime/platform/platform"
import { clearNotchLiveTask, setNotchLiveTask } from "@/shell/notifications/notch-store"
import { showToast } from "@/shell/notifications/toast"
import { formatDownloadCount } from "./local-ai"
import {
  type ActiveLoraEntry,
  DEFAULT_COMFYUI_ORIGIN,
  DEFAULT_FORGE_ORIGIN,
  estimateImageVramFit,
  FALLBACK_IMAGE_MODELS,
  filterImageModels,
  formatActiveLoraEntries,
  formatImageFileSize,
  hasBlockedImageTerm,
  IMAGE_SETTINGS_EVENT,
  IMAGE_SIZE_PRESETS,
  type ImageVramFit,
  inferCheckpointArchFromName,
  isLoraCompatibleWithCheckpoint,
  type LocalImageEngineChoice,
  loraTagBaseName,
  OLLAMA_IMAGE_PRESETS,
  parseActiveLoraEntries,
  readStoredImageSettings,
  resolveAutoPresetForModel,
  saveStoredImageSettings,
} from "./local-ai-image"

export type LocalAiImageSectionProps = {
  hardware: LocalHardwareProfile | undefined
  ollamaUrl: string
  ollamaBusy: boolean
  onPullOllamaImage: (tag: string) => Promise<void>
  onOpenChatImageMode?: () => void
}

function archBadgeLabel(arch?: ImageWeightArch): string | undefined {
  if (arch === "sd15") return "SD 1.5"
  if (arch === "sdxl") return "SDXL"
  if (arch === "dit") return "Z-Image / DiT"
  return undefined
}

function sourceLabelKey(source: ImageModelSource) {
  switch (source) {
    case "huggingface":
      return "settings.localAi.image.source.huggingface" as const
    case "civitai":
      return "settings.localAi.image.source.civitai" as const
    case "civitai_red":
      return "settings.localAi.image.source.civitaiRed" as const
  }
}

function kindLabelKey(kind: ImageModelKind) {
  switch (kind) {
    case "checkpoint":
      return "settings.localAi.image.kind.checkpoint" as const
    case "lora":
      return "settings.localAi.image.kind.lora" as const
    case "diffusion":
      return "settings.localAi.image.kind.diffusion" as const
  }
}

function imageFitLabelKey(fit: ImageVramFit) {
  switch (fit) {
    case "optimal":
      return "settings.localAi.fit.optimal" as const
    case "tight":
      return "settings.localAi.fit.tight" as const
    case "heavy":
      return "settings.localAi.fit.tooHeavy" as const
  }
}

function engineBadgeText(engine: "sdcpp" | "forge" | "comfyui" | "ollama" | "none" | undefined) {
  switch (engine) {
    case "sdcpp":
      return "Built-in (sd.cpp)"
    case "forge":
      return "Forge / A1111"
    case "comfyui":
      return "ComfyUI"
    case "ollama":
      return "Ollama Image"
    default:
      return undefined
  }
}

function parseImageEngine(value: string): LocalImageEngineChoice {
  if (value === "sdcpp" || value === "forge" || value === "comfyui" || value === "ollama") return value
  return "auto"
}

/** Local AI image generation studio + HuggingFace / Civitai / 18+-gated Civitai Red hub. */
export function LocalAiImageSection(props: LocalAiImageSectionProps) {
  const platform = usePlatform()
  const language = useLanguage()
  const stored = readStoredImageSettings()

  const [forgeUrl, setForgeUrl] = createSignal(stored.forgeUrl)
  const [comfyUrl, setComfyUrl] = createSignal(stored.comfyUrl)
  const [modelsDir, setModelsDir] = createSignal(stored.modelsDir)
  const [civitaiToken, setCivitaiToken] = createSignal(stored.civitaiToken ?? "")
  const [activeLora, setActiveLora] = createSignal(stored.activeLora ?? "")

  const [runtimeProbe, setRuntimeProbe] = createSignal<LocalImageRuntimeProbe | undefined>(undefined)
  const [probing, setProbing] = createSignal(false)

  const [engine, setEngine] = createSignal<LocalImageEngineChoice>(stored.engine)
  const [selectedModel, setSelectedModel] = createSignal(stored.model)
  const [sizePresetId, setSizePresetId] = createSignal(stored.sizePresetId)
  const [steps, setSteps] = createSignal(stored.steps)
  const [cfgScale, setCfgScale] = createSignal(stored.cfgScale)
  const [autoPreset, setAutoPreset] = createSignal(stored.autoPreset ?? true)
  const [autoUnloadVram, setAutoUnloadVram] = createSignal(stored.autoUnloadVram ?? true)
  const [externalDirs, setExternalDirs] = createSignal<string[]>([...(stored.externalDirs ?? [])])
  const [scanningPc, setScanningPc] = createSignal(false)
  const [deletingPath, setDeletingPath] = createSignal<string | undefined>(undefined)

  createEffect(() => {
    saveStoredImageSettings({
      forgeUrl: forgeUrl(),
      comfyUrl: comfyUrl(),
      modelsDir: modelsDir(),
      engine: engine(),
      model: selectedModel(),
      sizePresetId: sizePresetId(),
      steps: steps(),
      cfgScale: cfgScale(),
      civitaiToken: civitaiToken(),
      activeLora: activeLora(),
      autoPreset: autoPreset(),
      autoUnloadVram: autoUnloadVram(),
      externalDirs: externalDirs(),
    })
  })

  const [source, setSource] = createSignal<"all" | ImageModelSource>("all")
  const [kind, setKind] = createSignal<"all" | ImageModelKind>("all")
  const [baseFilter, setBaseFilter] = createSignal<ImageBaseModelFilter>("all")
  const [sortBy, setSortBy] = createSignal<ImageCatalogSort>("popular")
  const [fitOnly, setFitOnly] = createSignal(false)
  const [sdCppReadyOnly, setSdCppReadyOnly] = createSignal(false)
  const [hubLimit, setHubLimit] = createSignal(48)
  const [allowAdult, setAllowAdult] = createSignal(false)
  const [revealedIds, setRevealedIds] = createSignal<Set<string>>(new Set())
  const [searchQuery, setSearchQuery] = createSignal("")
  const [fetchedSearch, setFetchedSearch] = createSignal("")
  const [loadingHub, setLoadingHub] = createSignal(false)
  const [hubError, setHubError] = createSignal<string | undefined>(undefined)
  const [liveItems, setLiveItems] = createSignal<LocalImageModel[]>([])
  const [hasFetchedLive, setHasFetchedLive] = createSignal(false)

  type QueuedImageDownload = { readonly model: LocalImageModel; readonly pairWithLora?: string }

  const [downloadTask, setDownloadTask] = createSignal<LocalImageDownloadSnapshot>({
    taskId: "idle",
    phase: "idle",
    updatedAt: 0,
  })
  const [downloadQueue, setDownloadQueue] = createSignal<QueuedImageDownload[]>([])
  const [queueRunning, setQueueRunning] = createSignal(false)
  const [batchLastCheckpoint, setBatchLastCheckpoint] = createSignal<string | undefined>(undefined)
  const [batchPendingLora, setBatchPendingLora] = createSignal<string | undefined>(undefined)
  const [findingLora, setFindingLora] = createSignal<string | undefined>(undefined)
  const [loraRecs, setLoraRecs] = createSignal<LocalImageLoraRecommendResult | undefined>(undefined)

  let pollTimer: number | undefined

  const stopDownloadPolling = () => {
    if (pollTimer === undefined) return
    window.clearInterval(pollTimer)
    pollTimer = undefined
  }

  const syncStoredLora = () => {
    const nextLora = readStoredImageSettings().activeLora ?? ""
    if (nextLora !== activeLora()) setActiveLora(nextLora)
  }

  onCleanup(() => {
    stopDownloadPolling()
    clearNotchLiveTask("local-image:download")
    if (typeof window !== "undefined") {
      window.removeEventListener(IMAGE_SETTINGS_EVENT, syncStoredLora)
    }
  })

  const isDesktop = () => Boolean(platform.fetchImageGenModels && platform.probeImageGenRuntimes)

  const refreshRuntimes = async (overrideDirs?: readonly string[]) => {
    if (!platform.probeImageGenRuntimes) return
    const nextDirs = overrideDirs ?? externalDirs()
    setProbing(true)
    try {
      const next = await platform.probeImageGenRuntimes({
        forgeUrl: forgeUrl(),
        comfyUrl: comfyUrl(),
        ollamaUrl: props.ollamaUrl,
        modelsDir: modelsDir() || undefined,
        extraDirs: nextDirs.length > 0 ? [...nextDirs] : undefined,
      })
      setRuntimeProbe(next)
      if (!modelsDir() && next.modelsDir) {
        setModelsDir(next.modelsDir)
      }
    } finally {
      setProbing(false)
    }
  }

  const loadHubModels = async (
    nextSource = source(),
    nextKind = kind(),
    nextAdult = allowAdult(),
    nextSearch = searchQuery(),
    nextSort = sortBy(),
    nextBase = baseFilter(),
    nextLimit = hubLimit(),
  ) => {
    const cleanSearch = nextSearch.trim()

    if (cleanSearch && hasBlockedImageTerm(cleanSearch)) {
      setHubError(language.t("settings.localAi.image.error.safetyBlocked"))
      return
    }

    if (nextSource === "civitai_red" && !nextAdult) {
      setHubError(undefined)
      return
    }

    if (!platform.fetchImageGenModels) return

    setLoadingHub(true)
    setHubError(undefined)

    try {
      const res = await platform.fetchImageGenModels({
        source: nextSource,
        kind: nextKind,
        baseFilter: nextBase,
        sort: nextSort,
        search: cleanSearch || undefined,
        allowAdult: nextAdult,
        civitaiToken: civitaiToken().trim() || undefined,
        limit: nextLimit,
      })

      if (res.error) {
        setHubError(res.error)
      }

      setLiveItems(res.items)
      setFetchedSearch(cleanSearch)
      setHasFetchedLive(true)
    } finally {
      setLoadingHub(false)
    }
  }

  onMount(() => {
    if (typeof window !== "undefined") {
      window.addEventListener(IMAGE_SETTINGS_EVENT, syncStoredLora)
    }
    void refreshRuntimes()
    void loadHubModels()
  })

  const runtimeModelOptions = createMemo(() => {
    const rt = runtimeProbe()
    if (!rt) return []

    const chosen = engine()
    const downloadedCheckpoints = rt.downloadedFiles
      .filter((file) => file.kind !== "lora")
      .map((file) => file.name)

    const engineList =
      chosen === "sdcpp"
        ? rt.sdcppModels
        : chosen === "forge"
          ? rt.forgeModels
          : chosen === "comfyui"
            ? rt.comfyModels
            : chosen === "ollama"
              ? rt.ollamaImageModels
              : rt.activeEngine === "forge"
                ? rt.forgeModels
                : rt.activeEngine === "comfyui"
                  ? rt.comfyModels
                  : rt.activeEngine === "ollama"
                    ? rt.ollamaImageModels
                    : [...rt.sdcppModels, ...rt.forgeModels, ...rt.comfyModels, ...rt.ollamaImageModels]

    return [...new Set([...engineList, ...downloadedCheckpoints])]
  })

  const activeLoraEntries = createMemo<ActiveLoraEntry[]>(() => parseActiveLoraEntries(activeLora()))

  const activeCheckpointArch = createMemo<ImageWeightArch | undefined>(() => {
    const modelName = selectedModel().trim()
    if (!modelName) return undefined
    const probed = runtimeProbe()?.downloadedFiles.find(
      (file) => file.kind !== "lora" && file.name.toLowerCase() === modelName.toLowerCase(),
    )
    return inferCheckpointArchFromName(modelName, probed?.arch)
  })

  const activePresetInfo = createMemo(() => resolveAutoPresetForModel(selectedModel(), activeCheckpointArch()))

  const applyAutoPresetForSelection = (modelName: string, probedArch?: ImageWeightArch) => {
    const clean = modelName.trim()
    if (!clean) return
    const probed =
      probedArch ??
      runtimeProbe()?.downloadedFiles.find(
        (file) => file.kind !== "lora" && file.name.toLowerCase() === clean.toLowerCase(),
      )?.arch
    const next = resolveAutoPresetForModel(clean, probed)
    setSizePresetId(next.sizePresetId)
    setSteps(next.steps)
    setCfgScale(next.cfgScale)
  }

  const handleSelectModel = (modelName: string, probedArch?: ImageWeightArch) => {
    setSelectedModel(modelName)
    if (autoPreset()) applyAutoPresetForSelection(modelName, probedArch)
  }

  const toggleLoraEntry = (fileName: string) => {
    const stem = loraTagBaseName(fileName)
    if (!stem) return
    const entries = activeLoraEntries()
    const exists = entries.some((entry) => entry.name.toLowerCase() === stem.toLowerCase())
    const next = exists
      ? entries.filter((entry) => entry.name.toLowerCase() !== stem.toLowerCase())
      : [...entries, { name: stem, weight: 0.8 }]
    setActiveLora(formatActiveLoraEntries(next))
  }

  const updateLoraEntryWeight = (stem: string, weight: number) => {
    const next = activeLoraEntries().map((entry) =>
      entry.name.toLowerCase() === stem.toLowerCase() ? { ...entry, weight } : entry,
    )
    setActiveLora(formatActiveLoraEntries(next))
  }

  const removeLoraEntry = (stem: string) => {
    const next = activeLoraEntries().filter((entry) => entry.name.toLowerCase() !== stem.toLowerCase())
    setActiveLora(formatActiveLoraEntries(next))
  }

  const downloadedNamesMap = createMemo(() => {
    const map = new Map<string, LocalImageDownloadedFile>()
    for (const file of runtimeProbe()?.downloadedFiles ?? []) {
      map.set(file.name.toLowerCase(), file)
    }
    return map
  })

  const ollamaImageTagSet = createMemo(() => new Set((runtimeProbe()?.ollamaImageModels ?? []).map((m) => m.toLowerCase())))

  createEffect(() => {
    const options = runtimeModelOptions()
    if (options.length === 0) return
    const current = selectedModel().trim()
    if (!current || !options.includes(current)) {
      handleSelectModel(options[0])
    }
  })

  const visibleHubModels = createMemo(() => {
    const base = hasFetchedLive() ? liveItems() : FALLBACK_IMAGE_MODELS
    const liveNeedle = hasFetchedLive() && searchQuery().trim() === fetchedSearch() ? "" : searchQuery()
    return filterImageModels(base, {
      source: source(),
      kind: kind(),
      allowAdult: allowAdult(),
      search: liveNeedle,
      sort: sortBy(),
      baseFilter: baseFilter(),
      fitOnly: fitOnly(),
      sdCppReadyOnly: sdCppReadyOnly(),
      hardware: props.hardware,
    })
  })

  const isDownloadBusy = createMemo(() => downloadTask().phase === "downloading")

  createEffect(() => {
    const snap = downloadTask()
    if (snap.phase !== "downloading") {
      clearNotchLiveTask("local-image:download")
      return
    }
    setNotchLiveTask({
      id: "local-image:download",
      label: language.t("settings.localAi.image.download.active"),
      detail: snap.fileName,
      percent: typeof snap.percent === "number" ? snap.percent : undefined,
      variant: "loading",
    })
  })

  const downloadProgressText = createMemo(() => {
    const snap = downloadTask()
    const downloaded = formatImageFileSize(snap.downloadedBytes)
    const total = formatImageFileSize(snap.totalBytes)
    if (downloaded && total) return `${downloaded} / ${total}`
    return downloaded
  })

  const handleToggleAdult = (next: boolean) => {
    setAllowAdult(next)
    setHubLimit(48)

    if (next) {
      setSource("civitai_red")
      void loadHubModels("civitai_red", kind(), true, searchQuery(), sortBy(), baseFilter(), 48)
      return
    }

    setRevealedIds(new Set<string>())
    setSource("all")
    void loadHubModels("all", kind(), false, searchQuery(), sortBy(), baseFilter(), 48)
  }

  const handleSelectSource = (next: "all" | ImageModelSource) => {
    setSource(next)
    setHubLimit(48)

    if (next === "civitai_red") {
      if (!allowAdult()) return
      void loadHubModels(next, kind(), true, searchQuery(), sortBy(), baseFilter(), 48)
      return
    }

    if ((next === "huggingface" || next === "civitai") && allowAdult()) {
      setAllowAdult(false)
      setRevealedIds(new Set<string>())
      void loadHubModels(next, kind(), false, searchQuery(), sortBy(), baseFilter(), 48)
      return
    }

    void loadHubModels(next, kind(), allowAdult(), searchQuery(), sortBy(), baseFilter(), 48)
  }

  const handleSelectKind = (next: "all" | ImageModelKind) => {
    setKind(next)
    setHubLimit(48)

    if (source() === "civitai_red" && !allowAdult()) return

    void loadHubModels(source(), next, allowAdult(), searchQuery(), sortBy(), baseFilter(), 48)
  }

  const handleSelectBaseFilter = (next: ImageBaseModelFilter) => {
    setBaseFilter(next)
    setHubLimit(48)

    if (source() === "civitai_red" && !allowAdult()) return

    void loadHubModels(source(), kind(), allowAdult(), searchQuery(), sortBy(), next, 48)
  }

  const handleSelectSort = (next: ImageCatalogSort) => {
    setSortBy(next)
    setHubLimit(48)

    if (source() === "civitai_red" && !allowAdult()) return

    void loadHubModels(source(), kind(), allowAdult(), searchQuery(), next, baseFilter(), 48)
  }

  const handleLoadMore = () => {
    const nextLimit = Math.min(120, hubLimit() + 48)
    setHubLimit(nextLimit)
    void loadHubModels(source(), kind(), allowAdult(), searchQuery(), sortBy(), baseFilter(), nextLimit)
  }

  const toggleRevealPreview = (modelId: string) => {
    const next = new Set(revealedIds())

    if (next.has(modelId)) {
      next.delete(modelId)
      setRevealedIds(next)
      return
    }

    next.add(modelId)
    setRevealedIds(next)
  }

  const handlePickModelsDir = async () => {
    if ((platform.platform !== "desktop" && !platform.isMobileNative) || !platform.openDirectoryPickerDialog) return

    const picked = await platform.openDirectoryPickerDialog({
      title: language.t("settings.localAi.image.modelsDir.pickTitle"),
    })
    const folder = Array.isArray(picked) ? picked[0] : picked

    if (!folder) return

    setModelsDir(folder)
    await refreshRuntimes()
  }

  const handleScanPcModels = async () => {
    if (!platform.discoverExternalImageModels || scanningPc()) return
    setScanningPc(true)
    try {
      const res = await platform.discoverExternalImageModels({
        extraDirs: externalDirs().length > 0 ? externalDirs() : undefined,
      })
      const merged = [...new Set([...externalDirs(), ...res.dirs])]
      setExternalDirs(merged)
      await refreshRuntimes(merged)
      showToast({
        variant: res.files.length > 0 ? "success" : "default",
        title:
          res.files.length > 0
            ? language.t("settings.localAi.image.toast.pcScanned", { count: String(res.files.length) })
            : language.t("settings.localAi.image.toast.pcScannedNone"),
      })
    } finally {
      setScanningPc(false)
    }
  }

  const handleUnlinkExternalDir = (dir: string) => {
    const next = externalDirs().filter((item) => item !== dir)
    setExternalDirs(next)
    void refreshRuntimes(next)
  }

  const handleDeleteDownloadedFile = async (file: LocalImageDownloadedFile) => {
    if (!platform.deleteImageGenModel || file.external || deletingPath()) return
    setDeletingPath(file.path)
    try {
      const res = await platform.deleteImageGenModel({
        filePath: file.path,
        modelsDir: modelsDir() || undefined,
      })
      if (!res.ok) {
        showToast({ variant: "error", title: language.t("common.requestFailed"), description: res.error })
        return
      }
      if (file.kind === "lora") removeLoraEntry(loraTagBaseName(file.name))
      if (file.kind !== "lora" && selectedModel() === file.name) setSelectedModel("")
      await refreshRuntimes()
      showToast({ variant: "default", title: language.t("settings.localAi.image.toast.deleted") })
    } finally {
      setDeletingPath(undefined)
    }
  }

  const pairLoraWithCheckpoint = (loraFileName: string, checkpointFileName: string, displayName?: string) => {
    handleSelectModel(checkpointFileName)
    const stem = loraTagBaseName(loraFileName)
    if (stem) {
      const current = activeLoraEntries()
      const has = current.some((entry) => entry.name.toLowerCase() === stem.toLowerCase())
      if (!has) setActiveLora(formatActiveLoraEntries([...current, { name: stem, weight: 0.8 }]))
    }
    showToast({
      variant: "success",
      icon: "circle-check",
      title: language.t("settings.localAi.image.loraRec.pairedToast", {
        lora: displayName ?? stem,
        checkpoint: checkpointFileName,
      }),
    })
  }

  const runAutoPickForLora = async (input: {
    readonly fileName: string
    readonly displayName?: string
    readonly baseModel?: string
    readonly arch?: ImageWeightArch
    readonly allowAdultHint?: boolean
    readonly keepPanelOpen?: boolean
  }) => {
    if (!platform.recommendCheckpointsForLora) return
    setFindingLora(input.fileName)
    try {
      const rec = await platform.recommendCheckpointsForLora({
        loraFileName: input.fileName,
        baseModel: input.baseModel,
        arch: input.arch,
        modelsDir: modelsDir() || undefined,
        extraModelDirs: externalDirs().length > 0 ? externalDirs() : undefined,
        allowAdult: Boolean(allowAdult() || input.allowAdultHint),
        civitaiToken: civitaiToken().trim() || undefined,
        limit: 8,
      })

      if (rec.localCheckpoint) {
        pairLoraWithCheckpoint(input.fileName, rec.localCheckpoint, input.displayName)
        if (!input.keepPanelOpen) {
          setLoraRecs(undefined)
          return
        }
      }

      setLoraRecs(rec)
      if (!rec.localCheckpoint) {
        const baseLabel = rec.baseModel || archBadgeLabel(rec.arch) || "Checkpoint"
        showToast({
          title: language.t("settings.localAi.toast.modelReady", {
            model: input.displayName ?? loraTagBaseName(input.fileName),
          }),
          description: language.t("settings.localAi.image.toast.loraNeedsCheckpoint", {
            lora: input.displayName ?? loraTagBaseName(input.fileName),
            base: baseLabel,
          }),
        })
      }
    } finally {
      setFindingLora(undefined)
    }
  }

  const runSingleDownloadItem = async (entry: QueuedImageDownload): Promise<boolean> => {
    const model = entry.model
    if (!platform.downloadImageGenModel) return false
    if (!model.downloadUrl || !model.fileName) return false

    stopDownloadPolling()
    setDownloadTask({
      taskId: `pending-${Date.now()}`,
      phase: "downloading",
      fileName: model.fileName,
      percent: 0,
      updatedAt: Date.now(),
    })

    if (platform.getImageGenDownloadStatus) {
      pollTimer = window.setInterval(() => {
        void platform.getImageGenDownloadStatus?.().then((snap) => {
          setDownloadTask(snap)
        })
      }, 700)
    }

    try {
      const result = await platform.downloadImageGenModel({
        url: model.downloadUrl,
        fileName: model.fileName,
        kind: model.kind,
        modelsDir: modelsDir() || undefined,
        civitaiToken: civitaiToken().trim() || undefined,
      })
      setDownloadTask(result)

      if (result.phase === "error") {
        const is401 = Boolean(result.error?.includes("401"))
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: is401 ? language.t("settings.localAi.image.error.http401") : result.error,
        })
        return false
      }

      if (result.phase === "cancelled") {
        return false
      }

      if (result.phase === "completed") {
        const savedFileName = result.fileName || model.fileName
        await refreshRuntimes()
        if (model.kind !== "lora" && result.savedPath && savedFileName) {
          if (entry.pairWithLora) {
            pairLoraWithCheckpoint(entry.pairWithLora, savedFileName)
            setLoraRecs(undefined)
            return true
          }
          const pendingLora = batchPendingLora()
          if (pendingLora) {
            const ckptArch = inferCheckpointArchFromName(
              savedFileName,
              runtimeProbe()?.downloadedFiles.find((file) => file.name.toLowerCase() === savedFileName.toLowerCase())?.arch,
            )
            const loraArch = runtimeProbe()?.downloadedFiles.find(
              (file) =>
                file.kind === "lora" &&
                loraTagBaseName(file.name).toLowerCase() === loraTagBaseName(pendingLora).toLowerCase(),
            )?.arch
            if (!loraArch || !ckptArch || isLoraCompatibleWithCheckpoint(loraArch, ckptArch)) {
              setBatchPendingLora(undefined)
              pairLoraWithCheckpoint(pendingLora, savedFileName)
              return true
            }
          }
          handleSelectModel(savedFileName)
          setBatchLastCheckpoint(savedFileName)
        }
        if (model.kind === "lora" && result.savedPath && savedFileName) {
          const batchCkpt = batchLastCheckpoint()
          const downloadedLoraArch = runtimeProbe()?.downloadedFiles.find(
            (file) => file.name.toLowerCase() === savedFileName.toLowerCase(),
          )?.arch
          const batchCkptArch = batchCkpt
            ? inferCheckpointArchFromName(
                batchCkpt,
                runtimeProbe()?.downloadedFiles.find((file) => file.name.toLowerCase() === batchCkpt.toLowerCase())?.arch,
              )
            : undefined
          if (batchCkpt && isLoraCompatibleWithCheckpoint(downloadedLoraArch, batchCkptArch)) {
            pairLoraWithCheckpoint(savedFileName, batchCkpt, model.name)
            return true
          }
          const hasQueuedCheckpoint = downloadQueue().some((queued) => queued.model.kind !== "lora")
          if (hasQueuedCheckpoint) {
            setBatchPendingLora(savedFileName)
          } else if (platform.recommendCheckpointsForLora) {
            await runAutoPickForLora({
              fileName: savedFileName,
              displayName: model.name,
              baseModel: model.baseModel,
              allowAdultHint: model.nsfw || model.source === "civitai_red",
            })
            return true
          }
        }
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("settings.localAi.toast.modelReady", { model: model.name }),
        })
        return true
      }

      return false
    } finally {
      stopDownloadPolling()
    }
  }

  const handleDownloadModel = async (model: LocalImageModel, pairWithLora?: string) => {
    if (!platform.downloadImageGenModel) return
    if (!model.downloadUrl || !model.fileName) return

    if (queueRunning() || isDownloadBusy()) {
      const alreadyQueued = downloadQueue().some((entry) => entry.model.id === model.id)
      if (!alreadyQueued) {
        setDownloadQueue((prev) => [...prev, { model, pairWithLora }])
        showToast({
          variant: "default",
          title: language.t("settings.localAi.image.toast.queued", { name: model.name }),
        })
      }
      return
    }

    setQueueRunning(true)
    setBatchLastCheckpoint(undefined)
    setBatchPendingLora(undefined)
    try {
      let ok = await runSingleDownloadItem({ model, pairWithLora })

      while (ok && downloadQueue().length > 0) {
        const next = downloadQueue()[0]
        setDownloadQueue((prev) => prev.slice(1))
        ok = await runSingleDownloadItem(next)
      }
    } finally {
      setQueueRunning(false)
    }
  }

  const handleRemoveQueuedDownload = (index: number) => {
    setDownloadQueue((prev) => prev.filter((_, i) => i !== index))
  }

  const handleCancelDownload = async () => {
    if (!platform.cancelImageGenDownload) return
    setDownloadQueue([])
    await platform.cancelImageGenDownload()
    stopDownloadPolling()
    setDownloadTask((prev) => ({ ...prev, phase: "cancelled", updatedAt: Date.now() }))
  }

  let tokenRowRef: HTMLDivElement | undefined

  return (
    <div class="local-ai-image-root" data-settings-target="settings-local-ai-image-studio">
      <Show when={!isDesktop()}>
        <div class="local-ai-card">
          <p class="local-ai-card-desc">{language.t("settings.localAi.image.desktopNotice")}</p>
        </div>
      </Show>

      <div class="local-ai-card local-ai-card--featured">
        <div class="local-ai-card-header">
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <div class="local-ai-card-title-row">
              <Icon name="photo" size="small" />
              <span class="local-ai-card-title">{language.t("settings.localAi.image.studio.title")}</span>
              <Show when={engineBadgeText(runtimeProbe()?.activeEngine)}>
                {(name) => <Badge>{name()}</Badge>}
              </Show>
            </div>
            <p class="local-ai-card-desc">{language.t("settings.localAi.image.studio.description")}</p>
          </div>
          <div class="local-ai-model-actions">
            <Show when={props.onOpenChatImageMode}>
              <Button
                size="small"
                variant="contrast"
                icon="photo"
                data-action="settings-local-ai-open-chat"
                onClick={() => props.onOpenChatImageMode?.()}
              >
                {language.t("settings.localAi.image.action.openChat")}
              </Button>
            </Show>
            <Button
              size="small"
              variant="neutral"
              icon="refresh"
              disabled={probing()}
              onClick={() => void refreshRuntimes()}
            >
              {language.t("settings.localAi.image.action.probeEngines")}
            </Button>
          </div>
        </div>

        <div class="local-ai-image-settings-grid">
          <label class="local-ai-image-label">
            <span>{language.t("settings.localAi.image.engine.label")}</span>
            <select
              class="local-ai-image-select"
              value={engine()}
              onChange={(event) => setEngine(parseImageEngine(event.currentTarget.value))}
            >
              <option value="auto">{language.t("settings.localAi.image.engine.auto")}</option>
              <option value="sdcpp">{language.t("settings.localAi.image.engine.sdcpp")}</option>
              <option value="forge">Forge / Automatic1111</option>
              <option value="comfyui">ComfyUI</option>
              <option value="ollama">Ollama Image</option>
            </select>
          </label>

          <label class="local-ai-image-label">
            <span>{language.t("settings.localAi.image.model.label")}</span>
            <Show
              when={runtimeModelOptions().length > 0}
              fallback={
                <TextInput
                  appearance="small"
                  surface="base"
                  value={selectedModel()}
                  onInput={(event) => setSelectedModel(event.currentTarget.value)}
                  placeholder={language.t("settings.localAi.image.model.placeholder")}
                />
              }
            >
              <select
                class="local-ai-image-select"
                value={selectedModel()}
                onChange={(event) => handleSelectModel(event.currentTarget.value)}
              >
                <For each={runtimeModelOptions()}>{(name) => <option value={name}>{name}</option>}</For>
              </select>
            </Show>
          </label>

          <label class="local-ai-image-label">
            <span>{language.t("settings.localAi.image.size.label")}</span>
            <select
              class="local-ai-image-select"
              value={sizePresetId()}
              onChange={(event) => setSizePresetId(event.currentTarget.value)}
            >
              <For each={IMAGE_SIZE_PRESETS}>{(item) => <option value={item.id}>{item.label}</option>}</For>
            </select>
          </label>

          <label class="local-ai-image-label">
            <span>{language.t("settings.localAi.image.steps.label")}</span>
            <input
              class="local-ai-image-number"
              type="number"
              min={1}
              max={80}
              value={steps()}
              onInput={(event) => {
                const next = Number(event.currentTarget.value)
                if (Number.isFinite(next) && next >= 1) setSteps(Math.round(next))
              }}
            />
          </label>

          <label class="local-ai-image-label">
            <span>CFG</span>
            <input
              class="local-ai-image-number"
              type="number"
              min={1}
              max={25}
              step={0.5}
              value={cfgScale()}
              onInput={(event) => {
                const next = Number(event.currentTarget.value)
                if (Number.isFinite(next) && next >= 1) setCfgScale(next)
              }}
            />
          </label>
        </div>

        <div class="local-ai-image-automation-row">
          <label class="flex items-center gap-2 text-12-regular text-v2-text-text-muted">
            <Switch
              checked={autoPreset()}
              onChange={(checked) => {
                setAutoPreset(checked)
                if (checked && selectedModel().trim()) applyAutoPresetForSelection(selectedModel())
              }}
              hideLabel
            >
              {language.t("settings.localAi.image.autoPreset", { profile: activePresetInfo().profile })}
            </Switch>
            <span>{language.t("settings.localAi.image.autoPreset", { profile: activePresetInfo().profile })}</span>
          </label>

          <label class="flex items-center gap-2 text-12-regular text-v2-text-text-muted">
            <Switch checked={autoUnloadVram()} onChange={setAutoUnloadVram} hideLabel>
              {language.t("settings.localAi.image.autoUnloadVram")}
            </Switch>
            <span>{language.t("settings.localAi.image.autoUnloadVram")}</span>
          </label>
        </div>

        <Show when={activeLoraEntries().length > 0}>
          <div class="local-ai-lora-stack">
            <For each={activeLoraEntries()}>
              {(entry) => (
                <div class="local-ai-lora-chip">
                  <span class="text-12-medium text-v2-text-text-strong truncate">{entry.name}</span>
                  <div class="local-ai-lora-slider-wrap">
                    <span class="text-11-regular text-v2-text-text-muted">
                      {language.t("settings.localAi.image.loraWeight")}: {entry.weight.toFixed(2)}
                    </span>
                    <input
                      class="local-ai-lora-slider"
                      type="range"
                      min={0.2}
                      max={1.5}
                      step={0.05}
                      value={entry.weight}
                      onInput={(event) => updateLoraEntryWeight(entry.name, Number(event.currentTarget.value))}
                    />
                  </div>
                  <Button size="small" variant="ghost" icon="close" onClick={() => removeLoraEntry(entry.name)}>
                    {language.t("common.clear")}
                  </Button>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>

      <div class="settings-section">
        <h3 class="settings-section-title">{language.t("settings.localAi.image.engines.title")}</h3>
        <div class="local-ai-image-engines-grid">
          <div class="local-ai-card">
            <div class="local-ai-card-header">
              <div class="local-ai-card-title-row">
                <Icon name="photo" size="small" />
                <span class="local-ai-card-title">Built-in Engine (sd.cpp)</span>
                <Badge>
                  {runtimeProbe()?.sdcppReady
                    ? language.t("settings.localAi.runtime.running")
                    : language.t("settings.localAi.image.runtime.autoInstall")}
                </Badge>
              </div>
              <span class="local-ai-tag-mono">{runtimeProbe()?.sdcppModels.length ?? 0}</span>
            </div>
            <p class="text-11-regular text-v2-text-text-muted">Vulkan GPU / CPU · DreamShaper / SDXL / LoRA</p>
          </div>

          <div class="local-ai-card">
            <div class="local-ai-card-header">
              <div class="local-ai-card-title-row">
                <Icon name="server" size="small" />
                <span class="local-ai-card-title">Forge / A1111</span>
                <Badge>
                  {runtimeProbe()?.forgeRunning
                    ? language.t("settings.localAi.runtime.running")
                    : language.t("settings.localAi.runtime.stopped")}
                </Badge>
              </div>
              <span class="local-ai-tag-mono">{runtimeProbe()?.forgeModels.length ?? 0}</span>
            </div>
            <div class="local-ai-url-row">
              <TextInput
                class="local-ai-url-input"
                appearance="small"
                surface="base"
                value={forgeUrl()}
                onInput={(e) => setForgeUrl(e.currentTarget.value)}
                placeholder={DEFAULT_FORGE_ORIGIN}
              />
              <Button size="small" variant="neutral" disabled={probing()} onClick={() => void refreshRuntimes()}>
                {language.t("settings.localAi.action.connect")}
              </Button>
            </div>
          </div>

          <div class="local-ai-card">
            <div class="local-ai-card-header">
              <div class="local-ai-card-title-row">
                <Icon name="sliders" size="small" />
                <span class="local-ai-card-title">ComfyUI</span>
                <Badge>
                  {runtimeProbe()?.comfyRunning
                    ? language.t("settings.localAi.runtime.running")
                    : language.t("settings.localAi.runtime.stopped")}
                </Badge>
              </div>
              <span class="local-ai-tag-mono">{runtimeProbe()?.comfyModels.length ?? 0}</span>
            </div>
            <div class="local-ai-url-row">
              <TextInput
                class="local-ai-url-input"
                appearance="small"
                surface="base"
                value={comfyUrl()}
                onInput={(e) => setComfyUrl(e.currentTarget.value)}
                placeholder={DEFAULT_COMFYUI_ORIGIN}
              />
              <Button size="small" variant="neutral" disabled={probing()} onClick={() => void refreshRuntimes()}>
                {language.t("settings.localAi.action.connect")}
              </Button>
            </div>
          </div>

          <div class="local-ai-card">
            <div class="local-ai-card-header">
              <div class="local-ai-card-title-row">
                <Icon name="photo" size="small" />
                <span class="local-ai-card-title">Ollama Image</span>
                <Badge>
                  {runtimeProbe()?.ollamaRunning
                    ? `${runtimeProbe()?.ollamaImageModels.length ?? 0} ${language.t("settings.localAi.image.modelsCount")}`
                    : language.t("settings.localAi.runtime.stopped")}
                </Badge>
              </div>
            </div>
            <div class="local-ai-image-ollama-pills">
              <For each={OLLAMA_IMAGE_PRESETS}>
                {(preset) => (
                  <Button
                    size="small"
                    variant="neutral"
                    icon="download"
                    disabled={props.ollamaBusy || !isDesktop()}
                    onClick={() => void props.onPullOllamaImage(preset.tag).then(() => refreshRuntimes())}
                  >
                    {preset.name}
                  </Button>
                )}
              </For>
            </div>
          </div>
        </div>

        <div class="local-ai-card">
          <div class="local-ai-image-storage-row">
            <div class="local-ai-url-row flex-1">
              <TextInput
                class="local-ai-url-input"
                appearance="small"
                surface="base"
                value={modelsDir()}
                onInput={(e) => setModelsDir(e.currentTarget.value)}
                placeholder="~/.larpcode/image-models"
              />
              <Show when={platform.platform === "desktop" || platform.isMobileNative}>
                <Button size="small" variant="neutral" icon="folder" onClick={() => void handlePickModelsDir()}>
                  {language.t("settings.localAi.image.modelsDir.choose")}
                </Button>
              </Show>
              <Show when={modelsDir() && platform.openPath}>
                <Button
                  size="small"
                  variant="ghost"
                  icon="arrow-up-right"
                  onClick={() => void platform.openPath?.(modelsDir())}
                >
                  {language.t("settings.localAi.image.modelsDir.open")}
                </Button>
              </Show>
              <Show when={platform.discoverExternalImageModels}>
                <Button
                  size="small"
                  variant="neutral"
                  icon="magnifying-glass-menu"
                  disabled={scanningPc()}
                  onClick={() => void handleScanPcModels()}
                >
                  {language.t("settings.localAi.image.modelsDir.scanPc")}
                </Button>
              </Show>
            </div>
            <div class="local-ai-url-row" ref={tokenRowRef}>
              <TextInput
                class="local-ai-image-token-input"
                type="password"
                appearance="small"
                surface="base"
                value={civitaiToken()}
                onInput={(e) => setCivitaiToken(e.currentTarget.value)}
                placeholder={language.t("settings.localAi.image.civitaiToken.placeholder")}
              />
              <ExternalLink
                class="text-11-regular text-v2-text-text-accent hover:underline shrink-0"
                href="https://civitai.red/user/account"
              >
                {language.t("settings.localAi.image.civitaiToken.getLink")}
              </ExternalLink>
            </div>
          </div>

          <Show when={externalDirs().length > 0}>
            <div class="local-ai-badges pt-1">
              <For each={externalDirs()}>
                {(dir) => (
                  <div class="local-ai-external-dir-pill">
                    <span class="text-11-regular text-v2-text-text-muted truncate">{dir}</span>
                    <button
                      type="button"
                      class="text-11-regular text-v2-text-text-muted hover:text-v2-text-text-strong"
                      onClick={() => handleUnlinkExternalDir(dir)}
                    >
                      ×
                    </button>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={(runtimeProbe()?.downloadedFiles.length ?? 0) > 0}>
            <div class="local-ai-installed-list">
              <For each={runtimeProbe()?.downloadedFiles ?? []}>
                {(file) => {
                  const stem = () => loraTagBaseName(file.name)
                  const isActiveLora = () =>
                    file.kind === "lora" &&
                    Boolean(stem()) &&
                    activeLoraEntries().some((entry) => entry.name.toLowerCase() === stem().toLowerCase())
                  const isActiveCheckpoint = () => file.kind !== "lora" && selectedModel() === file.name
                  const archLabel = () => archBadgeLabel(file.arch)
                  const loraMismatch = () =>
                    file.kind === "lora" && !isLoraCompatibleWithCheckpoint(file.arch, activeCheckpointArch())

                  return (
                    <div class="local-ai-installed-item">
                      <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                        <Badge>{language.t(kindLabelKey(file.kind))}</Badge>
                        <Show when={archLabel()}>{(label) => <Badge>{label()}</Badge>}</Show>
                        <Show when={file.external}>
                          <Badge>{file.sourceLabel || language.t("settings.localAi.image.badge.external")}</Badge>
                        </Show>
                        <Show when={loraMismatch() && activeCheckpointArch()}>
                          {(ckptArch) => (
                            <Badge variant="danger">
                              {language.t("settings.localAi.image.badge.loraMismatch", {
                                arch: archBadgeLabel(ckptArch()) ?? ckptArch().toUpperCase(),
                              })}
                            </Badge>
                          )}
                        </Show>
                        <span class="text-12-medium text-v2-text-text-strong truncate">{file.name}</span>
                      </div>
                      <div class="local-ai-model-actions">
                        <Show when={file.kind === "lora" && stem()}>
                          <Button
                            size="small"
                            variant={isActiveLora() ? "contrast" : "neutral"}
                            onClick={() => toggleLoraEntry(file.name)}
                          >
                            {language.t(
                              isActiveLora()
                                ? "settings.localAi.image.action.loraActive"
                                : "settings.localAi.image.action.toggleLora",
                            )}
                          </Button>
                          <Show when={platform.recommendCheckpointsForLora}>
                            <Button
                              size="small"
                              variant="neutral"
                              icon="magnifying-glass-menu"
                              disabled={findingLora() === file.name}
                              onClick={() =>
                                void runAutoPickForLora({
                                  fileName: file.name,
                                  arch: file.arch,
                                  keepPanelOpen: true,
                                })
                              }
                            >
                              {language.t(
                                findingLora() === file.name
                                  ? "settings.localAi.image.action.findingCheckpoint"
                                  : "settings.localAi.image.action.findCheckpoint",
                              )}
                            </Button>
                          </Show>
                        </Show>
                        <Show when={file.kind !== "lora"}>
                          <Button
                            size="small"
                            variant={isActiveCheckpoint() ? "contrast" : "neutral"}
                            onClick={() => handleSelectModel(file.name, file.arch)}
                          >
                            {language.t(
                              isActiveCheckpoint()
                                ? "settings.localAi.image.action.usingModel"
                                : "settings.localAi.image.action.useModel",
                            )}
                          </Button>
                        </Show>
                        <Show when={!file.external && platform.deleteImageGenModel}>
                          <Button
                            size="small"
                            variant="ghost"
                            icon="trash"
                            disabled={deletingPath() === file.path}
                            aria-label={language.t("settings.localAi.image.action.deleteWeight")}
                            onClick={() => void handleDeleteDownloadedFile(file)}
                          />
                        </Show>
                        <span class="text-11-regular text-v2-text-text-muted">{formatImageFileSize(file.sizeBytes)}</span>
                      </div>
                    </div>
                  )
                }}
              </For>
            </div>
          </Show>
        </div>
      </div>

      <Show when={loraRecs()}>
        {(rec) => (
          <div class="local-ai-card local-ai-card--featured">
            <div class="local-ai-card-header">
              <div class="flex min-w-0 flex-1 flex-col gap-1">
                <div class="local-ai-card-title-row">
                  <Icon name="magnifying-glass-menu" size="small" />
                  <span class="local-ai-card-title">
                    {language.t("settings.localAi.image.loraRec.title", { lora: loraTagBaseName(rec().loraName) })}
                  </span>
                  <Show when={rec().baseModel || archBadgeLabel(rec().arch)}>
                    {(base) => <Badge>{base()}</Badge>}
                  </Show>
                </div>
                <p class="local-ai-card-desc">
                  {language.t("settings.localAi.image.loraRec.baseModel", {
                    base: rec().baseModel || archBadgeLabel(rec().arch) || "Checkpoint",
                  })}
                </p>
              </div>
              <div class="local-ai-model-actions">
                <Show when={rec().localCheckpoint}>
                  {(localName) => (
                    <Button
                      size="small"
                      variant="contrast"
                      onClick={() => {
                        pairLoraWithCheckpoint(rec().loraName, localName())
                        setLoraRecs(undefined)
                      }}
                    >
                      {language.t("settings.localAi.image.loraRec.useAndPair", { checkpoint: localName() })}
                    </Button>
                  )}
                </Show>
                <Button size="small" variant="ghost" icon="close" onClick={() => setLoraRecs(undefined)}>
                  {language.t("common.close")}
                </Button>
              </div>
            </div>

            <Show when={rec().error}>
              {(err) => <div class="text-12-regular text-[var(--v2-state-fg-error)]">{err()}</div>}
            </Show>

            <Show
              when={rec().items.length > 0}
              fallback={
                <p class="local-ai-card-desc">
                  {language.t("settings.localAi.image.loraRec.empty", {
                    base: rec().baseModel || archBadgeLabel(rec().arch) || "Checkpoint",
                  })}
                </p>
              }
            >
              <div class="local-ai-installed-list">
                <For each={rec().items}>
                  {(item) => {
                    const fit = () => estimateImageVramFit(props.hardware, item.sizeBytes, item.baseModel)

                    return (
                      <div class="local-ai-installed-item">
                        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                          <div class="flex min-w-0 items-center gap-2">
                            <span class="text-12-medium text-v2-text-text-strong truncate">{item.name}</span>
                            <Show when={item.baseModel}>{(base) => <Badge>{base()}</Badge>}</Show>
                            <Badge>{language.t(imageFitLabelKey(fit()))}</Badge>
                            <Show when={item.sizeBytes}>{(bytes) => <Badge>{formatImageFileSize(bytes())}</Badge>}</Show>
                          </div>
                          <Show when={item.fileName}>
                            {(fn) => <span class="text-11-regular text-v2-text-text-muted truncate">{fn()}</span>}
                          </Show>
                        </div>
                        <div class="local-ai-model-actions">
                          <ExternalLink class="text-11-regular text-v2-text-text-muted hover:underline" href={item.pageUrl}>
                            <Icon name="arrow-up-right" size="small" />
                          </ExternalLink>
                          <Show when={item.downloadUrl && item.fileName}>
                            <Button
                              size="small"
                              variant="contrast"
                              icon="download"
                              disabled={loadingHub() || !isDesktop()}
                              onClick={() => void handleDownloadModel(item, rec().loraName)}
                            >
                              {language.t("settings.localAi.image.loraRec.downloadAndPair")}
                            </Button>
                          </Show>
                        </div>
                      </div>
                    )
                  }}
                </For>
              </div>
            </Show>
          </div>
        )}
      </Show>

      <Show when={downloadTask().phase !== "idle"}>
        <div class="local-ai-progress-card">
          <div class="local-ai-progress-row">
            <span class="text-12-medium text-v2-text-text-strong">
              {downloadTask().fileName || language.t("settings.localAi.image.download.active")}
            </span>
            <div class="flex items-center gap-2">
              <Show when={downloadProgressText()}>
                <span class="text-11-regular text-v2-text-text-muted">{downloadProgressText()}</span>
              </Show>
              <Show when={typeof downloadTask().percent === "number"}>
                <span class="text-12-medium text-v2-text-text-strong">{downloadTask().percent}%</span>
              </Show>
              <Show when={isDownloadBusy()}>
                <Button size="small" variant="neutral" onClick={() => void handleCancelDownload()}>
                  {language.t("common.cancel")}
                </Button>
              </Show>
            </div>
          </div>
          <div class="local-ai-progress-bar">
            <div class="local-ai-progress-fill" style={{ width: `${downloadTask().percent ?? 0}%` }} />
          </div>
          <Show when={downloadTask().savedPath}>
            {(saved) => <span class="text-11-regular text-v2-text-text-muted truncate">{saved()}</span>}
          </Show>
          <Show when={downloadTask().phase === "error" && downloadTask().error}>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-11-regular text-[var(--v2-state-fg-error)]">
                {downloadTask().error?.includes("401")
                  ? language.t("settings.localAi.image.error.http401")
                  : downloadTask().error}
              </span>
              <Show when={downloadTask().error?.includes("401")}>
                <Button
                  size="small"
                  variant="neutral"
                  onClick={() => tokenRowRef?.querySelector("input")?.focus()}
                >
                  {language.t("settings.localAi.image.civitaiToken.focus")}
                </Button>
              </Show>
            </div>
          </Show>
          <Show when={downloadQueue().length > 0}>
            <div class="local-ai-queue-list">
              <span class="text-11-regular text-v2-text-text-muted">
                {language.t("settings.localAi.image.queue.title", { count: String(downloadQueue().length) })}:
              </span>
              <For each={downloadQueue()}>
                {(queued, idx) => (
                  <div class="local-ai-external-dir-pill">
                    <span class="text-11-regular text-v2-text-text-strong truncate">{queued.model.name}</span>
                    <button
                      type="button"
                      class="text-11-regular text-v2-text-text-muted hover:text-v2-text-text-strong"
                      onClick={() => handleRemoveQueuedDownload(idx())}
                    >
                      ×
                    </button>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>

      <div class="settings-section" data-settings-target="settings-local-ai-image-hub">
        <div class="local-ai-section-head">
          <div>
            <div class="local-ai-card-title-row">
              <h3 class="settings-section-title">{language.t("settings.localAi.image.hub.title")}</h3>
              <Badge>{language.t("settings.localAi.image.hub.count", { count: String(visibleHubModels().length) })}</Badge>
            </div>
            <p class="local-ai-card-desc">{language.t("settings.localAi.image.hub.description")}</p>
          </div>
          <Button
            size="small"
            variant="neutral"
            icon="refresh"
            disabled={loadingHub() || !isDesktop()}
            onClick={() => void loadHubModels()}
          >
            {language.t("settings.localAi.action.rescan")}
          </Button>
        </div>

        <div class="local-ai-image-adult-bar" data-adult={allowAdult() ? "true" : "false"}>
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <div class="local-ai-card-title-row">
              <Badge>18+</Badge>
              <span class="text-12-medium text-v2-text-text-strong">
                {language.t("settings.localAi.image.adult.title")}
              </span>
            </div>
            <span class="text-11-regular text-v2-text-text-muted">
              {language.t("settings.localAi.image.adult.description")}
            </span>
          </div>
          <div data-action="settings-local-ai-adult-18">
            <Switch checked={allowAdult()} onChange={handleToggleAdult} />
          </div>
        </div>

        <div class="local-ai-image-filters">
          <div class="local-ai-tabs" role="tablist">
            <button
              type="button"
              class={`local-ai-tab ${source() === "all" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectSource("all")}
            >
              {language.t("settings.localAi.image.source.all")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${source() === "huggingface" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectSource("huggingface")}
            >
              HuggingFace
            </button>
            <button
              type="button"
              class={`local-ai-tab ${source() === "civitai" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectSource("civitai")}
            >
              Civitai
            </button>
            <button
              type="button"
              class={`local-ai-tab ${source() === "civitai_red" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectSource("civitai_red")}
            >
              Civitai Red (18+)
            </button>
          </div>

          <div class="local-ai-tabs" role="tablist">
            <button
              type="button"
              class={`local-ai-tab ${kind() === "all" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectKind("all")}
            >
              {language.t("settings.localAi.image.kind.all")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${kind() === "checkpoint" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectKind("checkpoint")}
            >
              {language.t("settings.localAi.image.kind.checkpoint")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${kind() === "lora" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectKind("lora")}
            >
              LoRA
            </button>
            <button
              type="button"
              class={`local-ai-tab ${kind() === "diffusion" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectKind("diffusion")}
            >
              Diffusion
            </button>
          </div>

          <div class="local-ai-tabs" role="tablist">
            <button
              type="button"
              class={`local-ai-tab ${baseFilter() === "all" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectBaseFilter("all")}
            >
              {language.t("settings.localAi.image.base.all")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${baseFilter() === "sdxl" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectBaseFilter("sdxl")}
            >
              {language.t("settings.localAi.image.base.sdxl")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${baseFilter() === "illustrious" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectBaseFilter("illustrious")}
            >
              {language.t("settings.localAi.image.base.illustrious")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${baseFilter() === "pony" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectBaseFilter("pony")}
            >
              {language.t("settings.localAi.image.base.pony")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${baseFilter() === "sd15" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectBaseFilter("sd15")}
            >
              {language.t("settings.localAi.image.base.sd15")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${baseFilter() === "dit" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectBaseFilter("dit")}
            >
              {language.t("settings.localAi.image.base.dit")}
            </button>
          </div>

          <div class="local-ai-tabs" role="tablist">
            <button
              type="button"
              class={`local-ai-tab ${sortBy() === "popular" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectSort("popular")}
            >
              {language.t("settings.localAi.image.sort.popular")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${sortBy() === "downloads" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectSort("downloads")}
            >
              {language.t("settings.localAi.image.sort.downloads")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${sortBy() === "rating" ? "local-ai-tab--active" : ""}`}
              onClick={() => handleSelectSort("rating")}
            >
              {language.t("settings.localAi.image.sort.rating")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${fitOnly() ? "local-ai-tab--active" : ""}`}
              onClick={() => setFitOnly(!fitOnly())}
            >
              {language.t("settings.localAi.image.filter.fitGpu")}
            </button>
            <button
              type="button"
              class={`local-ai-tab ${sdCppReadyOnly() ? "local-ai-tab--active" : ""}`}
              onClick={() => setSdCppReadyOnly(!sdCppReadyOnly())}
            >
              {language.t("settings.localAi.image.filter.sdCppReady")}
            </button>
          </div>
        </div>

        <form
          class="local-ai-url-row"
          onSubmit={(event) => {
            event.preventDefault()
            setHubLimit(48)
            void loadHubModels(source(), kind(), allowAdult(), searchQuery(), sortBy(), baseFilter(), 48)
          }}
        >
          <TextInput
            class="local-ai-url-input"
            appearance="small"
            surface="base"
            value={searchQuery()}
            onInput={(event) => setSearchQuery(event.currentTarget.value)}
            placeholder={language.t("settings.localAi.image.search.placeholder")}
          />
          <Button
            size="small"
            variant="neutral"
            type="submit"
            icon="magnifying-glass-menu"
            disabled={loadingHub()}
          >
            {language.t("settings.localAi.image.action.search")}
          </Button>
        </form>

        <Show when={hubError()}>
          {(err) => <div class="text-12-regular text-[var(--v2-state-fg-error)]">{err()}</div>}
        </Show>

        <Show when={source() === "civitai_red" && !allowAdult()}>
          <div class="local-ai-card local-ai-image-gate-card">
            <div class="local-ai-card-title-row">
              <Icon name="outline-hexagonal-warning" size="small" />
              <span class="local-ai-card-title">{language.t("settings.localAi.image.adult.gateTitle")}</span>
            </div>
            <p class="local-ai-card-desc">{language.t("settings.localAi.image.adult.gateDescription")}</p>
            <div>
              <Button size="small" variant="neutral" onClick={() => handleToggleAdult(true)}>
                {language.t("settings.localAi.image.adult.enableAction")}
              </Button>
            </div>
          </div>
        </Show>

        <Show when={!(source() === "civitai_red" && !allowAdult())}>
          <div class="local-ai-image-hub-grid">
            <For each={visibleHubModels()}>
              {(item) => {
                const isAdultCard = () => item.nsfw || item.source === "civitai_red"
                const isRevealed = () => !isAdultCard() || revealedIds().has(item.id)
                const fit = () => estimateImageVramFit(props.hardware, item.sizeBytes, item.baseModel)
                const installedWeight = () =>
                  item.fileName ? downloadedNamesMap().get(item.fileName.toLowerCase()) : undefined
                const isOllamaInstalled = () =>
                  Boolean(item.ollamaTag && ollamaImageTagSet().has(item.ollamaTag.toLowerCase()))

                return (
                  <div class="local-ai-card local-ai-image-hub-card">
                    <div class="local-ai-image-thumb-wrap">
                      <Show
                        when={item.previewUrl}
                        fallback={
                          <div class="local-ai-image-thumb-empty">
                            <Icon name="photo" size="normal" />
                          </div>
                        }
                      >
                        {(preview) => (
                          <img
                            src={preview()}
                            alt={item.name}
                            loading="lazy"
                            class={`local-ai-image-thumb ${isRevealed() ? "" : "local-ai-image-thumb--blurred"}`}
                          />
                        )}
                      </Show>
                      <Show when={isAdultCard() && item.previewUrl}>
                        <button
                          type="button"
                          class="local-ai-image-thumb-gate"
                          onClick={() => toggleRevealPreview(item.id)}
                          aria-label={language.t("settings.localAi.image.adult.revealPreview")}
                        >
                          <Icon name={isRevealed() ? "outline-eye-slash" : "eye"} size="small" />
                          <span>18+</span>
                        </button>
                      </Show>
                    </div>

                    <div class="local-ai-card-header">
                      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span class="local-ai-card-title truncate">{item.name}</span>
                        <span class="text-11-regular text-v2-text-text-muted truncate">{item.author}</span>
                      </div>
                      <ExternalLink
                        class="text-11-regular text-v2-text-text-muted hover:underline"
                        href={item.pageUrl}
                      >
                        <Icon name="arrow-up-right" size="small" />
                      </ExternalLink>
                    </div>

                    <div class="local-ai-badges">
                      <Badge>{language.t(sourceLabelKey(item.source))}</Badge>
                      <Show when={installedWeight() || isOllamaInstalled()}>
                        <Badge variant="accent">{language.t("settings.localAi.image.badge.downloaded")}</Badge>
                      </Show>
                      <Show when={isAdultCard()}>
                        <Badge>18+</Badge>
                      </Show>
                      <Badge>{language.t(kindLabelKey(item.kind))}</Badge>
                      <Show when={item.baseModel}>{(base) => <Badge>{base()}</Badge>}</Show>
                      <Badge>{language.t(imageFitLabelKey(fit()))}</Badge>
                      <Badge>↓ {formatDownloadCount(item.downloads)}</Badge>
                      <Show when={item.likes > 0}>
                        <Badge>♥ {formatDownloadCount(item.likes)}</Badge>
                      </Show>
                      <Show when={item.sizeBytes}>
                        {(bytes) => <Badge>{formatImageFileSize(bytes())}</Badge>}
                      </Show>
                    </div>

                    <div class="local-ai-model-actions mt-auto pt-1">
                      <Show when={item.ollamaTag}>
                        {(tag) => (
                          <Button
                            size="small"
                            variant="contrast"
                            icon="download"
                            disabled={props.ollamaBusy || !isDesktop()}
                            onClick={() => void props.onPullOllamaImage(tag()).then(() => refreshRuntimes())}
                          >
                            Ollama
                          </Button>
                        )}
                      </Show>
                      <Show when={installedWeight()}>
                        {(weight) => (
                          <Button
                            size="small"
                            variant="contrast"
                            onClick={() => {
                              if (weight().kind === "lora") {
                                toggleLoraEntry(weight().name)
                                return
                              }
                              handleSelectModel(weight().name, weight().arch)
                            }}
                          >
                            {language.t(
                              weight().kind === "lora"
                                ? "settings.localAi.image.action.toggleLora"
                                : "settings.localAi.image.action.useDownloaded",
                            )}
                          </Button>
                        )}
                      </Show>
                      <Show when={item.downloadUrl && item.fileName}>
                        <Button
                          size="small"
                          variant="neutral"
                          icon="download"
                          disabled={!isDesktop()}
                          onClick={() => void handleDownloadModel(item)}
                        >
                          {language.t("settings.localAi.image.action.download")}
                        </Button>
                      </Show>
                    </div>
                  </div>
                )
              }}
            </For>
          </div>

          <Show when={hasFetchedLive() && liveItems().length >= hubLimit() && hubLimit() < 120}>
            <div class="flex justify-center pt-2">
              <Button size="small" variant="neutral" disabled={loadingHub() || !isDesktop()} onClick={handleLoadMore}>
                {language.t("settings.localAi.image.hub.loadMore")}
              </Button>
            </div>
          </Show>

          <Show when={!loadingHub() && visibleHubModels().length === 0}>
            <div class="local-ai-card">
              <p class="local-ai-card-desc">{language.t("settings.localAi.image.hub.empty")}</p>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  )
}
