import {
  AsciiBackground,
  isActiveAsciiBackgroundPieceId,
  type ActiveAsciiBackgroundPieceId,
} from "@opencode/ui/ascii-background"
import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { LarpCodeLogo } from "@opencode/ui/logo"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch as SolidSwitch, untrack } from "solid-js"
import { Portal } from "solid-js/web"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useSettings, type AppearanceBackgroundKind } from "@/settings/model"
import {
  GITHUB_PAT_CREATE_URL,
  isLikelyGitHubToken,
  PROFILE_AVATAR_MAX_EDGE,
  PROFILE_BANNER_PRESETS,
  PROFILE_BIO_MAX,
  PROFILE_NICKNAME_MAX,
  PROFILE_STATUSES,
  profileInitials,
  resizeImageFileToDataUrl,
  sanitizeGitHubToken,
  sanitizeNickname,
  verifyGitHubTokenWithPlatform,
  type GitHubProfileAccount,
  type ProfileBannerPreset,
  type ProfileStatus,
} from "@/settings/profile"
import {
  INITIAL_PRESENTATION_STATE,
  stepIndex,
  transitionPresentation,
  type PresentationEvent,
  type PresentationState,
  type PresentationStep,
  type QuickFeatureId,
} from "@/settings/onboarding-presentation-machine"
import { showToast } from "@/shell/notifications/toast"
import "@/shell/background.css"
import "@/settings/profile.css"
import "./onboarding-presentation.css"

const STEP_LIST: readonly {
  readonly id: PresentationStep
  readonly labelKey:
    | "onboarding.presentation.step.intro"
    | "onboarding.presentation.step.account"
    | "onboarding.presentation.step.features"
}[] = [
  { id: "intro", labelKey: "onboarding.presentation.step.intro" },
  { id: "account", labelKey: "onboarding.presentation.step.account" },
  { id: "features", labelKey: "onboarding.presentation.step.features" },
]

const BACKGROUND_PRESETS: readonly {
  readonly kind: AppearanceBackgroundKind
  readonly labelKey:
    | "onboarding.presentation.feature.background.presetNone"
    | "onboarding.presentation.feature.background.presetAurora"
    | "onboarding.presentation.feature.background.presetPrism"
    | "onboarding.presentation.feature.background.presetEarth"
    | "onboarding.presentation.feature.background.presetPlanets"
    | "onboarding.presentation.feature.background.presetMesh"
    | "onboarding.presentation.feature.background.presetGrain"
}[] = [
  { kind: "none", labelKey: "onboarding.presentation.feature.background.presetNone" },
  { kind: "aurora", labelKey: "onboarding.presentation.feature.background.presetAurora" },
  { kind: "black-prism", labelKey: "onboarding.presentation.feature.background.presetPrism" },
  { kind: "earthrise", labelKey: "onboarding.presentation.feature.background.presetEarth" },
  { kind: "planet-scale", labelKey: "onboarding.presentation.feature.background.presetPlanets" },
  { kind: "mesh", labelKey: "onboarding.presentation.feature.background.presetMesh" },
  { kind: "grain", labelKey: "onboarding.presentation.feature.background.presetGrain" },
]

const PANEL_DENSITY_PRESETS: readonly {
  readonly value: number
  readonly labelKey:
    | "onboarding.presentation.feature.background.opacitySolid"
    | "onboarding.presentation.feature.background.opacityBalanced"
    | "onboarding.presentation.feature.background.opacityAiry"
}[] = [
  { value: 0.86, labelKey: "onboarding.presentation.feature.background.opacitySolid" },
  { value: 0.72, labelKey: "onboarding.presentation.feature.background.opacityBalanced" },
  { value: 0.55, labelKey: "onboarding.presentation.feature.background.opacityAiry" },
]

const GLASS_INTENSITY_PRESETS: readonly {
  readonly id: "light" | "balanced" | "deep"
  readonly labelKey:
    | "onboarding.presentation.feature.liquidGlass.presetLight"
    | "onboarding.presentation.feature.liquidGlass.presetBalanced"
    | "onboarding.presentation.feature.liquidGlass.presetDeep"
  readonly blur: number
  readonly refraction: number
  readonly vibrancy: number
  readonly highlight: number
  readonly dispersion: number
  readonly tintOpacity: number
}[] = [
  {
    id: "light",
    labelKey: "onboarding.presentation.feature.liquidGlass.presetLight",
    blur: 1,
    refraction: 24,
    vibrancy: 1.5,
    highlight: 0.48,
    dispersion: 0.25,
    tintOpacity: 0.14,
  },
  {
    id: "balanced",
    labelKey: "onboarding.presentation.feature.liquidGlass.presetBalanced",
    blur: 1.5,
    refraction: 36,
    vibrancy: 1.65,
    highlight: 0.62,
    dispersion: 0.55,
    tintOpacity: 0.11,
  },
  {
    id: "deep",
    labelKey: "onboarding.presentation.feature.liquidGlass.presetDeep",
    blur: 2.5,
    refraction: 52,
    vibrancy: 1.9,
    highlight: 0.78,
    dispersion: 0.85,
    tintOpacity: 0.08,
  },
]

type GlassBackdropTone = "display" | "code" | "accent" | "github" | "base"

type GlassBackdropLine = {
  readonly text: string
  readonly tone: GlassBackdropTone
}

function buildGlassScrollLines(input: {
  readonly locale: string
  readonly displayName: string
  readonly githubLogin?: string
  readonly version?: string
  readonly blur: number
  readonly refraction: number
}): readonly GlassBackdropLine[] {
  const isRu = input.locale.startsWith("ru")
  const handle = (input.githubLogin ?? input.displayName).trim().slice(0, 18) || "operator"
  const versionLabel = input.version?.trim() || "dev"

  const githubLine = input.githubLogin
    ? isRu
      ? `GitHub @${handle} · общий MCP и коммиты`
      : `GitHub @${handle} · shared MCP & commits`
    : isRu
      ? `${handle} -> подключи GitHub для всех сессий`
      : `${handle} -> connect GitHub across sessions`

  return [
    { text: "LARPCODE // AI WORKSPACE", tone: "display" },
    { text: "github.com/gulvo5/LarpCode · @gulvo5", tone: "github" },
    { text: githubLine, tone: "code" },
    {
      text: isRu
        ? "llmfit · Ollama · Фото в чате · Память"
        : "llmfit · Local AI · Images · Memory",
      tone: "accent",
    },
    { text: "git clone github.com/gulvo5/LarpCode.git", tone: "code" },
    { text: "GITHUB · LIQUID GLASS · UI", tone: "display" },
    {
      text: isRu
        ? "Dynamic Notch · Свои шрифты · Чистый чёрный"
        : "Dynamic Notch · Custom Fonts · Pure Dark UI",
      tone: "base",
    },
    { text: `build:${versionLabel} · blur(${input.blur}px) · ior(${input.refraction})`, tone: "github" },
  ]
}

const [presentationSignal, setPresentationSignal] = createSignal<PresentationState>(INITIAL_PRESENTATION_STATE)

function dispatchPresentation(event: PresentationEvent) {
  setPresentationSignal((prev) => transitionPresentation(prev, event))
}

/** Opens the full-screen LarpCode onboarding presentation from any settings surface. */
export function openOnboardingPresentation() {
  dispatchPresentation({ type: "open" })
}

function bannerLabelKey(preset: ProfileBannerPreset) {
  return `settings.profile.banner.preset.${preset}` as const
}

function statusLabelKey(status: ProfileStatus) {
  return `settings.profile.status.preset.${status}` as const
}

function asciiPreviewPiece(kind: AppearanceBackgroundKind): ActiveAsciiBackgroundPieceId | undefined {
  if (
    (kind === "black-prism" || kind === "earthrise" || kind === "planet-scale") &&
    isActiveAsciiBackgroundPieceId(kind)
  ) {
    return kind
  }

  return undefined
}

function isShaderBackground(kind: AppearanceBackgroundKind): kind is "aurora" | "mesh" | "grain" {
  return kind === "aurora" || kind === "mesh" || kind === "grain"
}

function FullscreenOnboardingPresentation() {
  const language = useLanguage()
  const platform = usePlatform()
  const settings = useSettings()

  let avatarInputRef: HTMLInputElement | undefined

  const [nicknameDraft, setNicknameDraft] = createSignal(settings.profile.nickname() ?? "")
  const [bioDraft, setBioDraft] = createSignal(settings.profile.bio() ?? "")
  const [avatarDraft, setAvatarDraft] = createSignal<string | undefined>(settings.profile.avatar())
  const [bannerDraft, setBannerDraft] = createSignal<ProfileBannerPreset>(settings.profile.banner())
  const [statusDraft, setStatusDraft] = createSignal<ProfileStatus>(settings.profile.status())
  const [tokenDraft, setTokenDraft] = createSignal("")
  const [showToken, setShowToken] = createSignal(false)
  const [verifying, setVerifying] = createSignal(false)
  const [accountError, setAccountError] = createSignal<string | undefined>(undefined)

  const state = presentationSignal

  const currentStep = () => {
    const current = state()

    return current.phase === "open" ? current.step : "intro"
  }

  const activeFeature = () => {
    const current = state()

    return current.phase === "open" ? current.activeFeature : "memory"
  }

  const direction = () => {
    const current = state()

    return current.phase === "open" ? current.direction : "forward"
  }

  createEffect(() => {
    if (state().phase !== "open") return

    untrack(() => {
      setNicknameDraft(settings.profile.nickname() ?? "")
      setBioDraft(settings.profile.bio() ?? "")
      setAvatarDraft(settings.profile.avatar())
      setBannerDraft(settings.profile.banner())
      setStatusDraft(settings.profile.status())
      setTokenDraft("")
      setAccountError(undefined)
    })
  })

  const githubAccount = createMemo(() => settings.profile.githubAccount())
  const githubConnected = createMemo(() => settings.profile.githubConnected())
  const previewAvatar = createMemo(() => avatarDraft() ?? settings.profile.effectiveAvatar())
  const previewInitials = createMemo(() => profileInitials(nicknameDraft(), githubAccount()?.login))

  const displayName = createMemo(
    () =>
      sanitizeNickname(nicknameDraft()) ??
      githubAccount()?.name ??
      githubAccount()?.login ??
      language.t("settings.profile.guestName"),
  )

  const localeOptions = createMemo(() =>
    language.locales.map((locale) => ({
      value: locale,
      label: language.label(locale),
    })),
  )

  const finishAndClose = () => {
    settings.profile.markPresentationSeen()

    if (!settings.memory.prompted()) settings.memory.markPrompted()
    dispatchPresentation({ type: "finish" })
  }

  const persistProfileDrafts = () => {
    const cleanNick = sanitizeNickname(nicknameDraft())

    if (cleanNick !== undefined) settings.profile.setNickname(cleanNick)
    settings.profile.setBio(bioDraft())
    settings.profile.setBanner(bannerDraft())
    settings.profile.setStatus(statusDraft())

    if (avatarDraft() !== settings.profile.avatar()) {
      settings.profile.setAvatar(avatarDraft())
    }
  }

  const handleAvatarSelected = async (file: File) => {
    const dataUrl = await resizeImageFileToDataUrl(file, PROFILE_AVATAR_MAX_EDGE)

    if (!dataUrl) {
      showToast({ variant: "error", title: language.t("settings.appearance.sendButton.invalid") })

      return
    }

    setAvatarDraft(dataUrl)
  }

  const connectGitHubToken = async (rawToken: string): Promise<GitHubProfileAccount | undefined> => {
    const cleanToken = sanitizeGitHubToken(rawToken)

    if (!cleanToken) return undefined

    if (!isLikelyGitHubToken(cleanToken)) {
      setAccountError(language.t("settings.profile.github.error.invalidFormat"))

      return undefined
    }

    setVerifying(true)
    setAccountError(undefined)
    const verified = await verifyGitHubTokenWithPlatform(cleanToken, platform.verifyGitHubToken)
    setVerifying(false)

    if (!verified.ok || !verified.user) {
      setAccountError(verified.error ?? language.t("settings.profile.github.error.verifyFailed"))

      return undefined
    }

    const account: GitHubProfileAccount = {
      ...verified.user,
      verifiedAt: Date.now(),
    }

    settings.profile.connectGitHub({ token: cleanToken, account })
    setTokenDraft("")

    if (!sanitizeNickname(nicknameDraft()) && (account.name || account.login)) {
      setNicknameDraft(account.name ?? account.login)
    }

    return account
  }

  const saveAccountAndAdvance = async () => {
    const cleanToken = sanitizeGitHubToken(tokenDraft())

    if (cleanToken) {
      const linked = await connectGitHubToken(cleanToken)

      if (!linked) return
    }

    persistProfileDrafts()
    dispatchPresentation({ type: "next" })
  }

  const memoryEnabled = () => settings.memory.enabled()
  const memoryAutoCapture = () => settings.memory.autoCapture()
  const shareProfileWithAi = () => settings.profile.includeInPrompt()
  const liquidGlassState = () => settings.appearance.liquidGlass()
  const liquidGlassEnabled = () => liquidGlassState().enabled
  const dynamicNotchEnabled = () => settings.appearance.dynamicNotch()

  const glassScrollLines = createMemo(() => {
    const glass = liquidGlassState()

    return buildGlassScrollLines({
      locale: language.locale(),
      displayName: displayName(),
      githubLogin: githubAccount()?.login,
      version: platform.version,
      blur: glass.blur,
      refraction: glass.refraction,
    })
  })

  const backgroundState = () => settings.appearance.background()
  const backgroundKind = () => backgroundState().kind
  const chatBubblesEnabled = () => settings.appearance.chatStyle().bubbleStyle === "bubbles"
  const steerEnabled = () => settings.general.followUpBehavior() === "steer"
  const alertsEnabled = () => settings.notifications.agent() || settings.sounds.agentEnabled()

  const toggleMemory = (value: boolean) => {
    settings.memory.answerOnboarding(value)
  }

  const toggleLiquidGlass = (value: boolean) => {
    settings.appearance.setLiquidGlass({ enabled: value })
  }

  const toggleDynamicNotch = (value: boolean) => {
    settings.appearance.setDynamicNotch(value)
  }

  const applyGlassPreset = (preset: (typeof GLASS_INTENSITY_PRESETS)[number]) => {
    settings.appearance.setLiquidGlass({
      enabled: true,
      blur: preset.blur,
      refraction: preset.refraction,
      vibrancy: preset.vibrancy,
      highlight: preset.highlight,
      dispersion: preset.dispersion,
      tintOpacity: preset.tintOpacity,
    })
  }

  const activeGlassPresetId = createMemo(() => {
    const state = liquidGlassState()

    if (!state.enabled) return undefined

    return GLASS_INTENSITY_PRESETS.find((preset) => Math.abs(preset.refraction - state.refraction) <= 4)?.id
  })

  const setQuickBackground = (kind: AppearanceBackgroundKind) => {
    settings.appearance.setBackground({ kind })
  }

  const toggleBackgroundQuick = (value: boolean) => {
    setQuickBackground(value ? "aurora" : "none")
  }

  const toggleChatBubbles = (value: boolean) => {
    settings.appearance.setChatStyle({ bubbleStyle: value ? "bubbles" : "default" })
  }

  const toggleSteerMode = (value: boolean) => {
    settings.general.setFollowUpBehavior(value ? "steer" : "queue")
  }

  const toggleAlerts = (value: boolean) => {
    settings.notifications.setAgent(value)
    settings.notifications.setErrors(value)
    settings.sounds.setAgentEnabled(value)
  }

  const enableRecommended = () => {
    toggleMemory(true)
    settings.memory.setAutoCapture(true)
    settings.profile.setIncludeInPrompt(true)
    toggleLiquidGlass(true)
    toggleDynamicNotch(true)

    if (backgroundKind() === "none") setQuickBackground("aurora")
    toggleChatBubbles(true)
    toggleSteerMode(true)
    toggleAlerts(true)
  }

  const quickFeatureRows = createMemo<
    readonly {
      readonly id: QuickFeatureId
      readonly icon: "brain" | "appearance" | "waveform" | "sliders" | "comment" | "arrow-right" | "notifications"
      readonly title: string
      readonly description: string
      readonly checked: () => boolean
      readonly onToggle: (value: boolean) => void
    }[]
  >(() => [
    {
      id: "memory",
      icon: "brain",
      title: language.t("onboarding.presentation.feature.memory.title"),
      description: language.t("onboarding.presentation.feature.memory.description"),
      checked: memoryEnabled,
      onToggle: toggleMemory,
    },
    {
      id: "liquidGlass",
      icon: "appearance",
      title: language.t("onboarding.presentation.feature.liquidGlass.title"),
      description: language.t("onboarding.presentation.feature.liquidGlass.description"),
      checked: liquidGlassEnabled,
      onToggle: toggleLiquidGlass,
    },
    {
      id: "dynamicNotch",
      icon: "waveform",
      title: language.t("onboarding.presentation.feature.dynamicNotch.title"),
      description: language.t("onboarding.presentation.feature.dynamicNotch.description"),
      checked: dynamicNotchEnabled,
      onToggle: toggleDynamicNotch,
    },
    {
      id: "background",
      icon: "sliders",
      title: language.t("onboarding.presentation.feature.background.title"),
      description: language.t("onboarding.presentation.feature.background.description"),
      checked: () => backgroundKind() !== "none",
      onToggle: toggleBackgroundQuick,
    },
    {
      id: "chatStyle",
      icon: "comment",
      title: language.t("onboarding.presentation.feature.chatStyle.title"),
      description: language.t("onboarding.presentation.feature.chatStyle.description"),
      checked: chatBubblesEnabled,
      onToggle: toggleChatBubbles,
    },
    {
      id: "workflow",
      icon: "arrow-right",
      title: language.t("onboarding.presentation.feature.workflow.title"),
      description: language.t("onboarding.presentation.feature.workflow.description"),
      checked: steerEnabled,
      onToggle: toggleSteerMode,
    },
    {
      id: "notifications",
      icon: "notifications",
      title: language.t("onboarding.presentation.feature.notifications.title"),
      description: language.t("onboarding.presentation.feature.notifications.description"),
      checked: alertsEnabled,
      onToggle: toggleAlerts,
    },
  ])

  const activeFeatureRow = createMemo(
    () => quickFeatureRows().find((item) => item.id === activeFeature()) ?? quickFeatureRows()[0],
  )

  return (
    <Portal>
      <div
        class="welcome-presentation"
        data-floating-overlay
        data-color-scheme="dark"
        data-desktop={platform.platform === "desktop" ? "true" : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={language.t("onboarding.presentation.intro.badge")}
      >
        <div class="welcome-presentation-ambient" aria-hidden="true" />
        <Show when={platform.platform === "desktop"}>
          <div class="welcome-presentation-drag" data-tauri-drag-region aria-hidden="true" />
        </Show>

        <header class="welcome-presentation-chrome">
          <div class="welcome-presentation-brand">
            <LarpCodeLogo class="welcome-presentation-brand-logo" />
            <Badge appearance="compact" variant="subtle">
              {language.t("onboarding.presentation.stepCounter", {
                current: String(stepIndex(currentStep()) + 1),
                total: String(STEP_LIST.length),
              })}
            </Badge>
          </div>

          <nav class="welcome-presentation-steps" aria-label={language.t("onboarding.presentation.intro.badge")}>
            <For each={STEP_LIST}>
              {(step, index) => (
                <button
                  type="button"
                  class="welcome-step-pill"
                  data-active={currentStep() === step.id ? "true" : undefined}
                  data-done={index() < stepIndex(currentStep()) ? "true" : undefined}
                  onClick={() => dispatchPresentation({ type: "step.select", step: step.id })}
                >
                  <span class="welcome-step-dot" />
                  <span>{language.t(step.labelKey)}</span>
                </button>
              )}
            </For>
          </nav>

          <Button size="small" variant="ghost-muted" onClick={finishAndClose}>
            {language.t("onboarding.presentation.skip")}
          </Button>
        </header>

        <main class="welcome-presentation-stage">
          <SolidSwitch>
            <Match when={currentStep() === "intro"}>
              <section class="welcome-slide" data-direction={direction()}>
                <div class="welcome-hero">
                  <div class="welcome-logo-showcase">
                    <LarpCodeLogo class="welcome-logo-svg" />
                  </div>

                  <span class="welcome-hero-badge">
                    <Icon name="appearance" size="small" />
                    <span>{language.t("onboarding.presentation.intro.badge")}</span>
                  </span>

                  <h1 class="welcome-hero-title">{language.t("onboarding.presentation.intro.title")}</h1>
                  <p class="welcome-hero-desc">{language.t("onboarding.presentation.intro.description")}</p>

                  <div class="welcome-highlight-grid">
                    <div class="welcome-highlight-pill">
                      <Icon name="server" size="small" />
                      <span>{language.t("onboarding.presentation.intro.pill.ai")}</span>
                    </div>
                    <div class="welcome-highlight-pill">
                      <Icon name="brain" size="small" />
                      <span>{language.t("onboarding.presentation.intro.pill.memory")}</span>
                    </div>
                    <div class="welcome-highlight-pill">
                      <Icon name="appearance" size="small" />
                      <span>{language.t("onboarding.presentation.intro.pill.visual")}</span>
                    </div>
                  </div>

                  <div class="welcome-hero-actions">
                    <Button
                      class="welcome-start-btn"
                      variant="submit"
                      onClick={() => dispatchPresentation({ type: "next" })}
                    >
                      {language.t("onboarding.presentation.intro.start")}
                    </Button>

                    <div class="welcome-lang-row">
                      <span class="text-12-regular text-v2-text-text-faint">
                        {language.t("onboarding.presentation.intro.language")}:
                      </span>
                      <Select
                        options={localeOptions()}
                        current={localeOptions().find((item) => item.value === language.locale())}
                        value={(item) => item.value}
                        label={(item) => item.label}
                        placement="bottom-end"
                        gutter={6}
                        onSelect={(item) => item && language.setLocale(item.value)}
                      />
                    </div>
                  </div>
                </div>
              </section>
            </Match>

            <Match when={currentStep() === "account"}>
              <section class="welcome-slide" data-direction={direction()}>
                <div class="welcome-split">
                  <div class="welcome-pane">
                    <div class="welcome-pane-header">
                      <h2 class="welcome-pane-title">{language.t("onboarding.presentation.account.title")}</h2>
                      <p class="welcome-pane-desc">{language.t("onboarding.presentation.account.description")}</p>
                    </div>

                    <div class="welcome-account-identity">
                      <input
                        ref={avatarInputRef}
                        type="file"
                        accept="image/*"
                        class="profile-avatar-input"
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0]
                          event.currentTarget.value = ""

                          if (file) void handleAvatarSelected(file)
                        }}
                      />

                      <button
                        type="button"
                        class="welcome-avatar-btn"
                        title={language.t("onboarding.presentation.account.avatarHint")}
                        aria-label={language.t("onboarding.presentation.account.avatarHint")}
                        onClick={() => avatarInputRef?.click()}
                      >
                        <Show when={previewAvatar()} fallback={<span>{previewInitials()}</span>}>
                          {(src) => <img src={src()} alt={displayName()} class="profile-avatar-img" />}
                        </Show>
                      </button>

                      <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                        <div class="welcome-field-label">
                          <span>{language.t("profile.onboarding.nicknameLabel")}</span>
                          <div class="flex items-center gap-1.5">
                            <Show when={githubConnected() && githubAccount()?.avatarUrl}>
                              <Button
                                size="small"
                                variant="ghost"
                                onClick={() => setAvatarDraft(githubAccount()?.avatarUrl)}
                              >
                                {language.t("onboarding.presentation.account.useGithubAvatar")}
                              </Button>
                            </Show>
                            <Button size="small" variant="outline" onClick={() => avatarInputRef?.click()}>
                              {language.t("profile.onboarding.pickAvatar")}
                            </Button>
                          </div>
                        </div>

                        <TextInput
                          appearance="base"
                          autofocus
                          maxLength={PROFILE_NICKNAME_MAX}
                          placeholder={language.t("settings.profile.nickname.placeholder")}
                          value={nicknameDraft()}
                          onInput={(event) => {
                            setNicknameDraft(event.currentTarget.value)

                            if (accountError()) setAccountError(undefined)
                          }}
                        />
                      </div>
                    </div>

                    <div class="welcome-field-group">
                      <div class="welcome-field-label">
                        <span>{language.t("onboarding.presentation.account.bioLabel")}</span>
                      </div>
                      <TextInput
                        appearance="base"
                        maxLength={PROFILE_BIO_MAX}
                        placeholder={language.t("settings.profile.bio.placeholder")}
                        value={bioDraft()}
                        onInput={(event) => setBioDraft(event.currentTarget.value)}
                      />
                    </div>

                    <div class="welcome-field-group">
                      <div class="welcome-field-label">
                        <span>{language.t("onboarding.presentation.account.bannerLabel")}</span>
                      </div>
                      <div class="profile-chip-row">
                        <For each={PROFILE_BANNER_PRESETS}>
                          {(preset) => (
                            <button
                              type="button"
                              class="profile-chip"
                              data-active={bannerDraft() === preset ? "true" : undefined}
                              onClick={() => setBannerDraft(preset)}
                            >
                              {language.t(bannerLabelKey(preset))}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>

                    <div class="welcome-field-group">
                      <div class="welcome-field-label">
                        <span>{language.t("onboarding.presentation.account.statusLabel")}</span>
                      </div>
                      <div class="profile-chip-row">
                        <For each={PROFILE_STATUSES}>
                          {(preset) => (
                            <button
                              type="button"
                              class="profile-chip"
                              data-active={statusDraft() === preset ? "true" : undefined}
                              onClick={() => setStatusDraft(preset)}
                            >
                              <Show when={preset !== "none"}>
                                <span class="profile-status-dot" data-status={preset} />
                              </Show>
                              {language.t(statusLabelKey(preset))}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>

                    <div class="welcome-field-group">
                      <div class="welcome-field-label">
                        <span class="inline-flex items-center gap-1.5">
                          <Icon name="github" size="small" />
                          {language.t("profile.onboarding.githubOptional")}
                        </span>
                        <Button size="small" variant="ghost" onClick={() => platform.openExternal(GITHUB_PAT_CREATE_URL)}>
                          {language.t("settings.profile.github.createToken")}
                        </Button>
                      </div>

                      <div class="profile-token-row">
                        <TextInput
                          class="profile-token-input"
                          appearance="base"
                          type={showToken() ? "text" : "password"}
                          placeholder={language.t("settings.profile.github.tokenPlaceholder")}
                          value={tokenDraft()}
                          invalid={Boolean(accountError())}
                          trailing={
                            <IconButton
                              variant="ghost"
                              size="small"
                              icon={<Icon name={showToken() ? "outline-eye-slash" : "eye"} size="small" />}
                              aria-label={language.t("settings.profile.github.toggleTokenVisibility")}
                              onClick={() => setShowToken((value) => !value)}
                            />
                          }
                          onInput={(event) => {
                            setTokenDraft(event.currentTarget.value)

                            if (accountError()) setAccountError(undefined)
                          }}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" || !tokenDraft().trim()) return
                            event.preventDefault()
                            void connectGitHubToken(tokenDraft())
                          }}
                        />

                        <Button
                          size="normal"
                          variant={verifying() ? "loading" : "neutral"}
                          icon="github"
                          disabled={verifying() || !tokenDraft().trim()}
                          onClick={() => void connectGitHubToken(tokenDraft())}
                        >
                          {verifying()
                            ? language.t("settings.profile.github.verifying")
                            : language.t("settings.profile.github.connect")}
                        </Button>
                      </div>

                      <Show when={accountError()}>
                        {(message) => <div class="profile-error-text">{message()}</div>}
                      </Show>
                    </div>
                  </div>

                  <div class="welcome-preview-stage">
                    <div class="welcome-preview-label">
                      <span>{language.t("onboarding.presentation.account.previewTitle")}</span>
                      <span>{language.t("onboarding.presentation.account.previewContext")}</span>
                    </div>

                    <div class="profile-hero-card" data-banner={bannerDraft()}>
                      <div class="profile-hero-banner" />
                      <div class="profile-hero-main">
                        <div class="profile-avatar-wrap">
                          <div class="profile-avatar">
                            <Show when={previewAvatar()} fallback={<span>{previewInitials()}</span>}>
                              {(src) => <img src={src()} alt={displayName()} class="profile-avatar-img" />}
                            </Show>
                            <Show when={statusDraft() !== "none"}>
                              <span class="profile-avatar-status-dot" data-status={statusDraft()} />
                            </Show>
                          </div>
                        </div>

                        <div class="flex min-w-0 flex-1 flex-col gap-1.5 pt-2">
                          <div class="flex flex-wrap items-center gap-2">
                            <span class="text-15-semibold text-v2-text-text-strong">{displayName()}</span>
                            <Show when={githubConnected() && githubAccount()}>
                              {(account) => (
                                <Badge appearance="compact" variant="accent">
                                  @{account().login}
                                </Badge>
                              )}
                            </Show>
                          </div>

                          <Show when={bioDraft().trim()}>
                            {(bio) => <p class="m-0 text-12-regular text-v2-text-text-muted">{bio()}</p>}
                          </Show>

                          <div class="flex flex-wrap items-center gap-2 pt-1">
                            <Badge appearance="compact" variant={githubConnected() ? "accent" : "subtle"}>
                              {githubConnected()
                                ? language.t("onboarding.presentation.account.previewMcpOn")
                                : language.t("onboarding.presentation.account.previewMcpOff")}
                            </Badge>
                          </div>
                        </div>
                      </div>
                    </div>

                    <Show when={githubConnected() && githubAccount()}>
                      {(account) => (
                        <div class="profile-github-connected-box">
                          <div class="profile-github-account">
                            <img
                              src={account().avatarUrl}
                              alt={account().login}
                              class="profile-github-account-avatar"
                            />
                            <div class="profile-github-account-meta">
                              <div class="profile-github-account-name">
                                <span>{account().name || account().login}</span>
                                <span class="text-12-regular text-v2-text-text-muted">@{account().login}</span>
                              </div>
                            </div>
                          </div>
                          <Button size="small" variant="ghost-danger" onClick={() => settings.profile.disconnectGitHub()}>
                            {language.t("settings.profile.github.disconnect")}
                          </Button>
                        </div>
                      )}
                    </Show>
                  </div>
                </div>
              </section>
            </Match>

            <Match when={currentStep() === "features"}>
              <section class="welcome-slide" data-direction={direction()}>
                <div class="welcome-split">
                  <div class="welcome-pane">
                    <div class="welcome-pane-header">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <h2 class="welcome-pane-title">{language.t("onboarding.presentation.features.title")}</h2>
                        <Button size="small" variant="neutral" icon="appearance" onClick={enableRecommended}>
                          {language.t("onboarding.presentation.features.enableAll")}
                        </Button>
                      </div>
                      <p class="welcome-pane-desc">{language.t("onboarding.presentation.features.description")}</p>
                    </div>

                    <div class="welcome-feature-list">
                      <For each={quickFeatureRows()}>
                        {(item) => (
                          <div
                            class="welcome-feature-item"
                            data-selected={activeFeature() === item.id ? "true" : undefined}
                            onClick={() => dispatchPresentation({ type: "feature.select", feature: item.id })}
                          >
                            <div class="welcome-feature-meta">
                              <span class="welcome-feature-icon" aria-hidden="true">
                                <Icon name={item.icon} size="small" />
                              </span>
                              <div class="welcome-feature-copy">
                                <span class="welcome-feature-title">{item.title}</span>
                                <span class="welcome-feature-desc">{item.description}</span>
                              </div>
                            </div>

                            <div onClick={(event) => event.stopPropagation()}>
                              <Switch
                                checked={item.checked()}
                                onChange={(checked) => {
                                  dispatchPresentation({ type: "feature.select", feature: item.id })
                                  item.onToggle(checked)
                                }}
                              />
                            </div>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>

                  <div class="welcome-preview-stage">
                    <div class="welcome-preview-label">
                      <span>{language.t("onboarding.presentation.features.previewLabel")}</span>
                      <Show when={activeFeatureRow()}>
                        {(row) => (
                          <Badge appearance="compact" variant={row().checked() ? "accent" : "subtle"}>
                            {row().checked()
                              ? language.t("onboarding.presentation.features.enabled")
                              : language.t("onboarding.presentation.features.disabled")}
                          </Badge>
                        )}
                      </Show>
                    </div>

                    <div class="welcome-example-box">
                      <Show when={activeFeature()} keyed>
                        <div class="welcome-example-swap">
                          <SolidSwitch>
                        <Match when={activeFeature() === "memory"}>
                          <div class="flex flex-col gap-3">
                            <div class="flex flex-col gap-2">
                              <div class="welcome-example-chat-msg" data-role="user" data-bubble="bubbles">
                                {language.t("onboarding.presentation.feature.memory.exampleUser1", {
                                  name: displayName(),
                                })}
                              </div>
                              <Show when={memoryEnabled()}>
                                <div class="flex items-center gap-2 text-11-medium text-v2-text-text-accent">
                                  <Icon name="brain" size="small" />
                                  <span>{language.t("onboarding.presentation.feature.memory.exampleSaved")}</span>
                                </div>
                              </Show>
                              <div class="welcome-example-chat-msg" data-role="user" data-bubble="bubbles">
                                {language.t("onboarding.presentation.feature.memory.exampleUser2")}
                              </div>
                              <div class="welcome-example-chat-msg" data-bubble="bubbles">
                                {memoryEnabled()
                                  ? language.t("onboarding.presentation.feature.memory.exampleReplyOn", {
                                      name: displayName(),
                                    })
                                  : language.t("onboarding.presentation.feature.memory.exampleReplyOff")}
                              </div>
                            </div>

                            <div class="welcome-subcontrols">
                              <label class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.memory.autoCapture")}</span>
                                <Switch
                                  checked={memoryAutoCapture()}
                                  disabled={!memoryEnabled()}
                                  onChange={(checked) => settings.memory.setAutoCapture(checked)}
                                />
                              </label>
                              <label class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.memory.shareProfile")}</span>
                                <Switch
                                  checked={shareProfileWithAi()}
                                  onChange={(checked) => settings.profile.setIncludeInPrompt(checked)}
                                />
                              </label>
                            </div>
                          </div>
                        </Match>

                        <Match when={activeFeature() === "liquidGlass"}>
                          <div class="flex flex-col gap-3">
                            <div class="welcome-glass-demo-stage">
                              <div class="welcome-glass-scroll-viewport" aria-hidden="true">
                                <div class="welcome-glass-scroll-track">
                                  <For each={[0, 1]}>
                                    {() => (
                                      <div class="welcome-glass-scroll-block">
                                        <For each={glassScrollLines()}>
                                          {(line) => (
                                            <span class="welcome-glass-scroll-line" data-tone={line.tone}>
                                              {line.text}
                                            </span>
                                          )}
                                        </For>
                                      </div>
                                    )}
                                  </For>
                                </div>
                              </div>

                              <button
                                type="button"
                                class="welcome-glass-square"
                                data-glass={liquidGlassEnabled() ? "true" : undefined}
                                style={{
                                  "--welcome-lg-blur": `${Number(Math.max(0, liquidGlassState().blur).toFixed(1))}px`,
                                  "--welcome-lg-tint": `${Number(liquidGlassState().tintOpacity.toFixed(2))}`,
                                }}
                                onClick={() => toggleLiquidGlass(!liquidGlassEnabled())}
                              >
                                <Icon name="appearance" size="large" />
                                <span class="text-14-semibold text-v2-text-text-strong">
                                  {language.t("onboarding.presentation.feature.liquidGlass.cardTitle")}
                                </span>
                                <Badge appearance="compact" variant={liquidGlassEnabled() ? "accent" : "subtle"}>
                                  {liquidGlassEnabled()
                                    ? language.t("onboarding.presentation.features.enabled")
                                    : language.t("onboarding.presentation.features.disabled")}
                                </Badge>
                              </button>
                            </div>

                            <div class="welcome-subcontrols">
                              <div class="welcome-preset-strip">
                                <div class="welcome-bg-preset-row">
                                  <For each={GLASS_INTENSITY_PRESETS}>
                                    {(preset) => (
                                      <button
                                        type="button"
                                        class="profile-chip"
                                        data-active={activeGlassPresetId() === preset.id ? "true" : undefined}
                                        onClick={() => applyGlassPreset(preset)}
                                      >
                                        {language.t(preset.labelKey)}
                                      </button>
                                    )}
                                  </For>
                                  <button
                                    type="button"
                                    class="profile-chip"
                                    data-active={
                                      liquidGlassEnabled() && liquidGlassState().dispersion > 0.25 ? "true" : undefined
                                    }
                                    onClick={() =>
                                      settings.appearance.setLiquidGlass({
                                        enabled: true,
                                        dispersion: liquidGlassState().dispersion > 0.25 ? 0 : 0.65,
                                      })
                                    }
                                  >
                                    {language.t("onboarding.presentation.feature.liquidGlass.chromatic")}
                                  </button>
                                </div>
                                <span class="text-11-regular text-v2-text-text-faint">
                                  {language.t("onboarding.presentation.feature.liquidGlass.metrics", {
                                    blur: String(Number(liquidGlassState().blur.toFixed(1))),
                                    refraction: String(Math.round(liquidGlassState().refraction)),
                                  })}
                                </span>
                              </div>
                            </div>
                          </div>
                        </Match>

                        <Match when={activeFeature() === "dynamicNotch"}>
                          <div class="flex flex-col gap-3">
                            <div class="welcome-notch-demo-stage" data-notch={dynamicNotchEnabled() ? "true" : undefined}>
                              <div class="welcome-notch-mock-bar">
                                <div class="welcome-notch-mock-tabs">
                                  <span class="welcome-notch-mock-tab" data-active="true">
                                    dev
                                  </span>
                                  <span class="welcome-notch-mock-tab">app</span>
                                </div>

                                <Show when={dynamicNotchEnabled()}>
                                  <button
                                    type="button"
                                    class="welcome-notch-preview-island"
                                    onClick={() => toggleDynamicNotch(false)}
                                    title={language.t("onboarding.presentation.feature.dynamicNotch.modeNotch")}
                                  >
                                    <span class="welcome-notch-preview-dots" aria-hidden="true">
                                      ⠿
                                    </span>
                                    <span class="welcome-notch-preview-text">{language.t("activity.phase.editing")}</span>
                                  </button>
                                </Show>

                                <div class="welcome-notch-mock-right">
                                  <Show when={!dynamicNotchEnabled()}>
                                    <button
                                      type="button"
                                      class="welcome-notch-preview-pill"
                                      onClick={() => toggleDynamicNotch(true)}
                                      title={language.t("onboarding.presentation.feature.dynamicNotch.modeClassic")}
                                    >
                                      <span class="welcome-notch-preview-dots" aria-hidden="true">
                                        ⠿
                                      </span>
                                      <span class="welcome-notch-preview-text">{language.t("activity.phase.editing")}</span>
                                    </button>
                                  </Show>
                                  <span class="welcome-notch-mock-avatar" aria-hidden="true">
                                    {profileInitials(displayName())}
                                  </span>
                                </div>
                              </div>

                              <div class="welcome-notch-preview-canvas">
                                <div class="welcome-notch-preview-caption">
                                  <span class="text-13-semibold text-v2-text-text-strong">
                                    {dynamicNotchEnabled()
                                      ? language.t("onboarding.presentation.feature.dynamicNotch.modeNotch")
                                      : language.t("onboarding.presentation.feature.dynamicNotch.modeClassic")}
                                  </span>
                                  <span class="text-12-regular text-v2-text-text-muted">
                                    {dynamicNotchEnabled()
                                      ? language.t("onboarding.presentation.feature.dynamicNotch.previewOn")
                                      : language.t("onboarding.presentation.feature.dynamicNotch.previewOff")}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div class="welcome-subcontrols">
                              <div class="welcome-preset-strip">
                                <span class="text-12-medium text-v2-text-text-muted">
                                  {language.t("onboarding.presentation.feature.dynamicNotch.modeLabel")}
                                </span>
                                <div class="welcome-bg-preset-row">
                                  <button
                                    type="button"
                                    class="profile-chip"
                                    data-active={dynamicNotchEnabled() ? "true" : undefined}
                                    onClick={() => toggleDynamicNotch(true)}
                                  >
                                    {language.t("onboarding.presentation.feature.dynamicNotch.modeNotch")}
                                  </button>
                                  <button
                                    type="button"
                                    class="profile-chip"
                                    data-active={!dynamicNotchEnabled() ? "true" : undefined}
                                    onClick={() => toggleDynamicNotch(false)}
                                  >
                                    {language.t("onboarding.presentation.feature.dynamicNotch.modeClassic")}
                                  </button>
                                </div>
                                <span class="text-11-regular text-v2-text-text-faint">
                                  {language.t("onboarding.presentation.feature.dynamicNotch.hint")}
                                </span>
                              </div>
                            </div>
                          </div>
                        </Match>

                        <Match when={activeFeature() === "background"}>
                          <div class="flex flex-col gap-3">
                            <div class="welcome-bg-preview-stage">
                              <Show when={asciiPreviewPiece(backgroundKind())}>
                                {(piece) => <AsciiBackground piece={piece()} class="app-background-media" />}
                              </Show>
                              <Show when={isShaderBackground(backgroundKind())}>
                                <div
                                  class="app-background-media app-background-shader"
                                  data-shader={backgroundKind()}
                                  style={{
                                    "--bg-shader-base": "var(--v2-background-bg-deep)",
                                    "--bg-shader-accent": "var(--v2-background-bg-accent)",
                                    "--bg-shader-secondary": "var(--v2-text-text-accent)",
                                  }}
                                />
                              </Show>
                            </div>

                            <div class="welcome-bg-preset-row">
                              <For each={BACKGROUND_PRESETS}>
                                {(preset) => (
                                  <button
                                    type="button"
                                    class="profile-chip"
                                    data-active={backgroundKind() === preset.kind ? "true" : undefined}
                                    onClick={() => setQuickBackground(preset.kind)}
                                  >
                                    {language.t(preset.labelKey)}
                                  </button>
                                )}
                              </For>
                            </div>

                            <div class="welcome-subcontrols">
                              <div class="welcome-preset-strip">
                                <span class="text-11-medium text-v2-text-text-muted">
                                  {language.t("onboarding.presentation.feature.background.opacityLabel")}
                                </span>
                                <div class="welcome-bg-preset-row">
                                  <For each={PANEL_DENSITY_PRESETS}>
                                    {(preset) => (
                                      <button
                                        type="button"
                                        class="profile-chip"
                                        data-active={
                                          Math.abs(backgroundState().panelOpacity - preset.value) <= 0.04
                                            ? "true"
                                            : undefined
                                        }
                                        onClick={() =>
                                          settings.appearance.setBackground({ panelOpacity: preset.value })
                                        }
                                      >
                                        {language.t(preset.labelKey)}
                                      </button>
                                    )}
                                  </For>
                                </div>
                              </div>
                            </div>
                          </div>
                        </Match>

                        <Match when={activeFeature() === "chatStyle"}>
                          <div class="flex flex-col gap-3">
                            <div class="flex flex-col gap-2">
                              <div
                                class="welcome-example-chat-msg"
                                data-role="user"
                                data-bubble={chatBubblesEnabled() ? "bubbles" : "default"}
                              >
                                {language.t("onboarding.presentation.feature.chatStyle.samplePrompt")}
                              </div>
                              <div
                                class="welcome-example-chat-msg"
                                data-bubble={chatBubblesEnabled() ? "bubbles" : "default"}
                              >
                                {language.t("onboarding.presentation.feature.chatStyle.sampleReply")}
                              </div>
                            </div>

                            <div class="welcome-subcontrols">
                              <div class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.chatStyle.tabsLabel")}</span>
                                <div class="welcome-bg-preset-row">
                                  <button
                                    type="button"
                                    class="profile-chip"
                                    data-active={settings.appearance.tabPosition() === "vertical" ? "true" : undefined}
                                    onClick={() => settings.appearance.setTabLayout("vertical")}
                                  >
                                    {language.t("onboarding.presentation.feature.chatStyle.tabsSide")}
                                  </button>
                                  <button
                                    type="button"
                                    class="profile-chip"
                                    data-active={settings.appearance.tabPosition() === "horizontal" ? "true" : undefined}
                                    onClick={() => settings.appearance.setTabLayout("horizontal")}
                                  >
                                    {language.t("onboarding.presentation.feature.chatStyle.tabsTop")}
                                  </button>
                                </div>
                              </div>
                              <label class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.chatStyle.wrapCode")}</span>
                                <Switch
                                  checked={settings.general.wrapCodeBlocks()}
                                  onChange={(checked) => settings.general.setWrapCodeBlocks(checked)}
                                />
                              </label>
                              <label class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.chatStyle.turnDiffs")}</span>
                                <Switch
                                  checked={settings.general.showTurnDiffs()}
                                  onChange={(checked) => settings.general.setShowTurnDiffs(checked)}
                                />
                              </label>
                            </div>
                          </div>
                        </Match>

                        <Match when={activeFeature() === "workflow"}>
                          <div class="flex flex-col gap-3">
                            <div class="welcome-example-chat-msg" data-role="user" data-bubble="bubbles">
                              {steerEnabled()
                                ? language.t("onboarding.presentation.feature.workflow.steerMode")
                                : language.t("onboarding.presentation.feature.workflow.queueMode")}
                            </div>
                            <div class="welcome-example-chat-msg" data-bubble="bubbles">
                              {steerEnabled()
                                ? language.t("onboarding.presentation.feature.workflow.sampleOn")
                                : language.t("onboarding.presentation.feature.workflow.sampleOff")}
                            </div>

                            <div class="welcome-subcontrols">
                              <label class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.workflow.steerMode")}</span>
                                <Switch checked={steerEnabled()} onChange={toggleSteerMode} />
                              </label>
                              <label class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.workflow.autoApprove")}</span>
                                <Switch
                                  checked={settings.permissions.autoApproveDefault()}
                                  onChange={(checked) => settings.permissions.setAutoApproveDefault(checked)}
                                />
                              </label>
                            </div>
                          </div>
                        </Match>

                        <Match when={activeFeature() === "notifications"}>
                          <div class="flex flex-col gap-3">
                            <div class="profile-hero-card p-3.5">
                              <div class="flex items-start justify-between gap-3">
                                <div class="flex items-start gap-2.5">
                                  <Icon
                                    name="notifications"
                                    size="small"
                                    class={
                                      alertsEnabled()
                                        ? "mt-0.5 text-v2-text-text-accent"
                                        : "mt-0.5 text-v2-text-text-faint"
                                    }
                                  />
                                  <div class="flex flex-col gap-1">
                                    <span class="text-13-semibold text-v2-text-text-strong">
                                      {language.t("onboarding.presentation.feature.notifications.toastTitle")}
                                    </span>
                                    <span class="text-12-regular text-v2-text-text-muted">
                                      {alertsEnabled()
                                        ? language.t("onboarding.presentation.feature.notifications.toastBodyOn")
                                        : language.t("onboarding.presentation.feature.notifications.toastBodyOff")}
                                    </span>
                                  </div>
                                </div>
                                <Badge appearance="compact" variant={alertsEnabled() ? "accent" : "subtle"}>
                                  {alertsEnabled()
                                    ? language.t("onboarding.presentation.features.enabled")
                                    : language.t("onboarding.presentation.features.disabled")}
                                </Badge>
                              </div>
                            </div>

                            <div class="welcome-subcontrols">
                              <label class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.notifications.agent")}</span>
                                <Switch
                                  checked={settings.notifications.agent()}
                                  onChange={(checked) => settings.notifications.setAgent(checked)}
                                />
                              </label>
                              <label class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.notifications.prompts")}</span>
                                <Switch
                                  checked={settings.notifications.permissions() || settings.notifications.questions()}
                                  onChange={(checked) => {
                                    settings.notifications.setPermissions(checked)
                                    settings.notifications.setQuestions(checked)
                                  }}
                                />
                              </label>
                              <label class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.notifications.soundAgent")}</span>
                                <Switch
                                  checked={settings.sounds.agentEnabled()}
                                  onChange={(checked) => settings.sounds.setAgentEnabled(checked)}
                                />
                              </label>
                              <label class="welcome-subtoggle-row">
                                <span>{language.t("onboarding.presentation.feature.notifications.soundUi")}</span>
                                <Switch
                                  checked={settings.sounds.interfaceEnabled()}
                                  onChange={(checked) => settings.sounds.setInterfaceEnabled(checked)}
                                />
                              </label>
                            </div>
                          </div>
                        </Match>
                      </SolidSwitch>
                        </div>
                      </Show>
                    </div>
                  </div>
                </div>
              </section>
            </Match>
          </SolidSwitch>
        </main>

        <Show when={currentStep() !== "intro"}>
          <footer class="welcome-presentation-footer">
            <div>
              <Button variant="outline" onClick={() => dispatchPresentation({ type: "back" })}>
                {language.t("onboarding.presentation.nav.back")}
              </Button>
            </div>

            <div class="flex items-center gap-2.5">
              <SolidSwitch>
                <Match when={currentStep() === "account"}>
                  <Button variant="ghost-muted" disabled={verifying()} onClick={finishAndClose}>
                    {language.t("onboarding.presentation.skip")}
                  </Button>
                  <Button
                    variant={verifying() ? "loading" : "submit"}
                    disabled={verifying()}
                    onClick={() => void saveAccountAndAdvance()}
                  >
                    {verifying()
                      ? language.t("settings.profile.github.verifying")
                      : language.t("onboarding.presentation.nav.nextAccount")}
                  </Button>
                </Match>
                <Match when={currentStep() === "features"}>
                  <Button variant="submit" onClick={finishAndClose}>
                    {language.t("onboarding.presentation.nav.finish")}
                  </Button>
                </Match>
              </SolidSwitch>
            </div>
          </footer>
        </Show>
      </div>
    </Portal>
  )
}

/** Triggers the full-screen onboarding presentation once on first entry and supports replaying from Settings. */
export function WelcomePresentationHost() {
  const settings = useSettings()
  let autoTriggered = false

  onCleanup(() => {
    dispatchPresentation({ type: "finish" })
  })

  createEffect(() => {
    if (typeof window === "undefined") return

    if (globalThis.navigator?.webdriver) return

    if (!settings.ready() || !(settings.backupReady?.() ?? true) || autoTriggered) return

    autoTriggered = true

    if (settings.profile.presentationSeen()) return

    openOnboardingPresentation()
  })

  return (
    <Show when={presentationSignal().phase === "open"}>
      <FullscreenOnboardingPresentation />
    </Show>
  )
}
