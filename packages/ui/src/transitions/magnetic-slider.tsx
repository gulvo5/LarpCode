import { createEffect, createMemo, For, on, onCleanup, onMount } from "solid-js"
import { computeSliderGeometry, resolveMagneticIndex } from "./math"

export { computeSliderGeometry, resolveMagneticIndex } from "./math"

export type MagneticSliderStop = {
  readonly id: string
  readonly label: string
}

function cssVarPx(el: HTMLElement | undefined, name: string, fallback: number): number {
  if (!el || typeof getComputedStyle === "undefined") return fallback
  const value = Number.parseFloat(getComputedStyle(el).getPropertyValue(name))
  return Number.isFinite(value) ? value : fallback
}

export function MagneticSlider(props: {
  readonly stops: readonly MagneticSliderStop[]
  readonly current: string
  readonly disabled?: boolean
  readonly title?: string
  readonly compact?: boolean
  readonly class?: string
  readonly onSelect: (id: string) => void
}) {
  let trackRef: HTMLDivElement | undefined
  let dragging = false
  let snapTimer: ReturnType<typeof setTimeout> | undefined

  const activeIndex = createMemo(() => {
    const idx = props.stops.findIndex((stop) => stop.id === props.current)
    return idx >= 0 ? idx : 0
  })

  const last = () => Math.max(1, props.stops.length - 1)

  const paintRatio = (ratio: number) => {
    const el = trackRef
    if (!el) return
    const width = el.getBoundingClientRect().width
    if (width <= 0) return
    const thumb = cssVarPx(el, "--mslider-thumb", 20)
    const inset = cssVarPx(el, "--mslider-inset", 3)
    const geometry = computeSliderGeometry(ratio, width, thumb, inset)
    el.style.setProperty("--x", `${geometry.xPx.toFixed(2)}px`)
    el.style.setProperty("--cut", `${geometry.cutPercent.toFixed(2)}%`)
    el.classList.toggle("is-min", geometry.isMin)
  }

  const animateToRatio = (ratio: number) => {
    const el = trackRef
    if (!el) return
    el.classList.remove("is-grabbed")
    el.classList.add("is-snapping")
    paintRatio(ratio)
    clearTimeout(snapTimer)
    const snapDur = cssVarPx(el, "--mslider-snap", 380)
    snapTimer = setTimeout(() => el.classList.remove("is-snapping"), snapDur + 40)
  }

  const ratioFromPointer = (clientX: number) => {
    const el = trackRef
    if (!el) return activeIndex() / last()
    const rect = el.getBoundingClientRect()
    const thumb = cssVarPx(el, "--mslider-thumb", 18)
    const inset = cssVarPx(el, "--mslider-inset", 3)
    const travel = Math.max(1, rect.width - thumb - inset * 2)
    const x = clientX - rect.left - inset - thumb * 0.5
    return Math.max(0, Math.min(1, x / travel))
  }

  onMount(() => {
    paintRatio(activeIndex() / last())
    const raf =
      typeof requestAnimationFrame !== "undefined"
        ? requestAnimationFrame(() => {
            if (!dragging) paintRatio(activeIndex() / last())
          })
        : undefined
    const observer =
      typeof ResizeObserver !== "undefined" && trackRef
        ? new ResizeObserver(() => {
            if (!dragging) paintRatio(activeIndex() / last())
          })
        : undefined
    if (trackRef) observer?.observe(trackRef)
    onCleanup(() => {
      if (raf !== undefined) cancelAnimationFrame(raf)
      observer?.disconnect()
    })
  })

  createEffect(
    on(
      () => activeIndex() / last(),
      (ratio) => {
        if (!dragging) animateToRatio(ratio)
      },
      { defer: true },
    ),
  )

  onCleanup(() => clearTimeout(snapTimer))

  const snapToIndex = (index: number) => {
    const target = props.stops[index]
    if (!target) return
    animateToRatio(index / last())
    if (target.id !== props.current) props.onSelect(target.id)
  }

  const onPointerDown = (event: PointerEvent) => {
    if (props.disabled || props.stops.length <= 1) return
    event.preventDefault()
    dragging = true
    clearTimeout(snapTimer)
    trackRef?.focus({ preventScroll: true })
    try {
      trackRef?.setPointerCapture(event.pointerId)
    } catch {
      // Capture may be unavailable in synthetic tests.
    }
    trackRef?.classList.remove("is-snapping")
    trackRef?.classList.add("is-grabbed")
    paintRatio(ratioFromPointer(event.clientX))
  }

  const onPointerMove = (event: PointerEvent) => {
    if (!dragging) return
    paintRatio(ratioFromPointer(event.clientX))
  }

  const onPointerEnd = (event: PointerEvent) => {
    if (!dragging) return
    dragging = false
    const idx = resolveMagneticIndex(ratioFromPointer(event.clientX), props.stops.length)
    snapToIndex(idx)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (props.disabled || props.stops.length <= 1) return
    const current = activeIndex()
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault()
      snapToIndex(Math.min(props.stops.length - 1, current + 1))
      return
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault()
      snapToIndex(Math.max(0, current - 1))
      return
    }
    if (event.key === "Home") {
      event.preventDefault()
      snapToIndex(0)
      return
    }
    if (event.key === "End") {
      event.preventDefault()
      snapToIndex(props.stops.length - 1)
    }
  }

  return (
    <div
      ref={trackRef}
      class={`t-mslider ${props.compact ? "w-[74px]" : "w-full min-w-[180px]"} ${props.class ?? ""}`}
      role="slider"
      tabIndex={props.disabled ? -1 : 0}
      aria-label={props.title}
      aria-valuemin={1}
      aria-valuemax={Math.max(1, props.stops.length)}
      aria-valuenow={activeIndex() + 1}
      aria-valuetext={props.stops[activeIndex()]?.label ?? props.current}
      data-disabled={props.disabled ? "true" : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
    >
      <div class="t-mslider-track">
        <span class="t-mslider-dots" aria-hidden="true">
          <For each={props.stops}>{() => <span class="t-mslider-dot" />}</For>
        </span>
        <span class="t-mslider-fill" aria-hidden="true" />
        <span class="t-mslider-dots t-mslider-dots--on" aria-hidden="true">
          <For each={props.stops}>{() => <span class="t-mslider-dot" />}</For>
        </span>
      </div>
      <span class="t-mslider-thumb" aria-hidden="true" />
    </div>
  )
}
