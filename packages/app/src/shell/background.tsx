import { createMemo, Show } from "solid-js"
import { AsciiBackground, isActiveAsciiBackgroundPieceId } from "@opencode/ui/ascii-background"
import { parseHexColor } from "@/settings/custom-appearance"
import { useSettings } from "@/settings/model"
import "./background.css"

export function sanitizeBackgroundImageUrl(value: string | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("blob:")
  ) {
    return trimmed
  }
  return undefined
}

export function formatCssUrl(url: string): string {
  return `url("${url.replace(/["\\]/g, "\\$&")}")`
}

export function isProceduralBackground(kind: string): kind is "aurora" | "mesh" | "grain" {
  return kind === "aurora" || kind === "mesh" || kind === "grain"
}

export function AppBackground() {
  const settings = useSettings()
  const background = createMemo(() => settings.appearance.background())
  const customTheme = createMemo(() => settings.appearance.customTheme())

  const asciiPiece = createMemo(() => {
    const kind = background().kind
    if (isActiveAsciiBackgroundPieceId(kind)) return kind
    return undefined
  })

  const imageUrl = createMemo(() => {
    const bg = background()
    if (bg.kind !== "image") return undefined
    return sanitizeBackgroundImageUrl(bg.image)
  })

  const proceduralKind = createMemo(() => {
    const kind = background().kind
    if (isProceduralBackground(kind)) return kind
    return undefined
  })

  const active = createMemo(() => {
    const bg = background()
    if (bg.kind === "none") return false
    if (bg.kind === "solid") return true
    if (proceduralKind() !== undefined) return true
    if (bg.kind === "image") return imageUrl() !== undefined
    return asciiPiece() !== undefined
  })

  const solidColor = createMemo(() => parseHexColor(background().color) ?? "#0b0d13")

  const stageStyle = createMemo(() => {
    const blur = background().blur
    if (blur <= 0) return undefined
    return {
      filter: `blur(${blur}px)`,
      transform: `scale(${1 + blur * 0.008})`,
    }
  })

  const shaderVars = createMemo(() => {
    const accent = parseHexColor(customTheme().accent) ?? "var(--v2-background-bg-accent)"
    const secondary = parseHexColor(customTheme().secondary) ?? "var(--v2-text-text-accent)"
    return {
      "--bg-shader-base": solidColor(),
      "--bg-shader-accent": accent,
      "--bg-shader-secondary": secondary,
    }
  })

  return (
    <Show when={active()}>
      <div class="app-background-host" aria-hidden="true">
        <div class="app-background-stage" style={stageStyle()}>
          <Show when={asciiPiece()}>
            {(piece) => <AsciiBackground piece={piece()} class="app-background-media" />}
          </Show>
          <Show when={proceduralKind()}>
            {(shader) => <div class="app-background-media app-background-shader" data-shader={shader()} style={shaderVars()} />}
          </Show>
          <Show when={background().kind === "solid"}>
            <div class="app-background-media" style={{ background: solidColor() }} />
          </Show>
          <Show when={imageUrl()}>
            {(url) => (
              <div
                class="app-background-media app-background-image"
                style={{
                  "background-image": formatCssUrl(url()),
                  "background-color": solidColor(),
                }}
              />
            )}
          </Show>
        </div>
        <div class="app-background-scrim" style={{ opacity: String(background().dim) }} />
      </div>
    </Show>
  )
}
