// Adapted from ascii.rest "galaxy" by @bas3line (MIT License).
import { mulberry32 } from "./prng"
import type { AsciiWordmarkFrame, AsciiWordmarkMeta, AsciiWordmarkPiece } from "./types"

export const meta: AsciiWordmarkMeta = {
  name: "galaxy",
  cols: 64,
  rows: 26,
  fps: 20,
}

const RAMP = " .:-=+*#%@"

const TAU = Math.PI * 2

export function createGalaxy(): AsciiWordmarkFrame {
  const { cols, rows } = meta
  const cx = cols / 2
  const cy = rows / 2
  const R = 28
  const INC = 0.78
  const PA = -0.14
  const cpa = Math.cos(PA)
  const spa = Math.sin(PA)
  const WIND = 1 / Math.tan(0.5)
  const PATTERN = 0.1
  const rand = mulberry32(11)

  const stars = Array.from({ length: 110 }, () => ({
    r: 0.3 + 0.62 * Math.sqrt(rand()),
    a: rand() * TAU,
    b: 0.2 + 0.2 * rand(),
  }))

  const field = new Float32Array(cols * rows)
  const bg: [number, string][] = []

  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 6; gx++) {
      for (let tries = 0; tries < 6; tries++) {
        const c = 1 + Math.floor(((gx + rand()) / 6) * (cols - 2))
        const r = 1 + Math.floor(((gy + rand()) / 4) * (rows - 2))
        const x = c - cx
        const y = (r - cy) * 2
        const u = (x * cpa + y * spa) / R
        const v = (-x * spa + y * cpa) / (R * INC)

        if (u * u + v * v < 1.4) continue

        bg.push([c + r * cols, rand() < 0.2 ? "+" : "."])
        break
      }
    }
  }

  const light = (x: number, y: number, turn: number) => {
    const u = (x * cpa + y * spa) / R
    const v = (-x * spa + y * cpa) / (R * INC)
    const r = Math.hypot(u, v)

    if (r > 1.1) return 0

    const phi = Math.atan2(v, u)
    const bulge = 1.6 * Math.exp(-((Math.hypot(u, v * INC * 1.4) / 0.17) ** 2))
    const disc = 0.15 * Math.exp(-r / 0.3)
    const w = 2 * (phi - turn - Math.log(r + 1e-6) * WIND)
    const arm = (0.5 + 0.5 * Math.cos(w)) ** 3.5
    const dust = (0.5 + 0.5 * Math.cos(w - 1.3)) ** 8
    const s = Math.min(1, Math.max(0, (r - 0.12) / 0.16))
    const reach = s * s * (3 - 2 * s) * (1.3 - 0.8 * r) * Math.exp(-((r / 0.8) ** 3))

    return (bulge + disc + arm * reach) * (1 - 0.75 * dust * reach * Math.min(1, r / 0.3))
  }

  return (t) => {
    const turn = -PATTERN * t

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c + 0.5 - cx
        const y = (r + 0.25 - cy) * 2
        const y2 = (r + 0.75 - cy) * 2

        field[c + r * cols] = (light(x, y, turn) + light(x, y2, turn)) / 2
      }
    }

    for (const s of stars) {
      const a = s.a - (s.b * t) / (s.r + 0.08)
      const u = s.r * Math.cos(a) * R
      const v = s.r * Math.sin(a) * R * INC
      const x = u * cpa - v * spa
      const y = u * spa + v * cpa
      const c = Math.floor(cx + x)
      const r = Math.floor(cy + y / 2)

      if (c >= 0 && c < cols && r >= 0 && r < rows) field[c + r * cols] *= 1.6
    }

    const out: string[] = new Array(cols * rows)

    for (let k = 0; k < cols * rows; k++) {
      const b = 1 - Math.exp(-1.8 * field[k])

      out[k] = RAMP[Math.min(RAMP.length - 1, Math.floor(b * RAMP.length))]
    }

    for (const [k, ch] of bg) {
      if (out[k] === " ") out[k] = ch
    }

    const lines: string[] = []

    for (let r = 0; r < rows; r++) {
      lines.push(out.slice(r * cols, (r + 1) * cols).join(""))
    }

    return lines.join("\n")
  }
}

export const galaxyPiece: AsciiWordmarkPiece = {
  meta,
  create: createGalaxy,
}
