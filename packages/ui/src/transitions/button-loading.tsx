import { createSignal, onCleanup, type JSX } from "solid-js"

const DONE_HOLD_MS = 1200

function cssMs(el: HTMLElement | undefined, name: string, fallback: number): number {
  if (!el || typeof getComputedStyle === "undefined") return fallback
  const value = Number.parseFloat(getComputedStyle(el).getPropertyValue(name))
  return Number.isFinite(value) ? value : fallback
}

export function ButtonLoading(props: {
  readonly action: () => Promise<boolean | void> | boolean | void
  readonly label: string
  readonly icon?: JSX.Element
  readonly disabled?: boolean
  readonly title?: string
  readonly class?: string
  readonly doneHoldMs?: number
}) {
  const [state, setState] = createSignal<"idle" | "loading" | "done">("idle")
  const [busy, setBusy] = createSignal(false)
  let buttonRef: HTMLButtonElement | undefined
  let running = false
  let resetTimer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => clearTimeout(resetTimer))

  const handleClick = async () => {
    if (running || props.disabled) return
    running = true
    setBusy(true)
    clearTimeout(resetTimer)

    let shownAt: number | undefined
    const revealTimer = setTimeout(() => {
      shownAt = performance.now()
      setState("loading")
    }, cssMs(buttonRef, "--loading-btn-delay", 300))

    let ok = true
    try {
      const outcome = await props.action()
      if (outcome === false) ok = false
    } catch {
      ok = false
    }

    if (shownAt === undefined) {
      clearTimeout(revealTimer)
    } else {
      const left = cssMs(buttonRef, "--loading-btn-min", 500) - (performance.now() - shownAt)
      if (left > 0) await new Promise<void>((resolve) => setTimeout(resolve, left))
    }

    setBusy(false)
    if (ok) {
      setState("done")
      await new Promise<void>((resolve) => {
        resetTimer = setTimeout(resolve, props.doneHoldMs ?? DONE_HOLD_MS)
      })
    }
    setState("idle")
    running = false
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      title={props.title}
      disabled={props.disabled}
      class={`t-loading-btn ${props.class ?? ""}`}
      data-state={state()}
      aria-busy={busy() || undefined}
      onClick={() => void handleClick()}
    >
      <span class="t-loading-btn-label">
        {props.icon}
        <span>{props.label}</span>
      </span>
      <span class="t-loading-btn-icon t-loading-btn-spin" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".25" stroke-width="2.5" />
          <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
        </svg>
      </span>
      <span class="t-loading-btn-icon t-loading-btn-done" aria-hidden="true">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </span>
    </button>
  )
}
