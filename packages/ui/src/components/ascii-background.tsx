import { createEffect, createMemo, onCleanup } from "solid-js"
import { observeReducedMotion, prefersReducedMotion } from "../motion/reduced"
import {
  getAsciiBackgroundPiece,
  type ActiveAsciiBackgroundPieceId,
} from "./ascii-background/index"
import "./ascii-background.css"

export {
  ASCII_BACKGROUND_PIECES,
  getAsciiBackgroundPiece,
  isActiveAsciiBackgroundPieceId,
  isAsciiBackgroundPieceId,
  parseAsciiBackgroundPiece,
} from "./ascii-background/index"
export type {
  ActiveAsciiBackgroundPieceId,
  AsciiBackgroundEnv,
  AsciiBackgroundFrame,
  AsciiBackgroundMeta,
  AsciiBackgroundPiece,
  AsciiBackgroundPieceId,
} from "./ascii-background/index"

export type AsciiBackgroundProps = {
  piece: ActiveAsciiBackgroundPieceId
  animate?: boolean
  fit?: "cover" | "contain"
  class?: string
}

const ATLAS_COLS = 32
const ATLAS_SLOTS = 1024

export function AsciiBackground(props: AsciiBackgroundProps) {
  let containerRef: HTMLDivElement | undefined
  let canvasRef: HTMLCanvasElement | undefined

  const fit = () => props.fit ?? "cover"
  const activePiece = createMemo(() => getAsciiBackgroundPiece(props.piece))

  createEffect(() => {
    const container = containerRef
    const canvas = canvasRef
    if (!container || !canvas) return

    const piece = activePiece()
    const meta = piece.meta
    const frame = piece.create()
    const cols = meta.cols
    const rows = meta.rows
    const cell = meta.cell
    const fps = meta.fps
    const palette = meta.palette
    const ground = meta.ground
    const total = cols * rows
    const color = new Uint8Array(total)

    const ctx = canvas.getContext("2d", { alpha: false })
    const atlas = document.createElement("canvas")
    const actx = atlas.getContext("2d")
    if (!ctx || !actx) return

    const slots = new Map<number, number>()
    const drawn = new Int32Array(total).fill(-1)
    const next = new Int32Array(total)
    const nextColor = new Uint8Array(total)
    const lastColor = new Uint8Array(total)

    let cellW = 0
    let cellH = 0
    let slotBoxW = 0
    let slotBoxH = 0
    let padW = 0
    let padH = 0
    let renderedWidth = -1
    let xs = new Int32Array(0)
    let ys = new Int32Array(0)
    let gx = new Int32Array(0)
    let gy = new Int32Array(0)
    let full = true
    let time = 0

    const targetWidth = () => {
      const boxW = container.clientWidth
      const boxH = container.clientHeight
      if (boxW <= 0) return 0
      if (fit() === "contain" || boxH <= 0) return boxW
      return Math.max(boxW, Math.ceil((boxH * cols) / (rows * cell)))
    }

    const resize = () => {
      const nextWidth = targetWidth()
      if (nextWidth <= 0) return false
      if (Math.abs(nextWidth - renderedWidth) < 2) return false

      renderedWidth = nextWidth
      const dpr = Math.min(1.5, window.devicePixelRatio || 1, 1440 / nextWidth)
      cellW = (nextWidth * dpr) / cols
      cellH = cellW * cell
      slotBoxW = Math.ceil(cellW)
      slotBoxH = Math.ceil(cellH)
      padW = slotBoxW + 2
      padH = slotBoxH + 2

      canvas.width = Math.max(1, Math.round(cellW * cols))
      canvas.height = Math.max(1, Math.round(cellH * rows))
      atlas.width = padW * ATLAS_COLS
      atlas.height = padH * ATLAS_COLS

      xs = Int32Array.from({ length: cols + 1 }, (_, x) => Math.round(x * cellW))
      ys = Int32Array.from({ length: rows + 1 }, (_, y) => Math.round(y * cellH))
      gx = Int32Array.from({ length: cols }, (_, x) => Math.round(x * cellW + (cellW - slotBoxW) / 2))
      gy = Int32Array.from({ length: rows }, (_, y) => Math.round(y * cellH + (cellH - slotBoxH) / 2))

      slots.clear()
      full = true
      return true
    }

    const glyph = (code: number, colorIndex: number): number => {
      const key = code * 256 + colorIndex
      const cached = slots.get(key)
      if (cached !== undefined) return cached

      if (slots.size === ATLAS_SLOTS) {
        actx.clearRect(0, 0, atlas.width, atlas.height)
        slots.clear()
      }

      const slot = slots.size
      const x = (slot % ATLAS_COLS) * padW + 1
      const y = Math.floor(slot / ATLAS_COLS) * padH + 1

      actx.font = `${cellW / 0.6}px ui-monospace, "Cascadia Mono", SFMono-Regular, Menlo, Consolas, monospace`
      actx.textAlign = "center"
      actx.textBaseline = "middle"
      actx.fillStyle = palette[colorIndex] ?? palette[0]
      actx.save()
      actx.beginPath()
      actx.rect(x - 1, y - 1, padW, padH)
      actx.clip()
      actx.fillText(String.fromCharCode(code), x + slotBoxW / 2, y + slotBoxH / 2)
      actx.restore()

      slots.set(key, slot)
      return slot
    }

    const draw = () => {
      if (renderedWidth <= 0 && !resize()) return

      const text = frame(time, { color })
      ctx.fillStyle = ground
      next.fill(-1)

      let x = 0
      let y = 0
      for (let k = 0; k < text.length; k++) {
        const c = text.charCodeAt(k)
        if (c === 10) {
          x = 0
          y++
          continue
        }

        if (x < cols && y < rows) {
          const idx = y * cols + x
          next[idx] = c
          nextColor[idx] = color[idx]
        }

        x++
      }

      if (full) {
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        drawn.fill(-1)
      }

      for (let row = 0; row < rows; row++) {
        const y0 = ys[row]
        const ch = ys[row + 1] - y0
        for (let col = 0; col < cols; col++) {
          const i = row * cols + col
          const c = next[i]
          if (!full && c === drawn[i] && nextColor[i] === lastColor[i]) continue

          const x0 = xs[col]
          const cw = xs[col + 1] - x0
          ctx.fillRect(x0, y0, cw, ch)
          if (c > 32) {
            const slot = glyph(c, nextColor[i])
            ctx.drawImage(
              atlas,
              (slot % ATLAS_COLS) * padW + 1 + x0 - gx[col],
              Math.floor(slot / ATLAS_COLS) * padH + 1 + y0 - gy[row],
              cw,
              ch,
              x0,
              y0,
              cw,
              ch,
            )
          }
        }
      }

      drawn.set(next)
      lastColor.set(nextColor)
      full = false
    }

    resize()
    draw()

    const ro = new ResizeObserver(() => {
      if (resize()) draw()
    })
    ro.observe(container)

    if (fps <= 0 || props.animate === false) {
      onCleanup(() => ro.disconnect())
      return
    }

    let reduced = prefersReducedMotion()
    let seen = true
    let raf = 0
    let last = 0
    const frameInterval = 1000 / fps - 2

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const dt = now - last
      if (dt < frameInterval) return

      last = now
      time += Math.min(dt, 100) / 1000
      draw()
    }

    const sync = () => {
      const active = seen && !document.hidden && !reduced && props.animate !== false
      if (active && !raf) {
        last = performance.now()
        raf = requestAnimationFrame(tick)
        return
      }

      if (!active && raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }

    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            const latest = entries[entries.length - 1]
            if (!latest) return
            seen = latest.isIntersecting
            sync()
          })
        : undefined
    io?.observe(container)

    const unobserveReduced = observeReducedMotion(() => {
      reduced = prefersReducedMotion()
      sync()
    })
    document.addEventListener("visibilitychange", sync)
    sync()

    onCleanup(() => {
      ro.disconnect()
      io?.disconnect()
      unobserveReduced()
      document.removeEventListener("visibilitychange", sync)
      cancelAnimationFrame(raf)
      raf = 0
    })
  })

  return (
    <div
      ref={containerRef}
      data-component="ascii-background"
      data-fit={fit()}
      class={props.class ? `oc-ascii-background ${props.class}` : "oc-ascii-background"}
      style={{ background: activePiece().meta.ground }}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} class="oc-ascii-background-canvas" />
    </div>
  )
}
