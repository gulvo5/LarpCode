import { describe, expect, test } from "bun:test"
import { computeAvatarShift, computeSliderGeometry, resolveMagneticIndex } from "./math"

describe("transitions math helpers", () => {
  test("computeAvatarShift applies exponential distance falloff and bouncy zero reset", () => {
    expect(computeAvatarShift(2, 2)).toEqual({ shiftPx: -5, scale: 1.08 })
    expect(computeAvatarShift(1, 2)).toEqual({ shiftPx: -2.25, scale: 1 })
    expect(computeAvatarShift(3, 2)).toEqual({ shiftPx: -2.25, scale: 1 })
    expect(computeAvatarShift(0, 2)).toEqual({ shiftPx: -1.013, scale: 1 })
    expect(computeAvatarShift(2, null)).toEqual({ shiftPx: 0, scale: 1 })
  })

  test("resolveMagneticIndex snaps pointer ratio cleanly across effort stops", () => {
    expect(resolveMagneticIndex(-0.5, 5)).toBe(0)
    expect(resolveMagneticIndex(0.11, 5)).toBe(0)
    expect(resolveMagneticIndex(0.13, 5)).toBe(1)
    expect(resolveMagneticIndex(0.5, 5)).toBe(2)
    expect(resolveMagneticIndex(0.76, 5)).toBe(3)
    expect(resolveMagneticIndex(0.92, 5)).toBe(4)
    expect(resolveMagneticIndex(1.8, 5)).toBe(4)
    expect(resolveMagneticIndex(0.5, 1)).toBe(0)
  })

  test("computeSliderGeometry wraps thumb cleanly and reaches 100% fill at max stop", () => {
    expect(computeSliderGeometry(0, 220, 20, 3)).toEqual({ xPx: 0, cutPercent: 100, isMin: true })
    expect(computeSliderGeometry(0.5, 220, 20, 3)).toEqual({ xPx: 97, cutPercent: 44.09, isMin: false })
    expect(computeSliderGeometry(1, 220, 20, 3)).toEqual({ xPx: 194, cutPercent: 0, isMin: false })
  })
})
