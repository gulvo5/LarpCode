import { Tooltip } from "@opencode/ui/tooltip"
import { createMemo, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings } from "@/settings/model"
import { profileInitials } from "@/settings/profile"
import { useSettingsSurface } from "@/settings/surface"
import { useLayout } from "@/shell/state/layout"
import "./profile.css"

export type ProfileChipVariant = "titlebar-horizontal" | "titlebar-vertical" | "settings" | "settings-mobile"

/** Shared profile button displaying avatar, live status dot, nickname, and optional GitHub handle. */
export function ProfileChipButton(props: { variant: ProfileChipVariant; class?: string }) {
  const language = useLanguage()
  const settings = useSettings()
  const layout = useLayout()
  const settingsSurface = useSettingsSurface()

  const avatar = createMemo(() => settings.profile.effectiveAvatar())
  const status = createMemo(() => settings.profile.status())
  const statusText = createMemo(() => settings.profile.statusText())
  const account = createMemo(() => settings.profile.githubAccount())
  const connected = createMemo(() => settings.profile.githubConnected())
  const nickname = createMemo(() => settings.profile.nickname())
  const label = createMemo(
    () => nickname() ?? account()?.name ?? account()?.login ?? language.t("settings.tab.profile"),
  )
  const initials = createMemo(() => profileInitials(nickname(), account()?.login))
  const current = createMemo(() => {
    const view = settingsSurface.view()
    return layout.route().type === "settings" && view.type === "root" && view.tab === "profile"
  })

  const statusLabel = createMemo(() => {
    const preset = status()
    const custom = statusText()

    if (preset === "none" && !custom) return undefined

    if (preset === "none") return custom

    const text = language.t(`settings.profile.status.preset.${preset}`)

    return custom ? `${text}: ${custom}` : text
  })

  const dotStatus = createMemo(() => {
    if (status() !== "none") return status()
    return connected() ? "connected" : undefined
  })

  const secondaryLine = createMemo(() => {
    const st = statusLabel()
    const login = account()?.login

    if (st && connected() && login) return `${st} · @${login}`

    if (st) return st

    if (connected() && login) return `@${login}`

    return undefined
  })

  const tooltipLabel = createMemo(() => {
    const sub = secondaryLine()
    return sub ? `${label()} · ${sub}` : label()
  })

  const isVertical = () => props.variant === "titlebar-vertical"
  const isSettings = () => props.variant === "settings" || props.variant === "settings-mobile"
  const showName = () => isVertical() || isSettings() || Boolean(nickname())

  const slot = () => (props.variant.startsWith("titlebar") ? "titlebar-profile-chip" : "settings-profile-chip")

  const button = () => (
    <button
      type="button"
      data-slot={slot()}
      data-variant={props.variant}
      data-connected={connected() ? "true" : undefined}
      data-state={current() ? "pressed" : undefined}
      aria-label={tooltipLabel()}
      class={props.class}
      classList={{ "[app-region:no-drag]": !isSettings() }}
      onClick={() => settingsSurface.open("profile")}
    >
      <span class="profile-chip-avatar">
        <Show when={avatar()} fallback={<span>{initials()}</span>}>
          {(src) => <img src={src()} alt={label()} class="profile-chip-img" />}
        </Show>
        <Show when={dotStatus()}>
          {(tone) => <span class="profile-chip-dot" data-status={tone()} aria-hidden="true" />}
        </Show>
      </span>
      <Show when={isVertical()}>
        <span class="profile-chip-text">
          <span class="profile-chip-name">{label()}</span>
          <Show when={secondaryLine()}>
            {(sub) => <span class="profile-chip-sub">{sub()}</span>}
          </Show>
        </span>
      </Show>
      <Show when={!isVertical() && showName()}>
        <span class="profile-chip-name">{label()}</span>
      </Show>
      <Show when={props.variant === "settings" && connected() && account()?.login}>
        {(login) => <span class="profile-chip-tag">@{login()}</span>}
      </Show>
    </button>
  )

  return (
    <Show when={isVertical()} fallback={<Tooltip value={tooltipLabel()}>{button()}</Tooltip>}>
      {button()}
    </Show>
  )
}
