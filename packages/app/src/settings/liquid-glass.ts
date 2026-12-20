import type { LiquidGlassSetting } from "./model"

const SVG_NS = "http://www.w3.org/2000/svg"
const XLINK_NS = "http://www.w3.org/1999/xlink"
const LIQUID_GLASS_SVG_ID = "oc-liquid-glass-svg"
const PANEL_FILTER_ID = "oc-liquid-glass-panel"
const BUTTON_FILTER_ID = "oc-liquid-glass-button"

const cachedMaps = new Map<string, string>()

export function isLiquidGlassEnabled(setting: LiquidGlassSetting): boolean {
  return Boolean(setting.enabled)
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function sdRoundedRect(x: number, y: number, halfWidth: number, halfHeight: number, radius: number): number {
  const cornerX = Math.abs(x) - (halfWidth - radius)
  const cornerY = Math.abs(y) - (halfHeight - radius)
  const outside = Math.hypot(Math.max(cornerX, 0), Math.max(cornerY, 0)) - radius
  const inside = Math.min(Math.max(cornerX, cornerY), 0)

  return outside + inside
}

function gradSdRoundedRect(
  x: number,
  y: number,
  halfWidth: number,
  halfHeight: number,
  radius: number,
): readonly [number, number] {
  const cornerX = Math.abs(x) - (halfWidth - radius)
  const cornerY = Math.abs(y) - (halfHeight - radius)
  const sx = x >= 0 ? 1 : -1
  const sy = y >= 0 ? 1 : -1

  if (cornerX >= 0 || cornerY >= 0) {
    const ox = Math.max(cornerX, 0)
    const oy = Math.max(cornerY, 0)
    const len = Math.hypot(ox, oy)

    if (len <= 1e-6) return [0, 0]

    return [(sx * ox) / len, (sy * oy) / len]
  }

  if (cornerY <= cornerX) return [sx, 0]

  return [0, sy]
}

function circleMap(x: number): number {
  return 1 - Math.sqrt(Math.max(0, 1 - x * x))
}

// Verbatim port of Kyant0/AndroidLiquidGlass Shaders.kt (`RoundedRectRefractionShaderString` / dispersion).
export function sampleRoundedRectLensOffset(
  nx: number,
  ny: number,
  radius = 0.22,
  refractionHeight = 0.26,
  depthEffect = false,
): readonly [number, number] {
  const half = 1
  const sd = sdRoundedRect(nx, ny, half, half, radius)

  if (sd > 0 || -sd >= refractionHeight) return [0, 0]

  const clippedSd = Math.min(sd, 0)
  const circle = circleMap(1 - -clippedSd / refractionHeight)
  const gradRadius = Math.min(radius * 1.5, half)
  const [gx, gy] = gradSdRoundedRect(nx, ny, half, half, gradRadius)
  const centerLen = Math.hypot(nx, ny)
  const dx = depthEffect && centerLen > 1e-6 ? nx / centerLen : 0
  const dy = depthEffect && centerLen > 1e-6 ? ny / centerLen : 0
  const vx = gx + dx
  const vy = gy + dy
  const vLen = Math.hypot(vx, vy)

  if (vLen <= 1e-6) return [0, 0]

  return [-(circle * vx) / vLen, -(circle * vy) / vLen]
}

function buildDisplacementMapPng(input: {
  readonly width: number
  readonly height: number
  readonly radius: number
  readonly refractionHeight: number
  readonly refractionAmount: number
  readonly depthEffect: boolean
  readonly chromaBandScale: number
}): { readonly url: string; readonly maxShift: number } | undefined {
  if (typeof document === "undefined") return undefined

  const maxShift = Math.max(1, input.refractionAmount * (1 + Math.abs(input.chromaBandScale)))
  const cacheKey = [
    input.width,
    input.height,
    input.radius,
    input.refractionHeight.toFixed(2),
    input.refractionAmount.toFixed(2),
    input.depthEffect ? "1" : "0",
    input.chromaBandScale.toFixed(3),
  ].join("|")

  const cached = cachedMaps.get(cacheKey)

  if (cached) return { url: cached, maxShift }

  const canvas = document.createElement("canvas")

  canvas.width = input.width
  canvas.height = input.height

  const ctx = canvas.getContext("2d")

  if (!ctx) return undefined

  const imageData = ctx.createImageData(input.width, input.height)
  const data = imageData.data
  const halfW = input.width * 0.5
  const halfH = input.height * 0.5
  const gradRadius = Math.min(input.radius * 1.5, Math.min(halfW, halfH))
  const depthWeight = input.depthEffect ? 1 : 0

  for (let py = 0; py < input.height; py++) {
    const cy = py + 0.5 - halfH

    for (let px = 0; px < input.width; px++) {
      const cx = px + 0.5 - halfW
      const sd = sdRoundedRect(cx, cy, halfW, halfH, input.radius)
      const idx = (py * input.width + px) * 4

      if (sd > 0 || -sd >= input.refractionHeight) {
        data[idx] = 128
        data[idx + 1] = 128
        data[idx + 2] = 128
        data[idx + 3] = 255
        continue
      }

      const clippedSd = Math.min(sd, 0)
      const d = circleMap(1 - -clippedSd / input.refractionHeight) * -input.refractionAmount
      const [gx, gy] = gradSdRoundedRect(cx, cy, halfW, halfH, gradRadius)
      const cLen = Math.hypot(cx, cy)
      const dx = depthWeight > 0 && cLen > 1e-6 ? cx / cLen : 0
      const dy = depthWeight > 0 && cLen > 1e-6 ? cy / cLen : 0
      const vx = gx + depthWeight * dx
      const vy = gy + depthWeight * dy
      const vLen = Math.hypot(vx, vy)

      if (vLen <= 1e-6) {
        data[idx] = 128
        data[idx + 1] = 128
        data[idx + 2] = 128
        data[idx + 3] = 255
        continue
      }

      const dispFactor = 1 + input.chromaBandScale * ((cx * cy) / (halfW * halfH))
      const shiftX = (d * (vx / vLen)) * dispFactor
      const shiftY = (d * (vy / vLen)) * dispFactor

      data[idx] = Math.round(clamp(128 + (shiftX / maxShift) * 127, 0, 255))
      data[idx + 1] = Math.round(clamp(128 + (shiftY / maxShift) * 127, 0, 255))
      data[idx + 2] = 128
      data[idx + 3] = 255
    }
  }

  ctx.putImageData(imageData, 0, 0)

  const url = canvas.toDataURL("image/png")

  cachedMaps.set(cacheKey, url)

  if (cachedMaps.size > 24) {
    const oldest = cachedMaps.keys().next().value

    if (oldest) cachedMaps.delete(oldest)
  }

  return { url, maxShift }
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: readonly (readonly [string, string])[],
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag)

  for (const [key, value] of attrs) {
    element.setAttribute(key, value)
  }

  return element
}

function appendLensFilter(
  defs: SVGDefsElement,
  input: {
    readonly id: string
    readonly width: number
    readonly height: number
    readonly radius: number
    readonly refractionHeight: number
    readonly refractionAmount: number
    readonly depthEffect: boolean
    readonly dispersion: number
    readonly obbScaleFactor: number
  },
): boolean {
  const filter = createSvgElement("filter", [
    ["id", input.id],
    ["x", "0"],
    ["y", "0"],
    ["width", "1"],
    ["height", "1"],
    ["filterUnits", "objectBoundingBox"],
    ["primitiveUnits", "objectBoundingBox"],
    ["color-interpolation-filters", "sRGB"],
  ])

  const appendImage = (url: string, result: string) => {
    const feImage = createSvgElement("feImage", [
      ["x", "0"],
      ["y", "0"],
      ["width", "1"],
      ["height", "1"],
      ["preserveAspectRatio", "none"],
      ["result", result],
    ])

    feImage.setAttribute("href", url)
    feImage.setAttributeNS(XLINK_NS, "xlink:href", url)
    filter.appendChild(feImage)
  }

  if (input.dispersion <= 0.02) {
    const map = buildDisplacementMapPng({
      width: input.width,
      height: input.height,
      radius: input.radius,
      refractionHeight: input.refractionHeight,
      refractionAmount: input.refractionAmount,
      depthEffect: input.depthEffect,
      chromaBandScale: 0,
    })

    if (!map) return false

    const scale = (map.maxShift * input.obbScaleFactor).toFixed(4)

    appendImage(map.url, "map0")
    filter.appendChild(
      createSvgElement("feDisplacementMap", [
        ["in", "SourceGraphic"],
        ["in2", "map0"],
        ["scale", scale],
        ["xChannelSelector", "R"],
        ["yChannelSelector", "G"],
      ]),
    )
    defs.appendChild(filter)

    return true
  }

  // Matches Shaders.kt corner dispersion profile ((cx * cy) / (hx * hy)) split into RGB planes.
  const bands = [
    { k: input.dispersion * 0.75, matrix: "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0", result: "rOnly" },
    { k: 0, matrix: "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0", result: "gOnly" },
    { k: -input.dispersion * 0.75, matrix: "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0", result: "bOnly" },
  ] as const

  for (let index = 0; index < bands.length; index++) {
    const band = bands[index]!
    const map = buildDisplacementMapPng({
      width: input.width,
      height: input.height,
      radius: input.radius,
      refractionHeight: input.refractionHeight,
      refractionAmount: input.refractionAmount,
      depthEffect: input.depthEffect,
      chromaBandScale: band.k,
    })

    if (!map) return false

    const mapName = `map${index}`
    const dispName = `disp${index}`
    const scale = (map.maxShift * input.obbScaleFactor).toFixed(4)

    appendImage(map.url, mapName)
    filter.appendChild(
      createSvgElement("feDisplacementMap", [
        ["in", "SourceGraphic"],
        ["in2", mapName],
        ["scale", scale],
        ["xChannelSelector", "R"],
        ["yChannelSelector", "G"],
        ["result", dispName],
      ]),
    )
    filter.appendChild(
      createSvgElement("feColorMatrix", [
        ["in", dispName],
        ["type", "matrix"],
        ["values", band.matrix],
        ["result", band.result],
      ]),
    )
  }

  filter.appendChild(
    createSvgElement("feBlend", [
      ["in", "rOnly"],
      ["in2", "gOnly"],
      ["mode", "screen"],
      ["result", "rgOnly"],
    ]),
  )
  filter.appendChild(
    createSvgElement("feBlend", [
      ["in", "rgOnly"],
      ["in2", "bOnly"],
      ["mode", "screen"],
    ]),
  )
  defs.appendChild(filter)

  return true
}

export function removeLiquidGlassSvgFilter(): void {
  if (typeof document === "undefined") return

  const existing = document.getElementById(LIQUID_GLASS_SVG_ID)

  if (existing) existing.remove()
}

export function syncLiquidGlassSvgFilter(setting: LiquidGlassSetting): void {
  if (typeof document === "undefined") return

  if (!isLiquidGlassEnabled(setting)) {
    removeLiquidGlassSvgFilter()
    return
  }

  const refractionAmount = clamp(setting.refraction, 0, 64)

  if (refractionAmount <= 0) {
    removeLiquidGlassSvgFilter()
    return
  }

  const refractionHeight = clamp(setting.refractionHeight ?? 16, 4, 48)
  const depthEffect = Boolean(setting.depthEffect)
  const dispersion = clamp(setting.dispersion, 0, 1)

  const existing = document.getElementById(LIQUID_GLASS_SVG_ID)
  const svg = existing instanceof SVGSVGElement ? existing : document.createElementNS(SVG_NS, "svg")

  if (!(existing instanceof SVGSVGElement)) {
    svg.id = LIQUID_GLASS_SVG_ID
    svg.setAttribute("aria-hidden", "true")
    svg.style.position = "fixed"
    svg.style.width = "0"
    svg.style.height = "0"
    svg.style.pointerEvents = "none"
    svg.style.opacity = "0"
    document.body.appendChild(svg)
  }

  const defs = createSvgElement("defs", [])

  // Composer panel lens (GlassPlaygroundContent defaults: 16dp height, 32dp amount).
  const panelOk = appendLensFilter(defs, {
    id: PANEL_FILTER_ID,
    width: 380,
    height: 64,
    radius: 8,
    refractionHeight: clamp(refractionHeight * 0.75, 4, 24),
    refractionAmount: refractionAmount * 0.75,
    depthEffect,
    dispersion,
    obbScaleFactor: 0.0028,
  })

  // Capsule button lens (LiquidButton defaults: 12dp height, 24dp amount).
  const buttonOk = appendLensFilter(defs, {
    id: BUTTON_FILTER_ID,
    width: 140,
    height: 32,
    radius: 16,
    refractionHeight: clamp(refractionHeight * 0.75, 4, 15),
    refractionAmount: refractionAmount * 0.75,
    depthEffect,
    dispersion: dispersion * 0.65,
    obbScaleFactor: 0.0052,
  })

  if (!panelOk || !buttonOk) {
    removeLiquidGlassSvgFilter()
    return
  }

  svg.replaceChildren(defs)
}

export function computeLiquidGlassCssVars(input: {
  setting: LiquidGlassSetting
  isDark: boolean
}): string[] {
  if (!isLiquidGlassEnabled(input.setting)) return []

  const panelBlur = Math.round(clamp(input.setting.blur, 0, 32))
  const buttonBlur = Math.max(0, Math.round(panelBlur * 0.5))
  const refraction = Math.round(clamp(input.setting.refraction, 0, 64))
  const refractionHeight = Math.round(clamp(input.setting.refractionHeight ?? 16, 4, 48))
  const vibrancy = Number(clamp(input.setting.vibrancy, 1, 2.4).toFixed(2))
  const highlight = clamp(input.setting.highlight, 0, 1)
  const dispersion = clamp(input.setting.dispersion, 0, 1)
  const tintOpacity = clamp(input.setting.tintOpacity, 0.05, 0.65)

  // HighlightStyle.Default: White * alpha (default 0.5) blended with Plus along 45deg bevel normals.
  const rimPeakAlpha = Number(clamp(highlight, 0, 1).toFixed(3))
  const rimMidAlpha = Number((rimPeakAlpha * 0.22).toFixed(3))
  const panelSurface = input.isDark
    ? `rgba(18, 18, 18, ${tintOpacity.toFixed(2)})`
    : `rgba(255, 255, 255, ${tintOpacity.toFixed(2)})`
  const buttonSurface = input.isDark
    ? `rgba(255, 255, 255, ${clamp(tintOpacity * 0.26, 0.04, 0.22).toFixed(3)})`
    : `rgba(255, 255, 255, ${clamp(tintOpacity * 0.72, 0.16, 0.55).toFixed(3)})`

  return [
    `--lg-blur: ${panelBlur}px;`,
    `--lg-button-blur: ${buttonBlur}px;`,
    `--lg-refraction: ${refraction};`,
    `--lg-refraction-height: ${refractionHeight};`,
    `--lg-vibrancy: ${vibrancy};`,
    `--lg-highlight: ${highlight.toFixed(2)};`,
    `--lg-dispersion: ${dispersion.toFixed(2)};`,
    `--lg-panel-surface: ${panelSurface};`,
    `--lg-button-surface: ${buttonSurface};`,
    `--lg-rim-peak: rgba(255, 255, 255, ${rimPeakAlpha});`,
    `--lg-rim-mid: rgba(255, 255, 255, ${rimMidAlpha});`,
    `--lg-shadow: 0 4px 24px rgba(0, 0, 0, ${input.isDark ? "0.22" : "0.10"});`,
  ]
}
