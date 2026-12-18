import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import {
  type ImageModelKind,
  type ImageModelSource,
  type LocalHardwareProfile,
  type LocalImageDownloadSnapshot,
  type LocalImageGenerateResult,
  type LocalImageModel,
  type LocalImageRuntimeProbe,
  usePlatform,
} from "@/runtime/platform/platform"
import { showToast } from "@/shell/notifications/toast"
import { formatDownloadCount } from "./local-ai"
import {
  DEFAULT_COMFYUI_ORIGIN,
  DEFAULT_FORGE_ORIGIN,
  estimateImageVramFit,
  FALLBACK_IMAGE_MODELS,
  filterImageModels,
  formatImageFileSize,
  formatLoraPromptTag,
  hasBlockedImageTerm,
  IMAGE_SIZE_PRESETS,
  type ImageVramFit,
  type LocalImageEngineChoice,
  OLLAMA_IMAGE_PRESETS,
  readStoredImageSettings,
  saveStoredImageSettings,
} from "./local-ai-image"

export type LocalAiImageSectionProps = {
  hardware: LocalHardwareProfile | undefined
  ollamaUrl: string
  ollamaBusy: boolean
  onPullOllamaImage: (tag: string) => Promise<void>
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

function engineBadgeText(engine: "forge" | "comfyui" | "ollama" | "none" | undefined) {
  switch (engine) {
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
  if (value === "forge" || value === "comfyui" || value === "ollama") return value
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
  const [civitaiToken, setCivitaiToken] = createSignal("")

  const [runtimeProbe, setRuntimeProbe] = createSignal<LocalImageRuntimeProbe | undefined>(undefined)
  const [probing, setProbing] = createSignal(false)

  const [prompt, setPrompt] = createSignal("")
  const [negativePrompt, setNegativePrompt] = createSignal("")
  const [engine, setEngine] = createSignal<LocalImageEngineChoice>(stored.engine)
  const [selectedModel, setSelectedModel] = createSignal(stored.model)
  const [sizePresetId, setSizePresetId] = createSignal(stored.sizePresetId)
  const [steps, setSteps] = createSignal(stored.steps)
  const [cfgScale, setCfgScale] = createSignal(stored.cfgScale)
  const [generating, setGenerating] = createSignal(false)
  const [genResult, setGenResult] = createSignal<LocalImageGenerateResult | undefined>(undefined)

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
    })
  })

  const [source, setSource] = createSignal<"all" | ImageModelSource>("all")
  const [kind, setKind] = createSignal<"all" | ImageModelKind>("all")
  const [allowAdult, setAllowAdult] = createSignal(false)
  const [revealedIds, setRevealedIds] = createSignal<Set<string>>(new Set())
  const [searchQuery, setSearchQuery] = createSignal("")
  const [loadingHub, setLoadingHub] = createSignal(false)
  const [hubError, setHubError] = createSignal<string | undefined>(undefined)
  const [liveItems, setLiveItems] = createSignal<LocalImageModel[]>([])
  const [hasFetchedLive, setHasFetchedLive] = createSignal(false)

  const [downloadTask, setDownloadTask] = createSignal<LocalImageDownloadSnapshot>({
    taskId: "idle",
    phase: "idle",
    updatedAt: 0,
  })

  let pollTimer: number | undefined

  const stopDownloadPolling = () => {
    if (pollTimer === undefined) return
    window.clearInterval(pollTimer)
    pollTimer = undefined
  }

  onCleanup(() => {
    stopDownloadPolling()
  })

  const isDesktop = () => Boolean(platform.fetchImageGenModels && platform.probeImageGenRuntimes)

  const refreshRuntimes = async () => {
    if (!platform.probeImageGenRuntimes) return
    setProbing(true)
    try {
      const next = await platform.probeImageGenRuntimes({
        forgeUrl: forgeUrl(),
        comfyUrl: comfyUrl(),
        ollamaUrl: props.ollamaUrl,
        modelsDir: modelsDir() || undefined,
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
        search: cleanSearch || undefined,
        allowAdult: nextAdult,
        civitaiToken: civitaiToken().trim() || undefined,
        limit: 24,
      })

      if (res.error) {
        setHubError(res.error)
      }

      setLiveItems(res.items)
      setHasFetchedLive(true)
    } finally {
      setLoadingHub(false)
    }
  }

  onMount(() => {
    void refreshRuntimes()
    void loadHubModels()
  })

  const activePreset = createMemo(
    () => IMAGE_SIZE_PRESETS.find((item) => item.id === sizePresetId()) ?? IMAGE_SIZE_PRESETS[0],
  )

  const runtimeModelOptions = createMemo(() => {
    const rt = runtimeProbe()
    if (!rt) return []

    const chosen = engine()

    if (chosen === "forge") return rt.forgeModels
    if (chosen === "comfyui") return rt.comfyModels
    if (chosen === "ollama") return rt.ollamaImageModels

    if (rt.activeEngine === "forge") return rt.forgeModels
    if (rt.activeEngine === "comfyui") return rt.comfyModels
    if (rt.activeEngine === "ollama") return rt.ollamaImageModels

    return [...rt.forgeModels, ...rt.comfyModels, ...rt.ollamaImageModels]
  })

  createEffect(() => {
    const options = runtimeModelOptions()
    if (options.length === 0) return
    const current = selectedModel().trim()
    if (!current || !options.includes(current)) {
      setSelectedModel(options[0])
    }
  })

  const visibleHubModels = createMemo(() => {
    const base = hasFetchedLive() ? liveItems() : FALLBACK_IMAGE_MODELS
    return filterImageModels(base, {
      source: source(),
      kind: kind(),
      allowAdult: allowAdult(),
      search: hasFetchedLive() ? "" : searchQuery(),
    })
  })

  const isDownloadBusy = createMemo(() => downloadTask().phase === "downloading")

  const downloadProgressText = createMemo(() => {
    const snap = downloadTask()
    const downloaded = formatImageFileSize(snap.downloadedBytes)
    const total = formatImageFileSize(snap.totalBytes)
    if (downloaded && total) return `${downloaded} / ${total}`
    return downloaded
  })

  const handleToggleAdult = (next: boolean) => {
    setAllowAdult(next)

    if (next) {
      setSource("civitai_red")
      void loadHubModels("civitai_red", kind(), true, searchQuery())
      return
    }

    setRevealedIds(new Set<string>())
    setSource("all")
    void loadHubModels("all", kind(), false, searchQuery())
  }

  const handleSelectSource = (next: "all" | ImageModelSource) => {
    setSource(next)

    if (next === "civitai_red") {
      if (!allowAdult()) return
      void loadHubModels(next, kind(), true, searchQuery())
      return
    }

    if ((next === "huggingface" || next === "civitai") && allowAdult()) {
      setAllowAdult(false)
      setRevealedIds(new Set<string>())
      void loadHubModels(next, kind(), false, searchQuery())
      return
    }

    void loadHubModels(next, kind(), allowAdult(), searchQuery())
  }

  const handleSelectKind = (next: "all" | ImageModelKind) => {
    setKind(next)

    if (source() === "civitai_red" && !allowAdult()) return

    void loadHubModels(source(), next, allowAdult(), searchQuery())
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
    if (platform.platform !== "desktop") return

    const picked = await platform.openDirectoryPickerDialog({
      title: language.t("settings.localAi.image.modelsDir.pickTitle"),
    })
    const folder = Array.isArray(picked) ? picked[0] : picked

    if (!folder) return

    setModelsDir(folder)
    await refreshRuntimes()
  }

  const handleDownloadModel = async (model: LocalImageModel) => {
    if (!platform.downloadImageGenModel || isDownloadBusy()) return
    if (!model.downloadUrl || !model.fileName) return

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
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: result.error,
        })
        return
      }

      if (result.phase === "completed") {
        await refreshRuntimes()
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("settings.localAi.toast.modelReady", { model: model.name }),
        })
      }
    } finally {
      stopDownloadPolling()
    }
  }

  const handleCancelDownload = async () => {
    if (!platform.cancelImageGenDownload) return
    await platform.cancelImageGenDownload()
    stopDownloadPolling()
    setDownloadTask((prev) => ({ ...prev, phase: "cancelled", updatedAt: Date.now() }))
  }

  const handleGenerate = async () => {
    const cleanPrompt = prompt().trim()

    if (!cleanPrompt) {
      setGenResult({ ok: false, error: language.t("settings.localAi.image.error.emptyPrompt") })
      return
    }

    if (hasBlockedImageTerm(cleanPrompt, negativePrompt())) {
      setGenResult({ ok: false, error: language.t("settings.localAi.image.error.safetyBlocked") })
      return
    }

    if (!platform.generateLocalImage) {
      setGenResult({ ok: false, error: language.t("settings.localAi.image.desktopNotice") })
      return
    }

    setGenerating(true)
    setGenResult(undefined)

    try {
      const preset = activePreset()
      const res = await platform.generateLocalImage({
        prompt: cleanPrompt,
        negativePrompt: negativePrompt().trim() || undefined,
        engine: engine(),
        model: selectedModel().trim() || undefined,
        width: preset.width,
        height: preset.height,
        steps: steps(),
        cfgScale: cfgScale(),
        forgeUrl: forgeUrl(),
        comfyUrl: comfyUrl(),
        ollamaUrl: props.ollamaUrl,
      })
      setGenResult(res)

      if (!res.ok) {
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: res.error,
        })
      }
    } finally {
      setGenerating(false)
    }
  }

  const savePreviewPng = () => {
    const dataUrl = genResult()?.dataUrl
    if (!dataUrl) return

    const link = document.createElement("a")
    link.href = dataUrl
    link.download = `larpcode-image-${Date.now()}.png`
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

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

        <div class="local-ai-image-studio-grid">
          <div class="local-ai-image-form">
            <label class="local-ai-image-label">
              <span>{language.t("settings.localAi.image.prompt.label")}</span>
              <textarea
                class="local-ai-image-textarea"
                rows={3}
                value={prompt()}
                onInput={(event) => setPrompt(event.currentTarget.value)}
                placeholder={language.t("settings.localAi.image.prompt.placeholder")}
              />
            </label>

            <label class="local-ai-image-label">
              <span>{language.t("settings.localAi.image.negativePrompt.label")}</span>
              <TextInput
                appearance="small"
                surface="base"
                value={negativePrompt()}
                onInput={(event) => setNegativePrompt(event.currentTarget.value)}
                placeholder={language.t("settings.localAi.image.negativePrompt.placeholder")}
              />
            </label>

            <div class="local-ai-image-field-row">
              <label class="local-ai-image-label">
                <span>{language.t("settings.localAi.image.engine.label")}</span>
                <select
                  class="local-ai-image-select"
                  value={engine()}
                  onChange={(event) => setEngine(parseImageEngine(event.currentTarget.value))}
                >
                  <option value="auto">{language.t("settings.localAi.image.engine.auto")}</option>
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
                    onChange={(event) => setSelectedModel(event.currentTarget.value)}
                  >
                    <For each={runtimeModelOptions()}>{(name) => <option value={name}>{name}</option>}</For>
                  </select>
                </Show>
              </label>
            </div>

            <div class="local-ai-image-field-row local-ai-image-field-row--triple">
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

            <div class="local-ai-image-actions">
              <Button
                size="normal"
                variant="contrast"
                icon="photo"
                data-action="settings-local-ai-image-generate"
                disabled={generating() || !isDesktop()}
                onClick={() => void handleGenerate()}
              >
                {language.t(
                  generating()
                    ? "settings.localAi.image.action.generating"
                    : "settings.localAi.image.action.generate",
                )}
              </Button>
            </div>

            <Show when={!genResult()?.ok ? genResult()?.error : undefined}>
              {(err) => <div class="text-12-regular text-[var(--v2-state-fg-error)]">{err()}</div>}
            </Show>
          </div>

          <div class="local-ai-image-preview-box">
            <Show
              when={genResult()?.dataUrl}
              fallback={
                <div class="local-ai-image-preview-empty">
                  <Icon name="photo" size="medium" />
                  <span class="text-12-regular text-v2-text-text-muted">
                    {language.t("settings.localAi.image.preview.empty")}
                  </span>
                </div>
              }
            >
              {(url) => (
                <>
                  <img
                    class="local-ai-image-preview-img"
                    src={url()}
                    alt={language.t("settings.localAi.image.preview.alt")}
                  />
                  <div class="local-ai-image-preview-footer">
                    <div class="local-ai-badges">
                      <Show when={genResult()?.engine}>{(e) => <Badge>{e()}</Badge>}</Show>
                      <Show when={typeof genResult()?.seed === "number"}>
                        <Badge>seed: {String(genResult()?.seed ?? "")}</Badge>
                      </Show>
                    </div>
                    <div class="local-ai-model-actions">
                      <Show when={genResult()?.savedPath}>
                        {(savedPath) => (
                          <Show when={platform.revealPath}>
                            <Button
                              size="small"
                              variant="neutral"
                              icon="folder"
                              onClick={() => void platform.revealPath?.(savedPath())}
                            >
                              {language.t("settings.localAi.image.action.revealFile")}
                            </Button>
                          </Show>
                        )}
                      </Show>
                      <Button size="small" variant="neutral" icon="download" onClick={savePreviewPng}>
                        PNG
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </Show>
          </div>
        </div>
      </div>

      <div class="settings-section">
        <h3 class="settings-section-title">{language.t("settings.localAi.image.engines.title")}</h3>
        <div class="local-ai-image-engines-grid">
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
              <Show when={platform.platform === "desktop"}>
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
            </div>
            <div class="local-ai-url-row">
              <TextInput
                class="local-ai-image-token-input"
                type="password"
                appearance="small"
                surface="base"
                value={civitaiToken()}
                onInput={(e) => setCivitaiToken(e.currentTarget.value)}
                placeholder={language.t("settings.localAi.image.civitaiToken.placeholder")}
              />
            </div>
          </div>

          <Show when={(runtimeProbe()?.downloadedFiles.length ?? 0) > 0}>
            <div class="local-ai-installed-list">
              <For each={runtimeProbe()?.downloadedFiles ?? []}>
                {(file) => (
                  <div class="local-ai-installed-item">
                    <div class="flex min-w-0 items-center gap-2">
                      <Badge>{language.t(kindLabelKey(file.kind))}</Badge>
                      <span class="text-12-medium text-v2-text-text-strong truncate">{file.name}</span>
                    </div>
                    <div class="local-ai-model-actions">
                      <Show when={file.kind === "lora"}>
                        <Button
                          size="small"
                          variant="neutral"
                          onClick={() => {
                            const tag = formatLoraPromptTag(file.name)
                            if (!tag) return
                            setPrompt((prev) => (prev.includes(tag) ? prev : prev.trim() ? `${prev.trim()} ${tag}` : tag))
                          }}
                        >
                          {language.t("settings.localAi.image.action.useLora")}
                        </Button>
                      </Show>
                      <span class="text-11-regular text-v2-text-text-muted">{formatImageFileSize(file.sizeBytes)}</span>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </div>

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
            <span class="text-11-regular text-[var(--v2-state-fg-error)]">{downloadTask().error}</span>
          </Show>
        </div>
      </Show>

      <div class="settings-section" data-settings-target="settings-local-ai-image-hub">
        <div class="local-ai-section-head">
          <div>
            <h3 class="settings-section-title">{language.t("settings.localAi.image.hub.title")}</h3>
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
        </div>

        <form
          class="local-ai-url-row"
          onSubmit={(event) => {
            event.preventDefault()
            void loadHubModels()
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

                return (
                  <div class="local-ai-card local-ai-image-hub-card">
                    <div class="local-ai-image-thumb-wrap">
                      <Show
                        when={item.previewUrl}
                        fallback={
                          <div class="local-ai-image-thumb-empty">
                            <Icon name="photo" size="medium" />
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
                      <Show when={item.downloadUrl && item.fileName}>
                        <Button
                          size="small"
                          variant="neutral"
                          icon="download"
                          disabled={isDownloadBusy() || !isDesktop()}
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
