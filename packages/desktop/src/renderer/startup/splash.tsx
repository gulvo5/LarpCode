import type { Platform } from "@opencode/app/desktop"
import { onCleanup, onMount, Show } from "solid-js"
import "./splash.css"

function LarpCodePrismMark(props: { outline?: boolean; class?: string }) {
  return (
    <svg
      viewBox="0 0 120 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      class={props.class}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="larpcode-prism-beam" x1="62" y1="48" x2="118" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#ff3b4e" stop-opacity="0.95" />
          <stop offset="28%" stop-color="#ffd538" stop-opacity="0.92" />
          <stop offset="56%" stop-color="#38f58c" stop-opacity="0.9" />
          <stop offset="80%" stop-color="#38bdf8" stop-opacity="0.95" />
          <stop offset="100%" stop-color="#a855f7" stop-opacity="0.95" />
        </linearGradient>
      </defs>

      <line
        x1="4"
        y1="62"
        x2="45"
        y2="49"
        stroke="currentColor"
        stroke-opacity="0.65"
        stroke-width="2.2"
        stroke-linecap="round"
        pathLength={props.outline ? 1 : undefined}
      />
      <polygon
        points="60,12 96,84 24,84"
        fill={props.outline ? "none" : "currentColor"}
        fill-opacity={props.outline ? undefined : "0.1"}
        stroke="currentColor"
        stroke-width="2.6"
        stroke-linejoin="round"
        pathLength={props.outline ? 1 : undefined}
      />
      <polygon
        points="62,48 116,40 116,74"
        fill="url(#larpcode-prism-beam)"
        fill-opacity={props.outline ? "0.28" : "0.38"}
      />
      <line
        x1="45"
        y1="49"
        x2="65"
        y2="49"
        stroke="currentColor"
        stroke-opacity="0.85"
        stroke-width="2"
        pathLength={props.outline ? 1 : undefined}
      />
    </svg>
  )
}

export function LoadingSplash(props: {
  deep: boolean
  firstLaunch: boolean
  platform: Platform
  drawingPaused: boolean
  onDrawStart: () => void
  onDrawEnd: () => void
}) {
  onMount(() => {
    if (!props.drawingPaused) return
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")

    const start = () => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) return
      props.onDrawStart()

      if (motion.matches) props.onDrawEnd()
    }

    window.addEventListener("focus", start)
    document.addEventListener("visibilitychange", start)
    motion.addEventListener("change", start)
    start()
    onCleanup(() => {
      window.removeEventListener("focus", start)
      document.removeEventListener("visibilitychange", start)
      motion.removeEventListener("change", start)
    })
  })

  const titlebarHeight = () => {
    const zoom = props.platform.webviewZoom?.() ?? 1

    if (props.platform.os === "macos") return `max(36px, ${36 / zoom}px)`

    if (props.platform.os === "windows")
      return `max(36px, env(titlebar-area-height, ${44 / Math.min(Math.max(zoom, 0.25), 1)}px))`

    return "36px"
  }

  return (
    <Show
      when={props.firstLaunch}
      fallback={
        <div
          data-component="startup-splash"
          class="h-dvh w-screen flex flex-col items-center justify-center gap-4"
          classList={{
            "bg-v2-background-bg-deep": props.deep,
            "bg-v2-background-bg-base": !props.deep,
          }}
        >
          <LarpCodePrismMark class="w-24 h-20 text-v2-text-text-base opacity-80 animate-pulse" />
          <div class="larpcode-splash-wordmark">LARPCODE</div>
        </div>
      }
    >
      <div
        data-component="first-launch-splash"
        data-drawing={props.drawingPaused ? "pending" : "running"}
        aria-hidden="true"
        class="h-dvh w-screen bg-v2-background-bg-base"
        style={{
          "padding-block-start": `calc(${titlebarHeight()} + ${props.platform.os === "windows" ? 1 : 8}px)`,
          "padding-block-end": "8px",
          "padding-inline": "32px",
        }}
        onAnimationEnd={(event) => {
          if (event.animationName === "first-launch-wordmark-draw") props.onDrawEnd()
        }}
      >
        <div class="relative size-full flex flex-col items-center justify-center gap-6">
          <LarpCodePrismMark outline class="w-36 h-28 text-v2-icon-icon-faint opacity-80" />
          <div class="larpcode-splash-wordmark larpcode-splash-wordmark-lg">LARPCODE</div>
        </div>
      </div>
    </Show>
  )
}
