import { describe, expect, test } from "bun:test"
import {
  buildVibrancyMatrixValues,
  circleMap,
  computeHighlightIntensity,
  disposeLiquidGlassEffect,
  gradSdRoundedRect,
  LIQUID_GLASS_BUTTON_SPEC,
  LIQUID_GLASS_PANEL_SPEC,
  radiusAt,
  resolveEffectiveLensSpec,
  sampleRefractedOffset,
  sdRoundedRect,
  syncLiquidGlassEffect,
} from "./liquid-glass"

describe("AndroidLiquidGlass SDF and lens math", () => {
  test("circleMap matches 1 - sqrt(1 - x^2) and clamps inputs", () => {
    expect(circleMap(0)).toBe(0)
    expect(circleMap(1)).toBe(1)
    expect(circleMap(-1)).toBe(1)
    expect(circleMap(0.6)).toBeCloseTo(0.2, 6)
    expect(circleMap(2)).toBe(1)
  })

  test("radiusAt selects corner radii according to quadrant in screen coordinates", () => {
    const radii = [10, 20, 30, 40] as const

    expect(radiusAt(-5, -5, radii)).toBe(10)
    expect(radiusAt(5, -5, radii)).toBe(20)
    expect(radiusAt(5, 5, radii)).toBe(30)
    expect(radiusAt(-5, 5, radii)).toBe(40)
  })

  test("sdRoundedRect separates interior, boundary, and exterior points", () => {
    expect(sdRoundedRect(0, 0, 50, 20, 12)).toBeLessThan(0)
    expect(sdRoundedRect(50, 0, 50, 20, 12)).toBeCloseTo(0, 6)
    expect(sdRoundedRect(60, 0, 50, 20, 12)).toBeGreaterThan(0)
  })

  test("gradSdRoundedRect points outward perpendicular to edges and diagonally at corners", () => {
    const [topX, topY] = gradSdRoundedRect(0, -18, 50, 20, 8)
    expect(topX).toBeCloseTo(0, 5)
    expect(topY).toBeCloseTo(-1, 5)

    const [cornerX, cornerY] = gradSdRoundedRect(46, 16, 50, 20, 8)
    expect(cornerX).toBeCloseTo(Math.SQRT1_2, 4)
    expect(cornerY).toBeCloseTo(Math.SQRT1_2, 4)
  })

  test("resolveEffectiveLensSpec keeps author defaults on standard surfaces and scales compact buttons", () => {
    expect(resolveEffectiveLensSpec(LIQUID_GLASS_PANEL_SPEC, 640, 120)).toEqual(LIQUID_GLASS_PANEL_SPEC)
    expect(resolveEffectiveLensSpec(LIQUID_GLASS_BUTTON_SPEC, 160, 48)).toEqual(LIQUID_GLASS_BUTTON_SPEC)

    const compact = resolveEffectiveLensSpec(LIQUID_GLASS_BUTTON_SPEC, 24, 24)
    expect(compact.refractionHeight).toBeCloseTo(10.8, 4)
    expect(compact.refractionAmount).toBeCloseTo(21.6, 4)
  })

  test("sampleRefractedOffset returns zero past refractionHeight and pulls inward inside rim", () => {
    const center = sampleRefractedOffset({
      x: 320,
      y: 60,
      width: 640,
      height: 120,
      radii: [22, 22, 22, 22],
      spec: LIQUID_GLASS_PANEL_SPEC,
    })
    expect(center).toEqual({ dx: 0, dy: 0 })

    const rightEdge = sampleRefractedOffset({
      x: 638,
      y: 60,
      width: 640,
      height: 120,
      radii: [22, 22, 22, 22],
      spec: LIQUID_GLASS_PANEL_SPEC,
    })
    expect(rightEdge.dx).toBeLessThan(0)
    expect(Math.abs(rightEdge.dy)).toBeLessThan(1e-5)
  })

  test("computeHighlightIntensity peaks along 45deg axis and vanishes on orthogonal corners", () => {
    const radii = [20, 20, 20, 20] as const
    const topLeft = computeHighlightIntensity({ cx: -40, cy: -40, halfW: 50, halfH: 50, radii })
    const bottomRight = computeHighlightIntensity({ cx: 40, cy: 40, halfW: 50, halfH: 50, radii })
    const topRight = computeHighlightIntensity({ cx: 40, cy: -40, halfW: 50, halfH: 50, radii })
    const bottomLeft = computeHighlightIntensity({ cx: -40, cy: 40, halfW: 50, halfH: 50, radii })

    expect(topLeft).toBeGreaterThan(0.95)
    expect(bottomRight).toBeGreaterThan(0.95)
    expect(topRight).toBeLessThan(0.05)
    expect(bottomLeft).toBeLessThan(0.05)
  })

  test("buildVibrancyMatrixValues preserves luminance row sums at 1.5 saturation", () => {
    const m = buildVibrancyMatrixValues(1.5)
    expect(m[0] + m[1] + m[2]).toBeCloseTo(1, 6)
    expect(m[3] + m[4] + m[5]).toBeCloseTo(1, 6)
    expect(m[6] + m[7] + m[8]).toBeCloseTo(1, 6)
  })
})

describe("Liquid Glass DOM runtime", () => {
  test("does not inject X-ray wallpaper canvas or SVG displacement filter onto panel buttons", () => {
    const panel = document.createElement("div")
    panel.className = "settings-screen"
    const btn = document.createElement("button")
    btn.setAttribute("data-component", "button-v2")
    btn.textContent = "Сохранить память"
    const staleCanvas = document.createElement("canvas")
    staleCanvas.setAttribute("data-oc-lg-layer", "true")
    btn.prepend(staleCanvas)
    btn.style.setProperty("--oc-lg-filter", "url(#oc-lg-f-stale)")
    panel.appendChild(btn)
    document.body.appendChild(panel)

    syncLiquidGlassEffect({
      enabled: true,
      background: { kind: "image", color: "#000000", image: "https://example.com/bg.png", blur: 0, dim: 20, panelOpacity: 90 },
    })

    const hasLegacyCanvas = btn.querySelector('[data-oc-lg-layer="true"]')
    const filterValue = btn.style.getPropertyValue("--oc-lg-filter")
    const svgRoot = document.getElementById("oc-liquid-glass-svg-defs")

    disposeLiquidGlassEffect()
    panel.remove()

    expect(hasLegacyCanvas).toBeNull()
    expect(filterValue).toBe("")
    expect(svgRoot).toBeNull()
  })
})
