import {
  hexToOklch,
  resolveThemeVariant,
  resolveThemeVariantV2,
  themeToCss,
  themeV2ToCss,
  type HexColor,
  type ThemePaletteColors,
  type ThemeSeedColors,
  type ThemeVariant,
} from "@opencode/ui/theme"
import type { ChatStyleSetting, CustomThemeSetting } from "./model"

export type CustomThemePreset = {
  id: string
  theme: CustomThemeSetting
}

export const CUSTOM_THEME_PRESETS: readonly CustomThemePreset[] = [
  {
    id: "obsidian-prism",
    theme: {
      surface: "#0d0f14",
      text: "#f4f4f5",
      accent: "#38bdf8",
      secondary: "#f43f5e",
      border: "#27272a",
    },
  },
  {
    id: "midnight-indigo",
    theme: {
      surface: "#0f1526",
      text: "#e2e8f0",
      accent: "#60a5fa",
      secondary: "#a78bfa",
      border: "#25304d",
    },
  },
  {
    id: "emerald-noir",
    theme: {
      surface: "#0b1512",
      text: "#e6f4ee",
      accent: "#34d399",
      secondary: "#2dd4bf",
      border: "#1c3329",
    },
  },
  {
    id: "rose-slate",
    theme: {
      surface: "#181016",
      text: "#f6e9f0",
      accent: "#fb7185",
      secondary: "#f472b6",
      border: "#36202e",
    },
  },
  {
    id: "amber-dune",
    theme: {
      surface: "#17120c",
      text: "#f5ebd9",
      accent: "#f59e0b",
      secondary: "#fb923c",
      border: "#382b1c",
    },
  },
  {
    id: "paper-frost",
    theme: {
      surface: "#f5f4ef",
      text: "#18181b",
      accent: "#2563eb",
      secondary: "#0f766e",
      border: "#d6d3cb",
    },
  },
]

const SURFACE_PREFIXES = ["background-", "surface-", "border-weak", "border-weaker", "border-strong", "border-base"]
const TEXT_KEYS = new Set(["text-strong", "text-base", "text-weak", "text-weaker", "icon-base", "icon-weak-base"])
const ACCENT_PREFIXES = ["surface-interactive", "border-interactive", "text-interactive", "surface-brand"]

export function parseHexColor(value: string | undefined): HexColor | undefined {
  if (!value) return undefined
  const trimmed = value.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return `#${trimmed.slice(1)}`

  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const r = trimmed[1]
    const g = trimmed[2]
    const b = trimmed[3]
    return `#${r}${r}${g}${g}${b}${b}`
  }

  return undefined
}

function isDarkHex(hex: HexColor): boolean {
  return hexToOklch(hex).l < 0.55
}

function filterOverrides<T extends ThemeVariant["overrides"] | ThemeVariant["v2Overrides"]>(
  entries: T,
  shouldOmit: (key: string) => boolean,
): T | undefined {
  if (!entries) return undefined
  const filtered: Array<[string, string]> = []
  for (const [key, value] of Object.entries(entries)) {
    if (!shouldOmit(key)) filtered.push([key, String(value)])
  }

  if (filtered.length === 0) return undefined
  // SAFETY: filtered entries are a subset of the input override map preserving value types.
  return Object.fromEntries(filtered) as T
}

type CustomThemeColorSet = {
  surface?: HexColor
  text?: HexColor
  accent?: HexColor
  secondary?: HexColor
}

export type CustomAppearanceCssInput = {
  baseVariant: ThemeVariant
  baseThemeId?: string
  isDark: boolean
  customTheme: CustomThemeSetting
  hasBackground: boolean
  panelOpacity: number
  statusAccentColor?: HexColor
  chatStyle?: ChatStyleSetting
  eyeComfort?: boolean
}

export function isScheduledDaytime(hour: number, lightStartHour: number, darkStartHour: number): boolean {
  if (lightStartHour === darkStartHour) return true
  if (lightStartHour < darkStartHour) return hour >= lightStartHour && hour < darkStartHour
  return hour >= lightStartHour || hour < darkStartHour
}

function buildEffectiveVariant(baseVariant: ThemeVariant, colors: CustomThemeColorSet): ThemeVariant {
  const omitV1 = (key: string) => {
    if (colors.surface && SURFACE_PREFIXES.some((prefix) => key.startsWith(prefix))) return true
    if (colors.text && TEXT_KEYS.has(key)) return true
    if ((colors.accent || colors.secondary) && ACCENT_PREFIXES.some((prefix) => key.startsWith(prefix))) return true
    return false
  }

  const omitV2 = (key: string) => {
    if (
      colors.surface &&
      (key.startsWith("v2-grey-") ||
        key.startsWith("v2-background-bg-") ||
        key.startsWith("v2-text-text-") ||
        key.startsWith("v2-icon-icon-") ||
        key.startsWith("v2-border-border-") ||
        key.startsWith("v2-overlay-"))
    ) {
      return true
    }
    if ((colors.accent || colors.secondary) && key.startsWith("v2-blue-")) return true
    return false
  }

  const overrides = filterOverrides(baseVariant.overrides, omitV1)
  const v2Overrides = filterOverrides(baseVariant.v2Overrides, omitV2)

  if ("palette" in baseVariant && baseVariant.palette) {
    const palette: ThemePaletteColors = {
      ...baseVariant.palette,
      neutral: colors.surface ?? baseVariant.palette.neutral,
      ink: colors.text ?? baseVariant.palette.ink,
      interactive: colors.accent ?? baseVariant.palette.interactive,
      primary: colors.secondary ?? colors.accent ?? baseVariant.palette.primary,
    }
    return { palette, overrides, v2Overrides }
  }

  const seeds: ThemeSeedColors = {
    ...baseVariant.seeds,
    neutral: colors.surface ?? baseVariant.seeds.neutral,
    interactive: colors.accent ?? baseVariant.seeds.interactive,
    primary: colors.secondary ?? colors.accent ?? baseVariant.seeds.primary,
  }
  return { seeds, overrides, v2Overrides }
}

function resolveCssRef(value: string | undefined, v2Tokens: ThemeVariant["v2Overrides"], fallback: string): string {
  if (!value) return fallback
  const match = /^var\(--([^)]+)\)$/.exec(value.trim())
  if (!match || !v2Tokens) return value
  return String(v2Tokens[match[1]] ?? fallback)
}

export function computeCustomAppearanceCss(input: CustomAppearanceCssInput): string {
  const surface = parseHexColor(input.customTheme.surface)
  const text = parseHexColor(input.customTheme.text)
  const accent = parseHexColor(input.customTheme.accent)
  const secondary = parseHexColor(input.customTheme.secondary)
  const border = parseHexColor(input.customTheme.border)
  const radius = input.customTheme.radius
  const effectiveAccent = input.statusAccentColor ?? accent
  const userBubbleBg = parseHexColor(input.chatStyle?.userBubbleColor)
  const assistantBubbleBg = parseHexColor(input.chatStyle?.assistantBubbleColor)
  const hasChatColors = Boolean(userBubbleBg || assistantBubbleBg)

  const hasColorOverrides = Boolean(surface || text || effectiveAccent || secondary || border || radius !== undefined)
  if (!hasColorOverrides && !input.hasBackground && !hasChatColors && !input.eyeComfort) return ""

  const effectiveIsDark = surface ? isDarkHex(surface) : input.isDark
  const applyDefaultComfortPalette = Boolean(input.eyeComfort) && !surface && !text && (input.baseThemeId ?? "oc-2") === "oc-2"
  const effectiveVariant = hasColorOverrides
    ? buildEffectiveVariant(input.baseVariant, { surface, text, accent: effectiveAccent, secondary })
    : input.baseVariant

  const v1Tokens = resolveThemeVariant(effectiveVariant, effectiveIsDark)
  const v2Tokens = resolveThemeVariantV2(effectiveVariant, effectiveIsDark)
  const lines: string[] = []

  if (applyDefaultComfortPalette) {
    if (effectiveIsDark) {
      lines.push(
        "--v2-background-bg-deep: #13151a;",
        "--v2-background-bg-base: #191c22;",
        "--v2-background-bg-layer-01: #20242c;",
        "--v2-background-bg-layer-02: #262b34;",
        "--v2-background-bg-layer-03: #2e3440;",
        "--v2-text-text-base: #d8dce4;",
        "--v2-text-text-muted: #98a0ae;",
        "--v2-text-text-faint: #6c7483;",
        "--v2-icon-icon-base: #aeb5c2;",
        "--v2-icon-icon-muted: #7b8393;",
        "--v2-icon-icon-faint: #58606f;",
        "--background-base: #191c22;",
        "--background-weak: #13151a;",
        "--background-strong: #20242c;",
        "--background-stronger: #262b34;",
        "--surface-base: rgba(255, 255, 255, 0.025);",
        "--surface-base-hover: rgba(255, 255, 255, 0.048);",
        "--surface-raised-base: rgba(255, 255, 255, 0.03);",
        "--surface-raised-strong: #20242c;",
        "--surface-raised-stronger: #262b34;",
        "--input-base: #1d2128;",
        "--input-hover: #222730;",
        "--text-strong: #d8dce4;",
        "--text-base: #aeb5c3;",
        "--text-weak: #7c8494;",
        "--text-weaker: #545b69;",
      )
    }
    if (!effectiveIsDark) {
      lines.push(
        "--v2-background-bg-deep: #f3f2ed;",
        "--v2-background-bg-base: #f8f7f3;",
        "--v2-background-bg-layer-01: #efeee9;",
        "--v2-background-bg-layer-02: #e6e4de;",
        "--v2-background-bg-layer-03: #dcdad3;",
        "--v2-text-text-base: #23272f;",
        "--v2-text-text-muted: #5a6170;",
        "--v2-text-text-faint: #818896;",
        "--background-base: #f8f7f3;",
        "--background-weak: #f1efe9;",
        "--background-strong: #fbfaf7;",
        "--background-stronger: #fcfbf8;",
        "--surface-raised-strong: #fbfaf7;",
        "--text-strong: #23272f;",
        "--text-base: #4c5360;",
      )
    }
  }

  if (input.eyeComfort && !border) {
    if (effectiveIsDark) {
      lines.push(
        "--v2-border-border-muted: rgba(255, 255, 255, 0.05);",
        "--v2-border-border-base: rgba(255, 255, 255, 0.075);",
        "--v2-border-border-strong: rgba(255, 255, 255, 0.12);",
        "--border-weak-base: rgba(255, 255, 255, 0.06);",
        "--border-weaker-base: rgba(255, 255, 255, 0.035);",
        "--v2-elevation-raised: 0 0 0 0.5px rgba(255, 255, 255, 0.06), 0 1px 2px rgba(0, 0, 0, 0.16);",
        "--v2-elevation-floating: 0 0 0 0.5px rgba(255, 255, 255, 0.07), 0 6px 18px rgba(0, 0, 0, 0.28);",
        "--v2-elevation-overlay: 0 0 0 0.5px rgba(255, 255, 255, 0.08), 0 12px 28px rgba(0, 0, 0, 0.36);",
        "--v2-elevation-input: 0 0 0 0.5px rgba(255, 255, 255, 0.08);",
        "--v2-elevation-button-neutral: 0 0 0 0.5px rgba(255, 255, 255, 0.08);",
      )
    }
    if (!effectiveIsDark) {
      lines.push(
        "--v2-border-border-muted: rgba(20, 22, 26, 0.055);",
        "--v2-border-border-base: rgba(20, 22, 26, 0.08);",
        "--v2-border-border-strong: rgba(20, 22, 26, 0.14);",
        "--v2-elevation-raised: 0 0 0 0.5px rgba(20, 22, 26, 0.07), 0 1px 2px rgba(0, 0, 0, 0.03);",
        "--v2-elevation-floating: 0 0 0 0.5px rgba(20, 22, 26, 0.08), 0 4px 14px rgba(0, 0, 0, 0.06);",
        "--v2-elevation-overlay: 0 0 0 0.5px rgba(20, 22, 26, 0.09), 0 10px 24px rgba(0, 0, 0, 0.09);",
        "--v2-elevation-input: 0 0 0 0.5px rgba(20, 22, 26, 0.09);",
        "--v2-elevation-button-neutral: 0 0 0 0.5px rgba(20, 22, 26, 0.09);",
      )
    }
  }

  if (hasColorOverrides) {
    if (surface || text || effectiveAccent || secondary) {
      if (surface) lines.push(`color-scheme: ${effectiveIsDark ? "dark" : "light"};`)
      lines.push(themeToCss(v1Tokens))
      lines.push(themeV2ToCss(v2Tokens))
    }

    if (surface && !input.hasBackground) {
      lines.push(`--v2-background-bg-base: ${surface};`)
      lines.push(`--background-base: ${surface};`)
    }

    if (text) {
      lines.push(`--v2-text-text-base: ${text};`)
      lines.push(`--v2-icon-icon-base: ${text};`)
      lines.push(`--v2-text-text-muted: color-mix(in srgb, ${text} 68%, transparent);`)
      lines.push(`--v2-text-text-faint: color-mix(in srgb, ${text} 46%, transparent);`)
      lines.push(`--v2-icon-icon-muted: color-mix(in srgb, ${text} 68%, transparent);`)
      lines.push(`--v2-icon-icon-faint: color-mix(in srgb, ${text} 46%, transparent);`)
      lines.push(`--text-base: ${text};`)
      lines.push(`--text-strong: ${text};`)
      lines.push(`--text-weak: color-mix(in srgb, ${text} 68%, transparent);`)
      lines.push(`--text-weaker: color-mix(in srgb, ${text} 46%, transparent);`)
    }

    if (effectiveAccent) {
      const accentContrast = isDarkHex(effectiveAccent) ? "#ffffff" : "#111111"
      lines.push(`--v2-background-bg-accent: ${effectiveAccent};`)
      lines.push(`--v2-text-text-accent: ${effectiveAccent};`)
      lines.push(
        `--v2-text-text-accent-hover: color-mix(in srgb, ${effectiveAccent} 85%, ${effectiveIsDark ? "#ffffff" : "#000000"});`,
      )
      lines.push(`--v2-text-text-contrast: ${accentContrast};`)
      lines.push(`--v2-icon-icon-accent: ${effectiveAccent};`)
      lines.push(
        `--v2-icon-icon-accent-hover: color-mix(in srgb, ${effectiveAccent} 85%, ${effectiveIsDark ? "#ffffff" : "#000000"});`,
      )
      lines.push(`--v2-border-border-focus: ${effectiveAccent};`)
      lines.push(`--surface-interactive-base: ${effectiveAccent};`)
      lines.push(`--border-interactive-base: ${effectiveAccent};`)
    }

    if (border) {
      lines.push(`--v2-border-border-base: ${border};`)
      lines.push(`--v2-border-border-muted: color-mix(in srgb, ${border} 58%, transparent);`)
      lines.push(
        `--v2-border-border-strong: color-mix(in srgb, ${border} 88%, ${effectiveIsDark ? "#ffffff" : "#000000"} 12%);`,
      )
      lines.push(`--border-base: ${border};`)
      lines.push(`--border-weak-base: color-mix(in srgb, ${border} 70%, transparent);`)
      lines.push(`--border-weaker-base: color-mix(in srgb, ${border} 45%, transparent);`)
    }

    if (radius !== undefined) {
      const clamped = Math.max(0, Math.min(20, radius))
      lines.push(`--radius-xs: ${Math.max(0, Math.round(clamped * 0.35))}px;`)
      lines.push(`--radius-sm: ${Math.max(0, Math.round(clamped * 0.65))}px;`)
      lines.push(`--radius-md: ${clamped}px;`)
      lines.push(`--radius-lg: ${Math.round(clamped * 1.35)}px;`)
      lines.push(`--radius-xl: ${Math.round(clamped * 1.75)}px;`)
    }
  }

  if (input.hasBackground) {
    const baseOpacity = Math.round(Math.max(0.15, Math.min(1, input.panelOpacity)) * 100)
    const deepOpacity = Math.round(Math.max(10, baseOpacity * 0.45))
    const layerOpacity = Math.round(Math.min(96, Math.max(84, baseOpacity + 14)))

    const baseColor =
      surface ??
      (applyDefaultComfortPalette
        ? effectiveIsDark
          ? "#191c22"
          : "#f8f7f3"
        : resolveCssRef(v2Tokens["v2-background-bg-base"], v2Tokens, v1Tokens["background-base"]))
    const deepColor = surface
      ? `color-mix(in srgb, ${surface} 84%, ${effectiveIsDark ? "#000000" : "#ffffff"})`
      : applyDefaultComfortPalette
        ? effectiveIsDark
          ? "#13151a"
          : "#f3f2ed"
        : resolveCssRef(v2Tokens["v2-background-bg-deep"], v2Tokens, v1Tokens["background-base"])
    const layer01Color = applyDefaultComfortPalette
      ? effectiveIsDark
        ? "#20242c"
        : "#efeee9"
      : resolveCssRef(v2Tokens["v2-background-bg-layer-01"], v2Tokens, v1Tokens["surface-raised-base"])
    const layer02Color = applyDefaultComfortPalette
      ? effectiveIsDark
        ? "#262b34"
        : "#e6e4de"
      : resolveCssRef(v2Tokens["v2-background-bg-layer-02"], v2Tokens, v1Tokens["surface-raised-strong"])
    const layer03Color = applyDefaultComfortPalette
      ? effectiveIsDark
        ? "#2e3440"
        : "#dcdad3"
      : resolveCssRef(v2Tokens["v2-background-bg-layer-03"], v2Tokens, v1Tokens["surface-raised-stronger"])

    lines.push(`--v2-background-bg-base: color-mix(in srgb, ${baseColor} ${baseOpacity}%, transparent);`)
    lines.push(`--v2-background-bg-base-solid: ${baseColor};`)
    lines.push(`--v2-background-bg-deep: color-mix(in srgb, ${deepColor} ${deepOpacity}%, transparent);`)
    lines.push(`--background-base: color-mix(in srgb, ${baseColor} ${baseOpacity}%, transparent);`)
    lines.push(`--background-weak: color-mix(in srgb, ${v1Tokens["background-weak"]} ${baseOpacity}%, transparent);`)
    lines.push(
      `--background-strong: color-mix(in srgb, ${v1Tokens["background-strong"]} ${Math.min(100, baseOpacity + 8)}%, transparent);`,
    )
    lines.push(
      `--background-stronger: color-mix(in srgb, ${v1Tokens["background-stronger"]} ${Math.min(100, baseOpacity + 12)}%, transparent);`,
    )
    lines.push(`--v2-background-bg-layer-01: color-mix(in srgb, ${layer01Color} ${layerOpacity}%, transparent);`)
    lines.push(`--v2-background-bg-layer-02: color-mix(in srgb, ${layer02Color} ${layerOpacity}%, transparent);`)
    lines.push(`--v2-background-bg-layer-03: color-mix(in srgb, ${layer03Color} ${layerOpacity}%, transparent);`)
    lines.push(`--surface-raised-strong: color-mix(in srgb, ${v1Tokens["surface-raised-strong"]} ${layerOpacity}%, transparent);`)
    lines.push(`--surface-float-base: color-mix(in srgb, ${v1Tokens["surface-float-base"]} ${layerOpacity}%, transparent);`)
    lines.push(
      `--surface-raised-stronger-non-alpha: color-mix(in srgb, ${v1Tokens["surface-raised-stronger-non-alpha"]} ${layerOpacity}%, transparent);`,
    )
  }

  if (userBubbleBg) {
    lines.push(`--oc-chat-user-bg: ${userBubbleBg};`)
  }

  if (assistantBubbleBg) {
    lines.push(`--oc-chat-assistant-bg: ${assistantBubbleBg};`)
  }

  return `:root {\n  ${lines.join("\n  ")}\n}`
}
