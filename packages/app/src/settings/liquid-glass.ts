import { Predicate } from "effect"
import { isActiveAsciiBackgroundPieceId } from "@opencode/ui/ascii-background"
import { parseHexColor } from "./custom-theme-css"
import type { AppearanceBackgroundSetting } from "./model"

/**
 * 1:1 web port of Kyant0/AndroidLiquidGlass (`Backdrop` + `internal/Shaders.kt`):
 * - `ColorFilter.kt`: `vibrancy()` -> `saturation = 1.5f`
 * - `Blur.kt`: `blur(2dp)` for interactive pills/buttons, `blur(4dp)` for composer panel
 * - `Lens.kt` + `Shaders.kt`: `sdRoundedRect`, `gradSdRoundedRect`, `circleMap`, 7-tap RGB dispersion
 * - `Highlight.kt` + `HighlightStyle.kt`: `DefaultHighlightShaderString` (`angle = 45deg`, `falloff = 1`, `Plus`)
 * - `InteractiveHighlight.kt` + `LiquidButton.kt`: spring press scaling & radial pointer highlight
 *
 * Works identically on desktop Chromium (WebView2) and iOS WebKit (WKWebView):
 * - WebGL2/WebGL1 shader renders live refracted + dispersed rims over active backgrounds
 * - Canvas-baked `DefaultHighlightShaderString` renders 45deg SDF specular rims via `--oc-lg-highlight`
 * - Chromium additionally uses exact per-bucket SVG displacement over live DOM text when background is inactive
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
const TOUCH_Y_VAR = "--lg-touch-y"
const TOUCH_R_VAR = "--lg-touch-r"
const SVG_ROOT_ID = "oc-liquid-glass-svg-defs"
const MAX_DISP_BUCKET_CACHE = 24
const MAX_HIGHLIGHT_CACHE = 48

// Exact `RoundedRectSDF` / `Lens` math ported from `Shaders.kt`.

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

// Color matrix values matching `ColorFilter.kt` (`saturation = 1.5f`).

export function buildVibrancyMatrixValues(saturation = LIQUID_GLASS_VIBRANCY_SATURATION): readonly number[] {
  const inv = 1 - saturation
  const r = 0.213 * inv
  const g = 0.715 * inv
  const b = 0.072 * inv

  return [r + saturation, g, b, r, g + saturation, b, r, g, b + saturation]
}

// WebGL2 / WebGL1 fragment shader — literal port of `Shaders.kt`.

const VERTEX_SHADER_SOURCE = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`

const BLUR_VIBRANCY_FRAGMENT_SOURCE = `
precision highp float;
uniform sampler2D uTexture;
uniform vec2 uTexelSize;
uniform vec2 uDirection;
uniform float uBlurRadius;
uniform float uSaturation;
varying vec2 vUv;

vec3 applyVibrancy(vec3 c, float sat) {
  float inv = 1.0 - sat;
  vec3 coeffs = vec3(0.213 * inv, 0.715 * inv, 0.072 * inv);
  return vec3(
    c.r * (coeffs.r + sat) + c.g * coeffs.g + c.b * coeffs.b,
    c.r * coeffs.r + c.g * (coeffs.g + sat) + c.b * coeffs.b,
    c.r * coeffs.r + c.g * coeffs.g + c.b * (coeffs.b + sat)
  );
}

void main() {
  if (uBlurRadius <= 0.01) {
    vec4 base = texture2D(uTexture, clamp(vUv, vec2(0.0), vec2(1.0)));
    vec3 rgb = uSaturation != 1.0 ? clamp(applyVibrancy(base.rgb, uSaturation), 0.0, 1.0) : base.rgb;
    gl_FragColor = vec4(rgb, base.a);
    return;
  }

  vec4 sum = vec4(0.0);
  float total = 0.0;
  float sigma = max(0.35, uBlurRadius);

  for (int i = -4; i <= 4; i++) {
    float fi = float(i);
    float w = exp(-(fi * fi) / (2.0 * sigma * sigma));
    vec2 sampleUv = clamp(vUv + uDirection * uTexelSize * fi * max(0.5, uBlurRadius * 0.45), vec2(0.001), vec2(0.999));
    sum += texture2D(uTexture, sampleUv) * w;
    total += w;
  }

  vec4 blurred = sum / max(total, 0.0001);
  vec3 rgb = uSaturation != 1.0 ? clamp(applyVibrancy(blurred.rgb, uSaturation), 0.0, 1.0) : blurred.rgb;
  gl_FragColor = vec4(rgb, blurred.a);
}
`

const LIQUID_GLASS_FRAGMENT_SOURCE = `
precision highp float;
uniform sampler2D uContent;
uniform vec2 uViewport;
uniform vec4 uElemRect;
uniform vec4 uCornerRadii;
uniform float uRefractionHeight;
uniform float uRefractionAmount;
uniform float uDepthEffect;
uniform float uChromaticAberration;
uniform float uHasTextureBackdrop;
varying vec2 vUv;

float radiusAt(vec2 centeredCoord, vec4 radii) {
  if (centeredCoord.x >= 0.0) {
    if (centeredCoord.y <= 0.0) return radii.y;
    return radii.z;
  }
  if (centeredCoord.y <= 0.0) return radii.x;
  return radii.w;
}

float sdRoundedRect(vec2 coord, vec2 halfSize, float radius) {
  vec2 cornerCoord = abs(coord) - (halfSize - vec2(radius));
  float outside = length(max(cornerCoord, 0.0)) - radius;
  float inside = min(max(cornerCoord.x, cornerCoord.y), 0.0);
  return outside + inside;
}

vec2 gradSdRoundedRect(vec2 coord, vec2 halfSize, float radius) {
  vec2 cornerCoord = abs(coord) - (halfSize - vec2(radius));
  if (cornerCoord.x >= 0.0 || cornerCoord.y >= 0.0) {
    vec2 clamped = max(cornerCoord, 0.0);
    float len = length(clamped);
    if (len <= 0.0001) return sign(coord);
    return sign(coord) * (clamped / len);
  }
  float gradX = step(cornerCoord.y, cornerCoord.x);
  return sign(coord) * vec2(gradX, 1.0 - gradX);
}

float circleMap(float x) {
  return 1.0 - sqrt(max(0.0, 1.0 - x * x));
}

vec2 toBackdropUv(vec2 screenCoord) {
  return clamp(
    vec2(screenCoord.x / max(uViewport.x, 1.0), 1.0 - screenCoord.y / max(uViewport.y, 1.0)),
    vec2(0.001),
    vec2(0.999)
  );
}

vec4 evalContent(vec2 screenCoord) {
  return texture2D(uContent, toBackdropUv(screenCoord));
}

void main() {
  if (uHasTextureBackdrop < 0.5) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec2 localCoord = vec2(vUv.x * uElemRect.z, (1.0 - vUv.y) * uElemRect.w);
  vec2 screenCoord = uElemRect.xy + localCoord;
  vec2 halfSize = uElemRect.zw * 0.5;
  vec2 centeredCoord = localCoord - halfSize;
  float radius = radiusAt(centeredCoord, uCornerRadii);
  float sd = sdRoundedRect(centeredCoord, halfSize, radius);

  if (sd > 0.75 || -sd >= uRefractionHeight) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float clampedSd = min(sd, 0.0);
  float rimRatio = clamp(-clampedSd / max(uRefractionHeight, 1.0), 0.0, 1.0);
  float d = circleMap(1.0 - rimRatio) * (-uRefractionAmount);
  float gradRadius = min(radius * 1.5, min(halfSize.x, halfSize.y));
  vec2 baseGrad = gradSdRoundedRect(centeredCoord, halfSize, gradRadius);
  float centerLen = length(centeredCoord);
  vec2 centerDir = centerLen > 0.0001 ? centeredCoord / centerLen : vec2(0.0);
  vec2 combinedGrad = baseGrad + uDepthEffect * centerDir;
  float combinedLen = length(combinedGrad);
  vec2 grad = combinedLen > 0.0001 ? combinedGrad / combinedLen : baseGrad;

  vec2 refractedCoord = screenCoord + d * grad;
  vec4 refracted;

  if (uChromaticAberration < 0.5) {
    refracted = evalContent(refractedCoord);
  } else {
    float dispersionIntensity = uChromaticAberration * ((centeredCoord.x * centeredCoord.y) / max(halfSize.x * halfSize.y, 1.0));
    vec2 dispersedCoord = d * grad * dispersionIntensity;
    vec4 color = vec4(0.0);

    vec4 red = evalContent(refractedCoord + dispersedCoord);
    color.r += red.r / 3.5;
    color.a += red.a / 7.0;

    vec4 orange = evalContent(refractedCoord + dispersedCoord * (2.0 / 3.0));
    color.r += orange.r / 3.5;
    color.g += orange.g / 7.0;
    color.a += orange.a / 7.0;

    vec4 yellow = evalContent(refractedCoord + dispersedCoord * (1.0 / 3.0));
    color.r += yellow.r / 3.5;
    color.g += yellow.g / 3.5;
    color.a += yellow.a / 7.0;

    vec4 green = evalContent(refractedCoord);
    color.g += green.g / 3.5;
    color.a += green.a / 7.0;

    vec4 cyan = evalContent(refractedCoord - dispersedCoord * (1.0 / 3.0));
    color.g += cyan.g / 3.5;
    color.b += cyan.b / 3.0;
    color.a += cyan.a / 7.0;

    vec4 blue = evalContent(refractedCoord - dispersedCoord * (2.0 / 3.0));
    color.b += blue.b / 3.0;
    color.a += blue.a / 7.0;

    vec4 purple = evalContent(refractedCoord - dispersedCoord);
    color.r += purple.r / 7.0;
    color.b += purple.b / 3.0;
    color.a += purple.a / 7.0;

    refracted = color;
  }

  float edgeAa = 1.0 - smoothstep(-0.35, 0.75, sd);
  float innerBlend = 1.0 - smoothstep(0.45, 1.0, rimRatio);
  float alpha = clamp(edgeAa * innerBlend * 0.92, 0.0, 1.0);
  gl_FragColor = vec4(refracted.rgb * alpha, alpha);
}
`

type BlurProgramInfo = {
  readonly program: WebGLProgram
  readonly aPosition: number
  readonly uTexture: WebGLUniformLocation | null
  readonly uTexelSize: WebGLUniformLocation | null
  readonly uDirection: WebGLUniformLocation | null
  readonly uBlurRadius: WebGLUniformLocation | null
  readonly uSaturation: WebGLUniformLocation | null
}

type GlassProgramInfo = {
  readonly program: WebGLProgram
  readonly aPosition: number
  readonly uContent: WebGLUniformLocation | null
  readonly uViewport: WebGLUniformLocation | null
  readonly uElemRect: WebGLUniformLocation | null
  readonly uCornerRadii: WebGLUniformLocation | null
  readonly uRefractionHeight: WebGLUniformLocation | null
  readonly uRefractionAmount: WebGLUniformLocation | null
  readonly uDepthEffect: WebGLUniformLocation | null
  readonly uChromaticAberration: WebGLUniformLocation | null
  readonly uHasTextureBackdrop: WebGLUniformLocation | null
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | undefined {
  const shader = gl.createShader(type)
  if (!shader) return undefined

  gl.shaderSource(shader, source)
  gl.compileShader(shader)

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return undefined
  }

  return shader
}

function linkProgram(gl: WebGLRenderingContext, vertSource: string, fragSource: string): WebGLProgram | undefined {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSource)
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSource)

  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert)
    if (frag) gl.deleteShader(frag)
    return undefined
  }

  const program = gl.createProgram()
  if (!program) {
    gl.deleteShader(vert)
    gl.deleteShader(frag)
    return undefined
  }

  gl.attachShader(program, vert)
  gl.attachShader(program, frag)
  gl.linkProgram(program)
  gl.deleteShader(vert)
  gl.deleteShader(frag)

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return undefined
  }

  return program
}

function createRenderTarget(gl: WebGLRenderingContext, width: number, height: number): {
  readonly fbo: WebGLFramebuffer
  readonly texture: WebGLTexture
} | undefined {
  const texture = gl.createTexture()
  const fbo = gl.createFramebuffer()
  if (!texture || !fbo) return undefined

  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)

  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.bindTexture(gl.TEXTURE_2D, null)

  return { fbo, texture }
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

function supportsBackdropSvgFilter(): boolean {
  const cssApi = typeof CSS !== "undefined" ? CSS : undefined
  if (!cssApi || !Predicate.isFunction(cssApi.supports)) return false
  return cssApi.supports("backdrop-filter", "url(#oc-lg-probe)")
}

function resolveColorVar(name: string, fallback: string): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return parseHexColor(raw) ?? (raw || fallback)
}

function drawCoverImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement, width: number, height: number) {
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  if (iw <= 0 || ih <= 0) return

  const scale = Math.max(width / iw, height / ih)
  const dw = iw * scale
  const dh = ih * scale
  const dx = (width - dw) * 0.5
  const dy = (height - dh) * 0.5
  ctx.drawImage(img, dx, dy, dw, dh)
}

function sanitizeImageUrl(raw: string): string | undefined {
  const trimmed = raw.trim()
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

type FilterBucketEntry = {
  readonly id: string
  readonly filterEl: SVGFilterElement
  readonly feImageEl: SVGFEImageElement
}

class LiquidGlassRuntime {
  private active = false
  private bgConfig: AppearanceBackgroundSetting | undefined
  private asciiActive = false
  private hasTextureBackdrop = false
  private supportsSvgFilter = false

  private offscreenGlCanvas: HTMLCanvasElement | undefined
  private gl: WebGLRenderingContext | undefined
  private quadBuffer: WebGLBuffer | undefined
  private blurProgram: BlurProgramInfo | undefined
  private glassProgram: GlassProgramInfo | undefined
  private rawTex: WebGLTexture | undefined
  private fboA: { readonly fbo: WebGLFramebuffer; readonly texture: WebGLTexture } | undefined
  private fboB: { readonly fbo: WebGLFramebuffer; readonly texture: WebGLTexture } | undefined
  private fboButtonB: { readonly fbo: WebGLFramebuffer; readonly texture: WebGLTexture } | undefined
  private texWidth = 0
  private texHeight = 0

  private sourceCanvas: HTMLCanvasElement | undefined
  private sourceCtx: CanvasRenderingContext2D | undefined
  private loadedImgUrl = ""
  private loadedImg: HTMLImageElement | undefined
  private loadedImgReady = false

  private svgRoot: SVGSVGElement | undefined
  private svgBuckets = new Map<string, FilterBucketEntry>()
  private dispUrlCache = new Map<string, string>()
  private highlightCache = new Map<string, string>()

  private tracked = new Set<HTMLElement>()
  private resizeObserver: ResizeObserver | undefined
  private mutationObserver: MutationObserver | undefined
  private pressedEl: HTMLElement | undefined
  private rafId = 0
  private renderPending = false
  private backdropDirty = true
  private lastAnimatedSampleTs = 0

  private readonly onScrollOrResize = () => {
    this.backdropDirty = true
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
    this.bgConfig = input.background
    this.asciiActive = isActiveAsciiBackgroundPieceId(input.background.kind)
    this.supportsSvgFilter = supportsBackdropSvgFilter()
    this.hasTextureBackdrop =
      input.background.kind !== "none" &&
      (this.asciiActive ||
        input.background.kind === "aurora" ||
        input.background.kind === "mesh" ||
        input.background.kind === "grain" ||
        input.background.kind === "solid" ||
        (input.background.kind === "image" && Boolean(sanitizeImageUrl(input.background.image))))

    if (!input.enabled) {
      this.disable()
      return
    }

    const wasActive = this.active
    this.active = true
    this.backdropDirty = true
    this.syncImageSource()

    if (!wasActive) this.mountObservers()
    this.collectTargets()
    this.scheduleRender()
  }

  dispose() {
    this.disable()
    this.destroyGl()
    this.dispUrlCache.clear()
    this.highlightCache.clear()
  }

  private disable() {
    if (!this.active) return

    this.active = false
    if (this.rafId) {
      cancelAnimationFrame(this.rafId)
      this.rafId = 0
    }
    this.renderPending = false

    if (this.pressedEl) this.clearPressed(this.pressedEl)

    this.unmountObservers()

    for (const el of this.tracked) {
      this.cleanElement(el)
    }
    this.tracked.clear()

    if (this.svgRoot) {
      this.svgRoot.remove()
      this.svgRoot = undefined
      this.svgBuckets.clear()
    }
  }

  private mountObservers() {
    if (typeof window === "undefined") return

    this.resizeObserver = new ResizeObserver(() => {
      this.backdropDirty = true
      this.scheduleRender()
    })

    this.mutationObserver = new MutationObserver(() => {
      this.collectTargets()
      this.scheduleRender()
    })

    this.mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-component", "data-variant", "class", "data-composer-pill"],
    })

    window.addEventListener("resize", this.onScrollOrResize, { passive: true })
    window.addEventListener("scroll", this.onScrollOrResize, { capture: true, passive: true })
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
    const height = Math.max(20, rect.height)
    const scale = 1 + 4 / height
    el.style.setProperty(PRESS_SCALE_VAR, scale.toFixed(4))
    el.style.setProperty(TOUCH_R_VAR, `${(Math.min(rect.width, rect.height) * 1.5).toFixed(1)}px`)
    el.setAttribute(PRESSED_ATTR, "true")
    this.updatePressedPosition(el, clientX, clientY)
  }

  private updatePressedPosition(el: HTMLElement, clientX: number, clientY: number) {
    const rect = el.getBoundingClientRect()
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left))
    const y = Math.max(0, Math.min(rect.height, clientY - rect.top))
    el.style.setProperty(TOUCH_X_VAR, `${x.toFixed(1)}px`)
    el.style.setProperty(TOUCH_Y_VAR, `${y.toFixed(1)}px`)
  }

  private clearPressed(el: HTMLElement) {
    el.removeAttribute(PRESSED_ATTR)
    el.style.removeProperty(PRESS_SCALE_VAR)
    if (this.pressedEl === el) this.pressedEl = undefined
  }

  private syncImageSource() {
    const bg = this.bgConfig
    const nextUrl = bg?.kind === "image" ? sanitizeImageUrl(bg.image) ?? "" : ""
    if (nextUrl === this.loadedImgUrl) return

    this.loadedImgUrl = nextUrl
    this.loadedImg = undefined
    this.loadedImgReady = false

    if (!nextUrl) return

    const img = new Image()
    if (nextUrl.startsWith("http://") || nextUrl.startsWith("https://")) {
      img.crossOrigin = "anonymous"
    }
    img.onload = () => {
      if (this.loadedImgUrl !== nextUrl) return
      this.loadedImg = img
      this.loadedImgReady = true
      this.backdropDirty = true
      this.scheduleRender()
    }
    img.onerror = () => {
      if (this.loadedImgUrl !== nextUrl) return
      this.loadedImg = undefined
      this.loadedImgReady = false
    }
    img.src = nextUrl
  }

  private scheduleRender() {
    if (!this.active || this.renderPending) return

    this.renderPending = true
    this.rafId = requestAnimationFrame((ts) => {
      this.renderPending = false
      this.rafId = 0
      this.renderFrame(ts)
    })
  }

  private ensureGl(): boolean {
    if (this.gl && this.blurProgram && this.glassProgram && this.quadBuffer && this.rawTex) return true
    if (typeof document === "undefined") return false

    const canvas = document.createElement("canvas")
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false }) ??
      canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false })

    if (!gl) return false

    const blurProg = linkProgram(gl, VERTEX_SHADER_SOURCE, BLUR_VIBRANCY_FRAGMENT_SOURCE)
    const glassProg = linkProgram(gl, VERTEX_SHADER_SOURCE, LIQUID_GLASS_FRAGMENT_SOURCE)
    if (!blurProg || !glassProg) return false

    const buf = gl.createBuffer()
    const rawTex = gl.createTexture()
    if (!buf || !rawTex) return false

    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)

    gl.bindTexture(gl.TEXTURE_2D, rawTex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.bindTexture(gl.TEXTURE_2D, null)

    this.offscreenGlCanvas = canvas
    this.gl = gl
    this.quadBuffer = buf
    this.rawTex = rawTex

    this.blurProgram = {
      program: blurProg,
      aPosition: gl.getAttribLocation(blurProg, "aPosition"),
      uTexture: gl.getUniformLocation(blurProg, "uTexture"),
      uTexelSize: gl.getUniformLocation(blurProg, "uTexelSize"),
      uDirection: gl.getUniformLocation(blurProg, "uDirection"),
      uBlurRadius: gl.getUniformLocation(blurProg, "uBlurRadius"),
      uSaturation: gl.getUniformLocation(blurProg, "uSaturation"),
    }

    this.glassProgram = {
      program: glassProg,
      aPosition: gl.getAttribLocation(glassProg, "aPosition"),
      uContent: gl.getUniformLocation(glassProg, "uContent"),
      uViewport: gl.getUniformLocation(glassProg, "uViewport"),
      uElemRect: gl.getUniformLocation(glassProg, "uElemRect"),
      uCornerRadii: gl.getUniformLocation(glassProg, "uCornerRadii"),
      uRefractionHeight: gl.getUniformLocation(glassProg, "uRefractionHeight"),
      uRefractionAmount: gl.getUniformLocation(glassProg, "uRefractionAmount"),
      uDepthEffect: gl.getUniformLocation(glassProg, "uDepthEffect"),
      uChromaticAberration: gl.getUniformLocation(glassProg, "uChromaticAberration"),
      uHasTextureBackdrop: gl.getUniformLocation(glassProg, "uHasTextureBackdrop"),
    }

    return true
  }

  private destroyGl() {
    const gl = this.gl
    if (!gl) return

    if (this.rawTex) gl.deleteTexture(this.rawTex)
    if (this.fboA) {
      gl.deleteFramebuffer(this.fboA.fbo)
      gl.deleteTexture(this.fboA.texture)
    }
    if (this.fboB) {
      gl.deleteFramebuffer(this.fboB.fbo)
      gl.deleteTexture(this.fboB.texture)
    }
    if (this.fboButtonB) {
      gl.deleteFramebuffer(this.fboButtonB.fbo)
      gl.deleteTexture(this.fboButtonB.texture)
    }
    if (this.quadBuffer) gl.deleteBuffer(this.quadBuffer)
    if (this.blurProgram) gl.deleteProgram(this.blurProgram.program)
    if (this.glassProgram) gl.deleteProgram(this.glassProgram.program)

    this.gl = undefined
    this.offscreenGlCanvas = undefined
    this.blurProgram = undefined
    this.glassProgram = undefined
    this.quadBuffer = undefined
    this.rawTex = undefined
    this.fboA = undefined
    this.fboB = undefined
    this.fboButtonB = undefined
    this.texWidth = 0
    this.texHeight = 0
  }

  private syncBackdropTextures(viewportW: number, viewportH: number): boolean {
    if (!this.hasTextureBackdrop || !this.bgConfig || !this.gl || !this.rawTex || !this.blurProgram || !this.quadBuffer) {
      return false
    }

    const sampleScale = 0.5
    const tw = Math.max(64, Math.round(viewportW * sampleScale))
    const th = Math.max(64, Math.round(viewportH * sampleScale))

    if (!this.sourceCanvas || !this.sourceCtx) {
      this.sourceCanvas = document.createElement("canvas")
      this.sourceCtx = this.sourceCanvas.getContext("2d") ?? undefined
    }

    if (!this.sourceCtx || !this.sourceCanvas) return false

    if (this.sourceCanvas.width !== tw || this.sourceCanvas.height !== th) {
      this.sourceCanvas.width = tw
      this.sourceCanvas.height = th
    }

    const ctx = this.sourceCtx
    const bg = this.bgConfig
    const solid = parseHexColor(bg.color) ?? "#0b0d13"

    ctx.save()
    ctx.clearRect(0, 0, tw, th)
    ctx.fillStyle = solid
    ctx.fillRect(0, 0, tw, th)

    if (this.asciiActive) {
      const asciiCanvas = document.querySelector<HTMLCanvasElement>(".app-background-stage canvas")
      if (asciiCanvas && asciiCanvas.width > 0 && asciiCanvas.height > 0) {
        ctx.drawImage(asciiCanvas, 0, 0, tw, th)
      }
    }

    if (bg.kind === "image" && this.loadedImgReady && this.loadedImg) {
      drawCoverImage(ctx, this.loadedImg, tw, th)
    }

    if (bg.kind === "aurora" || bg.kind === "mesh" || bg.kind === "grain") {
      const accent = resolveColorVar("--v2-background-bg-accent", "#38bdf8")
      const secondary = resolveColorVar("--v2-text-text-accent", "#a855f7")
      const grad1 = ctx.createRadialGradient(tw * 0.2, th * 0.22, 0, tw * 0.2, th * 0.22, tw * 0.55)
      grad1.addColorStop(0, accent)
      grad1.addColorStop(1, "transparent")
      ctx.globalAlpha = bg.kind === "grain" ? 0.22 : 0.42
      ctx.fillStyle = grad1
      ctx.fillRect(0, 0, tw, th)

      const grad2 = ctx.createRadialGradient(tw * 0.82, th * 0.28, 0, tw * 0.82, th * 0.28, tw * 0.52)
      grad2.addColorStop(0, secondary)
      grad2.addColorStop(1, "transparent")
      ctx.globalAlpha = bg.kind === "grain" ? 0.2 : 0.36
      ctx.fillStyle = grad2
      ctx.fillRect(0, 0, tw, th)
      ctx.globalAlpha = 1
    }

    if (bg.dim > 0) {
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(1, Math.max(0, bg.dim))})`
      ctx.fillRect(0, 0, tw, th)
    }
    ctx.restore()

    const gl = this.gl
    if (this.texWidth !== tw || this.texHeight !== th || !this.fboA || !this.fboB || !this.fboButtonB) {
      if (this.fboA) {
        gl.deleteFramebuffer(this.fboA.fbo)
        gl.deleteTexture(this.fboA.texture)
      }
      if (this.fboB) {
        gl.deleteFramebuffer(this.fboB.fbo)
        gl.deleteTexture(this.fboB.texture)
      }
      if (this.fboButtonB) {
        gl.deleteFramebuffer(this.fboButtonB.fbo)
        gl.deleteTexture(this.fboButtonB.texture)
      }
      this.fboA = createRenderTarget(gl, tw, th)
      this.fboB = createRenderTarget(gl, tw, th)
      this.fboButtonB = createRenderTarget(gl, tw, th)
      this.texWidth = tw
      this.texHeight = th
    }

    if (!this.fboA || !this.fboB || !this.fboButtonB) return false

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1)
    gl.bindTexture(gl.TEXTURE_2D, this.rawTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.sourceCanvas)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)

    this.runBlurVibrancyPass(tw, th, this.rawTex, this.fboA.fbo, [1, 0], LIQUID_GLASS_PANEL_SPEC.blur * sampleScale, 1)
    this.runBlurVibrancyPass(
      tw,
      th,
      this.fboA.texture,
      this.fboB.fbo,
      [0, 1],
      LIQUID_GLASS_PANEL_SPEC.blur * sampleScale,
      LIQUID_GLASS_VIBRANCY_SATURATION,
    )

    this.runBlurVibrancyPass(tw, th, this.rawTex, this.fboA.fbo, [1, 0], LIQUID_GLASS_BUTTON_SPEC.blur * sampleScale, 1)
    this.runBlurVibrancyPass(
      tw,
      th,
      this.fboA.texture,
      this.fboButtonB.fbo,
      [0, 1],
      LIQUID_GLASS_BUTTON_SPEC.blur * sampleScale,
      LIQUID_GLASS_VIBRANCY_SATURATION,
    )

    this.backdropDirty = false
    return true
  }

  private runBlurVibrancyPass(
    tw: number,
    th: number,
    srcTexture: WebGLTexture,
    destFbo: WebGLFramebuffer,
    dir: readonly [number, number],
    blurRadius: number,
    saturation: number,
  ) {
    const gl = this.gl
    const bp = this.blurProgram
    if (!gl || !bp || !this.quadBuffer) return

    gl.bindFramebuffer(gl.FRAMEBUFFER, destFbo)
    gl.viewport(0, 0, tw, th)
    gl.useProgram(bp.program)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.enableVertexAttribArray(bp.aPosition)
    gl.vertexAttribPointer(bp.aPosition, 2, gl.FLOAT, false, 0, 0)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, srcTexture)
    gl.uniform1i(bp.uTexture, 0)
    gl.uniform2f(bp.uTexelSize, 1 / tw, 1 / th)
    gl.uniform2f(bp.uDirection, dir[0], dir[1])
    gl.uniform1f(bp.uBlurRadius, blurRadius)
    gl.uniform1f(bp.uSaturation, saturation)

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  private renderFrame(ts: number) {
    if (!this.active || typeof window === "undefined") return

    const viewportW = window.innerWidth
    const viewportH = window.innerHeight
    const animatedBg = this.hasTextureBackdrop && (this.asciiActive || this.bgConfig?.kind === "aurora")

    if (animatedBg && ts - this.lastAnimatedSampleTs >= 33) {
      this.backdropDirty = true
      this.lastAnimatedSampleTs = ts
    }

    const canGl = this.hasTextureBackdrop && this.ensureGl()
    if (canGl && this.backdropDirty) {
      this.syncBackdropTextures(viewportW, viewportH)
    }

    for (const el of this.tracked) {
      if (!el.isConnected) continue
      this.renderElement(el, viewportW, viewportH, canGl)
    }

    if (animatedBg) this.scheduleRender()
  }

  private renderElement(el: HTMLElement, viewportW: number, viewportH: number, canGl: boolean) {
    const rect = el.getBoundingClientRect()
    const w = rect.width
    const h = rect.height

    if (w < 2 || h < 2 || rect.bottom < 0 || rect.top > viewportH || rect.right < 0 || rect.left > viewportW) {
      return
    }

    const role: LiquidGlassRole = el.matches('[data-component="composer"]') ? "panel" : "button"
    const baseSpec = role === "panel" ? LIQUID_GLASS_PANEL_SPEC : LIQUID_GLASS_BUTTON_SPEC
    const spec = resolveEffectiveLensSpec(baseSpec, w, h)
    const radii = readBorderRadii(el, w, h)

    el.style.setProperty(HIGHLIGHT_VAR, this.getHighlightDataUrl(w, h, radii))

    const isNestedButton = role === "button" && Boolean(el.closest('[data-component="composer"]'))
    const filterUrl =
      this.supportsSvgFilter && !this.hasTextureBackdrop && !isNestedButton
        ? this.ensureSvgFilterBucket(w, h, radii, spec)
        : undefined

    if (filterUrl) el.style.setProperty(FILTER_VAR, filterUrl)
    if (!filterUrl) el.style.removeProperty(FILTER_VAR)

    let layer = el.querySelector<HTMLCanvasElement>(`:scope > canvas[${LAYER_ATTR}="true"]`)

    if (!this.hasTextureBackdrop || !canGl || !this.gl || !this.glassProgram || !this.offscreenGlCanvas || !this.quadBuffer) {
      if (layer) layer.remove()
      return
    }

    const srcTexture = role === "panel" ? this.fboB?.texture : this.fboButtonB?.texture
    if (!srcTexture) return

    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const pw = Math.max(2, Math.round(w * dpr))
    const ph = Math.max(2, Math.round(h * dpr))

    if (!layer) {
      layer = document.createElement("canvas")
      layer.setAttribute(LAYER_ATTR, "true")
      layer.setAttribute("aria-hidden", "true")
      el.prepend(layer)
    }

    if (layer.width !== pw || layer.height !== ph) {
      layer.width = pw
      layer.height = ph
    }

    if (this.offscreenGlCanvas.width !== pw || this.offscreenGlCanvas.height !== ph) {
      this.offscreenGlCanvas.width = pw
      this.offscreenGlCanvas.height = ph
    }

    const gl = this.gl
    const gp = this.glassProgram
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, pw, ph)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(gp.program)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.enableVertexAttribArray(gp.aPosition)
    gl.vertexAttribPointer(gp.aPosition, 2, gl.FLOAT, false, 0, 0)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, srcTexture)
    gl.uniform1i(gp.uContent, 0)
    gl.uniform2f(gp.uViewport, viewportW, viewportH)
    gl.uniform4f(gp.uElemRect, rect.left, rect.top, w, h)
    gl.uniform4f(gp.uCornerRadii, radii[0], radii[1], radii[2], radii[3])
    gl.uniform1f(gp.uRefractionHeight, spec.refractionHeight)
    gl.uniform1f(gp.uRefractionAmount, spec.refractionAmount)
    gl.uniform1f(gp.uDepthEffect, spec.depthEffect ? 1 : 0)
    gl.uniform1f(gp.uChromaticAberration, spec.chromaticAberration ? 1 : 0)
    gl.uniform1f(gp.uHasTextureBackdrop, 1)

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    const ctx2d = layer.getContext("2d")
    if (!ctx2d) return

    ctx2d.clearRect(0, 0, pw, ph)
    ctx2d.drawImage(this.offscreenGlCanvas, 0, 0, pw, ph)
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

  private ensureSvgFilterBucket(
    width: number,
    height: number,
    radii: CornerRadii,
    spec: LiquidGlassSpec,
  ): string | undefined {
    if (typeof document === "undefined") return undefined

    const bw = Math.max(16, Math.round(width / 8) * 8)
    const bh = Math.max(16, Math.round(height / 8) * 8)
    const maxR = Math.min(bw, bh) * 0.5
    const qr: CornerRadii = [
      Math.min(maxR, Math.round(radii[0] / 2) * 2),
      Math.min(maxR, Math.round(radii[1] / 2) * 2),
      Math.min(maxR, Math.round(radii[2] / 2) * 2),
      Math.min(maxR, Math.round(radii[3] / 2) * 2),
    ]
    const key = `${spec.role}:${bw}x${bh}:${qr.join(",")}`
    const existing = this.svgBuckets.get(key)
    if (existing) return `url(#${existing.id})`

    if (!this.svgRoot) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
      svg.id = SVG_ROOT_ID
      svg.setAttribute("width", "0")
      svg.setAttribute("height", "0")
      svg.setAttribute("aria-hidden", "true")
      svg.style.cssText = "position:fixed;left:-9999px;top:-9999px;width:0;height:0;overflow:hidden;pointer-events:none"
      document.body.appendChild(svg)
      this.svgRoot = svg
    }

    if (this.svgBuckets.size >= MAX_DISP_BUCKET_CACHE) {
      const oldestKey = this.svgBuckets.keys().next().value
      if (oldestKey) {
        const old = this.svgBuckets.get(oldestKey)
        old?.filterEl.remove()
        this.svgBuckets.delete(oldestKey)
      }
    }

    const filterId = `oc-lg-f-${key.replace(/[^a-zA-Z0-9_-]/g, "-")}`
    const ns = "http://www.w3.org/2000/svg"
    const filter = document.createElementNS(ns, "filter")
    filter.id = filterId
    filter.setAttribute("x", "0%")
    filter.setAttribute("y", "0%")
    filter.setAttribute("width", "100%")
    filter.setAttribute("height", "100%")
    filter.setAttribute("filterUnits", "objectBoundingBox")
    filter.setAttribute("primitiveUnits", "userSpaceOnUse")
    filter.setAttribute("color-interpolation-filters", "sRGB")

    // Exact `AndroidLiquidGlass` order: 1. vibrancy() -> 2. blur() -> 3. lens()
    const sat = document.createElementNS(ns, "feColorMatrix")
    sat.setAttribute("in", "SourceGraphic")
    sat.setAttribute("type", "saturate")
    sat.setAttribute("values", String(LIQUID_GLASS_VIBRANCY_SATURATION))
    sat.setAttribute("result", "vib")

    const blurEl = document.createElementNS(ns, "feGaussianBlur")
    blurEl.setAttribute("in", "vib")
    blurEl.setAttribute("stdDeviation", String(spec.blur))
    blurEl.setAttribute("edgeMode", "duplicate")
    blurEl.setAttribute("result", "blr")

    const dispUrl = this.buildDisplacementMapUrl(bw, bh, qr, spec)
    if (!dispUrl) return undefined

    const feImage = document.createElementNS(ns, "feImage")
    feImage.setAttribute("x", "0")
    feImage.setAttribute("y", "0")
    feImage.setAttribute("width", String(bw))
    feImage.setAttribute("height", String(bh))
    feImage.setAttribute("preserveAspectRatio", "none")
    feImage.setAttribute("result", "dispMap")
    feImage.setAttribute("href", dispUrl)

    const disp = document.createElementNS(ns, "feDisplacementMap")
    disp.setAttribute("in", "blr")
    disp.setAttribute("in2", "dispMap")
    disp.setAttribute("scale", String(spec.refractionAmount * 2))
    disp.setAttribute("xChannelSelector", "R")
    disp.setAttribute("yChannelSelector", "G")

    filter.append(sat, blurEl, feImage, disp)
    this.svgRoot.appendChild(filter)
    this.svgBuckets.set(key, { id: filterId, filterEl: filter, feImageEl: feImage })

    return `url(#${filterId})`
  }

  private buildDisplacementMapUrl(
    width: number,
    height: number,
    radii: CornerRadii,
    spec: LiquidGlassSpec,
  ): string | undefined {
    const key = `${spec.role}:${width}x${height}:${radii.join(",")}`
    const cached = this.dispUrlCache.get(key)
    if (cached) return cached

    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")
    if (!ctx) return undefined

    const image = ctx.createImageData(width, height)
    const data = image.data
    const maxOffset = Math.max(1, spec.refractionAmount)

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = sampleRefractedOffset({
          x: x + 0.5,
          y: y + 0.5,
          width,
          height,
          radii,
          spec,
        })
        const r = Math.max(0, Math.min(255, Math.round(128 + (offset.dx / maxOffset) * 127)))
        const g = Math.max(0, Math.min(255, Math.round(128 + (offset.dy / maxOffset) * 127)))
        const idx = (y * width + x) * 4
        data[idx] = r
        data[idx + 1] = g
        data[idx + 2] = 128
        data[idx + 3] = 255
      }
    }

    ctx.putImageData(image, 0, 0)
    const url = canvas.toDataURL("image/png")

    // Pre-decode displacement bitmap so Chromium applies `backdrop-filter: url(#...)` immediately on attach.
    if (typeof Image !== "undefined") {
      const preloader = new Image()
      preloader.src = url
      void preloader.decode?.().catch(() => undefined)
    }

    if (this.dispUrlCache.size >= MAX_DISP_BUCKET_CACHE) {
      const oldest = this.dispUrlCache.keys().next().value
      if (oldest) this.dispUrlCache.delete(oldest)
    }

    this.dispUrlCache.set(key, url)
    return url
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
