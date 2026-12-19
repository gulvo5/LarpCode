import { createEffect, createResource, createSignal, For, on, onCleanup, Show } from "solid-js"
import { useDialog } from "@opencode/ui/context/dialog"
import { Icon, type IconProps } from "@opencode/ui/icon"
import { Tooltip } from "@opencode/ui/tooltip"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import { usePlatform } from "@/runtime/platform/platform"
import { ConfiguredAsciiWordmark } from "@/settings/ascii-wordmark"
import { openOnboardingPresentation } from "@/settings/onboarding-presentation"
import { showToast } from "@/shell/notifications/toast"
import { FALLBACK_OTHER_CONTRIBUTORS, loadOtherContributorCount } from "./contributors"
import {
  INITIAL_ABOUT_COPY_STATE,
  selectAboutCopyView,
  transitionAboutCopy,
  type AboutCopyEffect,
  type AboutCopyEvent,
  type AboutCopyState,
} from "./machine"
import "./about.css"

const REPO_URL = "https://github.com/gulvo5/LarpCode"

const AUTHOR_HANDLE = "@gulvo5"

const AUTHOR_URL = "https://github.com/gulvo5"

const CONTRIBUTORS_URL = `${REPO_URL}/graphs/contributors`

const RELEASES_URL = `${REPO_URL}/releases`

const ISSUES_URL = `${REPO_URL}/issues`

const FEATURE_CARDS: readonly {
  icon: IconProps["name"]
  titleKey:
    | "settings.about.feature.localAi.title"
    | "settings.about.feature.memory.title"
    | "settings.about.feature.plugins.title"
    | "settings.about.feature.themes.title"
  descKey:
    | "settings.about.feature.localAi.description"
    | "settings.about.feature.memory.description"
    | "settings.about.feature.plugins.description"
    | "settings.about.feature.themes.description"
}[] = [
  {
    icon: "server",
    titleKey: "settings.about.feature.localAi.title",
    descKey: "settings.about.feature.localAi.description",
  },
  {
    icon: "brain",
    titleKey: "settings.about.feature.memory.title",
    descKey: "settings.about.feature.memory.description",
  },
  {
    icon: "extensions",
    titleKey: "settings.about.feature.plugins.title",
    descKey: "settings.about.feature.plugins.description",
  },
  {
    icon: "appearance",
    titleKey: "settings.about.feature.themes.title",
    descKey: "settings.about.feature.themes.description",
  },
]

const QUICK_LINKS: readonly {
  icon: IconProps["name"]
  href: string
  labelKey: "settings.about.link.repo" | "settings.about.link.releases" | "settings.about.link.issues"
}[] = [
  { icon: "github", href: REPO_URL, labelKey: "settings.about.link.repo" },
  { icon: "outline-list-changelog", href: RELEASES_URL, labelKey: "settings.about.link.releases" },
  { icon: "comment", href: ISSUES_URL, labelKey: "settings.about.link.issues" },
]

function osLabel(os: "windows" | "macos" | "linux" | undefined) {
  if (os === "windows") return "Windows"

  if (os === "macos") return "macOS"

  if (os === "linux") return "Linux"

  return undefined
}

export function SettingsAbout(props: { active: boolean }) {
  const language = useLanguage()
  const platform = usePlatform()
  const dialog = useDialog()
  const [copyState, setCopyState] = createSignal<AboutCopyState>(INITIAL_ABOUT_COPY_STATE)
  let copyTimer: ReturnType<typeof setTimeout> | undefined

  const version = () => platform.version ?? language.t("settings.about.devVersion")

  const runtimeBadge = () => {
    if (platform.platform === "web") return language.t("settings.about.platform.web")

    const os = osLabel(platform.os)
    const desktop = language.t("settings.about.platform.desktop")

    return os ? `${desktop} · ${os}` : desktop
  }

  const copyPayload = () => `LarpCode ${version()} (${runtimeBadge()})`

  const [otherContributors] = createResource(
    () => (props.active ? true : undefined),
    () => loadOtherContributorCount(platform.fetch ?? fetch),
    { initialValue: FALLBACK_OTHER_CONTRIBUTORS },
  )

  function clearCopyTimer() {
    if (!copyTimer) return

    clearTimeout(copyTimer)
    copyTimer = undefined
  }

  function runCopyEffect(effect: AboutCopyEffect) {
    if (effect.type === "timer.clear") {
      clearCopyTimer()

      return
    }

    if (effect.type === "toast.failed") {
      showToast({ variant: "error", title: language.t("settings.about.copyVersionFailed") })

      return
    }

    if (effect.type === "timer.schedule") {
      clearCopyTimer()
      copyTimer = setTimeout(() => {
        copyTimer = undefined
        sendCopy({ type: effect.event, attempt: effect.attempt })
      }, effect.delayMs)

      return
    }

    Promise.resolve()
      .then(() =>
        platform.writeClipboardText
          ? platform.writeClipboardText(effect.text)
          : navigator.clipboard.writeText(effect.text),
      )
      .then(
        () => sendCopy({ type: "copy.succeeded", attempt: effect.attempt }),
        () => sendCopy({ type: "copy.failed", attempt: effect.attempt }),
      )
  }

  function sendCopy(event: AboutCopyEvent) {
    const next = transitionAboutCopy(copyState(), event)
    setCopyState(next.state)
    next.effects.forEach(runCopyEffect)
  }

  createEffect(
    on(
      () => props.active,
      (active) => {
        if (active) return
        sendCopy({ type: "hidden" })
      },
      { defer: true },
    ),
  )

  onCleanup(() => sendCopy({ type: "disposed" }))

  const copyView = () => selectAboutCopyView(copyState())

  function showNotices() {
    void import("./notices/dialog").then(
      (mod) => {
        const DialogThirdPartyNotices = mod.default
        dialog.show(() => <DialogThirdPartyNotices />)
      },
      () => showToast({ variant: "error", title: language.t("settings.about.notices.loadFailed") }),
    )
  }

  const authorCredit = (
    <ExternalLink href={AUTHOR_URL}>
      <bdi dir="ltr">{AUTHOR_HANDLE}</bdi>
    </ExternalLink>
  )

  const othersCredit = () => (
    <ExternalLink href={CONTRIBUTORS_URL}>
      {language.plural("settings.about.otherContributor", otherContributors.latest, {
        count: otherContributors.latest,
      })}
    </ExternalLink>
  )

  return (
    <div class="settings-about-content">
      <div class="settings-about-hero">
        <ConfiguredAsciiWordmark class="settings-about-wordmark" />
        <div class="settings-about-identity">
          <div class="settings-about-title-row">
            <h2 class="settings-about-name">{language.t("settings.about.projectTitle")}</h2>
            <div class="settings-about-badges">
              <Tooltip
                value={copyView().copied ? language.t("common.copied") : language.t("settings.about.copyVersion")}
                forceOpen={copyView().forceOpen}
              >
                <button
                  type="button"
                  class="settings-about-version-btn"
                  disabled={copyView().disabled}
                  onClick={() => sendCopy({ type: "copy.requested", text: copyPayload() })}
                >
                  <Icon name={copyView().copied ? "check" : "copy"} size="small" />
                  <span>{language.t("settings.about.version", { version: version() })}</span>
                </button>
              </Tooltip>
              <span class="settings-about-pill">{runtimeBadge()}</span>
              <span class="settings-about-pill">MIT</span>
            </div>
          </div>
          <p class="settings-about-lead">{language.t("settings.about.summary")}</p>
        </div>
      </div>

      <div class="settings-about-features">
        <For each={FEATURE_CARDS}>
          {(item) => (
            <div class="settings-about-feature">
              <span class="settings-about-feature-icon" aria-hidden="true">
                <Icon name={item.icon} size="small" />
              </span>
              <div class="settings-about-feature-body">
                <h3 class="settings-about-feature-title">{language.t(item.titleKey)}</h3>
                <p class="settings-about-feature-desc">{language.t(item.descKey)}</p>
              </div>
            </div>
          )}
        </For>
      </div>

      <div class="settings-about-links">
        <For each={QUICK_LINKS}>
          {(link) => (
            <ExternalLink href={link.href} class="settings-about-action-link">
              <Icon name={link.icon} size="small" />
              <span>{language.t(link.labelKey)}</span>
            </ExternalLink>
          )}
        </For>
      </div>

      <div class="settings-about-colophon">
        <p>
          <Show
            when={otherContributors.latest > 0}
            fallback={language.rich("settings.about.maintainer", { name: authorCredit })}
          >
            {language.rich("settings.about.withContributors", {
              name: authorCredit,
              others: othersCredit(),
            })}
          </Show>
        </p>
        <p>{language.t("settings.about.license")}</p>
        <p>{language.t("settings.about.heritage")}</p>
        <div class="settings-about-colophon-row">
          <span>{language.t("settings.about.typeset")}</span>
          <button type="button" class="settings-about-link" onClick={() => showNotices()}>
            {language.t("settings.about.notices.title")}
          </button>
          <button type="button" class="settings-about-link" onClick={openOnboardingPresentation}>
            {language.t("onboarding.presentation.replay")}
          </button>
        </div>
      </div>

      <div class="settings-about-footer">
        <p class="settings-about-tagline">{language.t("settings.about.motto")}</p>
        <div class="settings-about-mark-row">
          <svg class="settings-about-mark-svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5 3H8V18H19V21H5V3Z" fill="currentColor" />
            <rect x="11" y="6" width="8" height="8" stroke="currentColor" stroke-width="2" />
          </svg>
          <span>{language.t("settings.about.footerBrand")}</span>
        </div>
      </div>
    </div>
  )
}
