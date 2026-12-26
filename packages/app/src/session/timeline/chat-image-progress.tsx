import { createEffect, createMemo, onCleanup, onMount, Show } from "solid-js"
import { TextShimmer } from "@opencode/ui/text-shimmer"
import { activeChatImageGeneration } from "@/composer/local-image-progress"
import { useLanguage } from "@/runtime/i18n/language"
import "./chat-image-progress.css"

const GRID_COUNT = 28

const DOT_SEEDS = Float32Array.from({ length: GRID_COUNT * GRID_COUNT }, (_, idx) => {
  const row = Math.floor(idx / GRID_COUNT)
  const col = idx % GRID_COUNT
  const n = Math.sin(col * 12.9898 + row * 78.233) * 43758.5453
  return n - Math.floor(n)
})

function drawMatrixFrame(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  timeSec: number,
  percent: number,
) {
  const safeW = Math.max(1, Math.round(width))
  const safeH = Math.max(1, Math.round(height))
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const targetW = Math.round(safeW * dpr)
  const targetH = Math.round(safeH * dpr)

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW
    canvas.height = targetH
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.fillStyle = "#020305"
  ctx.fillRect(0, 0, safeW, safeH)

  const pad = Math.max(10, safeW * 0.045)
  const spanW = safeW - pad * 2
  const spanH = safeH - pad * 2
  const stepX = spanW / (GRID_COUNT - 1)
  const stepY = spanH / (GRID_COUNT - 1)
  const dotRadius = Math.max(0.95, Math.min(1.4, safeW / 255))

  const spot1X = 0.25 + 0.14 * Math.sin(timeSec * 0.55)
  const spot1Y = 0.24 + 0.13 * Math.cos(timeSec * 0.44)
  const spot2X = 0.76 + 0.13 * Math.cos(timeSec * 0.41)
  const spot2Y = 0.71 + 0.15 * Math.sin(timeSec * 0.52)
  const progressBoost = 0.12 + (Math.max(0, Math.min(100, percent)) / 100) * 0.22

  for (let row = 0; row < GRID_COUNT; row++) {
    const v = row / (GRID_COUNT - 1)
    const edgeV = Math.min(v, 1 - v)
    const fadeV = Math.min(1, edgeV * 7.5 + 0.22)

    for (let col = 0; col < GRID_COUNT; col++) {
      const u = col / (GRID_COUNT - 1)
      const edgeU = Math.min(u, 1 - u)
      const fadeEdge = fadeV * Math.min(1, edgeU * 7.5 + 0.22)

      const d1 = (u - spot1X) * (u - spot1X) + (v - spot1Y) * (v - spot1Y)
      const d2 = (u - spot2X) * (u - spot2X) + (v - spot2Y) * (v - spot2Y)
      const g1 = Math.exp(-d1 * 7.2)
      const g2 = Math.exp(-d2 * 6.8)

      const seed = DOT_SEEDS[row * GRID_COUNT + col]!
      const shimmer = 0.5 + 0.5 * Math.sin(u * 4.4 + v * 3.2 - timeSec * 1.45 + seed * 3.4)
      const energy = Math.min(1, Math.max(0.05, (g1 * 0.9 + g2 * 0.85 + shimmer * 0.24 + progressBoost) * fadeEdge))

      const r = Math.round(6 + 28 * energy * energy)
      const g = Math.round(28 + 132 * energy)
      const b = Math.round(64 + 191 * energy)
      const alpha = 0.18 + 0.82 * energy

      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`
      ctx.beginPath()
      ctx.arc(pad + col * stepX, pad + row * stepY, dotRadius, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

export function ChatImageProgressCard(props: { readonly sessionID?: string; readonly paddingClass?: string }) {
  const language = useLanguage()
  const job = createMemo(() => activeChatImageGeneration(props.sessionID))

  return (
    <Show when={job()} keyed>
      {(current) => <ChatImageProgressView job={current} language={language} paddingClass={props.paddingClass} />}
    </Show>
  )
}

function ChatImageProgressView(props: {
  readonly job: NonNullable<ReturnType<typeof activeChatImageGeneration>>
  readonly language: ReturnType<typeof useLanguage>
  readonly paddingClass?: string
}) {
  let canvasRef: HTMLCanvasElement | undefined
  let cachedCtx: CanvasRenderingContext2D | null = null
  let size = { width: 256, height: 256 }
  const liveJob = createMemo(() => activeChatImageGeneration(props.job.sessionID) ?? props.job)

  const statusLabel = createMemo(() => {
    const phase = liveJob().phase
    if (phase === "downloading") return props.language.t("settings.localAi.image.chat.downloading")
    return props.language.t("settings.localAi.image.chat.generating")
  })

  const stepLabel = createMemo(() => {
    const current = liveJob()
    if (typeof current.step !== "number" || typeof current.totalSteps !== "number" || current.totalSteps <= 0) {
      return undefined
    }
    return `${current.step}/${current.totalSteps}`
  })

  onMount(() => {
    const canvas = canvasRef
    if (!canvas) return
    cachedCtx = canvas.getContext("2d")

    const initialRect = canvas.getBoundingClientRect()
    if (initialRect.width > 0 && initialRect.height > 0) {
      size = { width: initialRect.width, height: initialRect.height }
    }

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
    const start = performance.now()
    let rafId = 0
    let lastDrawAt = 0
    let visible = true

    const renderStatic = () => {
      if (!cachedCtx) return
      drawMatrixFrame(cachedCtx, canvas, size.width, size.height, (performance.now() - start) / 1000, liveJob().percent)
    }

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const startLoop = () => {
      if (reducedMotion || rafId || document.hidden || !visible) return
      const tick = (now: number) => {
        if (document.hidden || !visible) {
          rafId = 0
          return
        }
        if (now - lastDrawAt >= 48) {
          lastDrawAt = now
          if (cachedCtx) {
            drawMatrixFrame(cachedCtx, canvas, size.width, size.height, (now - start) / 1000, liveJob().percent)
          }
        }
        rafId = window.requestAnimationFrame(tick)
      }
      rafId = window.requestAnimationFrame(tick)
    }

    const resizeObserver =
      typeof ResizeObserver === "function"
        ? new ResizeObserver((entries) => {
            const box = entries[0]?.contentRect
            if (box && box.width > 0 && box.height > 0) {
              size = { width: box.width, height: box.height }
            }
            if (visible && !document.hidden) renderStatic()
          })
        : undefined
    resizeObserver?.observe(canvas)

    const intersectionObserver =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver((entries) => {
            visible = entries.some((entry) => entry.isIntersecting)
            if (visible && !document.hidden) {
              startLoop()
              return
            }
            stopLoop()
          })
        : undefined
    intersectionObserver?.observe(canvas)

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop()
        return
      }
      if (visible) startLoop()
    }
    document.addEventListener("visibilitychange", onVisibilityChange)

    if (reducedMotion) {
      renderStatic()
    } else {
      startLoop()
    }

    onCleanup(() => {
      document.removeEventListener("visibilitychange", onVisibilityChange)
      resizeObserver?.disconnect()
      intersectionObserver?.disconnect()
      stopLoop()
    })
  })

  createEffect(() => {
    const pct = liveJob().percent
    if (!canvasRef || !cachedCtx) return
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      drawMatrixFrame(cachedCtx, canvasRef, size.width, size.height, 0.8, pct)
    }
  })

  return (
    <div data-component="chat-image-progress" class={props.paddingClass ?? "px-4 md:px-6"} role="status">
      <div class="chat-image-progress-meta">
        <TextShimmer text={statusLabel()} active />
        <Show when={stepLabel()}>{(label) => <span class="chat-image-progress-step">{label()}</span>}</Show>
      </div>
      <Show when={liveJob().prompt}>
        <div class="chat-image-progress-prompt" title={liveJob().prompt}>
          {liveJob().prompt}
        </div>
      </Show>
      <div class="chat-image-progress-frame">
        <canvas ref={canvasRef} class="chat-image-progress-canvas" />
        <div class="chat-image-progress-badge">{`${liveJob().percent} %`}</div>
      </div>
    </div>
  )
}
