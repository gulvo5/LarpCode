import { createEffect, createMemo, onCleanup, type JSX } from "solid-js"
import { observeReducedMotion, prefersReducedMotion } from "../motion"
import {
  DEFAULT_ASCII_WORDMARK_PIECE,
  getAsciiWordmarkPiece,
  type AsciiWordmarkPieceId,
} from "./ascii-wordmark/index"
import "./ascii-wordmark.css"

export {
  ASCII_ART,
  ASCII_WORDMARK_PIECES,
  DEFAULT_ASCII_WORDMARK_PIECE,
  getAsciiWordmarkPiece,
  isAsciiWordmarkPieceId,
  parseAsciiWordmarkPiece,
  type AsciiWordmarkEnv,
  type AsciiWordmarkFrame,
  type AsciiWordmarkMeta,
  type AsciiWordmarkPiece,
  type AsciiWordmarkPieceId,
} from "./ascii-wordmark/index"

export type CustomAsciiWordmarkScene = {
  readonly frames: readonly string[]
  readonly fps?: number
  readonly color?: string
}

export type AsciiWordmarkProps = {
  class?: string
  piece?: AsciiWordmarkPieceId
  custom?: CustomAsciiWordmarkScene
  paper?: boolean
  animate?: boolean
  style?: JSX.CSSProperties
}

function resolvePaper(explicit: boolean | undefined): boolean {
  if (explicit !== undefined) return explicit

  const scheme = globalThis.document?.documentElement.getAttribute("data-color-scheme")

  if (scheme === "light") return true

  if (scheme === "dark") return false

  return globalThis.matchMedia?.("(prefers-color-scheme: light)").matches ?? false
}

function shouldReduceMotion(animate: boolean | undefined): boolean {
  if (animate === true) return false

  if (animate === false) return true

  return prefersReducedMotion()
}

export function AsciiWordmark(props: AsciiWordmarkProps) {
  let element: HTMLPreElement | undefined

  const pieceId = createMemo(() => props.piece ?? DEFAULT_ASCII_WORDMARK_PIECE)

  const piece = createMemo(() => getAsciiWordmarkPiece(pieceId()))

  createEffect(() => {
    const el = element
    const customScene = props.custom
    const current = piece()
    const explicitPaper = props.paper
    const explicitAnimate = props.animate

    if (!el) return

    const hasCustom = !!customScene && customScene.frames.length > 0
    const customFrames = hasCustom ? customScene.frames : []
    const fps = hasCustom ? (customFrames.length > 1 ? Math.max(0, Math.min(24, customScene.fps ?? 6)) : 0) : current.meta.fps
    const frame = hasCustom
      ? (t: number) => {
          const idx = fps > 0 && customFrames.length > 1 ? Math.floor(t * fps) % customFrames.length : 0
          return customFrames[idx] ?? ""
        }
      : current.create()

    let elapsed = shouldReduceMotion(explicitAnimate) ? (hasCustom ? 0 : (current.meta.still ?? 0)) : 0

    const draw = () => {
      el.textContent = frame(elapsed, { paper: resolvePaper(explicitPaper) })
    }

    draw()

    const stopSchemeObserver = observeScheme(explicitPaper, draw)

    if (!fps) {
      onCleanup(stopSchemeObserver)

      return
    }

    const interval = 1000 / fps - 2
    let raf = 0
    let last = 0
    let seen = typeof IntersectionObserver === "undefined"

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)

      const dt = now - last

      if (dt < interval) return

      last = now
      elapsed += Math.min(dt, 100) / 1000
      draw()
    }

    const sync = () => {
      const hidden = globalThis.document?.hidden ?? false
      const active = seen && !hidden && !shouldReduceMotion(explicitAnimate)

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

    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver((entries) => {
            const latest = entries[entries.length - 1]

            seen = latest?.isIntersecting ?? false
            sync()
          })

    observer?.observe(el)

    const onVisibility = () => sync()

    globalThis.document?.addEventListener("visibilitychange", onVisibility)

    const stopMotionObserver =
      explicitAnimate === undefined
        ? observeReducedMotion(() => {
            if (shouldReduceMotion(explicitAnimate)) {
              elapsed = hasCustom ? 0 : (current.meta.still ?? 0)
              draw()
            }

            sync()
          })
        : () => {}

    sync()

    onCleanup(() => {
      stopSchemeObserver()
      stopMotionObserver()
      observer?.disconnect()
      globalThis.document?.removeEventListener("visibilitychange", onVisibility)

      if (raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    })
  })

  const mergedStyle = createMemo<JSX.CSSProperties | undefined>(() => {
    const color = props.custom?.color
    if (!color && !props.style) return undefined
    if (color && props.style) return { ...props.style, color }
    if (color) return { color }
    return props.style
  })

  return (
    <pre
      ref={element}
      data-component="ascii-wordmark"
      data-piece={props.custom ? "custom" : pieceId()}
      aria-hidden="true"
      classList={{ [props.class ?? ""]: !!props.class }}
      style={mergedStyle()}
    />
  )
}

function observeScheme(explicitPaper: boolean | undefined, onChange: () => void): () => void {
  if (explicitPaper !== undefined || typeof MutationObserver === "undefined" || !globalThis.document) {
    return () => {}
  }

  const observer = new MutationObserver(onChange)

  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-color-scheme"],
  })

  const media = globalThis.matchMedia?.("(prefers-color-scheme: light)")

  media?.addEventListener("change", onChange)

  return () => {
    observer.disconnect()
    media?.removeEventListener("change", onChange)
  }
}
