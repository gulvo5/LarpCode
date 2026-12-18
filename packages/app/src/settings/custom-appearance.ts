import { createEffect, createSignal, onCleanup } from "solid-js"
import { isActiveAsciiBackgroundPieceId } from "@opencode/ui/ascii-background"
import { useTheme } from "@opencode/ui/theme/context"
import { useGlobalActivity } from "@/shell/global-activity"
import { computeCustomAppearanceCss, isScheduledDaytime } from "./custom-theme-css"
import { isLiquidGlassEnabled, removeLiquidGlassSvgFilter, syncLiquidGlassSvgFilter } from "./liquid-glass"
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
    const liquidGlass = settings.appearance.liquidGlass()
    const chatStyle = settings.appearance.chatStyle()
    const liquidGlassActive = isLiquidGlassEnabled(liquidGlass)

    const css = computeCustomAppearanceCss({
      baseVariant,
      isDark: mode === "dark",
      customTheme,
      hasBackground,
      panelOpacity: bg.panelOpacity,
      statusAccentColor,
      liquidGlass,
      chatStyle,
    })

    if (hasBackground) {
      document.documentElement.dataset.customBg = "active"
    }
    if (!hasBackground) {
      delete document.documentElement.dataset.customBg
    }

    if (liquidGlassActive) {
      document.documentElement.dataset.liquidGlass = "active"
      document.documentElement.dataset.liquidGlassLens = liquidGlass.refraction > 0 ? "on" : "off"
    }
    if (!liquidGlassActive) {
      delete document.documentElement.dataset.liquidGlass
      delete document.documentElement.dataset.liquidGlassLens
    }

    syncLiquidGlassSvgFilter(liquidGlass)

    if (chatStyle.bubbleStyle !== "default") {
      document.documentElement.dataset.chatStyle = chatStyle.bubbleStyle
    }
    if (chatStyle.bubbleStyle === "default") {
      delete document.documentElement.dataset.chatStyle
    }

    if (settings.appearance.zenMode()) {
      document.documentElement.dataset.zen = "true"
    }
    if (!settings.appearance.zenMode()) {
      delete document.documentElement.dataset.zen
    }

    const styleEl = ensureCustomStyleElement()
    if (styleEl) styleEl.textContent = css
  })

  onCleanup(() => {
    if (typeof document === "undefined") return
    delete document.documentElement.dataset.customBg
    delete document.documentElement.dataset.liquidGlass
    delete document.documentElement.dataset.liquidGlassLens
    delete document.documentElement.dataset.chatStyle
    delete document.documentElement.dataset.zen
    removeLiquidGlassSvgFilter()
    const existing = document.getElementById(CUSTOM_STYLE_ID)
    if (existing) existing.textContent = ""
  })

  return null
}
