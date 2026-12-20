import { Option, Schema } from "effect"
import { parseHexColor } from "./custom-theme-css"
import { BACKGROUND_KINDS, type AppearanceBackgroundSetting, type CustomThemeSetting } from "./model"

const themeBundleSchema = Schema.Struct({
  version: Schema.Literal(1),
  name: Schema.optional(Schema.String),
  customTheme: Schema.optional(
    Schema.Struct({
      surface: Schema.optional(Schema.String),
      text: Schema.optional(Schema.String),
      accent: Schema.optional(Schema.String),
      secondary: Schema.optional(Schema.String),
      border: Schema.optional(Schema.String),
      radius: Schema.optional(Schema.Number),
    }),
  ),
  background: Schema.optional(
    Schema.Struct({
      kind: Schema.optional(Schema.Literals(BACKGROUND_KINDS)),
      color: Schema.optional(Schema.String),
      image: Schema.optional(Schema.String),
      dim: Schema.optional(Schema.Number),
      blur: Schema.optional(Schema.Number),
      panelOpacity: Schema.optional(Schema.Number),
    }),
  ),
})

export type ThemeBundle = Schema.Schema.Type<typeof themeBundleSchema>

const decodeThemeBundleJson = Schema.decodeUnknownOption(Schema.fromJsonString(themeBundleSchema))

export function serializeThemeBundle(input: {
  name?: string
  customTheme: CustomThemeSetting
  background: AppearanceBackgroundSetting
}): string {
  const imageValue = input.background.image.startsWith("data:") ? "" : input.background.image
  const background: NonNullable<ThemeBundle["background"]> = {
    kind: input.background.kind,
    color: input.background.color,
    dim: input.background.dim,
    blur: input.background.blur,
    panelOpacity: input.background.panelOpacity,
    ...(imageValue ? { image: imageValue } : {}),
  }

  const payload: ThemeBundle = {
    version: 1,
    customTheme: input.customTheme,
    background,
    ...(input.name ? { name: input.name } : {}),
  }

  return JSON.stringify(payload, null, 2)
}

export function parseThemeBundle(raw: string): ThemeBundle | undefined {
  const decoded = decodeThemeBundleJson(raw.trim())
  if (Option.isNone(decoded)) return undefined

  const value = decoded.value
  const colors = value.customTheme
  let sanitizedColors: CustomThemeSetting | undefined

  if (colors) {
    const next: CustomThemeSetting = {}
    const surface = parseHexColor(colors.surface)
    const text = parseHexColor(colors.text)
    const accent = parseHexColor(colors.accent)
    const secondary = parseHexColor(colors.secondary)
    const border = parseHexColor(colors.border)

    if (surface) next.surface = surface
    if (text) next.text = text
    if (accent) next.accent = accent
    if (secondary) next.secondary = secondary
    if (border) next.border = border
    if (colors.radius !== undefined && Number.isFinite(colors.radius)) {
      next.radius = Math.max(0, Math.min(20, Math.round(colors.radius)))
    }
    sanitizedColors = next
  }

  return {
    version: 1,
    name: value.name,
    customTheme: sanitizedColors,
    background: value.background,
  }
}
