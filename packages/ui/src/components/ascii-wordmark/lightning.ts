// Adapted from ascii.rest "lightning" by @bas3line (MIT License).
import { mulberry32 } from "./prng"
import type { AsciiWordmarkFrame, AsciiWordmarkMeta, AsciiWordmarkPiece } from "./types"

export const meta: AsciiWordmarkMeta = {
  name: "lightning",
  cols: 64,
  rows: 22,
  fps: 20,
}

const CLOUD = " .:-=+*#%@"

const EDGE = "'-._"

const LOOP = 12

const STRIKES = [
  [11.94, 27],
  [2.44, 44],
  [4.62, 17],
  [7.6, 51],
  [9.9, 34],
] as const

const DECK = 2.6

const DRIFT = 0.35

const DROPS = 130

const hash = (x: number, y: number) => {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1)

  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)

  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const ease = (t: number) => t * t * (3 - 2 * t)

function noise(x: number, y: number): number {
  const i = Math.floor(x)
  const j = Math.floor(y)
  const u = ease(x - i)
  const v = ease(y - j)
  const a = hash(i, j)
  const b = hash(i + 1, j)
  const c = hash(i, j + 1)
  const d = hash(i + 1, j + 1)

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

const flash = (a: number) =>
  a < 0 || a > 1
    ? 0
    : a < 0.05
      ? 0.3
      : a < 0.15
        ? 1
        : a < 0.2
          ? 0.15
          : a < 0.3
            ? 0.9
            : 0.9 * Math.exp(-(a - 0.3) / 0.18)

export function createLightning(): AsciiWordmarkFrame {
  const { cols, rows } = meta
  const rand = mulberry32(7)
  const hill = (c: number) => rows - 3.6 - 1.2 * Math.sin(c * 0.07 + 0.8) - 0.5 * Math.sin(c * 0.19 + 2.1)
  const billows: { x: number; w: number; d: number }[] = []
  const WRAP = cols + 24

  for (let x = 0; x < WRAP - 4; x += 6 + rand() * 5) {
    billows.push({ x, w: 3.5 + rand() * 3.5, d: 1 + rand() * 2.6 })
  }

  const side = (c: number) => Math.min(1, Math.min(c + 1, cols - c) / 16)

  const bottom = (c: number, t: number) => {
    let y = DECK - 1.2 * (1 - side(c))

    for (const b of billows) {
      const x = ((((c + 0.5 - b.x + t * DRIFT) % WRAP) + WRAP) % WRAP) - 12

      if (Math.abs(x) < b.w) y = Math.max(y, DECK + b.d * side(c) * Math.sqrt(1 - (x / b.w) ** 2))
    }

    return y
  }

  type CellMark = readonly [number, number, string]

  const bolts = STRIKES.map(([start, x0], n) => {
    const boltRand = mulberry32(31 + n * 17)
    const r0 = Math.floor(bottom(x0, start)) + 1
    const ground = Math.floor(hill(x0 + 0.5))

    const walk = (c: number, from: number, to: number, lean: number, cells: CellMark[], isMain: boolean) => {
      let dir = lean
      let run = 0

      for (let r = from; r < to; r++) {
        if (run-- <= 0) {
          dir = isMain ? (boltRand() < 0.5 ? -dir : dir) || 1 : lean
          run = 1 + Math.floor(boltRand() * 3)
        }

        const dx = boltRand() < (isMain ? 0.22 : 0.15) ? 0 : dir * (boltRand() < 0.3 ? 2 : 1)

        if (c >= 0 && c < cols) cells.push([c, r, dx < 0 ? "/" : dx > 0 ? "\\" : "|"])
        c += dx
      }

      return c
    }

    const main: CellMark[] = []
    const forks: CellMark[] = []
    const x1 = walk(x0, r0, ground, boltRand() < 0.5 ? -1 : 1, main, true)

    for (let f = 0, total = 2 + Math.floor(boltRand() * 2); f < total; f++) {
      const [c, r, ch] = main[Math.floor(main.length * (0.2 + 0.5 * boltRand()))]
      const lean = ch === "/" ? 1 : ch === "\\" ? -1 : f % 2 ? 1 : -1

      walk(c + lean, r + 1, Math.min(ground - 2, r + 3 + Math.floor(boltRand() * 4)), lean, forks, false)
    }

    return { start, x0, x1, ground, main, forks }
  })

  const drops = Array.from({ length: DROPS }, () => {
    const near = rand()

    return {
      x: rand() * (cols + 20),
      y: rand(),
      speed: 0.9 + near * 0.9,
      len: near < 0.25 ? 1 : near < 0.7 ? 2 : 3,
    }
  })

  const out: string[] = new Array(cols * rows)

  return (t) => {
    const u = ((t % LOOP) + LOOP) % LOOP
    let lit = 0
    let bolt: (typeof bolts)[number] | null = null
    let age = 0

    for (const b of bolts) {
      for (const a of [u - b.start, u - b.start + LOOP]) {
        const f = flash(a)

        if (f > lit) [lit, bolt, age] = [f, b, a]
      }
    }

    out.fill(" ")

    const fall = rows - 3

    for (const d of drops) {
      const y = 3 + ((d.y + t * d.speed * 0.8) % 1) * fall

      for (let i = 0; i < d.len; i++) {
        const r = Math.floor(y) - i
        const c = Math.floor(((((d.x - (y - 3) + i) % (cols + 20)) + cols + 20) % (cols + 20)) - 10)

        if (c >= 0 && c < cols && r >= 0 && r < hill(c + 0.5) - 0.6) {
          out[c + r * cols] = d.len > 1 ? "," : "."
        }
      }
    }

    for (let c = 0; c < cols; c++) {
      const y = bottom(c, t)
      const near = bolt ? Math.exp(-(((c - bolt.x0) / 12) ** 2)) : 0
      const light = 0.5 + 0.35 * lit + 0.6 * lit * near

      for (let r = 0; r <= y; r++) {
        const k = c + r * cols

        if (r + 1 > y) {
          out[k] = EDGE[Math.min(3, Math.floor((y - r) * 4))]
          continue
        }

        const n = noise(c * 0.2 + t * DRIFT * 0.2, r * 0.8 + 3)

        if (n < 0.45 - 0.2 * r + 0.5 * (1 - side(c))) continue

        const v = (0.3 + 0.3 * Math.max(0, 1 - (y - r - 1) / 2.5) + 0.6 * (n - 0.5)) * light * (0.5 + 0.5 * side(c))

        out[k] = CLOUD[Math.max(1, Math.min(CLOUD.length - 1, Math.round(v * (CLOUD.length - 1))))]
      }
    }

    for (let c = 0; c < cols; c++) {
      const y = hill(c + 0.5)
      const r = Math.floor(y)

      out[c + r * cols] = "_.-'"[Math.min(3, Math.floor((1 - (y - r)) * 4))]

      for (let rr = r + 1; rr < rows; rr++) {
        const g = lit * (1.1 - (rr - y) / 4) - 0.2

        out[c + rr * cols] = g > 0.55 ? "=" : g > 0.3 ? "-" : g > 0.08 ? "." : " "
      }
    }

    if (bolt && lit > 0.12) {
      const reach = age < 0.05 ? bolt.main.length * (age / 0.05) * 0.8 : bolt.main.length

      bolt.main.forEach(([c, r, ch], i) => {
        if (i < reach) out[c + r * cols] = lit > 0.4 ? ch : ":"
      })

      if (lit > 0.6) {
        for (const [c, r, ch] of bolt.forks) {
          out[c + r * cols] = ch
        }
      }

      if (lit > 0.4 && age >= 0.05) {
        const c = bolt.x1
        const r = bolt.ground

        for (const [dc, ch] of [
          [-2, "-"],
          [-1, "\\"],
          [0, "*"],
          [1, "/"],
          [2, "-"],
        ] as const) {
          if (c + dc >= 0 && c + dc < cols) out[c + dc + r * cols] = ch
        }
      }
    }

    const lines: string[] = []

    for (let r = 0; r < rows; r++) {
      lines.push(out.slice(r * cols, (r + 1) * cols).join(""))
    }

    return lines.join("\n")
  }
}

export const lightningPiece: AsciiWordmarkPiece = {
  meta,
  create: createLightning,
}
