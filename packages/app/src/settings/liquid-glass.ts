import type { LiquidGlassSetting } from "./model"

const SVG_NS = "http://www.w3.org/2000/svg"
const XLINK_NS = "http://www.w3.org/1999/xlink"
const LIQUID_GLASS_SVG_ID = "oc-liquid-glass-svg"
const PANEL_FILTER_ID = "oc-liquid-glass-panel"
const BUTTON_FILTER_ID = "oc-liquid-glass-button"

const CARD_SELECTOR = '[data-component="composer"], .welcome-glass-square[data-glass="true"], [data-liquid-glass-surface="card"]'
const BUTTON_SELECTOR =
  '[data-component="button-v2"], [data-component="icon-button-v2"]:not(.composer-submit-custom), [data-component="split-button-v2"], [data-composer-pill], button.settings-preset-chip, .profile-chip'
const TARGET_SELECTOR = `${CARD_SELECTOR}, ${BUTTON_SELECTOR}`

type CornerRadii = readonly [number, number, number, number]
type TargetRole = "card" | "button"

type FilterSpec = {
  readonly id: string
  readonly width: number
  readonly height: number
  readonly radii: CornerRadii
  readonly refractionHeight: number
  readonly refractionAmount: number
  readonly depthEffect: boolean
  readonly dispersion: number
}

const cachedMaps = new Map<string, string>()
const activeElementFilters = new Map<HTMLElement, string>()
const builtFilters = new Map<string, SVGFilterElement>()

let activeSetting: LiquidGlassSetting | undefined
let activeSignature = ""
let resizeObserver: ResizeObserver | undefined
let mutationObserver: MutationObserver | undefined
let resyncFrame: number | undefined

export function isLiquidGlassEnabled(setting: LiquidGlassSetting): boolean {
  return Boolean(setting.enabled)
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function radiusAt(x: number, y: number, radii: CornerRadii): number {
  if (x >= 0) return y <= 0 ? radii[1] : radii[2]
  return y <= 0 ? radii[0] : radii[3]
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
  readonly radii: CornerRadii
  readonly refractionHeight: number
  readonly refractionAmount: number
  readonly depthEffect: boolean
  readonly chromaBandScale: number
}): { readonly url: string; readonly maxShift: number } | undefined {
  if (typeof document === "undefined") return undefined

  const maxShift = Math.max(1, input.refractionAmount * (1 + Math.abs(input.chromaBandScale) * 1.1))
  const cacheKey = [
    input.width,
    input.height,
    input.radii.join(","),
    input.refractionHeight.toFixed(1),
    input.refractionAmount.toFixed(1),
    input.depthEffect ? "1" : "0",
    input.chromaBandScale.toFixed(3),
  ].join("|")

  const cached = cachedMaps.get(cacheKey)

  if (cached) {
    cachedMaps.delete(cacheKey)
    cachedMaps.set(cacheKey, cached)
    return { url: cached, maxShift }
  }

  const canvas = document.createElement("canvas")

  canvas.width = input.width
  canvas.height = input.height

  const ctx = canvas.getContext("2d")

  if (!ctx) return undefined

  const imageData = ctx.createImageData(input.width, input.height)
  const data = imageData.data

  if (data.length < input.width * input.height * 4) return undefined

  const halfW = input.width * 0.5
  const halfH = input.height * 0.5
  const minHalf = Math.min(halfW, halfH)
  const depthWeight = input.depthEffect ? 1 : 0

  for (let py = 0; py < input.height; py++) {
    const cy = py + 0.5 - halfH

    for (let px = 0; px < input.width; px++) {
      const cx = px + 0.5 - halfW
      const cornerRadius = radiusAt(cx, cy, input.radii)
      const sd = sdRoundedRect(cx, cy, halfW, halfH, cornerRadius)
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
      const gradRadius = Math.min(cornerRadius * 1.5, minHalf)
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

      const dispWeight = 0.85 * ((cx * cy) / (halfW * halfH)) + 0.22 * ((cx + cy) / (halfW + halfH))
      const dispFactor = 1 + input.chromaBandScale * dispWeight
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

  if (cachedMaps.size > 48) {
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

function buildLensFilterElement(input: FilterSpec): SVGFilterElement | undefined {
  const filter = createSvgElement("filter", [
    ["id", input.id],
    ["x", "0"],
    ["y", "0"],
    ["width", String(input.width)],
    ["height", String(input.height)],
    ["filterUnits", "userSpaceOnUse"],
    ["primitiveUnits", "userSpaceOnUse"],
    ["color-interpolation-filters", "sRGB"],
  ])

  const appendImage = (url: string, result: string) => {
    const feImage = createSvgElement("feImage", [
      ["x", "0"],
      ["y", "0"],
      ["width", String(input.width)],
      ["height", String(input.height)],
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
      radii: input.radii,
      refractionHeight: input.refractionHeight,
      refractionAmount: input.refractionAmount,
      depthEffect: input.depthEffect,
      chromaBandScale: 0,
    })

    if (!map) return undefined

    const scale = (map.maxShift * (255 / 127)).toFixed(2)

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

    return filter
  }

  const bands = [
    { k: input.dispersion * 0.55, matrix: "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0", result: "rOnly" },
    { k: 0, matrix: "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0", result: "gOnly" },
    { k: -input.dispersion * 0.55, matrix: "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0", result: "bOnly" },
  ] as const

  for (let index = 0; index < bands.length; index++) {
    const band = bands[index]!
    const map = buildDisplacementMapPng({
      width: input.width,
      height: input.height,
      radii: input.radii,
      refractionHeight: input.refractionHeight,
      refractionAmount: input.refractionAmount,
      depthEffect: input.depthEffect,
      chromaBandScale: band.k,
    })

    if (!map) return undefined

    const mapName = `map${index}`
    const dispName = `disp${index}`
    const scale = (map.maxShift * (255 / 127)).toFixed(2)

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

  return filter
}

function readCornerRadii(element: HTMLElement, width: number, height: number): CornerRadii {
  const maxRadius = Math.min(width, height) * 0.5
  const style = window.getComputedStyle(element)
  const parseCorner = (raw: string) => {
    const parsed = Number.parseFloat(raw)

    if (!Number.isFinite(parsed)) return 0
    return Math.round(clamp(parsed, 0, maxRadius))
  }

  return [
    parseCorner(style.borderTopLeftRadius),
    parseCorner(style.borderTopRightRadius),
    parseCorner(style.borderBottomRightRadius),
    parseCorner(style.borderBottomLeftRadius),
  ]
}

function resolveRole(element: HTMLElement): TargetRole {
  return element.matches(CARD_SELECTOR) ? "card" : "button"
}

function resolveLensSpecForBox(
  id: string,
  role: TargetRole,
  width: number,
  height: number,
  radii: CornerRadii,
  setting: LiquidGlassSetting,
): FilterSpec {
  const minDim = Math.min(width, height)
  const baseHeight = clamp(setting.refractionHeight ?? 20, 4, 48)
  const baseAmount = clamp(setting.refraction, 0, 64)
  const baseDispersion = clamp(setting.dispersion, 0, 1)
  const depthEffect = Boolean(setting.depthEffect)

  if (role === "button") {
    return {
      id,
      width,
      height,
      radii,
      refractionHeight: clamp(Math.min(baseHeight, minDim * 0.38), 4, 24),
      refractionAmount: clamp(Math.min(baseAmount, minDim * 0.72), 0, 40),
      depthEffect,
      dispersion: baseDispersion * 0.75,
    }
  }

  if (minDim >= 130) {
    return {
      id,
      width,
      height,
      radii,
      refractionHeight: clamp(Math.max(baseHeight * 1.25, minDim * 0.13), 10, minDim * 0.32),
      refractionAmount: clamp(baseAmount * 1.05, 0, minDim * 0.35),
      depthEffect,
      dispersion: baseDispersion * 0.9,
    }
  }

  return {
    id,
    width,
    height,
    radii,
    refractionHeight: clamp(baseHeight * 1.1, 8, minDim * 0.38),
    refractionAmount: clamp(baseAmount, 0, minDim * 0.52),
    depthEffect,
    dispersion: baseDispersion * 0.85,
  }
}

function ensureSvgDefs(): SVGDefsElement | undefined {
  if (typeof document === "undefined" || !document.body) return undefined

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

  const defs = svg.querySelector("defs")

  if (defs instanceof SVGDefsElement) return defs

  const created = createSvgElement("defs", [])

  svg.appendChild(created)

  return created
}

function syncElementFilter(element: HTMLElement): void {
  if (!activeSetting) return

  const rect = element.getBoundingClientRect()

  if (rect.width < 12 || rect.height < 12) return

  const width = Math.max(16, Math.round(rect.width / 2) * 2)
  const height = Math.max(16, Math.round(rect.height / 2) * 2)
  const radii = readCornerRadii(element, width, height)
  const role = resolveRole(element)
  const filterId = `oc-lg-${role}-${width}x${height}-r${radii.join("-")}-${activeSignature}`

  if (activeElementFilters.get(element) === filterId && builtFilters.has(filterId)) return

  const defs = ensureSvgDefs()

  if (!defs) return

  if (!builtFilters.has(filterId)) {
    const spec = resolveLensSpecForBox(filterId, role, width, height, radii, activeSetting)
    const filterEl = buildLensFilterElement(spec)

    if (!filterEl) return

    builtFilters.set(filterId, filterEl)
    defs.appendChild(filterEl)
  }

  activeElementFilters.set(element, filterId)
  element.style.setProperty("--lg-filter", `url(#${filterId})`)
}

function pruneUnusedFilters(): void {
  const referenced = new Set<string>(activeElementFilters.values())

  referenced.add(PANEL_FILTER_ID)
  referenced.add(BUTTON_FILTER_ID)

  for (const [id, el] of builtFilters) {
    if (referenced.has(id)) continue
    el.remove()
    builtFilters.delete(id)
  }
}

function syncTrackedElements(): void {
  if (typeof document === "undefined" || !activeSetting) return

  const live = new Set<HTMLElement>()
  const nodes = document.querySelectorAll(TARGET_SELECTOR)

  for (const node of nodes) {
    if (!(node instanceof HTMLElement)) continue
    live.add(node)
    resizeObserver?.observe(node)
    syncElementFilter(node)
  }

  for (const [el] of activeElementFilters) {
    if (live.has(el)) continue
    el.style.removeProperty("--lg-filter")
    activeElementFilters.delete(el)
    resizeObserver?.unobserve(el)
  }

  pruneUnusedFilters()
}

function scheduleElementResync(): void {
  if (typeof window === "undefined" || resyncFrame !== undefined) return

  resyncFrame = window.requestAnimationFrame(() => {
    resyncFrame = undefined
    syncTrackedElements()
  })
}

function ensureObservers(): void {
  if (typeof document === "undefined" || !document.body) return
  if (typeof ResizeObserver === "undefined" || typeof MutationObserver === "undefined") return

  if (!resizeObserver) {
    resizeObserver = new ResizeObserver((entries) => {
      if (!activeSetting) return

      for (const entry of entries) {
        if (entry.target instanceof HTMLElement) {
          syncElementFilter(entry.target)
        }
      }

      pruneUnusedFilters()
    })
  }

  if (!mutationObserver) {
    mutationObserver = new MutationObserver((records) => {
      if (hasRelevantGlassMutation(records)) scheduleElementResync()
    })
    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-glass", "data-component", "class"],
    })
  }
}

function isGlassMutationNode(node: Node): boolean {
  if (!(node instanceof Element)) return false
  if (node.id === LIQUID_GLASS_SVG_ID) return false
  if (node.matches(TARGET_SELECTOR)) return true
  return node.querySelector(TARGET_SELECTOR) !== null
}

function hasRelevantGlassMutation(records: readonly MutationRecord[]): boolean {
  for (const record of records) {
    if (record.type === "attributes") {
      const target = record.target
      if (
        target instanceof HTMLElement &&
        target.id !== LIQUID_GLASS_SVG_ID &&
        (activeElementFilters.has(target) || target.matches(TARGET_SELECTOR))
      ) {
        return true
      }
      continue
    }
    for (const node of record.addedNodes) {
      if (isGlassMutationNode(node)) return true
    }
    for (const node of record.removedNodes) {
      if (
        (node instanceof HTMLElement && activeElementFilters.has(node)) ||
        isGlassMutationNode(node)
      ) {
        return true
      }
    }
  }
  return false
}

function teardownObservers(): void {
  if (typeof window !== "undefined" && resyncFrame !== undefined) {
    window.cancelAnimationFrame(resyncFrame)
    resyncFrame = undefined
  }

  resizeObserver?.disconnect()
  resizeObserver = undefined
  mutationObserver?.disconnect()
  mutationObserver = undefined

  for (const [el] of activeElementFilters) {
    el.style.removeProperty("--lg-filter")
  }

  activeElementFilters.clear()
  builtFilters.clear()
  activeSetting = undefined
  activeSignature = ""
}

export function removeLiquidGlassSvgFilter(): void {
  if (typeof document === "undefined") return

  teardownObservers()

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

  const refractionHeight = clamp(setting.refractionHeight ?? 20, 4, 48)
  const depthEffect = Boolean(setting.depthEffect)
  const dispersion = clamp(setting.dispersion, 0, 1)
  const nextSignature = [
    refractionAmount.toFixed(0),
    refractionHeight.toFixed(0),
    depthEffect ? "1" : "0",
    Math.round(dispersion * 100),
  ].join("-")

  const defs = ensureSvgDefs()

  if (!defs) return

  activeSetting = setting

  if (nextSignature !== activeSignature) {
    activeSignature = nextSignature

    const panelFilter = buildLensFilterElement({
      id: PANEL_FILTER_ID,
      width: 680,
      height: 96,
      radii: [22, 22, 22, 22],
      refractionHeight: clamp(refractionHeight * 1.1, 8, 34),
      refractionAmount,
      depthEffect,
      dispersion: dispersion * 0.85,
    })

    const buttonFilter = buildLensFilterElement({
      id: BUTTON_FILTER_ID,
      width: 120,
      height: 34,
      radii: [17, 17, 17, 17],
      refractionHeight: clamp(refractionHeight * 0.75, 4, 14),
      refractionAmount: clamp(refractionAmount * 0.75, 0, 26),
      depthEffect,
      dispersion: dispersion * 0.75,
    })

    if (!panelFilter || !buttonFilter) {
      removeLiquidGlassSvgFilter()
      return
    }

    builtFilters.set(PANEL_FILTER_ID, panelFilter)
    builtFilters.set(BUTTON_FILTER_ID, buttonFilter)
    defs.replaceChildren(panelFilter, buttonFilter)
    activeElementFilters.clear()
  }

  ensureObservers()
  syncTrackedElements()
  scheduleElementResync()
}

export function computeLiquidGlassCssVars(input: {
  setting: LiquidGlassSetting
  isDark: boolean
}): string[] {
  if (!isLiquidGlassEnabled(input.setting)) return []

  const panelBlur = Number(clamp(input.setting.blur, 0, 32).toFixed(1))
  const buttonBlur = Number(Math.max(0, panelBlur * 0.65).toFixed(1))
  const refraction = Math.round(clamp(input.setting.refraction, 0, 64))
  const refractionHeight = Math.round(clamp(input.setting.refractionHeight ?? 20, 4, 48))
  const vibrancy = Number(clamp(input.setting.vibrancy, 1, 2.4).toFixed(2))
  const highlight = clamp(input.setting.highlight, 0, 1)
  const dispersion = clamp(input.setting.dispersion, 0, 1)
  const tintOpacity = clamp(input.setting.tintOpacity, 0.02, 0.65)

  const rimPeakAlpha = Number(clamp(highlight, 0, 1).toFixed(3))
  const rimMidAlpha = Number((rimPeakAlpha * 0.24).toFixed(3))
  const panelSurface = input.isDark
    ? `rgba(18, 22, 34, ${tintOpacity.toFixed(2)})`
    : `rgba(255, 255, 255, ${tintOpacity.toFixed(2)})`
  const buttonSurface = input.isDark
    ? `rgba(255, 255, 255, ${clamp(tintOpacity * 0.45, 0.04, 0.22).toFixed(3)})`
    : `rgba(255, 255, 255, ${clamp(tintOpacity * 0.85, 0.16, 0.55).toFixed(3)})`

  return [
    `--lg-blur: ${panelBlur}px;`,
    `--lg-button-blur: ${buttonBlur}px;`,
    `--lg-refraction: ${refraction};`,
    `--lg-refraction-height: ${refractionHeight};`,
    `--lg-vibrancy: ${vibrancy};`,
    `--lg-highlight: ${highlight.toFixed(2)};`,
    `--lg-dispersion: ${dispersion.toFixed(2)};`,
    `--lg-brightness: ${input.isDark ? "1.06" : "1.02"};`,
    `--lg-panel-surface: ${panelSurface};`,
    `--lg-button-surface: ${buttonSurface};`,
    `--lg-rim-peak: rgba(255, 255, 255, ${rimPeakAlpha});`,
    `--lg-rim-mid: rgba(255, 255, 255, ${rimMidAlpha});`,
    `--lg-shadow: 0 12px 38px rgba(0, 0, 0, ${input.isDark ? "0.34" : "0.12"}), inset 0 1px 0 rgba(255, 255, 255, ${(rimPeakAlpha * 0.32).toFixed(3)});`,
  ]
}
