/** Computes distance-falloff Y shift (px) and active scale for an avatar item in a horizontal group. */
export function computeAvatarShift(
  index: number,
  activeIndex: number | null,
  options?: { readonly lift?: number; readonly falloff?: number; readonly scale?: number },
): { readonly shiftPx: number; readonly scale: number } {
  if (activeIndex === null) return { shiftPx: 0, scale: 1 }
  const lift = options?.lift ?? -5
  const falloff = options?.falloff ?? 0.45
  const scale = options?.scale ?? 1.08
  const distance = Math.abs(index - activeIndex)
  return {
    shiftPx: Number((lift * Math.pow(falloff, distance)).toFixed(3)),
    scale: index === activeIndex ? scale : 1,
  }
}

/** Snaps a normalized [0, 1] pointer ratio to the nearest discrete stop index. */
export function resolveMagneticIndex(ratio: number, count: number): number {
  if (count <= 1) return 0
  const clamped = Math.max(0, Math.min(1, ratio))
  return Math.max(0, Math.min(count - 1, Math.round(clamped * (count - 1))))
}

/** Computes thumb offset (px), pill fill right-cut (%), and zero-state flag for MagneticSlider. */
export function computeSliderGeometry(
  ratio: number,
  width: number,
  thumb: number,
  inset: number,
): { readonly xPx: number; readonly cutPercent: number; readonly isMin: boolean } {
  const clamped = Math.max(0, Math.min(1, ratio))
  const travel = Math.max(0, width - thumb - inset * 2)
  const rawX = travel * clamped
  const rightEdge = Math.min(width, rawX + Math.min(1, clamped * 8) * (inset * 2 + thumb))
  const cutPercent = width > 0 ? Number(Math.max(0, Math.min(100, 100 - (rightEdge / width) * 100)).toFixed(2)) : 100
  return {
    xPx: Number(rawX.toFixed(2)),
    cutPercent,
    isMin: clamped <= 0.0005,
  }
}
