import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import type { BotLocalTtsStatus, BotLocalVoiceModel } from "@opencode/client/promise"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { setCachedBots } from "@/bots/store"
import { speakBotText } from "@/bots/voice-player"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { clearNotchLiveTask, setNotchLiveTask } from "@/shell/notifications/notch-store"
import { showToast } from "@/shell/notifications/toast"
import { formatBytesGiB } from "./local-ai"

type VoiceFilterTab = "all" | "best" | "ru" | "en" | "installed"

const ACTIVE_PHASES = new Set([
  "downloading_runtime",
  "extracting_runtime",
  "downloading_model",
  "configuring_bots",
])

const VOICE_NOTCH_ID = "local-ai:voice-tts"

function formatVoiceSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return formatBytesGiB(bytes)

  return `${Math.round(bytes / (1024 * 1024))} МБ`
}

export function LocalAiVoiceSection() {
  const language = useLanguage()
  const serverSDK = useServerSDK()

  const [status, setStatus] = createSignal<BotLocalTtsStatus | undefined>(undefined)
  const [extendedLoaded, setExtendedLoaded] = createSignal(false)
  const [loadingCatalog, setLoadingCatalog] = createSignal(false)
  const [filter, setFilter] = createSignal<VoiceFilterTab>("all")
  const [search, setSearch] = createSignal("")
  const [busyModelID, setBusyModelID] = createSignal<string | undefined>(undefined)

  const refreshStatus = async (extended = extendedLoaded()) => {
    const next = await serverSDK.api.experimental.bot
      .localTtsStatus(extended ? { extended: "true" } : undefined)
      .catch(() => undefined)

    if (next) setStatus(next)

    return next
  }

  const refreshBotsCache = async () => {
    const list = await serverSDK.api.experimental.bot.list().catch(() => undefined)

    if (list) setCachedBots(list)
  }

  onMount(() => {
    void refreshStatus(false)
  })

  const task = () => status()?.task
  const isBusy = () => Boolean(task() && ACTIVE_PHASES.has(task()!.phase))

  createEffect(() => {
    const current = task()

    if (!current || !ACTIVE_PHASES.has(current.phase)) {
      clearNotchLiveTask(VOICE_NOTCH_ID)

      return
    }

    const pct = typeof current.percent === "number" ? ` ${current.percent}%` : ""
    setNotchLiveTask({
      id: VOICE_NOTCH_ID,
      label: `${current.detail ?? current.phase}${pct}`,
      variant: "loading",
    })
  })

  createEffect(() => {
    if (!isBusy()) return

    let disposed = false
    let timer: number | undefined

    const poll = async () => {
      const latest = await refreshStatus(false)
      if (disposed) return

      if (latest && !ACTIVE_PHASES.has(latest.task.phase)) {
        setBusyModelID(undefined)
        void refreshBotsCache()
        if (extendedLoaded()) void refreshStatus(true)

        return
      }

      timer = window.setTimeout(() => void poll(), 750)
    }

    timer = window.setTimeout(() => void poll(), 750)

    onCleanup(() => {
      disposed = true
      if (timer !== undefined) window.clearTimeout(timer)
    })
  })

  onCleanup(() => clearNotchLiveTask(VOICE_NOTCH_ID))

  const phaseLabel = () => {
    const current = task()?.phase

    if (current === "downloading_runtime") return language.t("settings.localAi.voice.phase.downloading_runtime")

    if (current === "extracting_runtime") return language.t("settings.localAi.voice.phase.extracting_runtime")

    if (current === "downloading_model") return language.t("settings.localAi.voice.phase.downloading_model")

    if (current === "configuring_bots") return language.t("settings.localAi.voice.phase.configuring_bots")

    return ""
  }

  const installedCount = createMemo(() => (status()?.models ?? []).filter((m) => m.installed).length)

  const filteredModels = createMemo(() => {
    const items = status()?.models ?? []
    const q = search().trim().toLowerCase()
    const currentFilter = filter()

    return items.filter((item) => {
      if (currentFilter === "best" && !item.recommended) return false

      if (currentFilter === "ru" && item.language !== "ru") return false

      if (currentFilter === "en" && item.language !== "en") return false

      if (currentFilter === "installed" && !item.installed) return false

      if (!q) return true

      return `${item.id} ${item.name} ${item.languageLabel} ${item.description}`.toLowerCase().includes(q)
    })
  })

  const installBest = async () => {
    setBusyModelID("__best__")

    const res = await serverSDK.api.experimental.bot
      .localTtsInstall({ mode: "best", autoConfigureBots: true })
      .catch((error: unknown) => {
        showToast({
          variant: "error",
          title: language.t("common.error"),
          description: error instanceof Error ? error.message : String(error),
        })

        return undefined
      })

    if (res) {
      setStatus(res)

      if (!ACTIVE_PHASES.has(res.task.phase)) setBusyModelID(undefined)
    }

    if (!res) setBusyModelID(undefined)
  }

  const installModel = async (model: BotLocalVoiceModel) => {
    setBusyModelID(model.id)

    const res = await serverSDK.api.experimental.bot
      .localTtsInstall({ mode: "model", modelID: model.id, autoConfigureBots: true })
      .catch((error: unknown) => {
        showToast({
          variant: "error",
          title: language.t("common.error"),
          description: error instanceof Error ? error.message : String(error),
        })

        return undefined
      })

    if (res) {
      setStatus(res)

      if (!ACTIVE_PHASES.has(res.task.phase)) setBusyModelID(undefined)
    }

    if (!res) setBusyModelID(undefined)
  }

  const assignToBots = async (defaultVoice?: string) => {
    const res = await serverSDK.api.experimental.bot
      .localTtsConfig({
        applyToBots: true,
        ...(defaultVoice ? { defaultVoice } : {}),
      })
      .catch((error: unknown) => {
        showToast({
          variant: "error",
          title: language.t("common.error"),
          description: error instanceof Error ? error.message : String(error),
        })

        return undefined
      })

    if (!res) return
    setStatus(res.status)
    await refreshBotsCache()
    showToast({
      variant: "success",
      title: language.t("settings.localAi.voice.toast.configuredBots", { count: res.configuredBots }),
    })
  }

  const toggleAutoDownload = async (enabled: boolean) => {
    const res = await serverSDK.api.experimental.bot
      .localTtsConfig({ autoDownload: enabled })
      .catch(() => undefined)

    if (res) setStatus(res.status)
  }

  const setDefaultVoice = async (model: BotLocalVoiceModel) => {
    const res = await serverSDK.api.experimental.bot
      .localTtsConfig({ defaultVoice: model.id })
      .catch(() => undefined)

    if (!res) return
    setStatus(res.status)
    showToast({
      variant: "success",
      title: language.t("settings.localAi.voice.toast.defaultSet", { name: model.name }),
    })
  }

  const removeModel = async (model: BotLocalVoiceModel) => {
    const res = await serverSDK.api.experimental.bot
      .localTtsRemove({ modelID: model.id })
      .catch(() => undefined)

    if (!res) return
    setStatus(res)
    showToast({
      variant: "default",
      title: language.t("settings.localAi.voice.toast.removed", { name: model.name }),
    })
  }

  const previewModel = (model: BotLocalVoiceModel) => {
    const text =
      model.language === "ru"
        ? `Привет! Это нейросетевой голос ${model.name}. Локальный синтез работает полностью офлайн.`
        : `Hello! This is local neural voice ${model.name}, running offline without cloud keys.`

    void speakBotText({
      sdk: serverSDK,
      messageID: `local-preview-${model.id}`,
      text,
      voiceConfig: { engine: "local", voice: model.id },
      notifyOnError: true,
    }).finally(() => {
      void refreshStatus()
    })
  }

  const loadFullCatalog = async () => {
    setLoadingCatalog(true)
    setExtendedLoaded(true)
    await refreshStatus(true)
    setLoadingCatalog(false)
  }

  const qualityLabel = (q: BotLocalVoiceModel["quality"]) => {
    if (q === "high") return language.t("settings.localAi.voice.badge.quality.high")

    if (q === "low") return language.t("settings.localAi.voice.badge.quality.low")

    return language.t("settings.localAi.voice.badge.quality.medium")
  }

  const genderLabel = (item: BotLocalVoiceModel) => {
    if (item.gender === "female") return language.t("settings.localAi.voice.gender.female")

    if (item.gender === "male") return language.t("settings.localAi.voice.gender.male")

    return language.t("settings.localAi.voice.gender.multi", { count: item.speakers })
  }

  return (
    <div class="flex flex-col gap-4">
      <div class="local-ai-card local-ai-card--featured">
        <div class="local-ai-card-header">
          <div class="local-ai-card-lead">
            <div class="local-ai-card-title-row">
              <span class="local-ai-card-title">{language.t("settings.localAi.voice.title")}</span>
              <Badge variant={status()?.runtimeInstalled ? "accent" : "neutral"}>
                {language.t(
                  status()?.runtimeInstalled
                    ? "settings.localAi.voice.runtimeReady"
                    : "settings.localAi.voice.runtimeMissing",
                )}
              </Badge>
              <Badge variant="neutral">
                {language.t("settings.localAi.voice.installedCount", { count: installedCount() })}
              </Badge>
            </div>
            <p class="local-ai-card-desc">{language.t("settings.localAi.voice.description")}</p>
            <Show when={status()?.modelsDir}>
              {(dir) => <span class="text-[11px] text-v2-text-text-faint">{dir()}</span>}
            </Show>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <Button
              size="small"
              variant="contrast"
              icon="download"
              disabled={isBusy()}
              onClick={() => void installBest()}
            >
              {language.t("settings.localAi.voice.action.installBest")}
            </Button>
            <Button
              size="small"
              variant="neutral"
              disabled={isBusy() || installedCount() === 0}
              onClick={() => void assignToBots()}
            >
              {language.t("settings.localAi.voice.action.assignAll")}
            </Button>
            <Button
              size="small"
              variant="ghost"
              disabled={loadingCatalog()}
              onClick={() => void loadFullCatalog()}
            >
              {loadingCatalog()
                ? language.t("settings.bots.field.voiceLoading")
                : language.t("settings.localAi.voice.action.loadCatalog")}
            </Button>
          </div>
        </div>

        <label class="flex items-center gap-2.5 pt-1 text-12-regular text-v2-text-text-base">
          <Switch checked={status()?.autoDownload ?? true} onChange={(val) => void toggleAutoDownload(val)} />
          <span>{language.t("settings.localAi.voice.autoDownload")}</span>
        </label>
      </div>

      <Show when={isBusy() || task()?.phase === "error"}>
        <div class="local-ai-progress-card">
          <div class="local-ai-progress-row">
            <span class="text-12-medium text-v2-text-text-strong">
              {task()?.phase === "error" ? task()?.error : phaseLabel()}
              <Show when={task()?.detail}>
                {(detail) => <span class="text-v2-text-text-muted"> · {detail()}</span>}
              </Show>
            </span>
            <Show when={typeof task()?.percent === "number"}>
              <span class="text-12-medium text-v2-text-text-strong">{task()?.percent}%</span>
            </Show>
          </div>
          <Show when={isBusy()}>
            <div class="local-ai-progress-bar">
              <div class="local-ai-progress-fill" style={{ width: `${task()?.percent ?? 0}%` }} />
            </div>
          </Show>
        </div>
      </Show>

      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          {(["all", "best", "ru", "en", "installed"] as const).map((key) => (
            <Button
              size="small"
              variant={filter() === key ? "contrast" : "ghost"}
              onClick={() => setFilter(key)}
            >
              {language.t(`settings.localAi.voice.filter.${key}`)}
            </Button>
          ))}
        </div>
        <div class="w-full sm:w-[240px]">
          <TextInput
            appearance="base"
            value={search()}
            placeholder={language.t("settings.localAi.voice.searchPlaceholder")}
            onInput={(event) => setSearch(event.currentTarget.value)}
          />
        </div>
      </div>

      <div class="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        <For each={filteredModels()}>
          {(model) => {
            const isDefault = () => status()?.defaultVoice === model.id

            const downloadingThis = () =>
              isBusy() && (busyModelID() === model.id || (busyModelID() === "__best__" && !model.installed))

            return (
              <div class="local-ai-card" classList={{ "local-ai-card--featured": isDefault() }}>
                <div class="local-ai-card-header">
                  <div class="local-ai-card-lead">
                    <div class="local-ai-card-title-row">
                      <span class="local-ai-card-title">{model.name}</span>
                      <Badge variant="neutral">{model.languageLabel}</Badge>
                      <Badge variant={model.quality === "high" ? "accent" : "neutral"}>
                        {qualityLabel(model.quality)}
                      </Badge>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <Badge variant="neutral">{genderLabel(model)}</Badge>
                      <Badge variant="neutral">{formatVoiceSize(model.sizeBytes)}</Badge>
                      <Show when={model.recommended}>
                        <Badge variant="accent">{language.t("settings.localAi.voice.badge.recommended")}</Badge>
                      </Show>
                      <Show when={model.installed}>
                        <Badge variant="accent">{language.t("settings.localAi.voice.badge.installed")}</Badge>
                      </Show>
                      <Show when={isDefault()}>
                        <Badge variant="accent">{language.t("settings.localAi.voice.badge.default")}</Badge>
                      </Show>
                    </div>
                    <p class="local-ai-card-desc pt-1">{model.description}</p>
                  </div>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-2 border-t border-v2-border-border-muted/60 pt-2">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="small"
                      variant="ghost"
                      icon="waveform"
                      onClick={() => previewModel(model)}
                    >
                      {language.t("settings.localAi.voice.action.preview")}
                    </Button>
                    <Show when={model.installed && !isDefault()}>
                      <Button size="small" variant="ghost" onClick={() => void setDefaultVoice(model)}>
                        {language.t("settings.localAi.voice.action.setDefault")}
                      </Button>
                    </Show>
                  </div>

                  <div class="flex items-center gap-1.5">
                    <Show
                      when={model.installed}
                      fallback={
                        <Button
                          size="small"
                          variant="neutral"
                          icon="download"
                          disabled={isBusy()}
                          onClick={() => void installModel(model)}
                        >
                          {downloadingThis()
                            ? language.t("settings.bots.field.voiceLoading")
                            : language.t("settings.localAi.voice.action.download")}
                        </Button>
                      }
                    >
                      <Button size="small" variant="neutral" onClick={() => void assignToBots(model.id)}>
                        {language.t("settings.localAi.voice.action.assignAll")}
                      </Button>
                      <Button
                        size="small"
                        variant="ghost-muted"
                        onClick={() => void removeModel(model)}
                      >
                        {language.t("settings.localAi.voice.action.remove")}
                      </Button>
                    </Show>
                  </div>
                </div>
              </div>
            )
          }}
        </For>
      </div>
    </div>
  )
}
