import { createEffect, createSignal, onCleanup } from "solid-js"
import { isActiveAsciiBackgroundPieceId } from "@opencode/ui/ascii-background"
import { useTheme } from "@opencode/ui/theme/context"
import { useGlobalActivity } from "@/shell/global-activity"
import { computeCustomAppearanceCss, isScheduledDaytime } from "./custom-theme-css"
import { disposeLiquidGlassEffect, syncLiquidGlassEffect } from "./liquid-glass"
import { useSettings } from "./model"

export {
  CUSTOM_THEME_PRESETS,
  computeCustomAppearanceCss,
  isScheduledDaytime,
  parseHexColor,
} from "./custom-theme-css"
export type { CustomThemePreset } from "./custom-theme-css"

const CUSTOM_STYLE_ID = "oc-custom-appearance"
const PROCEDURAL_BACKGROUNDS = new Set(["aurora", "mesh", "grain"])

export function ensureCustomStyleElement(): HTMLStyleElement | undefined {
  if (typeof document === "undefined") return undefined
  const existing = document.getElementById(CUSTOM_STYLE_ID)
  if (existing instanceof HTMLStyleElement) {
    if (document.head.lastElementChild !== existing) document.head.appendChild(existing)
    return existing
  }

  const style = document.createElement("style")
  style.id = CUSTOM_STYLE_ID
  document.head.appendChild(style)
  return style
}

export function CustomAppearanceEffect() {
  const theme = useTheme()
  const settings = useSettings()
  const activity = useGlobalActivity()
  const [hourTick, setHourTick] = createSignal(new Date().getHours())

  createEffect(() => {
    if (settings.appearance.autoTheme() !== "schedule") return

    const syncHour = () => setHourTick(new Date().getHours())
    syncHour()
    const timer = window.setInterval(syncHour, 30_000)
    onCleanup(() => window.clearInterval(timer))
  })

  createEffect(() => {
    if (settings.appearance.autoTheme() !== "schedule") return

    const daytime = isScheduledDaytime(
      hourTick(),
      settings.appearance.autoThemeLightHour(),
      settings.appearance.autoThemeDarkHour(),
    )
    const targetScheme = daytime ? "light" : "dark"
    if (theme.colorScheme() !== targetScheme) theme.setColorScheme(targetScheme)
  })

  createEffect(() => {
    if (typeof document === "undefined") return
    syncLiquidGlassEffect({
      enabled: settings.appearance.liquidGlass(),
      background: settings.appearance.background(),
    })
  })

  createEffect(() => {
    if (typeof document === "undefined") return

    const currentTheme = theme.themes()[theme.themeId()]
    const mode = theme.mode()
    const baseVariant = currentTheme?.[mode]
    if (!baseVariant) return

    const bg = settings.appearance.background()
    const customTheme = settings.appearance.customTheme()
    const hasBackground =
      bg.kind !== "none" &&
      (isActiveAsciiBackgroundPieceId(bg.kind) ||
        PROCEDURAL_BACKGROUNDS.has(bg.kind) ||
        bg.kind === "solid" ||
        (bg.kind === "image" && bg.image.trim().length > 0))

    const statusAccentColor = settings.appearance.statusAccent() ? activity().accentColor : undefined
    const chatStyle = settings.appearance.chatStyle()
    const liquidGlassEnabled = settings.appearance.liquidGlass()
    const eyeComfort = settings.appearance.eyeComfort()
    const uiScale = settings.appearance.uiScale()
    const baseThemeId = theme.themeId()
    const zenMode = settings.appearance.zenMode()

    const css = computeCustomAppearanceCss({
      baseVariant,
      baseThemeId,
      isDark: mode === "dark",
      customTheme,
      hasBackground,
      panelOpacity: bg.panelOpacity,
      statusAccentColor,
      chatStyle,
      eyeComfort,
    })

    const root = document.documentElement
    if (eyeComfort) {
      if (root.dataset.eyeComfort !== "true") root.dataset.eyeComfort = "true"
    }
    if (!eyeComfort && "eyeComfort" in root.dataset) {
      delete root.dataset.eyeComfort
    }

    if (uiScale !== "default") {
      if (root.dataset.uiScale !== uiScale) root.dataset.uiScale = uiScale
    }
    if (uiScale === "default" && "uiScale" in root.dataset) {
      delete root.dataset.uiScale
    }

    if (!customTheme.surface && !hasBackground && baseThemeId === "oc-2") {
      const nextBg = eyeComfort
        ? mode === "dark"
          ? "#13151a"
          : "#f3f2ed"
        : mode === "dark"
          ? "#080808"
          : "#fafafa"
      if (root.style.backgroundColor !== nextBg) root.style.backgroundColor = nextBg
    }

    if (hasBackground) {
      if (root.dataset.customBg !== "active") root.dataset.customBg = "active"
    }
    if (!hasBackground && "customBg" in root.dataset) {
      delete root.dataset.customBg
    }

    if (liquidGlassEnabled) {
      if (root.dataset.liquidGlass !== "active") root.dataset.liquidGlass = "active"
    }
    if (!liquidGlassEnabled && "liquidGlass" in root.dataset) {
      delete root.dataset.liquidGlass
    }

    if (chatStyle.bubbleStyle !== "default") {
      if (root.dataset.chatStyle !== chatStyle.bubbleStyle) root.dataset.chatStyle = chatStyle.bubbleStyle
    }
    if (chatStyle.bubbleStyle === "default" && "chatStyle" in root.dataset) {
      delete root.dataset.chatStyle
    }

    if (zenMode) {
      if (root.dataset.zen !== "true") root.dataset.zen = "true"
    }
    if (!zenMode && "zen" in root.dataset) {
      delete root.dataset.zen
    }

    const styleEl = ensureCustomStyleElement()
    if (styleEl && styleEl.textContent !== css) styleEl.textContent = css
  })

  onCleanup(() => {
    if (typeof document === "undefined") return
    delete document.documentElement.dataset.customBg
    delete document.documentElement.dataset.liquidGlass
    delete document.documentElement.dataset.eyeComfort
    delete document.documentElement.dataset.uiScale
    delete document.documentElement.dataset.chatStyle
    delete document.documentElement.dataset.zen
    disposeLiquidGlassEffect()
    const existing = document.getElementById(CUSTOM_STYLE_ID)
    if (existing) existing.textContent = ""
  })

  return null
}
