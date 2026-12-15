/*
 * Ported from ascii.rest (MIT License) - "black prism"
 * A crystal prism standing on a mirror floor, splitting a beam of light.
 */
import type { AsciiBackgroundEnv, AsciiBackgroundFrame, AsciiBackgroundMeta, AsciiBackgroundPiece } from "./types"

export const meta: AsciiBackgroundMeta = {
  name: "black prism",
  cols: 200,
  rows: 100,
  cell: 1,
  fps: 15,
  ground: "#000000",
  palette: [
    "#161616", "#242424", "#363636", "#4a4a4a", "#636363", "#7e7e7e", "#9c9c9c", "#bcbcbc",
    "#dcdcdc", "#ffffff",
    "#ff2a3c", "#9a1c28", "#ff7417", "#a04a10", "#ffdf2e", "#a08c1c",
    "#38f56a", "#1f9a42", "#24dcff", "#16879e", "#3a64ff", "#233f9e",
    "#9a4cff", "#5f2f9e", "#fff4c8", "#d4f6ff", "#ffd2d6",
  ],
}

const INK = String.raw`
                               00
                             000000
                            00000000
                           0000000000
                          000000000000
                         00000000000000
                        0000000000000000
                       000000000000000000
                     0000000000000000000000
                    000000000000000000000000
                   00000000000000000000000000
                  0000000000000000000000000000
                 000000000000000000000000000000
                00000000000000000000000000000000
              000000000000000000000000000000000000
             00000000000000000000000000000000000000
            0000000000000000000000000000000000000000
           000000000000000000000000000000000000000000
          00000000000000000000000000000000000000000000
         0000000000000000000000000000000000000000000000
        000000000000000000000000000000000000000000000000
      0000000000000000000000000000000000000000000000000000
     000000000000000000000000000000000000000000000000000000
    00000000000000000000000000000000000000000000000000000000
   0000000000000000000000000000000000000000000000000000000000
  000000000000000000000000000000000000000000000000000000000000
`

const W = 200
const H = 100
const SCALE = 1.36
const TOP = 12
const ENTER = 0.46
const LEAVE = 0.5
const RED = 0.05
const VIOLET = 0.4
const DUST = 700
const DOTS = " ·•●"
const COVER = [0, 0.3, 0.6, 1]
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.47)

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const mix = (a: number, b: number, k: number) => a + (b - a) * k
const smooth = (a: number, b: number, v: number) => {
  const k = clamp((v - a) / (b - a))
  return k * k * (3 - 2 * k)
}
const hex = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255)

function hash(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function noise(x: number, y: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const u = fx * fx * (3 - 2 * fx)
  const v = fy * fy * (3 - 2 * fy)
  const a = hash(xi, yi)
  const b = hash(xi + 1, yi)
  const c = hash(xi, yi + 1)
  const d = hash(xi + 1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

function seg(px: number, py: number, ax: number, ay: number, bx: number, by: number): [number, number] {
  const dx = bx - ax
  const dy = by - ay
  const s = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))
  const ex = ax + dx * s - px
  const ey = ay + dy * s - py
  return [Math.sqrt(ex * ex + ey * ey), s]
}

const BANDS = [
  [1, 0.08, 0.14],
  [1, 0.42, 0.04],
  [1, 0.88, 0.12],
  [0.2, 1, 0.38],
  [0.12, 0.84, 1],
  [0.2, 0.36, 1],
  [0.6, 0.28, 1],
]

function spectrum(u: number): [number, number, number] {
  const f = clamp(u) * (BANDS.length - 1)
  const i = Math.min(BANDS.length - 2, Math.floor(f))
  const k = f - i
  const a = BANDS[i]
  const b = BANDS[i + 1]
  return [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)]
}

export function createBlackPrism(): AsciiBackgroundFrame {
  const palette = meta.palette.map(hex)
  const nCells = W * H
  const out: string[] = new Array(nCells)
  const lut = new Uint8Array(32768).fill(255)

  const nearest = (r: number, g: number, b: number): number => {
    const k = (Math.min(31, (r * 31.99) | 0) << 10) | (Math.min(31, (g * 31.99) | 0) << 5) | Math.min(31, (b * 31.99) | 0)
    if (lut[k] !== 255) return lut[k]

    let best = 0
    let bd = 1e9
    for (let i = 0; i < palette.length; i++) {
      const dr = palette[i][0] - r
      const dg = palette[i][1] - g
      const db = palette[i][2] - b
      const d = 0.3 * dr * dr + 0.5 * dg * dg + 0.2 * db * db
      if (d < bd) {
        bd = d
        best = i
      }
    }

    lut[k] = best
    return best
  }

  const ink = INK.slice(1, -1).split("\n")
  const gw = Math.max(...ink.map((line) => line.length))
  const gh = ink.length
  let c0 = gw
  let c1 = 0
  for (const line of ink) {
    for (let c = 0; c < line.length; c++) {
      if (line[c] !== " ") {
        c0 = Math.min(c0, c)
        c1 = Math.max(c1, c)
      }
    }
  }

  const at = (c: number, r: number) => (r >= 0 && r < gh && c >= 0 && c < gw && ink[r][c] && ink[r][c] !== " " ? 1 : 0)
  const bilinear = (gx: number, gy: number) => {
    const x = gx - 0.5
    const y = gy - 0.5
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const fx = x - xi
    const fy = y - yi
    const a = at(xi, yi)
    const b = at(xi + 1, yi)
    const c = at(xi, yi + 1)
    const d = at(xi + 1, yi + 1)
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
  }

  const left = W / 2 - ((c1 + 1 - c0) * SCALE) / 2
  const base = TOP + gh * 2 * SCALE
  const floorRow = Math.round(base)
  const toGrid = (x: number, y: number): [number, number] => [c0 + (x - left) / SCALE, (y - TOP) / (2 * SCALE)]
  const coverAt = (x: number, y: number) => {
    let s = 0
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const [gx, gy] = toGrid(x + i * 0.9, y + j * 1.1)
        s += bilinear(gx, gy)
      }
    }
    return s / 9
  }

  const cov = new Float32Array(nCells)
  for (let r = 0; r < H; r++) {
    for (let x = 0; x < W; x++) cov[r * W + x] = smooth(0.38, 0.62, coverAt(x + 0.5, r + 0.5))
  }

  const rim = new Float32Array(nCells)
  for (let r = 1; r < H - 1; r++) {
    for (let x = 1; x < W - 1; x++) {
      const k = r * W + x
      const gx = cov[k + 1] - cov[k - 1]
      const gy = cov[k + W] - cov[k - W]
      rim[k] = clamp(Math.sqrt(gx * gx + gy * gy) * 1.25)
    }
  }

  const ax = W / 2
  const ay = TOP
  const lx = left
  const rx = W - left
  const by = base
  const ex = mix(ax, lx, ENTER)
  const ey = mix(ay, by, ENTER)
  const xx = mix(ax, rx, LEAVE)
  const xy = mix(ay, by, LEAVE)
  const sx = -4
  const sy = ey + 21
  const bx = mix(ex, xx, 0.62)
  const bby = by - 1

  const beamD = new Float32Array(nCells)
  const beamS = new Float32Array(nCells)
  const inner = new Float32Array(nCells)
  const ghost = new Float32Array(nCells)
  const fanU = new Float32Array(nCells).fill(-1)
  const fanR = new Float32Array(nCells)
  const sheen = new Float32Array(nCells)

  for (let r = 0; r < H; r++) {
    for (let x = 0; x < W; x++) {
      const k = r * W + x
      const px = x + 0.5
      const py = r + 0.5
      const [d, s] = seg(px, py, sx, sy, ex, ey)
      beamD[k] = d
      beamS[k] = s * Math.hypot(ex - sx, ey - sy)

      const [di, si] = seg(px, py, ex, ey, xx, xy)
      inner[k] = Math.exp(-((di / (1 + si * 0.8)) ** 2))

      const [d1] = seg(px, py, ex, ey, bx, bby)
      const [d2] = seg(px, py, bx, bby, xx + 2, xy + 9)
      ghost[k] = Math.exp(-((Math.min(d1, d2) / 0.8) ** 2))

      const dL = ((px - ax) * (by - ay) + (py - ay) * (ax - lx)) / Math.hypot(by - ay, ax - lx)
      const dR = ((rx - ax) * (py - ay) - (px - ax) * (by - ay)) / Math.hypot(by - ay, rx - ax)
      const dB = by - py
      const edge = Math.min(dL, dR, dB)
      const up = smooth(by, ay + 10, py)
      const echo = Math.exp(-(((dL - 6) / 0.8) ** 2)) + 0.6 * Math.exp(-(((dR - 6) / 0.8) ** 2))
      sheen[k] = Math.exp(-edge / 1.4) * 0.07 + echo * up * 0.16 + Math.exp(-(((dB - 5) / 0.8) ** 2)) * 0.06

      const fx = px - xx
      const fy = py - xy
      if (fx > -2 && py < floorRow) {
        const a = Math.atan2(fy, fx)
        fanU[k] = (a - RED) / (VIOLET - RED)
        fanR[k] = Math.sqrt(fx * fx + fy * fy)
      }
    }
  }

  const motes: [number, number, number, number, number, number][] = []
  for (let i = 0; i < DUST; i++) {
    motes.push([
      hash(i, 1) * W,
      hash(i, 2) * floorRow,
      0.6 + hash(i, 3) * 2.4,
      (hash(i, 4) - 0.5) * 1.2,
      hash(i, 5) * 6.28,
      1 + hash(i, 6) * 3,
    ])
  }

  const spark = new Float32Array(nCells)
  const bufR = new Float32Array(nCells)
  const bufG = new Float32Array(nCells)
  const bufB = new Float32Array(nCells)

  return (t: number, env: AsciiBackgroundEnv = {}) => {
    const pulse = 0.84 + 0.16 * Math.sin(t * 1.6)
    spark.fill(0)

    for (const [mx, my, vx, vy, ph, tw] of motes) {
      const x = (((mx + vx * t + 2 * Math.sin(t * 0.4 + ph)) % W) + W) % W
      const y = (((my + vy * t + 1.5 * Math.sin(t * 0.3 + ph * 2)) % floorRow) + floorRow) % floorRow
      const k = Math.floor(y) * W + Math.floor(x)
      spark[k] = Math.max(spark[k], Math.pow(0.5 + 0.5 * Math.sin(t * tw + ph), 3))
    }

    for (let r = 0; r < H; r++) {
      for (let x = 0; x < W; x++) {
        const k = r * W + x
        let cr = 0
        let cg = 0
        let cbl = 0
        const floor = 0

        if (r >= floorRow) {
          const below = r - floorRow
          const m = (floorRow - 1 - below) * W
          const wob = Math.round(0.7 * Math.sin(r * 1.7 + t * 2))
          const x0 = Math.max(0, x - 1 + wob)
          const x1 = Math.min(W - 1, x + 1 + wob)
          const xc = Math.max(0, Math.min(W - 1, x + wob))
          const fall = 0.6 * Math.exp(-below / 10)
          cr = (bufR[m + x0] + 2 * bufR[m + xc] + bufR[m + x1]) * 0.25 * fall
          cg = (bufG[m + x0] + 2 * bufG[m + xc] + bufG[m + x1]) * 0.25 * fall
          cbl = (bufB[m + x0] + 2 * bufB[m + xc] + bufB[m + x1]) * 0.25 * fall

          if (below === 0) {
            const h = 0.1 + 0.25 * Math.exp(-(((x + 0.5 - ax) / 60) ** 2))
            cr += h
            cg += h
            cbl += h
          }

          if (x > xx) {
            const u = clamp((x - xx) / (W - xx))
            const [sr, sg, sb] = spectrum(0.55 + 0.45 * u)
            const spill = 0.13 * smooth(0, 0.25, u) * Math.exp(-below / 4) * pulse
            cr += sr * spill
            cg += sg * spill
            cbl += sb * spill
          }
        }

        if (r < floorRow) {
          const c = cov[k]
          let lr = 0
          let lg = 0
          let lb = 0

          const bd = beamD[k]
          if (bd < 30) {
            const wave = 0.85 + 0.15 * Math.sin(beamS[k] * 0.16 - t * 7)
            const core = Math.exp(-((bd / 1.45) ** 2)) * 1.3 * pulse * wave
            const halo = Math.exp(-bd / 2.2) * 0.3 * pulse
            const v = (core + halo) * smooth(0, 6, beamS[k]) * (1 - c * 0.9)
            lr += v
            lg += v
            lb += v * 1.02
          }

          const u = fanU[k]
          if (u > -0.3 && u < 1.3 && c < 0.9) {
            const d = fanR[k]
            const band = smooth(-0.05, 0.04, u) * smooth(1.05, 0.96, u)
            if (band > 0) {
              const [sr, sg, sb] = spectrum(u)
              const shimmer =
                0.82 +
                0.18 * noise(u * 16 + t * 0.5, d * 0.05 - t * 0.9) +
                0.08 * Math.sin(d * 0.32 - t * 5 + u * 4)
              const v = band * shimmer * pulse * (0.75 + 0.35 * Math.exp(-d / 30)) * smooth(0, 4, d) * (1 - c)
              lr += sr * v
              lg += sg * v
              lb += sb * v
            }

            const edge = Math.exp(-Math.max(0, -u, u - 1) * 12) * (1 - band) * 0.12 * smooth(0, 10, fanR[k]) * (1 - c)
            const [er, eg, eb] = spectrum(u)
            lr += er * edge
            lg += eg * edge
            lb += eb * edge
          }

          const de = Math.hypot(x + 0.5 - ex, r + 0.5 - ey)
          const dx = Math.hypot(x + 0.5 - xx, r + 0.5 - xy)
          const spot = (Math.exp(-de / 2.2) * 1.1 + Math.exp(-de / 7) * 0.08) * pulse
          lr += spot
          lg += spot
          lb += spot

          const exit = (Math.exp(-dx / 2) * 0.7 + Math.exp(-dx / 7) * 0.08) * pulse
          lr += exit
          lg += exit * 0.97
          lb += exit * 0.95

          const lp = Math.max(lr, lg, lb)
          if (spark[k] > 0 && lp > 0.02) {
            const s = spark[k] * Math.min(1, lp * 4) * 1.4
            const n = 1 / Math.max(lp, 1e-3)
            cr += s * (0.5 + 0.5 * lr * n)
            cg += s * (0.5 + 0.5 * lg * n)
            cbl += s * (0.5 + 0.5 * lb * n)
          }

          cr += lr
          cg += lg
          cbl += lb

          if (c > 0.01) {
            const py = (r + 0.5 - ay) / (by - ay)
            const drift = 0.5 + 0.5 * Math.sin(t * 0.5 + (x - r) * 0.04)
            const g = 0.012 * py + sheen[k] * (0.5 + 0.5 * drift) + inner[k] * 0.55 * pulse + ghost[k] * 0.08
            const tint = smooth(0.4, 1, (x + 0.5 - ex) / (xx - ex)) * inner[k] * 0.25
            cr += c * (g + tint * 0.3)
            cg += c * (g + tint * 0.15)
            cbl += c * (g + tint * 0.45)
          }

          const e = rim[k]
          if (e > 0.02) {
            const near = Math.exp(-de / 16) * 0.5 + Math.exp(-dx / 16) * 0.35
            const top = Math.exp(-Math.hypot(x + 0.5 - ax, r + 0.5 - ay) / 10) * 0.25
            const v = e * (0.62 + near * pulse + top)
            cr += v
            cg += v
            cbl += v
          }
        }

        bufR[k] = cr
        bufG[k] = cg
        bufB[k] = cbl

        const peak = Math.max(cr, cg, cbl, 1e-4)
        const level = clamp(floor + (1 - floor) * Math.pow(peak, 0.85) * 0.95)
        const step = Math.max(0, Math.min(3, Math.round(level * 3 + BAYER[(r & 3) * 4 + (x & 3)])))
        out[k] = DOTS[step]

        if (env.color) {
          const want = step ? Math.min(1, (level + 0.06) / COVER[step]) : 0
          const s = (0.3 + 0.7 * want) / peak
          env.color[k] = nearest(clamp(cr * s), clamp(cg * s), clamp(cbl * s))
        }
      }
    }

    const lines: string[] = []
    for (let r = 0; r < H; r++) lines.push(out.slice(r * W, (r + 1) * W).join(""))
    return lines.join("\n")
  }
}

export const blackPrismPiece: AsciiBackgroundPiece = {
  meta,
  create: createBlackPrism,
}
