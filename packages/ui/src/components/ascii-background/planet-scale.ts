/*
 * Ported from ascii.rest (MIT License) - "planet scale"
 * A dark planet cut by two backlit chasms, orbited by a small moon.
 */
import type { AsciiBackgroundEnv, AsciiBackgroundFrame, AsciiBackgroundMeta, AsciiBackgroundPiece } from "./types"

export const meta: AsciiBackgroundMeta = {
  name: "planet scale",
  cols: 200,
  rows: 100,
  cell: 1,
  fps: 15,
  ground: "#050505",
  palette: [
    "#101010", "#181818", "#202020", "#282828", "#303030", "#3a3a3a", "#444444", "#4e4e4e",
    "#585858", "#636363", "#6e6e6e", "#797979", "#858585", "#919191", "#9d9d9d", "#a9a9a9",
    "#b5b5b5", "#c1c1c1", "#cccccc", "#d7d7d7", "#e1e1e1", "#eaeaea", "#f3f3f3", "#ffffff",
  ],
}

const INK = String.raw`

                  00000000000000000000
              0000000000000000000000000000
           0000000000000000000000000000000000
         00000000000000000000000000000000000000
       000000000000000000000000000000000000000000
      00000000000000000000000000000000000000000000
     0000000000000000000000000000000000000000000000
    000000000000000000000000000000000000000000000000
   000000000000000000000000000000000000000000000000
  00000000000000000000000000000000000000000000000
  000000000000000000000000000000000000000000000
  0000000000000000000000000000000000000000000
  00000000000000000000000000000000000000000
  00000000000000000000000000    000000000           00
  000000000000000000000000    000000000           0000
  0000000000000000000000    000000000           000000
  00000000000000000000    000000000           00000000
   00000000000000000    000000000           000000000
    00000000000000    000000000           0000000000
     00000000000    000000000           00000000000
      00000000    000000000           000000000000
       00000    000000000           0000000000000
         0    000000000           0000000000000
             00000000           0000000000000
              00000           000000000000
                            0000000000

`

const W = 200
const H = 100
const CX = 100
const CY = 50
const R = 41
const SUN = [-0.68, -0.68, 0.2]
const MOON_R = 7
const ORBIT = 16
const DOTS = " ·•●"
const COVER = [0, 0.3, 0.6, 1]
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.47)

function hash(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function noise(x: number, y: number, period: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const fx = x - xi
  const fy = y - yi
  const u = fx * fx * (3 - 2 * fx)
  const v = fy * fy * (3 - 2 * fy)
  let x0 = xi
  let x1 = xi + 1
  if (period) {
    x0 = ((xi % period) + period) % period
    x1 = (x0 + 1) % period
  }

  const a = hash(x0, yi)
  const b = hash(x1, yi)
  const c = hash(x0, yi + 1)
  const d = hash(x1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

function fbm(x: number, y: number, octaves: number, period: number): number {
  let s = 0
  let n = 0
  let amp = 0.5
  let f = 1
  for (let i = 0; i < octaves; i++) {
    s += amp * noise(x * f, y * f, period * f)
    n += amp
    amp *= 0.5
    f *= 2
  }
  return s / n
}

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (a: number, b: number, v: number) => {
  const k = clamp((v - a) / (b - a))
  return k * k * (3 - 2 * k)
}
const hex = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255)

function blur(a: Float32Array, passes: number) {
  const b = new Float32Array(a.length)
  for (let p = 0; p < passes; p++) {
    for (let r = 0; r < H; r++) {
      for (let x = 0; x < W; x++) {
        let s = 0
        for (let i = -1; i <= 1; i++) s += a[r * W + Math.min(W - 1, Math.max(0, x + i))]
        b[r * W + x] = s / 3
      }
    }

    for (let r = 0; r < H; r++) {
      for (let x = 0; x < W; x++) {
        let s = 0
        for (let i = -1; i <= 1; i++) s += b[Math.min(H - 1, Math.max(0, r + i)) * W + x]
        a[r * W + x] = s / 3
      }
    }
  }
}

export function createPlanetScale(): AsciiBackgroundFrame {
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
  const at = (c: number, r: number) => (r >= 0 && r < gh && c >= 0 && c < gw && ink[r][c] && ink[r][c] !== " " ? 1 : 0)

  let c0 = gw
  let c1 = 0
  let r0 = gh
  let r1 = 0
  for (let r = 0; r < gh; r++) {
    for (let c = 0; c < gw; c++) {
      if (at(c, r)) {
        c0 = Math.min(c0, c)
        c1 = Math.max(c1, c + 1)
        r0 = Math.min(r0, r)
        r1 = Math.max(r1, r + 1)
      }
    }
  }

  const cov = (u: number, v: number) => {
    const x = u - 0.5
    const y = v - 0.5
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

  const body = new Float32Array(nCells)
  for (let r = 0; r < H; r++) {
    for (let x = 0; x < W; x++) {
      const dx = (x + 0.5 - CX) / R
      const dy = (r + 0.5 - CY) / R
      const u = c0 + ((dx + 1) / 2) * (c1 - c0)
      const v = r0 + ((dy + 1) / 2) * (r1 - r0)
      body[r * W + x] = cov(u, v)
    }
  }

  blur(body, 2)
  const solid = new Float32Array(nCells)
  const cut = new Float32Array(nCells)
  const glow = new Float32Array(nCells)

  for (let k = 0; k < nCells; k++) {
    const x = k % W
    const r = (k / W) | 0
    const d = Math.hypot(x + 0.5 - CX, r + 0.5 - CY)
    const disc = smooth(R + 0.6, R - 0.6, d)
    const m = smooth(0.38, 0.62, body[k])
    solid[k] = disc * m
    cut[k] = disc * (1 - m)
    glow[k] = cut[k]
  }

  blur(glow, 1)

  const s2 = Math.SQRT1_2
  const nx = new Float32Array(nCells)
  const ny = new Float32Array(nCells)
  const nz = new Float32Array(nCells)
  const lat = new Float32Array(nCells)
  const lon = new Float32Array(nCells)

  for (let k = 0; k < nCells; k++) {
    const x = k % W
    const r = (k / W) | 0
    const a = (x + 0.5 - CX) / R
    const b = (r + 0.5 - CY) / R
    const q = a * a + b * b
    if (q >= 1.02) continue

    const z = Math.sqrt(Math.max(0, 1 - q))
    nx[k] = a
    ny[k] = b
    nz[k] = z
    lat[k] = Math.asin(Math.max(-1, Math.min(1, (a + b) * s2)))
    lon[k] = Math.atan2((a - b) * s2, z)
  }

  const laCount = 96
  const loCount = 256
  const bands = new Float32Array(laCount * loCount)

  for (let i = 0; i < laCount; i++) {
    for (let j = 0; j < loCount; j++) {
      const la = i / laCount
      const lo = j / loCount
      const warp = fbm(lo * 12, la * 6, 3, 12) * 0.08
      const stripe = 0.5 + 0.5 * Math.sin((la + warp) * 38 + 1.6 * Math.sin(la * 17))
      bands[i * loCount + j] = 0.75 * stripe + 0.25 * fbm(lo * 16, la * 30, 3, 16)
    }
  }

  const star = new Float32Array(nCells)
  for (let k = 0; k < nCells; k++) {
    const x = k % W
    const r = (k / W) | 0
    const h = hash(x * 3 + 7, r * 5 + 1)
    if (h > 0.986) star[k] = 0.35 + 0.65 * hash(x, r + 99)
  }

  const lightVec = SUN.map((v) => v / Math.hypot(...SUN))
  const lightHorizon = Math.hypot(lightVec[0], lightVec[1])
  const backPoint = [CX + 18, CY + 18]
  const back = new Float32Array(nCells)
  const facing = new Float32Array(nCells)

  for (let k = 0; k < nCells; k++) {
    const x = k % W
    const r = (k / W) | 0
    back[k] = Math.hypot(x + 0.5 - backPoint[0], r + 0.5 - backPoint[1])
    facing[k] = (nx[k] * lightVec[0] + ny[k] * lightVec[1]) / Math.max(1e-3, Math.hypot(nx[k], ny[k])) / lightHorizon
  }

  return (t: number, env: AsciiBackgroundEnv = {}) => {
    const spin = (t / 120) * loCount
    const a = (t / ORBIT) * Math.PI * 2 + 2.2
    const ex = Math.cos(a) * 66
    const ey = Math.sin(a) * 11
    const tilt = -0.32
    const mx = CX + ex * Math.cos(tilt) - ey * Math.sin(tilt)
    const my = CY + ex * Math.sin(tilt) + ey * Math.cos(tilt)
    const front = Math.sin(a) > 0
    const mr = MOON_R * (1 + 0.08 * Math.sin(a))

    for (let r = 0; r < H; r++) {
      for (let x = 0; x < W; x++) {
        const k = r * W + x
        const y = r + 0.5
        let floor = 0
        const fade = 1
        const px = x + 0.5 - CX
        const py = y - CY
        const d = Math.sqrt(px * px + py * py)
        const sp = solid[k]

        const db = back[k]
        const toward = 0.15 + 0.85 * smooth(80, 25, db)
        const corona = Math.exp(-Math.max(0, d - R) / 1.6) * 0.55 + Math.exp(-Math.max(0, d - R) / 6) * 0.14 * toward
        let bg = corona * toward * smooth(R - 2, R + 0.5, d)

        if (star[k]) {
          const tw = 0.65 + 0.35 * Math.sin(t * (1.3 + hash(x, r) * 2.5) + hash(r, x) * 6.28)
          bg = Math.max(bg, star[k] * tw * smooth(R + 3, R + 14, d))
        }

        const c = cut[k]
        if (c > 0) bg = Math.max(bg, c * (0.72 + 0.45 * Math.exp(-db / 30)))

        let v = bg
        if (sp > 0.001) {
          const n0 = nx[k]
          const n1 = ny[k]
          const n2 = nz[k]
          const day = n0 * lightVec[0] + n1 * lightVec[1] + n2 * lightVec[2]
          const li = (lat[k] / Math.PI + 0.5) * (laCount - 1)
          let lj = ((lon[k] / (Math.PI * 2) + 0.5) * loCount + spin) % loCount
          if (lj < 0) lj += loCount

          const tex = bands[(li | 0) * loCount + (lj | 0)]
          const lit = smooth(-0.04, 0.2, day) * (0.03 + 0.7 * Math.pow(Math.max(0, day), 1.5))
          let s = lit * (0.6 + 0.65 * tex)
          const limb = smooth(0.9, 0.995, d / R)
          const fc = facing[k]

          s += limb * smooth(0.1, 0.8, fc) * 0.9
          s += glow[k] * 0.3
          s += smooth(0.86, 0.985, d / R) * 0.95 * toward * (1 - smooth(-0.3, 0.3, fc))

          const night = 1 - smooth(-0.12, 0.06, day)
          if (night > 0 && n2 > 0.15) {
            const row = ((n0 + n1) * s2 * R) / 4
            const ri = Math.round(row)
            if (Math.abs(row - ri) < 0.14) {
              const segIndex = Math.floor((lon[k] + (spin / loCount) * Math.PI * 2) * 26)
              if (hash(segIndex, ri + 40) > 0.5) {
                const pulse = Math.pow(
                  0.5 + 0.5 * Math.sin(segIndex * 0.5 - t * 2.4 * (0.6 + hash(ri, 3)) + ri * 2),
                  8,
                )
                s += night * (0.3 + 0.7 * pulse) * (0.3 + 0.7 * n2)
              }
            }
          }

          v = v * (1 - sp) + s * sp
          floor = 0.07 * sp
        }

        const dmx = x + 0.5 - mx
        const dmy = y - my
        const dm = Math.sqrt(dmx * dmx + dmy * dmy)
        if (dm < mr + 0.6 && (front || sp < 0.5)) {
          const a0 = dmx / mr
          const a1 = dmy / mr
          const z = Math.sqrt(Math.max(0, 1 - a0 * a0 - a1 * a1))
          const day = a0 * lightVec[0] + a1 * lightVec[1] + z * lightVec[2]
          const crater = 0.75 + 0.25 * fbm(dmx * 0.6 + 40, dmy * 0.6, 2, 0)
          let s = smooth(-0.05, 0.25, day) * (0.3 + 0.8 * Math.max(0, day)) * crater
          s +=
            smooth(0.75, 1, dm / mr) *
            smooth(0.2, 0.9, (a0 * lightVec[0] + a1 * lightVec[1]) / Math.max(1e-3, dm / mr) / lightHorizon) *
            0.7
          s = Math.max(s, 0.05)

          const edge = smooth(mr + 0.6, mr - 0.6, dm)
          v = v * (1 - edge) + s * edge
          floor = Math.max(floor * (1 - edge), 0.22 * edge)
        }

        const peak = Math.max(v, 1e-4)
        const level = clamp(floor + (1 - floor) * Math.pow(peak, 0.85) * 0.95) * fade
        const step = Math.max(0, Math.min(3, Math.round(level * 3 + BAYER[(r & 3) * 4 + (x & 3)])))
        out[k] = DOTS[step]

        if (env.color) {
          const want = step ? Math.min(1, (level + 0.06) / COVER[step]) : 0
          const g = clamp((0.3 + 0.7 * want) * (0.22 + 0.78 * smooth(0, 0.6, peak)))
          env.color[k] = nearest(g, g, g)
        }
      }
    }

    const lines: string[] = []
    for (let r = 0; r < H; r++) lines.push(out.slice(r * W, (r + 1) * W).join(""))
    return lines.join("\n")
  }
}

export const planetScalePiece: AsciiBackgroundPiece = {
  meta,
  create: createPlanetScale,
}
