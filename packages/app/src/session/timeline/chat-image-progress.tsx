import { createEffect, createMemo, onCleanup, onMount, Show } from "solid-js"
import { TextShimmer } from "@opencode/ui/text-shimmer"
import { activeChatImageGeneration } from "@/composer/local-image-progress"
import { useLanguage } from "@/runtime/i18n/language"
import "./chat-image-progress.css"

const GRID_COUNT = 28

function dotSeed(col: number, row: number) {
  const n = Math.sin(col * 12.9898 + row * 78.233) * 43758.5453
  return n - Math.floor(n)
}

function drawMatrixFrame(canvas: HTMLCanvasElement, timeSec: number, percent: number) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return

  const rect = canvas.getBoundingClientRect()
  const width = Math.max(1, Math.round(rect.width))
  const height = Math.max(1, Math.round(rect.height))
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const targetW = Math.round(width * dpr)
  const targetH = Math.round(height * dpr)

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW
    canvas.height = targetH
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.fillStyle = "#020305"
  ctx.fillRect(0, 0, width, height)

  const pad = Math.max(10, width * 0.045)
  const spanW = width - pad * 2
  const spanH = height - pad * 2
  const stepX = spanW / (GRID_COUNT - 1)
  const stepY = spanH / (GRID_COUNT - 1)
  const dotRadius = Math.max(0.95, Math.min(1.4, width / 255))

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

      const seed = dotSeed(col, row)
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

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
    const start = performance.now()
    let rafId = 0

    const renderStatic = () => {
      drawMatrixFrame(canvas, (performance.now() - start) / 1000, liveJob().percent)
    }

    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => renderStatic()) : undefined
    observer?.observe(canvas)

    if (reducedMotion) {
      renderStatic()
    } else {
      const tick = (now: number) => {
        drawMatrixFrame(canvas, (now - start) / 1000, liveJob().percent)
        rafId = window.requestAnimationFrame(tick)
      }
      rafId = window.requestAnimationFrame(tick)
    }

    onCleanup(() => {
      observer?.disconnect()
      if (rafId) window.cancelAnimationFrame(rafId)
    })
  })

  createEffect(() => {
    const pct = liveJob().percent
    if (!canvasRef) return
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      drawMatrixFrame(canvasRef, 0.8, pct)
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
