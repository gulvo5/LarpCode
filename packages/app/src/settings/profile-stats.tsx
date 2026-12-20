import type { SessionStatsInfo } from "@opencode/client/promise"
import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js"
import { useProviders } from "@/providers/catalog/providers"
import { useLanguage } from "@/runtime/i18n/language"
import {
  usePlatform,
  type LocalImageRuntimeProbe,
  type LocalRuntimesProbe,
  type LocalVoiceStatus,
} from "@/runtime/platform/platform"
import { useServerSDK } from "@/runtime/server/client"
import { buildAsciiHeatmap, sortModelUsage, sumTokens } from "@/settings/analytics/model"
import { readStoredImageSettings, readStoredOllamaUrl } from "@/settings/local-ai-image"
import { useSettings } from "@/settings/model"
import { canvasToPngBlob, renderDeveloperCardCanvas } from "@/settings/profile-dev-card"
import { useSettingsSurface } from "@/settings/surface"
import { showToast } from "@/shell/notifications/toast"

/** Compact developer activity stats, services hub, mini heatmap, and PNG Dev Card inside Profile. */
export function ProfileStatsSection(props: { active: boolean; offline?: boolean }) {
  const language = useLanguage()
  const settings = useSettings()
  const platform = usePlatform()
  const surface = useSettingsSurface()
  const sdk = props.offline ? undefined : useServerSDK()
  const providers = props.offline ? undefined : useProviders(() => undefined)

  const [loading, setLoading] = createSignal(false)
  const [stats, setStats] = createSignal<SessionStatsInfo | undefined>(undefined)
  const [localRuntime, setLocalRuntime] = createSignal<LocalRuntimesProbe | undefined>(undefined)
  const [localImageRuntime, setLocalImageRuntime] = createSignal<LocalImageRuntimeProbe | undefined>(undefined)
  const [voiceStatus, setVoiceStatus] = createSignal<LocalVoiceStatus | undefined>(undefined)
  const [devCardUrl, setDevCardUrl] = createSignal<string | undefined>(undefined)
  const [renderingCard, setRenderingCard] = createSignal(false)

  let cachedCanvas: HTMLCanvasElement | undefined

  const compact = createMemo(() => new Intl.NumberFormat(language.intl(), { notation: "compact" }))

  const refresh = async () => {
    if (sdk && !loading()) {
      setLoading(true)
      const result = await sdk.api.experimental.session
        .stats({ tools: "none" })
        .catch(() => undefined)
      setLoading(false)
      if (result) setStats(result)
    }

    const storedImage = readStoredImageSettings()
    const ollamaUrl = readStoredOllamaUrl()
    await Promise.all([
      platform
        .probeLocalRuntimes?.({ ollamaUrl })
        .then((res) => setLocalRuntime(res))
        .catch(() => undefined),
      platform
        .probeImageGenRuntimes?.({
          forgeUrl: storedImage.forgeUrl,
          comfyUrl: storedImage.comfyUrl,
          ollamaUrl,
          modelsDir: storedImage.modelsDir || undefined,
        })
        .then((res) => setLocalImageRuntime(res))
        .catch(() => undefined),
      platform
        .getLocalVoiceStatus?.()
        .then((res) => setVoiceStatus(res))
        .catch(() => undefined),
    ])
  }

  createEffect(
    on(
      () => props.active,
      (active) => {
        if (active) void refresh()
      },
    ),
  )

  const topModel = createMemo(() => sortModelUsage(stats()?.models ?? [])[0])
  const totalTokens = createMemo(() => sumTokens(stats()?.tokens))
  const heatmap = createMemo(() => buildAsciiHeatmap(stats()?.activity ?? [], 12))
  const memoryCount = createMemo(() => settings.memory.items().length)

  const displayName = createMemo(
    () =>
      settings.profile.nickname() ??
      settings.profile.githubAccount()?.name ??
      settings.profile.githubAccount()?.login ??
      language.t("settings.profile.guestName"),
  )

  const statusDisplayLabel = createMemo(() => {
    const preset = settings.profile.status()
    const custom = settings.profile.statusText()
    if (preset === "none" && !custom) return undefined
    if (preset === "none") return custom
    const label = language.t(`settings.profile.status.preset.${preset}` as const)
    return custom ? `${label} · ${custom}` : label
  })

  const connectedProviders = createMemo(() => (providers ? providers.connected() : []))
  const googleConnected = createMemo(() =>
    connectedProviders().some((item) => item.id.toLowerCase().includes("google") || item.id.toLowerCase().includes("antigravity")),
  )

  const serviceTiles = createMemo(() => {
    const ghConnected = settings.profile.githubConnected()
    const ghLogin = settings.profile.githubAccount()?.login
    const provList = connectedProviders()
    const runtime = localRuntime()
    const imgRuntime = localImageRuntime()
    const hasLocalLlm = runtime?.ollama.status === "running" || runtime?.lmstudio.status === "running"
    const hasLocalImage = Boolean(imgRuntime && imgRuntime.activeEngine !== "none")
    const voice = voiceStatus()
    const whisperReady = Boolean(voice?.runtimeReady && voice?.modelReady)
    const webhook = settings.webhooks.current()
    const webhookReady = Boolean(
      webhook.enabled && (webhook.discordUrl?.trim() || (webhook.telegramBotToken?.trim() && webhook.telegramChatId?.trim())),
    )

    return [
      {
        id: "github",
        icon: "github" as const,
        label: "GitHub MCP",
        active: ghConnected,
        detail: ghConnected && ghLogin ? `@${ghLogin}` : language.t("settings.profile.hub.off"),
        targetTab: undefined as "providers" | "local-ai" | "notifications" | "general" | undefined,
      },
      {
        id: "providers",
        icon: "globe" as const,
        label: language.t("settings.profile.hub.providers"),
        active: !props.offline && (provList.length > 0 || googleConnected()),
        detail: props.offline
          ? language.t("settings.profile.stats.offlineSub")
          : provList.length > 0
            ? googleConnected()
              ? `Google + ${provList.length}`
              : `${provList.length} ${language.t("settings.profile.hub.connectedCount")}`
            : language.t("settings.profile.hub.off"),
        targetTab: "providers" as const,
      },
      {
        id: "local-ai",
        icon: "server" as const,
        label: language.t("settings.profile.hub.localAi"),
        active: hasLocalLlm || hasLocalImage,
        detail: hasLocalImage && imgRuntime
          ? `${imgRuntime.activeEngine}`
          : hasLocalLlm
            ? runtime?.ollama.status === "running"
              ? "Ollama"
              : "LM Studio"
            : language.t("settings.profile.hub.off"),
        targetTab: "local-ai" as const,
      },
      {
        id: "whisper",
        icon: "microphone" as const,
        label: "Whisper",
        active: whisperReady,
        detail: whisperReady
          ? voice?.activeModel ?? language.t("settings.profile.hub.ready")
          : language.t("settings.profile.hub.onDemand"),
        targetTab: "general" as const,
      },
      {
        id: "webhooks",
        icon: "share" as const,
        label: language.t("settings.profile.hub.webhooks"),
        active: webhookReady,
        detail: webhookReady ? language.t("settings.profile.hub.on") : language.t("settings.profile.hub.off"),
        targetTab: "notifications" as const,
      },
    ]
  })

  createEffect(() => {
    if (!props.active) return

    const levels = heatmap().flatMap((week) => week.map((cell) => cell.level))
    const cardInput = {
      displayName: displayName(),
      githubLogin: settings.profile.githubAccount()?.login,
      avatarUrl: settings.profile.effectiveAvatar(),
      statusLabel: statusDisplayLabel(),
      bio: settings.profile.bio(),
      banner: settings.profile.banner(),
      stack: settings.profile.stack(),
      sessions: stats()?.sessions ?? 0,
      tokensFormatted: stats() ? compact().format(totalTokens()) : "0",
      topModel: topModel()?.model.id,
      streakDays: stats()?.streak ?? 0,
      memoriesCount: memoryCount(),
      heatmapLevels: levels,
    }

    let cancelled = false
    setRenderingCard(true)
    void renderDeveloperCardCanvas(cardInput)
      .then((canvas) => {
        if (cancelled) return
        cachedCanvas = canvas
        setDevCardUrl(canvas.toDataURL("image/png"))
      })
      .finally(() => {
        if (!cancelled) setRenderingCard(false)
      })

    return () => {
      cancelled = true
    }
  })

  const copyDevCardPng = async () => {
    if (!cachedCanvas) return
    const blob = await canvasToPngBlob(cachedCanvas)
    if (!blob) return

    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const ok = await navigator.clipboard
        .write([new ClipboardItem({ "image/png": blob })])
        .then(() => true)
        .catch(() => false)
      if (ok) {
        showToast({ variant: "success", title: language.t("settings.profile.devCard.toast.copied") })
        return
      }
    }

    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = "larpcode-dev-card.png"
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    showToast({ variant: "success", title: language.t("settings.profile.devCard.toast.downloaded") })
  }

  const downloadDevCardPng = () => {
    const dataUrl = devCardUrl()
    if (!dataUrl) return
    const link = document.createElement("a")
    link.href = dataUrl
    link.download = "larpcode-dev-card.png"
    link.click()
    showToast({ variant: "success", title: language.t("settings.profile.devCard.toast.downloaded") })
  }

  return (
    <div class="profile-stats-stack">
      <div class="settings-section" data-action="settings-profile-services-hub">
        <div class="profile-section-header-row">
          <h3 class="settings-section-title">{language.t("settings.profile.hub.title")}</h3>
          <Button size="small" variant="ghost" icon="refresh" onClick={() => void refresh()}>
            {language.t("settings.profile.album.refresh")}
          </Button>
        </div>

        <div class="profile-hub-grid">
          <For each={serviceTiles()}>
            {(tile) => (
              <button
                type="button"
                class="profile-hub-tile"
                data-connected={tile.active ? "true" : "false"}
                onClick={() => {
                  if (tile.targetTab) surface.select(tile.targetTab)
                }}
              >
                <div class="profile-hub-tile-top">
                  <Icon name={tile.icon} size="small" />
                  <span class="profile-hub-dot" data-connected={tile.active ? "true" : "false"} />
                </div>
                <span class="profile-hub-label">{tile.label}</span>
                <span class="profile-hub-detail">{tile.detail}</span>
              </button>
            )}
          </For>
        </div>
      </div>

      <div class="settings-section" data-action="settings-profile-stats">
        <div class="profile-section-header-row">
          <h3 class="settings-section-title">{language.t("settings.profile.stats.title")}</h3>
          <Show when={stats()}>
            {(data) => (
              <span class="text-11-regular text-v2-text-text-muted">
                {language.t("settings.analytics.streakLabel", { count: data().streak })} · {data().activeDays}{" "}
                {language.t("settings.analytics.daysLabel")}
              </span>
            )}
          </Show>
        </div>

        <div class="profile-stats-grid">
          <div class="profile-stat-card">
            <span class="profile-stat-label">{language.t("settings.analytics.kpi.sessions")}</span>
            <span class="profile-stat-value">{stats() ? stats()!.sessions : "—"}</span>
            <span class="profile-stat-sub">
              {stats() ? `${stats()!.prompts} ${language.t("settings.analytics.promptsLabel")}` : language.t("settings.profile.stats.offlineSub")}
            </span>
          </div>

          <div class="profile-stat-card">
            <span class="profile-stat-label">{language.t("settings.profile.stats.tokens")}</span>
            <span class="profile-stat-value">{stats() ? compact().format(totalTokens()) : "—"}</span>
            <span class="profile-stat-sub">
              {stats() ? `${stats()!.steps} ${language.t("settings.analytics.stepsLabel")}` : language.t("settings.profile.stats.offlineSub")}
            </span>
          </div>

          <div class="profile-stat-card">
            <span class="profile-stat-label">{language.t("settings.profile.stats.topModel")}</span>
            <span
              class="profile-stat-value profile-stat-value--truncate"
              title={topModel() ? `${topModel()!.model.providerID}/${topModel()!.model.id}` : undefined}
            >
              {topModel()?.model.id ?? "—"}
            </span>
            <span class="profile-stat-sub">
              {topModel()
                ? `${compact().format(sumTokens(topModel()!.tokens))} · ${topModel()!.steps} ${language.t("settings.analytics.stepsLabel")}`
                : language.t("settings.profile.stats.noModelsYet")}
            </span>
          </div>

          <div class="profile-stat-card">
            <span class="profile-stat-label">{language.t("settings.profile.stats.memories")}</span>
            <span class="profile-stat-value">{memoryCount()}</span>
            <span class="profile-stat-sub">{language.t("settings.profile.stats.memoriesSub")}</span>
          </div>
        </div>

        <Show when={stats()}>
          <div class="profile-heatmap-card">
            <div class="profile-heatmap-grid">
              <For each={heatmap()}>
                {(week) => (
                  <div class="profile-heatmap-col">
                    <For each={week}>
                      {(cell) => (
                        <span
                          class="profile-heatmap-cell"
                          data-level={cell.level}
                          title={`${cell.date}: ${cell.steps} ${language.t("settings.analytics.stepsLabel")}`}
                        />
                      )}
                    </For>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>

      <div class="settings-section" data-action="settings-profile-devcard">
        <div class="profile-section-header-row">
          <div class="profile-ai-knows-title">
            <h3 class="settings-section-title">{language.t("settings.profile.devCard.title")}</h3>
            <Badge>PNG</Badge>
          </div>
          <div class="profile-hero-actions">
            <Button
              size="small"
              variant="outline"
              icon="copy"
              disabled={!devCardUrl() || renderingCard()}
              onClick={() => void copyDevCardPng()}
            >
              {language.t("settings.profile.devCard.copyPng")}
            </Button>
            <Button
              size="small"
              variant="neutral"
              icon="download"
              disabled={!devCardUrl() || renderingCard()}
              onClick={downloadDevCardPng}
            >
              {language.t("settings.profile.devCard.downloadPng")}
            </Button>
          </div>
        </div>

        <Show when={devCardUrl()}>
          {(preview) => (
            <div class="profile-devcard-frame">
              <img
                src={preview()}
                alt={language.t("settings.profile.devCard.title")}
                class="profile-devcard-preview"
              />
            </div>
          )}
        </Show>
      </div>
    </div>
  )
}

