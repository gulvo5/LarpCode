import type { AppearanceBackgroundSetting } from "./model"

/**
 * Frosted Liquid Glass geometry and runtime inspired by Kyant0/AndroidLiquidGlass
 * (`RoundedRectSDF`, 45deg specular rim highlight, and tactile pointer press feedback).
 *
 * Uses native CSS compositor `backdrop-filter` so every button, pill, and panel softly
 * blurs the true surface directly behind it (panel, dialog, or wallpaper) instead of
 * bleeding background layers through opaque containers.
 */

export const LIQUID_GLASS_VIBRANCY_SATURATION = 1.5
export const LIQUID_GLASS_HIGHLIGHT_ANGLE_DEG = 45
export const LIQUID_GLASS_HIGHLIGHT_ANGLE_RAD = (LIQUID_GLASS_HIGHLIGHT_ANGLE_DEG * Math.PI) / 180
export const LIQUID_GLASS_HIGHLIGHT_FALLOFF = 1
export const LIQUID_GLASS_HIGHLIGHT_ALPHA = 0.5

export type CornerRadii = readonly [number, number, number, number]

export type LiquidGlassRole = "panel" | "button"

export type RefractionOffset = {
  readonly dx: number
  readonly dy: number
}

export type LiquidGlassSpec = {
  readonly role: LiquidGlassRole
  readonly blur: number
  readonly refractionHeight: number
  readonly refractionAmount: number
  readonly depthEffect: boolean
  readonly chromaticAberration: boolean
}

export const LIQUID_GLASS_PANEL_SPEC: LiquidGlassSpec = {
  role: "panel",
  blur: 4,
  refractionHeight: 16,
  refractionAmount: 32,
  depthEffect: true,
  chromaticAberration: true,
}

export const LIQUID_GLASS_BUTTON_SPEC: LiquidGlassSpec = {
  role: "button",
  blur: 2,
  refractionHeight: 12,
  refractionAmount: 24,
  depthEffect: false,
  chromaticAberration: true,
}

const TARGET_SELECTOR = [
  '[data-component="composer"]',
  '[data-component="main-bots-panel"]',
].join(",")

const LEGACY_TARGET_SELECTOR = [
  '[data-component="button-v2"]',
  '[data-component="icon-button-v2"]:not(.composer-submit-custom)',
  '[data-component="split-button-v2"]',
  '[data-composer-pill]',
  'button.settings-preset-chip',
  '.profile-chip',
].join(",")

const LAYER_ATTR = "data-oc-lg-layer"
const PRESSED_ATTR = "data-lg-pressed"
const FILTER_VAR = "--oc-lg-filter"
const HIGHLIGHT_VAR = "--oc-lg-highlight"
const PRESS_SCALE_VAR = "--lg-press-scale"
const TOUCH_X_VAR = "--lg-touch-x"
const TOUCH_Y_VAR = " --lg-touch-y".trim()
const TOUCH_R_VAR = "--lg-touch-r"
const SVG_ROOT_ID = "oc-liquid-glass-svg-defs"
const MAX_HIGHLIGHT_CACHE = 48
const renderedHighlightKey = new WeakMap<HTMLElement, string>()

// Exact `RoundedRectSDF` / `Lens` math preserved for geometry helpers and tests.

export function circleMap(x: number): number {
  const clamped = Math.max(-1, Math.min(1, x))
  return 1 - Math.sqrt(Math.max(0, 1 - clamped * clamped))
}

export function radiusAt(cx: number, cy: number, radii: CornerRadii): number {
  if (cx >= 0) {
    return cy <= 0 ? radii[1] : radii[2]
  }
  return cy <= 0 ? radii[0] : radii[3]
}

export function sdRoundedRect(x: number, y: number, halfW: number, halfH: number, radius: number): number {
  const cornerX = Math.abs(x) - (halfW - radius)
  const cornerY = Math.abs(y) - (halfH - radius)
  const outX = Math.max(cornerX, 0)
  const outY = Math.max(cornerY, 0)
  const outside = Math.hypot(outX, outY) - radius
  const inside = Math.min(Math.max(cornerX, cornerY), 0)
  return outside + inside
}

export function gradSdRoundedRect(x: number, y: number, halfW: number, halfH: number, radius: number): [number, number] {
  const cornerX = Math.abs(x) - (halfW - radius)
  const cornerY = Math.abs(y) - (halfH - radius)
  const signX = x < 0 ? -1 : x > 0 ? 1 : 0
  const signY = y < 0 ? -1 : y > 0 ? 1 : 0

  if (cornerX >= 0 || cornerY >= 0) {
    const clampedX = Math.max(cornerX, 0)
    const clampedY = Math.max(cornerY, 0)
    const len = Math.hypot(clampedX, clampedY)

    if (len <= 1e-6) return [signX, signY]

    return [(signX * clampedX) / len, (signY * clampedY) / len]
  }

  const gradX = cornerY <= cornerX ? 1 : 0
  return [signX * gradX, signY * (1 - gradX)]
}

/**
 * Keeps `LiquidButton` (`48dp` target) lens geometry proportional when applied to compact `20..32px` UI buttons.
 */
export function resolveEffectiveLensSpec(spec: LiquidGlassSpec, width: number, height: number): LiquidGlassSpec {
  const minDim = Math.min(width, height)

  if (minDim <= 0) return spec

  const maxHeight = minDim * 0.45
  const maxAmount = minDim * 0.9

  if (spec.refractionHeight <= maxHeight && spec.refractionAmount <= maxAmount) return spec

  return {
    ...spec,
    refractionHeight: Math.min(spec.refractionHeight, maxHeight),
    refractionAmount: Math.min(spec.refractionAmount, maxAmount),
  }
}

export function sampleRefractedOffset(input: {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly radii: CornerRadii
  readonly spec: LiquidGlassSpec
}): RefractionOffset {
  const halfW = input.width * 0.5
  const halfH = input.height * 0.5
  const cx = input.x - halfW
  const cy = input.y - halfH
  const radius = radiusAt(cx, cy, input.radii)
  const rawSd = sdRoundedRect(cx, cy, halfW, halfH, radius)

  if (-rawSd >= input.spec.refractionHeight) return { dx: 0, dy: 0 }

  const sd = Math.min(rawSd, 0)
  const d = circleMap(1 - -sd / input.spec.refractionHeight) * -input.spec.refractionAmount
  const gradRadius = Math.min(radius * 1.5, Math.min(halfW, halfH))
  const [sdGradX, sdGradY] = gradSdRoundedRect(cx, cy, halfW, halfH, gradRadius)
  const centerLen = Math.hypot(cx, cy)
  const depthFactor = input.spec.depthEffect && centerLen > 1e-4 ? 1 / centerLen : 0
  const gx = sdGradX + cx * depthFactor
  const gy = sdGradY + cy * depthFactor
  const gLen = Math.hypot(gx, gy)

  if (gLen <= 1e-6) return { dx: 0, dy: 0 }

  return {
    dx: (d * gx) / gLen,
    dy: (d * gy) / gLen,
  }
}

/**
 * Exact `DefaultHighlightShaderString` evaluation from `Shaders.kt`.
 */
export function computeHighlightIntensity(input: {
  readonly cx: number
  readonly cy: number
  readonly halfW: number
  readonly halfH: number
  readonly radii: CornerRadii
  readonly angleRad?: number
  readonly falloff?: number
}): number {
  const angleRad = input.angleRad ?? LIQUID_GLASS_HIGHLIGHT_ANGLE_RAD
  const falloff = input.falloff ?? LIQUID_GLASS_HIGHLIGHT_FALLOFF
  const radius = radiusAt(input.cx, input.cy, input.radii)
  const gradRadius = Math.min(radius * 1.5, Math.min(input.halfW, input.halfH))
  const [gx, gy] = gradSdRoundedRect(input.cx, input.cy, input.halfW, input.halfH, gradRadius)
  const dot = gx * Math.cos(angleRad) + gy * Math.sin(angleRad)

  return Math.pow(Math.abs(dot), falloff)
}

export function buildVibrancyMatrixValues(saturation = LIQUID_GLASS_VIBRANCY_SATURATION): readonly number[] {
  const inv = 1 - saturation
  const r = 0.213 * inv
  const g = 0.715 * inv
  const b = 0.072 * inv

  return [r + saturation, g, b, r, g + saturation, b, r, g, b + saturation]
}

function readBorderRadii(el: HTMLElement, width: number, height: number): CornerRadii {
  const style = getComputedStyle(el)
  const maxR = Math.min(width, height) * 0.5
  const parseCorner = (raw: string) => {
    const val = Number.parseFloat(raw)
    if (!Number.isFinite(val)) return 0
    return Math.max(0, Math.min(maxR, val))
  }

  return [
    parseCorner(style.borderTopLeftRadius),
    parseCorner(style.borderTopRightRadius),
    parseCorner(style.borderBottomRightRadius),
    parseCorner(style.borderBottomLeftRadius),
  ]
}

function removeLegacySvgRoot() {
  if (typeof document === "undefined") return
  document.getElementById(SVG_ROOT_ID)?.remove()
}

class LiquidGlassRuntime {
  private active = false
  private highlightCache = new Map<string, string>()

  private tracked = new Set<HTMLElement>()
  private resizeObserver: ResizeObserver | undefined
  private mutationObserver: MutationObserver | undefined
  private pressedEl: HTMLElement | undefined
  private pressedRect: DOMRect | undefined
  private rafId = 0
  private renderPending = false

  private readonly onScrollOrResize = () => {
    this.scheduleRender()
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    if (!this.active || !(event.target instanceof Element)) return

    const target = event.target.closest<HTMLElement>(TARGET_SELECTOR)
    if (!target || target.hasAttribute("disabled") || target.getAttribute("data-disabled") !== null) return

    this.setPressed(target, event.clientX, event.clientY)
  }

  private readonly onPointerMove = (event: PointerEvent) => {
    if (!this.pressedEl) return
    this.updatePressedPosition(this.pressedEl, event.clientX, event.clientY)
  }

  private readonly onPointerRelease = () => {
    if (!this.pressedEl) return
    this.clearPressed(this.pressedEl)
  }

  sync(input: { readonly enabled: boolean; readonly background: AppearanceBackgroundSetting }) {
    void input.background

    if (!input.enabled) {
      this.disable()
      return
    }

    const wasActive = this.active
    this.active = true
    removeLegacySvgRoot()

    if (!wasActive) {
      this.cleanupLegacyTargets()
      this.mountObservers()
    }
    this.collectTargets()
    this.renderTracked()
  }

  dispose() {
    this.disable()
    this.highlightCache.clear()
  }

  private disable() {
    if (!this.active) return

    this.active = false
    if (this.rafId && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId)
    }
    this.rafId = 0
    this.renderPending = false

    if (this.pressedEl) this.clearPressed(this.pressedEl)

    this.unmountObservers()

    for (const el of this.tracked) {
      this.cleanElement(el)
    }
    this.tracked.clear()
    removeLegacySvgRoot()
  }

  private mountObservers() {
    if (typeof window === "undefined") return

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleRender()
      })
    }

    if (typeof MutationObserver !== "undefined") {
      let collectQueued = false
      this.mutationObserver = new MutationObserver((records) => {
        const relevant = records.some((record) => {
          const el = record.target instanceof Element ? record.target : record.target.parentElement
          if (!el) return false
          return !el.closest(
            '[data-slot="session-timeline-scroll"], [data-component="markdown"], [data-component="session-turn"]',
          )
        })
        if (!relevant) return
        if (collectQueued) return
        collectQueued = true
        const run = () => {
          collectQueued = false
          if (!this.active) return
          this.collectTargets()
          this.scheduleRender()
        }
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(run)
          return
        }
        queueMicrotask(run)
      })

      this.mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-component"],
      })
    }

    window.addEventListener("resize", this.onScrollOrResize, { passive: true })
    document.addEventListener("pointerdown", this.onPointerDown, { passive: true })
    document.addEventListener("pointermove", this.onPointerMove, { passive: true })
    document.addEventListener("pointerup", this.onPointerRelease, { passive: true })
    document.addEventListener("pointercancel", this.onPointerRelease, { passive: true })
  }

  private unmountObservers() {
    this.resizeObserver?.disconnect()
    this.resizeObserver = undefined
    this.mutationObserver?.disconnect()
    this.mutationObserver = undefined

    if (typeof window === "undefined") return

    window.removeEventListener("resize", this.onScrollOrResize)
    window.removeEventListener("scroll", this.onScrollOrResize, true)
    document.removeEventListener("pointerdown", this.onPointerDown)
    document.removeEventListener("pointermove", this.onPointerMove)
    document.removeEventListener("pointerup", this.onPointerRelease)
    document.removeEventListener("pointercancel", this.onPointerRelease)
  }

  private collectTargets() {
    if (typeof document === "undefined" || !this.active) return

    const found = new Set(document.querySelectorAll<HTMLElement>(TARGET_SELECTOR))

    for (const el of this.tracked) {
      if (!found.has(el) || !el.isConnected) {
        this.resizeObserver?.unobserve(el)
        this.cleanElement(el)
        this.tracked.delete(el)
      }
    }

    for (const el of found) {
      if (!this.tracked.has(el)) {
        this.tracked.add(el)
        el.style.removeProperty(FILTER_VAR)
        const legacyLayer = el.querySelector<HTMLCanvasElement>(`:scope > canvas[${LAYER_ATTR}="true"]`)
        if (legacyLayer) legacyLayer.remove()
        this.resizeObserver?.observe(el)
      }
    }
  }

  private cleanElement(el: HTMLElement) {
    el.style.removeProperty(HIGHLIGHT_VAR)
    el.style.removeProperty(FILTER_VAR)
    el.style.removeProperty(PRESS_SCALE_VAR)
    el.style.removeProperty(TOUCH_X_VAR)
    el.style.removeProperty(TOUCH_Y_VAR)
    el.style.removeProperty(TOUCH_R_VAR)
    el.removeAttribute(PRESSED_ATTR)
    const canvas = el.querySelector<HTMLCanvasElement>(`:scope > canvas[${LAYER_ATTR}="true"]`)
    if (canvas) canvas.remove()
  }

  private setPressed(el: HTMLElement, clientX: number, clientY: number) {
    if (this.pressedEl && this.pressedEl !== el) this.clearPressed(this.pressedEl)

    this.pressedEl = el
    const rect = el.getBoundingClientRect()
    this.pressedRect = rect
    const height = Math.max(20, rect.height)
    const scale = 1 + Math.min(0.035, 2.5 / height)
    el.style.setProperty(PRESS_SCALE_VAR, scale.toFixed(4))
    el.style.setProperty(TOUCH_R_VAR, `${(Math.min(rect.width, rect.height) * 1.5).toFixed(1)}px`)
    el.setAttribute(PRESSED_ATTR, "true")
    this.updatePressedPosition(el, clientX, clientY, rect)
  }

  private updatePressedPosition(el: HTMLElement, clientX: number, clientY: number, knownRect?: DOMRect) {
    const rect = knownRect ?? this.pressedRect ?? el.getBoundingClientRect()
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left))
    const y = Math.max(0, Math.min(rect.height, clientY - rect.top))
    el.style.setProperty(TOUCH_X_VAR, `${x.toFixed(1)}px`)
    el.style.setProperty(TOUCH_Y_VAR, `${y.toFixed(1)}px`)
  }

  private clearPressed(el: HTMLElement) {
    el.removeAttribute(PRESSED_ATTR)
    el.style.removeProperty(PRESS_SCALE_VAR)
    if (this.pressedEl === el) {
      this.pressedEl = undefined
      this.pressedRect = undefined
    }
  }

  private scheduleRender() {
    if (!this.active || this.renderPending) return

    if (typeof requestAnimationFrame !== "function") {
      this.renderTracked()
      return
    }

    this.renderPending = true
    this.rafId = requestAnimationFrame(() => {
      this.renderPending = false
      this.rafId = 0
      this.renderTracked()
    })
  }

  private renderTracked() {
    if (!this.active || typeof window === "undefined") return

    const viewportW = window.innerWidth
    const viewportH = window.innerHeight
    const writes: Array<{ el: HTMLElement; nextUrl: string }> = []

    for (const el of this.tracked) {
      if (!el.isConnected) continue
      const nextUrl = this.measureElement(el, viewportW, viewportH)
      if (nextUrl) writes.push({ el, nextUrl })
    }

    for (const entry of writes) {
      renderedHighlightKey.set(entry.el, entry.nextUrl)
      entry.el.style.setProperty(HIGHLIGHT_VAR, entry.nextUrl)
    }
  }

  private cleanupLegacyTargets() {
    if (typeof document === "undefined") return
    document.querySelectorAll<HTMLElement>(LEGACY_TARGET_SELECTOR).forEach((el) => {
      el.style.removeProperty(FILTER_VAR)
      el.style.removeProperty(HIGHLIGHT_VAR)
      const legacyLayer = el.querySelector<HTMLCanvasElement>(`:scope > canvas[${LAYER_ATTR}="true"]`)
      if (legacyLayer) legacyLayer.remove()
    })
  }

  private measureElement(el: HTMLElement, viewportW: number, viewportH: number): string | undefined {
    if (!el.isConnected) return undefined
    if (el.closest('[style*="content-visibility: hidden"], [style*="content-visibility:hidden"]') !== null) {
      return undefined
    }
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ contentVisibilityAuto: true })) {
      return undefined
    }

    const rect = el.getBoundingClientRect()
    const w = rect.width
    const h = rect.height

    if (w < 2 || h < 2 || rect.bottom < 0 || rect.top > viewportH || rect.right < 0 || rect.left > viewportW) {
      return undefined
    }

    const radii = readBorderRadii(el, w, h)
    const nextUrl = this.getHighlightDataUrl(w, h, radii)
    if (renderedHighlightKey.get(el) === nextUrl) return undefined
    return nextUrl
  }

  private getHighlightDataUrl(width: number, height: number, radii: CornerRadii): string {
    const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1)
    const q = (n: number) => Math.max(2, Math.round(n / 2) * 2)
    const bw = q(width)
    const bh = q(height)
    const maxR = Math.min(bw, bh) * 0.5
    const qr: CornerRadii = [
      Math.min(maxR, Math.round(radii[0])),
      Math.min(maxR, Math.round(radii[1])),
      Math.min(maxR, Math.round(radii[2])),
      Math.min(maxR, Math.round(radii[3])),
    ]
    const key = `${bw}x${bh}:${qr.join(",")}:${dpr.toFixed(2)}`
    const cached = this.highlightCache.get(key)
    if (cached) return `url("${cached}")`

    const canvas = document.createElement("canvas")
    const pw = Math.round(bw * dpr)
    const ph = Math.round(bh * dpr)
    canvas.width = pw
    canvas.height = ph
    const ctx = canvas.getContext("2d")
    if (!ctx) return "none"

    const image = ctx.createImageData(pw, ph)
    const data = image.data
    const halfW = bw * 0.5
    const halfH = bh * 0.5
    const strokeOuter = 0.45
    const strokeInner = 1.25

    for (let py = 0; py < ph; py++) {
      const y = (py + 0.5) / dpr
      const cy = y - halfH

      for (let px = 0; px < pw; px++) {
        const x = (px + 0.5) / dpr
        const cx = x - halfW
        const radius = radiusAt(cx, cy, qr)
        const sd = sdRoundedRect(cx, cy, halfW, halfH, radius)

        if (sd > strokeOuter || sd < -strokeInner) continue

        const edgeMask =
          sd > 0
            ? 1 - sd / strokeOuter
            : sd < -strokeInner + 0.45
              ? (sd + strokeInner) / 0.45
              : 1

        if (edgeMask <= 0) continue

        const intensity = computeHighlightIntensity({ cx, cy, halfW, halfH, radii: qr })
        const alpha = Math.max(0, Math.min(255, Math.round(edgeMask * intensity * LIQUID_GLASS_HIGHLIGHT_ALPHA * 255)))
        const idx = (py * pw + px) * 4
        data[idx] = 255
        data[idx + 1] = 255
        data[idx + 2] = 255
        data[idx + 3] = alpha
      }
    }

    ctx.putImageData(image, 0, 0)
    const url = canvas.toDataURL("image/png")

    if (this.highlightCache.size >= MAX_HIGHLIGHT_CACHE) {
      const oldest = this.highlightCache.keys().next().value
      if (oldest) this.highlightCache.delete(oldest)
    }

    this.highlightCache.set(key, url)
    return `url("${url}")`
  }
}

let sharedRuntime: LiquidGlassRuntime | undefined

export function syncLiquidGlassEffect(input: {
  readonly enabled: boolean
  readonly background: AppearanceBackgroundSetting
}) {
  if (typeof document === "undefined") return

  if (!sharedRuntime) sharedRuntime = new LiquidGlassRuntime()
  sharedRuntime.sync(input)
}

export function disposeLiquidGlassEffect() {
  sharedRuntime?.dispose()
  sharedRuntime = undefined
}
