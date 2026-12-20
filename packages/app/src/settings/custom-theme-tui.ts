import {
  resolveThemeVariant,
  type ColorValue,
  type HexColor,
  type ResolvedTheme,
  type ThemePaletteColors,
  type ThemeSeedColors,
  type ThemeVariant,
} from "@opencode/ui/theme"
import { parseHexColor } from "./custom-theme-css"
import type { CustomThemeSetting } from "./model"

function isHexColor(value: ColorValue): value is HexColor {
  return !value.startsWith("var(--")
}

function resolveHex(value: ColorValue | undefined, tokens: ResolvedTheme, fallback: HexColor): HexColor {
  if (!value) return fallback
  if (isHexColor(value)) return value
  const key = value.slice(6, -1)
  return resolveHex(tokens[key], tokens, fallback)
}

function variantWithOverrides(base: ThemeVariant, colors: CustomThemeSetting): ThemeVariant {
  const surface = parseHexColor(colors.surface)
  const text = parseHexColor(colors.text)
  const accent = parseHexColor(colors.accent)
  const secondary = parseHexColor(colors.secondary)
  const border = parseHexColor(colors.border)

  const filteredOverrides = base.overrides
    ? Object.fromEntries(
        Object.entries(base.overrides).filter(([key]) => {
          if (surface && (key.startsWith("background-") || key.startsWith("surface-"))) return false
          if (text && (key.startsWith("text-") || key.startsWith("icon-"))) return false
          if ((accent || secondary) && (key.includes("interactive") || key.startsWith("surface-brand"))) return false
          if (border && key.startsWith("border-")) return false
          return true
        }),
      )
    : undefined

  if ("palette" in base && base.palette) {
    const palette: ThemePaletteColors = {
      ...base.palette,
      neutral: surface ?? base.palette.neutral,
      ink: text ?? base.palette.ink,
      interactive: accent ?? base.palette.interactive,
      primary: secondary ?? accent ?? base.palette.primary,
    }
    return { palette, overrides: filteredOverrides }
  }

  const seeds: ThemeSeedColors = {
    ...base.seeds,
    neutral: surface ?? base.seeds.neutral,
    interactive: accent ?? base.seeds.interactive,
    primary: secondary ?? accent ?? base.seeds.primary,
  }
  return { seeds, overrides: filteredOverrides }
}

export function buildTuiCustomThemeJson(input: {
  darkBase: ThemeVariant
  lightBase: ThemeVariant
  customTheme: CustomThemeSetting
}): string {
  const darkTokens = resolveThemeVariant(variantWithOverrides(input.darkBase, input.customTheme), true)
  const lightTokens = resolveThemeVariant(variantWithOverrides(input.lightBase, input.customTheme), false)

  const customSurface = parseHexColor(input.customTheme.surface)
  const customText = parseHexColor(input.customTheme.text)
  const customAccent = parseHexColor(input.customTheme.accent)
  const customSecondary = parseHexColor(input.customTheme.secondary)
  const customBorder = parseHexColor(input.customTheme.border)

  const pair = (token: string, fallbackDark: HexColor, fallbackLight: HexColor, fixed?: HexColor) => ({
    dark: fixed ?? resolveHex(darkTokens[token], darkTokens, fallbackDark),
    light: fixed ?? resolveHex(lightTokens[token], lightTokens, fallbackLight),
  })

  const theme = {
    primary: pair("surface-interactive-base", "#38bdf8", "#2563eb", customAccent),
    secondary: pair("surface-brand-base", "#fab283", "#0f766e", customSecondary ?? customAccent),
    accent: pair("text-interactive-base", "#38bdf8", "#2563eb", customAccent),
    error: pair("text-diff-delete-base", "#fc533a", "#dc2626"),
    warning: pair("surface-warning-strong", "#fcd53a", "#d97706"),
    success: pair("text-diff-add-base", "#12c905", "#16a34a"),
    info: pair("surface-info-strong", "#edb2f1", "#0284c7"),
    text: pair("text-strong", "#f1ece8", "#18181b", customText),
    textMuted: pair("text-weak", "#9a9590", "#52525b"),
    background: pair("background-base", "#131010", "#f8f7f4", customSurface),
    backgroundPanel: pair("surface-raised-base", "#1a1717", "#efede8"),
    backgroundElement: pair("surface-base", "#242020", "#e6e3dc"),
    border: pair("border-base", "#2b2828", "#d4d4d8", customBorder),
    borderActive: pair("border-interactive-base", "#38bdf8", "#2563eb", customAccent),
    borderSubtle: pair("border-weak-base", "#201e1e", "#e4e4e7", customBorder),
    diffAdded: pair("text-diff-add-base", "#4fd6be", "#16a34a"),
    diffRemoved: pair("text-diff-delete-base", "#fc533a", "#dc2626"),
    diffContext: pair("text-weak", "#8a8580", "#52525b"),
    diffHunkHeader: pair("text-interactive-base", "#38bdf8", "#2563eb", customAccent),
    diffHighlightAdded: pair("text-diff-add-base", "#86efac", "#15803d"),
    diffHighlightRemoved: pair("text-diff-delete-base", "#fca5a5", "#b91c1c"),
    diffAddedBg: pair("surface-diff-add-base", "#13261a", "#dcfce7"),
    diffRemovedBg: pair("surface-diff-delete-base", "#2b1414", "#fee2e2"),
    diffContextBg: pair("surface-base", "#1a1717", "#efede8"),
    diffLineNumber: pair("text-weaker", "#6e6a66", "#71717a"),
    diffAddedLineNumberBg: pair("surface-diff-add-weak", "#0f1e14", "#bbf7d0"),
    diffRemovedLineNumberBg: pair("surface-diff-delete-weak", "#201010", "#fecaca"),
    markdownText: pair("text-base", "#e5e0db", "#27272a", customText),
    markdownHeading: pair("text-strong", "#f1ece8", "#18181b", customAccent ?? customText),
    markdownLink: pair("text-interactive-base", "#38bdf8", "#2563eb", customAccent),
    markdownLinkText: pair("text-interactive-base", "#7dd3fc", "#1d4ed8", customAccent),
    markdownCode: pair("syntax-string", "#a7f3d0", "#047857"),
    markdownBlockQuote: pair("text-weak", "#9a9590", "#52525b"),
    markdownEmph: pair("syntax-keyword", "#fde68a", "#b45309"),
    markdownStrong: pair("text-strong", "#f1ece8", "#18181b", customText),
    markdownHorizontalRule: pair("border-base", "#2b2828", "#d4d4d8", customBorder),
    markdownListItem: pair("text-interactive-base", "#38bdf8", "#2563eb", customAccent),
    markdownListEnumeration: pair("text-interactive-base", "#7dd3fc", "#1d4ed8", customSecondary ?? customAccent),
    markdownImage: pair("text-interactive-base", "#38bdf8", "#2563eb", customAccent),
    markdownImageText: pair("text-weak", "#9a9590", "#52525b"),
    markdownCodeBlock: pair("text-base", "#e5e0db", "#27272a", customText),
    syntaxComment: pair("syntax-comment", "#6e6a66", "#71717a"),
    syntaxKeyword: pair("syntax-keyword", "#c084fc", "#7c3aed"),
    syntaxFunction: pair("syntax-property", "#60a5fa", "#2563eb"),
    syntaxVariable: pair("syntax-variable", "#f1ece8", "#18181b", customText),
    syntaxString: pair("syntax-string", "#34d399", "#059669"),
    syntaxNumber: pair("syntax-primitive", "#fbbf24", "#d97706"),
    syntaxType: pair("syntax-type", "#38bdf8", "#0284c7"),
    syntaxOperator: pair("syntax-operator", "#93c5fd", "#1d4ed8"),
    syntaxPunctuation: pair("syntax-punctuation", "#d4d4d8", "#3f3f46"),
  }

  return JSON.stringify(
    {
      $schema: "https://opencode.ai/theme.json",
      theme,
    },
    null,
    2,
  )
}
