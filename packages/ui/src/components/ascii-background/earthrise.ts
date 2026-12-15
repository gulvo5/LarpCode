/*
 * Ported from ascii.rest (MIT License) - "earthrise"
 * The Earth rising over a cratered lunar horizon in long low sunlight.
 */
import type { AsciiBackgroundEnv, AsciiBackgroundFrame, AsciiBackgroundMeta, AsciiBackgroundPiece } from "./types"

export const meta: AsciiBackgroundMeta = {
  name: "earthrise",
  cols: 200,
  rows: 100,
  cell: 1,
  fps: 15,
  ground: "#030408",
  palette: [
    "#18181b", "#232326", "#303033", "#414143", "#555556", "#6b6a69", "#83817d", "#9c9993",
    "#b6b2aa", "#cfcac1", "#e6e1d8", "#f7f4ee",
    "#0c1120", "#131a2e", "#1b2540", "#262f4a",
    "#dfe9ff",
    "#0a2259", "#0f2f72", "#15408c", "#1d53a6", "#2a69bf", "#4386d3",
    "#6eaeea", "#a8d3f6",
    "#e8f0fa", "#c2d0e3", "#8b9fbc",
    "#2f4a26", "#3b5a2c", "#5b7238", "#7a9150", "#77783f", "#8f8550", "#a8955e", "#6b5634",
    "#b9774a", "#8a4838",
  ],
}

const W = 200
const H = 100
const EYE = 37
const F = 112
const CAM_H = 20
const RM = 1500
const ZMAX = 520
const EC = [141, 32]
const ER = 22
const LON0 = 3.5
const RISE = 5
const RISE_T = 150
const DOTS = " ·•●"
const COVER = [0, 0.3, 0.6, 1]
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.47)
const BRIGHT = [
  [24, 9, 1, 4.6],
  [67, 27, 0.85, 3.4],
  [99, 12, 0.95, 5.8],
  [189, 7, 0.8, 4.1],
]

const SUN = (() => {
  const v = [0.94, 0.14, -0.3]
  const l = Math.hypot(...v)
  return v.map((c) => c / l)
})()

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

const clamp = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (a: number, b: number, v: number): number => {
  const k = clamp((v - a) / (b - a))
  return k * k * (3 - 2 * k)
}
const mix = (a: number, b: number, k: number): number => a + (b - a) * k
const hex = (s: string): number[] => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255)

const bowl = (q: number, r: number): number =>
  r * ((q < 1 ? -0.36 * (1 - q * q) : 0) + 0.14 * Math.exp(-(((q - 1) / 0.25) ** 2)))

function craters(xCoord: number, zCoord: number, cell: number, salt: number, r0: number, r1: number, p: number): number {
  const ci = Math.floor(xCoord / cell)
  const cj = Math.floor(zCoord / cell)
  let h = 0
  for (let j = cj - 1; j <= cj + 1; j++) {
    for (let i = ci - 1; i <= ci + 1; i++) {
      if (hash(i + salt, j - salt) > p) continue

      const cx = (i + hash(i, j + salt * 3)) * cell
      const cz = (j + hash(i + salt * 5, j)) * cell
      const e = hash(j + salt, i - salt * 7)
      const r = cell * (r0 + (r1 - r0) * e * e)
      const dx = xCoord - cx
      const dz = zCoord - cz
      const d2 = dx * dx + dz * dz
      if (d2 > 4 * r * r) continue

      h += bowl(Math.sqrt(d2) / r, r) * 0.95
    }
  }
  return h
}

const ROCKS = [
  [30, 50, 2.4],
  [62, 63, 1.8],
  [12, 70, 1.3],
  [-4, 45, 1.2],
  [90, 55, 1.6],
  [46, 90, 1.4],
]

function height(xCoord: number, zCoord: number): number {
  let h = 6 * fbm(xCoord * 0.006 + 50, zCoord * 0.006 + 50, 3, 0) + 0.6 * fbm(xCoord * 0.04, zCoord * 0.04, 2, 0)

  if (zCoord > 150) {
    const lift = smooth(150, 300, zCoord)
    const m = 1 - Math.abs(2 * fbm(xCoord * 0.006 + 7, zCoord * 0.006, 4, 0) - 1)
    h += lift * (28 * Math.exp(-(((xCoord + 260) / 230) ** 2)) + 45 * (m * m - 0.35))
    const ridge = Math.exp(-(((zCoord - 205) / 20) ** 2)) * Math.exp(-(((xCoord + 140) / 130) ** 2))
    h += ridge * 22 * (0.35 + fbm(xCoord * 0.018 + 3, zCoord * 0.01, 3, 0))
  }

  if (zCoord > 90) h += craters(xCoord, zCoord, 110, 11, 0.14, 0.34, 0.55) * smooth(90, 150, zCoord)
  if (zCoord < 300) h += craters(xCoord, zCoord, 34, 23, 0.12, 0.36, 0.85)
  if (zCoord < 170) h += craters(xCoord, zCoord, 10, 37, 0.12, 0.34, 0.85) * smooth(170, 110, zCoord)

  const dx = xCoord + 24
  const dz = zCoord - 58
  const q = Math.sqrt(dx * dx + dz * dz) / 16
  if (q < 2) h += bowl(q, 16)

  if (zCoord < 90) {
    const c = 5
    const ci = Math.floor(xCoord / c)
    const cj = Math.floor(zCoord / c)
    if (hash(ci + 91, cj) < 0.14) {
      const bx = (ci + 0.2 + 0.6 * hash(ci, cj + 92)) * c
      const bz = (cj + 0.2 + 0.6 * hash(ci + 93, cj)) * c
      const br = 0.3 + 0.5 * hash(ci + 94, cj + 95) ** 2
      const d2 = ((xCoord - bx) ** 2 + (zCoord - bz) ** 2) / (br * br)
      if (d2 < 4) h += br * 0.9 * Math.exp(-d2 * 1.4)
    }

    for (const [bx, bz, br] of ROCKS) {
      const d2 = ((xCoord - bx) ** 2 + (zCoord - bz) ** 2) / (br * br)
      if (d2 < 1) h += br * (0.85 + 0.3 * noise(xCoord * 1.3, zCoord * 1.3, 0)) * Math.sqrt(1 - d2)
    }
  }

  return h
}

export function createEarthrise(): AsciiBackgroundFrame {
  const palette = meta.palette.map(hex)
  const nCells = W * H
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

  const chars: string[] = new Array(nCells).fill(" ")
  const cols = new Uint8Array(nCells)
  const dot = (k: number, x: number, r: number, cr: number, cg: number, cb: number, floor: number, cap: number) => {
    const peak = Math.max(cr, cg, cb, 1e-4)
    const level = clamp(floor + (1 - floor) * Math.pow(peak, 0.85) * 0.95)
    const step = Math.max(0, Math.min(3, Math.round(level * 3 + BAYER[(r & 3) * 4 + (x & 3)])))
    chars[k] = DOTS[step]
    const want = step ? Math.min(1, (level + 0.06) / COVER[step]) : 0
    const s = Math.min(cap, 0.3 + 0.7 * want) / peak
    cols[k] = nearest(clamp(cr * s), clamp(cg * s), clamp(cb * s))
  }

  const ground = new Uint8Array(nCells)
  const top = new Int16Array(W).fill(H)
  const gx = new Float32Array(nCells)
  const gz = new Float32Array(nCells)
  const gy = new Float32Array(nCells)
  const camY = height(0, 7) + CAM_H

  for (let c = 0; c < W; c++) {
    const dir = (c + 0.5 - W / 2) / F
    let topR = H
    let z = 26
    let prevY = 0
    let prevZ = 0
    let prevF = 1e9
    while (z < ZMAX && topR > 0) {
      const xWorld = dir * z
      const hy = height(xWorld, z)
      const yWorld = hy - (z * z) / (2 * RM)
      const yf = EYE - (F * (yWorld - camY)) / z
      const r0 = Math.max(0, Math.ceil(yf - 0.5))
      for (let r = r0; r < topR; r++) {
        const a = prevF > yf + 1e-6 ? clamp((prevF - (r + 0.5)) / (prevF - yf)) : 1
        const k = r * W + c
        ground[k] = 1
        gz[k] = prevZ ? mix(prevZ, z, a) : z
        gx[k] = dir * gz[k]
        gy[k] = prevZ ? mix(prevY, hy, a) : hy
      }

      if (r0 < topR) topR = r0
      prevF = yf
      prevY = hy
      prevZ = z
      z += 0.03 + z * 0.012
    }

    top[c] = topR
  }

  const sr = new Float32Array(nCells)
  const sg = new Float32Array(nCells)
  const sb = new Float32Array(nCells)
  const sf = new Float32Array(nCells)
  const scap = new Float32Array(nCells).fill(1)

  for (let r = 0; r < H; r++) {
    for (let x = 0; x < W; x++) {
      const k = r * W + x
      if (!ground[k]) continue

      const xWorld = gx[k]
      const zWorld = gz[k]
      const yWorld = gy[k]
      const e = 0.1 + zWorld * 0.004
      const hx = (height(xWorld + e, zWorld) - height(xWorld - e, zWorld)) / (2 * e)
      const hz = (height(xWorld, zWorld + e) - height(xWorld, zWorld - e)) / (2 * e)
      const nl = Math.hypot(hx, 1, hz)
      const lam = (-hx * SUN[0] + SUN[1] - hz * SUN[2]) / nl
      const vx = -xWorld
      const vy = camY - yWorld
      const vz = -zWorld
      const vl = Math.hypot(vx, vy, vz)
      const mu = Math.max(0.02, (-hx * vx + vy - hz * vz) / (nl * vl))
      let lit = 0

      if (lam > 0) {
        lit = 1
        let s = 0.1 + zWorld * 0.003
        while (s < 120) {
          const px = xWorld + SUN[0] * s
          const pz = zWorld + SUN[2] * s
          const py = yWorld + SUN[1] * s
          const d = py - height(px, pz)
          if (d < 0) {
            lit = 0
            break
          }

          lit = Math.min(lit, (d * 30) / s)
          s += 0.05 + s * 0.2
        }

        lit = smooth(0, 1, lit)
      }

      const albedo =
        0.5 +
        0.9 * fbm(xWorld * 0.025 + 3, zWorld * 0.025, 3, 0) +
        0.3 * (fbm(xWorld * 0.35, zWorld * 0.35, 2, 0) - 0.5) -
        0.22 * smooth(0.46, 0.64, fbm(xWorld * 0.0035, zWorld * 0.0035 + 20, 3, 0))
      const ls = lam > 0 ? ((0.2 * lam) / (lam + mu) + 2.6 * lam) * lit : 0
      const vig = 1 - 0.3 * smooth(84, 102, r) * smooth(30, 100, Math.abs(x - 100))
      let b = Math.pow((1 - Math.exp(-ls * 1.5)) * albedo, 1.0) * vig
      const crest = r - top[x]
      if (crest < 2 && lit > 0.2) b = Math.max(b, (crest ? 0.55 : 0.85) * albedo)

      const fill = lit > 0.02 || b > 0.03 ? 0.008 + 0.007 * clamp(-hz / nl + 0.5) : 0
      sr[k] = b * 1.0 + fill * 0.75
      sg[k] = b * 0.95 + fill * 0.85
      sb[k] = b * 0.86 + fill * 1.2
      sf[k] = 0
      scap[k] = 0.42 + 0.62 * b
    }
  }

  const near = (x: number, r: number): boolean => Math.hypot(x + 0.5 - EC[0], r + 0.5 - (EC[1] - RISE / 2)) < 2 * ER
  for (let r = 0; r < H; r++) {
    for (let x = 0; x < W; x++) {
      const k = r * W + x
      if (ground[k]) continue

      const bandD = (r - (4 + x * 0.32)) / 1.05
      const band = Math.exp(-((bandD / 10) ** 2)) * smooth(0.35, 0.65, fbm(x * 0.05, r * 0.08, 3, 0)) * smooth(120, 70, x)
      let cr = 0
      let cg = 0
      let cb = 0
      const cap = 1
      const hs = hash(x * 3 + 1, r * 7 + 2)

      if (hs > 0.994 - 0.05 * band && !near(x, r)) {
        const m = Math.pow(hash(x + 17, r + 29), 3)
        const s = 0.2 + 0.5 * m
        const tint = hash(x + 5, r + 77)
        const [tr, tg, tb] = tint < 0.3 ? [0.84, 0.9, 1] : tint > 0.88 ? [1, 0.93, 0.84] : [0.96, 0.96, 0.98]
        cr = s * tr
        cg = s * tg
        cb = s * tb
      }

      sr[k] = cr
      sg[k] = cg
      sb[k] = cb
      sf[k] = 0
      scap[k] = cap
    }
  }

  for (let k = 0; k < nCells; k++) dot(k, k % W, (k / W) | 0, sr[k], sg[k], sb[k], sf[k], scap[k])

  const tw = 192
  const th = 96
  const trMap = new Float32Array(tw * th)
  const tgMap = new Float32Array(tw * th)
  const tbMap = new Float32Array(tw * th)
  const sea = new Float32Array(tw * th)
  const cloud = new Float32Array(tw * th)
  const storms = [
    [0.9, 0.8, 1],
    [3.1, -0.85, -1],
    [4.6, 0.62, 1],
    [1.9, 0.25, 1],
    [5.6, -0.55, -1],
  ]
  const elev = new Float32Array(tw * th)

  for (let j = 0; j < th; j++) {
    const v = (j + 0.5) / th
    const lat = (0.5 - v) * Math.PI
    const al = Math.abs(lat)
    for (let i = 0; i < tw; i++) {
      const u = i / tw
      const lon = u * Math.PI * 2
      const idx = j * tw + i
      const wx = fbm(u * 6, v * 3 + 9, 3, 6)
      elev[idx] = fbm(u * 8 + 1.6 * wx, v * 4, 5, 8) - 0.04 * smooth(1.2, 1.5, al)

      let cx = u * 14
      let cy = v * 7
      for (const [slon, slat, spin] of storms) {
        let dl = lon - slon
        dl -= Math.round(dl / (Math.PI * 2)) * Math.PI * 2
        const lx = dl * Math.cos(lat)
        const ly = lat - slat
        const dd = Math.hypot(lx, ly)
        const a = spin * 5 * Math.exp(-dd / 0.2)
        if (a * spin > 0.02) {
          const ca = Math.cos(a)
          const sa = Math.sin(a)
          cx += ((lx * ca - ly * sa - lx) / (Math.PI * 2)) * 14
          cy -= ((lx * sa + ly * ca - ly) / Math.PI) * 7
        }
      }

      const q = fbm(cx * 0.5 + 3, cy * 1.2, 3, 7)
      const n0 = fbm(cx + 1.6 * q, cy * 1.3 + 0.5 * q, 5, 14)
      const n = 0.4 * n0 + 0.6 * (1 - Math.abs(2 * fbm(cx * 1.5 + 2.2 * q, cy * 1.6 + 9, 4, 21) - 1))
      const belt =
        0.05 * Math.exp(-((lat / 0.12) ** 2)) -
        0.07 * Math.exp(-(((al - 0.42) / 0.16) ** 2)) +
        0.05 * Math.exp(-(((al - 0.95) / 0.25) ** 2))
      cloud[idx] = n + belt
    }
  }

  const quantile = (values: Float32Array, p: number): number => {
    const s = Float32Array.from(values).sort()
    return s[Math.floor(p * (s.length - 1))]
  }

  const shore = quantile(elev, 0.7)
  const c0 = quantile(cloud, 0.6)
  const c1 = quantile(cloud, 0.86)

  for (let j = 0; j < th; j++) {
    const v = (j + 0.5) / th
    const lat = (0.5 - v) * Math.PI
    const al = Math.abs(lat)
    for (let i = 0; i < tw; i++) {
      const u = i / tw
      const idx = j * tw + i
      const e = elev[idx]
      const land = smooth(shore - 0.004, shore + 0.006, e)
      const ice = smooth(1.22, 1.32, al + 0.12 * fbm(u * 12, v * 6, 2, 12))
      const grain = fbm(u * 36 + 2, v * 18, 3, 36) - 0.5
      const arid = clamp(
        Math.exp(-(((al - 0.4) / 0.22) ** 2)) * (0.1 + 1.2 * fbm(u * 10 + 4, v * 5, 3, 10)) +
          (e - shore - 0.04) * 4 +
          0.8 * grain,
      )
      const relief = 1 + 1.2 * grain - 2.5 * Math.max(0, e - shore - 0.08)
      let r = mix(0.13, 0.4, arid) * relief
      let g = mix(0.25, 0.34, arid) * relief
      let b = mix(0.08, 0.19, arid) * relief
      const shelf = smooth(shore - 0.06, shore, e)
      const or = mix(0.025, 0.07, shelf)
      const og = mix(0.11, 0.3, shelf)
      const ob = mix(0.38, 0.62, shelf)

      r = mix(or, r, land)
      g = mix(og, g, land)
      b = mix(ob, b, land)
      r = mix(r, 0.92, ice)
      g = mix(g, 0.95, ice)
      b = mix(b, 0.99, ice)

      trMap[idx] = r
      tgMap[idx] = g
      tbMap[idx] = b
      sea[idx] = (1 - land) * (1 - ice)
      cloud[idx] = smooth(c0, c1, cloud[idx])
    }
  }

  const sample = (values: Float32Array, lon: number, vy: number): number => {
    const fx = (((lon / (Math.PI * 2)) % 1) + 1) % 1 * tw
    const x0 = Math.floor(fx)
    const ax = fx - x0
    const x1 = (x0 + 1) % tw
    const y0 = Math.max(0, Math.min(th - 2, Math.floor(vy)))
    const ay = clamp(vy - y0)
    const a = values[y0 * tw + x0]
    const b = values[y0 * tw + x1]
    const c = values[y0 * tw + tw + x0]
    const d = values[y0 * tw + tw + x1]
    return a + (b - a) * ax + (c - a) * ay + (a - b - c + d) * ax * ay
  }

  const lightVec = [SUN[0], SUN[1], -SUN[2]]
  const halfVec = (() => {
    const v = [lightVec[0], lightVec[1], lightVec[2] + 1]
    const l = Math.hypot(...v)
    return v.map((c) => c / l)
  })()

  const tilt = 0.4
  const nod = 0.22
  const ct = Math.cos(tilt)
  const st = Math.sin(tilt)
  const cn = Math.cos(nod)
  const sn = Math.sin(nod)

  const box: number[] = []
  for (let r = Math.max(0, EC[1] - RISE - ER - 13); r <= Math.min(H - 1, EC[1] + ER + 2); r++) {
    for (let x = EC[0] - ER - 13; x <= EC[0] + ER + 13; x++) {
      if (!ground[r * W + x]) box.push(r * W + x)
    }
  }

  const twinkle: [k: number, x: number, r: number, s: number, p: number, ph: number, core: boolean][] = []
  for (const [x, r, s, p] of BRIGHT) {
    for (const [ox, oy, w] of [
      [0, 0, 1],
      [-1, 0, 0.2],
      [1, 0, 0.2],
      [0, -1, 0.2],
      [0, 1, 0.2],
    ]) {
      const k = (r + oy) * W + x + ox
      if (!ground[k]) twinkle.push([k, x + ox, r + oy, s * w, p, hash(x, r) * 6.28, w === 1])
    }
  }

  const dirty = new Uint8Array(H)
  for (const k of box) dirty[(k / W) | 0] = 1
  for (const [k] of twinkle) dirty[(k / W) | 0] = 1

  const lines: string[] = []
  for (let r = 0; r < H; r++) lines.push(chars.slice(r * W, (r + 1) * W).join(""))

  return (t: number, env: AsciiBackgroundEnv = {}) => {
    const spin = t * 0.045
    const drift = t * 0.012
    const ey = EC[1] - RISE * (0.5 - 0.5 * Math.cos((t / RISE_T) * Math.PI * 2))

    for (const k of box) {
      const x = k % W
      const r = (k / W) | 0
      let cr = sr[k]
      let cg = sg[k]
      let cb = sb[k]
      let cap = scap[k]
      let floor = 0
      const dx = x + 0.5 - EC[0]
      const dy = r + 0.5 - ey
      const d = Math.hypot(dx, dy)

      if (d >= ER - 1 && d < ER + 12) {
        const side = smooth(-0.3, 0.75, (dx * lightVec[0] - dy * lightVec[1]) / d)
        let g = Math.exp(-Math.max(0, d - ER) / 1.2) * 0.55 * side
        if (g < 0.05) g = 0
        cr += 0.25 * g
        cg += 0.52 * g
        cb += 1.0 * g
        if (g > 0) cap = 1
      }

      if (d < ER) {
        const nx = dx / ER
        const ny = -dy / ER
        const q2 = nx * nx + ny * ny
        const nz = Math.sqrt(1 - q2)
        const ax = nx * ct + ny * st
        const ay0 = -nx * st + ny * ct
        const ay = ay0 * cn - nz * sn
        const az = ay0 * sn + nz * cn
        const lat = Math.asin(Math.max(-1, Math.min(1, ay)))
        const lon = Math.atan2(ax, az) + LON0 + spin
        const vy = (0.5 - lat / Math.PI) * th - 0.5
        const ndl = nx * lightVec[0] + ny * lightVec[1] + nz * lightVec[2]
        const day = smooth(-0.005, 0.06, ndl) * (0.45 + 0.8 * Math.sqrt(clamp(ndl)))
        const dusk = Math.exp(-(((ndl - 0.02) / 0.035) ** 2))
        const cl = sample(cloud, lon + drift, vy)
        const sh = sample(cloud, lon + drift - 0.03, vy + 0.4)
        const sw = sample(sea, lon, vy)
        let er = sample(trMap, lon, vy)
        let eg = sample(tgMap, lon, vy)
        let eb = sample(tbMap, lon, vy)
        const shade = 1 - 0.45 * sh * (1 - cl)

        er *= shade
        eg *= shade
        eb *= shade
        er = mix(er, 0.95, cl)
        eg = mix(eg, 0.97, cl)
        eb = mix(eb, 1.0, cl)
        er *= day * (1 + 0.06 * dusk)
        eg *= day * (1 - 0.03 * dusk)
        eb *= day * (1 - 0.1 * dusk)

        const glint = Math.pow(Math.max(0, nx * halfVec[0] + ny * halfVec[1] + nz * halfVec[2]), 70) * 0.8 * sw * (1 - cl)
        const rim = Math.pow(1 - nz, 2.2) * smooth(0, 0.3, ndl)
        er += glint * 0.95 + rim * 0.2
        eg += glint * 0.92 + rim * 0.42
        eb += glint * 0.85 + rim * 0.85

        const edge = smooth(1, 0.95, Math.sqrt(q2))
        cr = mix(cr, er, edge)
        cg = mix(cg, eg, edge)
        cb = mix(cb, eb, edge)
        cap = mix(1, 0.66, (1 - sw) * (1 - cl) * smooth(0.95, 0.85, Math.abs(ay)))
        floor = 0.15 * Math.min(1, day) * edge
      }

      dot(k, x, r, cr, cg, cb, floor, cap)
    }

    for (const [k, x, r, s, p, ph, core] of twinkle) {
      const v = s * (0.86 + 0.14 * Math.sin((t / p) * Math.PI * 2 + ph))
      if (core) {
        dot(k, x, r, v * 0.97, v * 0.98, v, 0, 1)
        continue
      }

      dot(k, x, r, Math.max(sr[k], v * 0.95), Math.max(sg[k], v), Math.max(sb[k], v * 1.15), 0, 0.6)
    }

    for (let r = 0; r < H; r++) {
      if (dirty[r]) lines[r] = chars.slice(r * W, (r + 1) * W).join("")
    }

    if (env.color) env.color.set(cols)
    return lines.join("\n")
  }
}

export const earthrisePiece: AsciiBackgroundPiece = {
  meta,
  create: createEarthrise,
}
