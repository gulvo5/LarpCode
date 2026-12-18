import type { LiquidGlassPreset, LiquidGlassSetting } from "./model"

export type ActiveLiquidGlassPreset = Exclude<LiquidGlassPreset, "off">

export const LIQUID_GLASS_PRESETS: readonly {
  readonly id: LiquidGlassPreset
  readonly blur: number
  readonly vibrancy: number
  readonly highlight: number
  readonly dispersion: number
  readonly tintOpacity: number
}[] = [
  {
    id: "off",
    blur: 0,
    vibrancy: 1,
    highlight: 0,
    dispersion: 0,
    tintOpacity: 0.72,
  },
  {
    // Matches Kyant0/AndroidLiquidGlass Blur(32f) + vibrancy(1.5f) + Highlight.Default
    id: "frosted",
    blur: 26,
    vibrancy: 1.5,
    highlight: 0.48,
    dispersion: 0.16,
    tintOpacity: 0.56,
  },
  {
    id: "clear",
    blur: 14,
    vibrancy: 1.72,
    highlight: 0.68,
    dispersion: 0.34,
    tintOpacity: 0.32,
  },
  {
    id: "crystal",
    blur: 30,
    vibrancy: 1.85,
    highlight: 0.85,
    dispersion: 0.58,
    tintOpacity: 0.4,
  },
  {
    // Echoes RoundedRectRefractionWithDispersionShader chromatic aberration balance
    id: "chromatic",
    blur: 20,
    vibrancy: 1.95,
    highlight: 0.76,
    dispersion: 0.92,
    tintOpacity: 0.36,
  },
] as const

export function getLiquidGlassPresetValues(preset: LiquidGlassPreset): LiquidGlassSetting {
  const found = LIQUID_GLASS_PRESETS.find((item) => item.id === preset) ?? LIQUID_GLASS_PRESETS[0]

  return {
    preset: found.id,
    blur: found.blur,
    vibrancy: found.vibrancy,
    highlight: found.highlight,
    dispersion: found.dispersion,
    tintOpacity: found.tintOpacity,
  }
}

export function isLiquidGlassEnabled(setting: LiquidGlassSetting): boolean {
  if (setting.preset === "off") return false

  return setting.blur > 0 || setting.highlight > 0 || setting.dispersion > 0
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function computeLiquidGlassCssVars(input: {
  setting: LiquidGlassSetting
  isDark: boolean
}): string[] {
  if (!isLiquidGlassEnabled(input.setting)) return []

  const blur = Math.round(clamp(input.setting.blur, 0, 48))
  const vibrancy = Number(clamp(input.setting.vibrancy, 1, 2.4).toFixed(2))
  const highlight = clamp(input.setting.highlight, 0, 1)
  const dispersion = clamp(input.setting.dispersion, 0, 1)
  const tintOpacity = clamp(input.setting.tintOpacity, 0.12, 0.92)

  const rimTopAlpha = Number(((input.isDark ? 0.34 : 0.72) * highlight).toFixed(3))
  const rimSideAlpha = Number(((input.isDark ? 0.18 : 0.45) * highlight).toFixed(3))
  const rimBottomAlpha = Number(((input.isDark ? 0.14 : 0.24) * highlight).toFixed(3))
  const sheenAlpha = Number(((input.isDark ? 0.09 : 0.32) * highlight).toFixed(3))
  const dispAlphaA = Number((0.28 * dispersion).toFixed(3))
  const dispAlphaB = Number((0.24 * dispersion).toFixed(3))
  const contrast = Number((1 + highlight * 0.06 + (vibrancy - 1) * 0.03).toFixed(3))
  const brightness = input.isDark ? Number((1 + highlight * 0.04).toFixed(3)) : 1.02

  return [
    `--lg-blur: ${blur}px;`,
    `--lg-vibrancy: ${vibrancy};`,
    `--lg-contrast: ${contrast};`,
    `--lg-brightness: ${brightness};`,
    `--lg-highlight: ${highlight.toFixed(2)};`,
    `--lg-dispersion: ${dispersion.toFixed(2)};`,
    `--lg-panel-alpha: ${Math.round(tintOpacity * 100)}%;`,
    `--lg-panel-strong-alpha: ${Math.round(Math.min(0.94, tintOpacity + 0.14) * 100)}%;`,
    `--lg-rim-top: rgba(255, 255, 255, ${rimTopAlpha});`,
    `--lg-rim-side: rgba(255, 255, 255, ${rimSideAlpha});`,
    `--lg-rim-bottom: rgba(255, 255, 255, ${rimBottomAlpha});`,
    `--lg-sheen: rgba(255, 255, 255, ${sheenAlpha});`,
    `--lg-disp-a: rgba(92, 225, 255, ${dispAlphaA});`,
    `--lg-disp-b: rgba(244, 114, 182, ${dispAlphaB});`,
  ]
}
