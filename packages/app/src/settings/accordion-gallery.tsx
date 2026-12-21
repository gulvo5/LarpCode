import { Icon } from "@opencode/ui/icon"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import "./accordion-gallery.css"

export interface AccordionGalleryItem {
  readonly id: string
  readonly src: string
  readonly label?: string
  readonly alt?: string
  readonly href?: string
  readonly badge?: string
  readonly nsfw?: boolean
  readonly revealed?: boolean
}

export interface AccordionGalleryProps {
  readonly items: readonly AccordionGalleryItem[]
  readonly defaultIndex?: number
  readonly activeIndex?: number
  readonly onActiveChange?: (index: number) => void
  readonly accentColor?: string
  readonly overlayColor?: string
  readonly textColor?: string
  readonly height?: number
  readonly gap?: number
  readonly radius?: number
  readonly expandRatio?: number
  readonly orientation?: "horizontal" | "vertical"
  readonly duration?: number
  readonly parallax?: number
  readonly tilt?: number
  readonly trigger?: "hover" | "click"
  readonly showLabels?: boolean
  readonly grayscale?: boolean
  readonly nsfwRevealLabel?: string
  readonly inspectLabel?: string
  readonly onToggleReveal?: (id: string) => void
  readonly onInspect?: (item: AccordionGalleryItem) => void
  readonly class?: string
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** SolidJS port of React Bits AccordionGallery with optional 18+ blur gating per panel. */
export function AccordionGallery(props: AccordionGalleryProps) {
  const count = () => props.items.length
  const clampIndex = (raw: number) => {
    const len = count()
    if (len <= 0) return 0
    return clamp(Math.round(raw), 0, len - 1)
  }

  const [internalActive, setInternalActive] = createSignal(clampIndex(props.defaultIndex ?? 0))
  const [containerExtent, setContainerExtent] = createSignal(640)
  let rootRef: HTMLDivElement | undefined
  const panelRefs: Array<HTMLDivElement | undefined> = []

  createEffect(() => {
    if (props.activeIndex !== undefined) {
      setInternalActive(clampIndex(props.activeIndex))
      return
    }
    setInternalActive((prev) => clampIndex(prev))
  })

  const active = createMemo(() => {
    const raw = props.activeIndex !== undefined ? props.activeIndex : internalActive()
    return clampIndex(raw)
  })

  const orientation = () => props.orientation ?? "horizontal"
  const gap = () => props.gap ?? 10
  const radius = () => props.radius ?? 16
  const expandRatio = () => clamp(props.expandRatio ?? 0.52, 0.2, 0.9)
  const duration = () => props.duration ?? 0.6
  const parallaxFactor = () => props.parallax ?? 0.5
  const tilt = () => props.tilt ?? 8
  const showLabels = () => props.showLabels ?? true
  const grayscale = () => props.grayscale ?? true
  const trigger = () => props.trigger ?? "hover"
  const isVertical = () => orientation() === "vertical"

  const mediaSize = createMemo(() => {
    const len = count()
    const usable = Math.max(180, containerExtent() - gap() * Math.max(0, len - 1))
    return Math.round(Math.max(140, usable * expandRatio() * 1.22))
  })

  const flexForIndex = (index: number) => {
    const len = count()
    if (len <= 1) return "1 1 0%"
    const ratio = expandRatio()
    const share = index === active() ? ratio : (1 - ratio) / (len - 1)
    return `${share.toFixed(5)} 1 0%`
  }

  const selectIndex = (next: number) => {
    const clamped = clampIndex(next)
    if (clamped === active()) return
    setInternalActive(clamped)
    props.onActiveChange?.(clamped)
  }

  let hoverTimer: number | undefined
  const clearHoverTimer = () => {
    if (hoverTimer === undefined || typeof window === "undefined") return
    window.clearTimeout(hoverTimer)
    hoverTimer = undefined
  }
  const scheduleHoverSelect = (next: number) => {
    clearHoverTimer()
    if (next === active()) return
    if (typeof window === "undefined") {
      selectIndex(next)
      return
    }
    hoverTimer = window.setTimeout(() => {
      hoverTimer = undefined
      selectIndex(next)
    }, 28)
  }

  onCleanup(() => clearHoverTimer())

  onMount(() => {
    if (!rootRef || typeof ResizeObserver === "undefined") return
    const measure = () => {
      if (!rootRef) return
      const rect = rootRef.getBoundingClientRect()
      setContainerExtent(isVertical() ? rect.height : rect.width)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(rootRef)
    onCleanup(() => ro.disconnect())
  })

  const onPanelKeyDown = (event: KeyboardEvent, index: number) => {
    const len = count()
    if (len <= 1) return
    const prevKey = isVertical() ? "ArrowUp" : "ArrowLeft"
    const nextKey = isVertical() ? "ArrowDown" : "ArrowRight"

    if (event.key === prevKey) {
      event.preventDefault()
      const target = (index - 1 + len) % len
      selectIndex(target)
      panelRefs[target]?.focus()
      return
    }
    if (event.key === nextKey) {
      event.preventDefault()
      const target = (index + 1) % len
      selectIndex(target)
      panelRefs[target]?.focus()
      return
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      const item = props.items[index]
      if (index === active() && item && (!item.nsfw || item.revealed) && props.onInspect) {
        props.onInspect(item)
        return
      }
      selectIndex(index)
    }
  }

  return (
    <div
      ref={rootRef}
      class={`accordion-gallery ${isVertical() ? "accordion-gallery--vertical" : ""} ${props.class ?? ""}`}
      role="list"
      style={{
        "--ag-accent": props.accentColor ?? "var(--v2-text-text-accent, #ffffff)",
        "--ag-overlay": props.overlayColor ?? "#060010",
        "--ag-text": props.textColor ?? "#ffffff",
        "--ag-gap": `${gap()}px`,
        "--ag-radius": `${radius()}px`,
        "--ag-media-size": `${mediaSize()}px`,
        "--ag-duration": `${duration()}s`,
        height: `${props.height ?? 380}px`,
      }}
    >
      <For each={props.items}>
        {(item, index) => {
          const isActive = () => index() === active()
          const isBlurred = () => Boolean(item.nsfw && !item.revealed)
          const parallaxShift = () => {
            if (isActive()) return "0px"
            const dir = index() < active() ? -1 : 1
            return `${Math.round(dir * 24 * parallaxFactor())}px`
          }
          const frameTransform = () => {
            if (isActive() || tilt() === 0) return "perspective(900px) rotateY(0deg) rotateX(0deg)"
            const angle = (index() < active() ? 1 : -1) * tilt()
            return isVertical()
              ? `perspective(900px) rotateX(${angle}deg)`
              : `perspective(900px) rotateY(${angle}deg)`
          }

          return (
            <div
              ref={(el) => {
                panelRefs[index()] = el
              }}
              class="ag-panel"
              role="listitem"
              tabIndex={0}
              aria-current={isActive() ? "true" : undefined}
              data-active={isActive() ? "true" : "false"}
              data-grayscale={grayscale() ? "true" : "false"}
              data-nsfw={item.nsfw ? "true" : "false"}
              data-blurred={isBlurred() ? "true" : "false"}
              style={{ flex: flexForIndex(index()) }}
              onMouseEnter={trigger() === "hover" ? () => scheduleHoverSelect(index()) : undefined}
              onMouseLeave={trigger() === "hover" ? clearHoverTimer : undefined}
              onFocus={() => selectIndex(index())}
              onClick={() => {
                clearHoverTimer()
                if (isActive() && !isBlurred() && props.onInspect) {
                  props.onInspect(item)
                  return
                }
                selectIndex(index())
              }}
              onKeyDown={(event) => onPanelKeyDown(event, index())}
            >
              <span class="ag-panel__frame" style={{ transform: frameTransform() }}>
                <span class="ag-panel__media" style={{ "--ag-parallax": parallaxShift() }}>
                  <img
                    src={item.src}
                    alt={item.alt ?? item.label ?? ""}
                    loading="lazy"
                    decoding="async"
                    class={`ag-panel__img ${isBlurred() ? "ag-panel__img--blurred" : ""}`}
                  />
                </span>
                <span class="ag-panel__overlay" />
              </span>

              <Show when={item.badge}>
                {(badge) => <span class="ag-panel__badge">{badge()}</span>}
              </Show>

              <Show when={props.onInspect && !isBlurred()}>
                <button
                  type="button"
                  class="ag-panel__inspect-btn"
                  aria-label={props.inspectLabel ?? "Preview image"}
                  onClick={(event) => {
                    event.stopPropagation()
                    props.onInspect?.(item)
                  }}
                >
                  <Icon name="expand" size="small" />
                </button>
              </Show>

              <Show when={item.nsfw}>
                <button
                  type="button"
                  class="ag-panel__nsfw-gate"
                  data-blurred={isBlurred() ? "true" : "false"}
                  aria-label={props.nsfwRevealLabel ?? "18+ toggle blur"}
                  onClick={(event) => {
                    event.stopPropagation()
                    selectIndex(index())
                    props.onToggleReveal?.(item.id)
                  }}
                >
                  <Icon name={item.revealed ? "outline-eye-slash" : "eye"} size="small" />
                  <span>18+</span>
                </button>
              </Show>

              <Show when={showLabels() && item.label}>
                <span class="ag-panel__label">
                  <span class="ag-panel__bar" />
                  <span class="ag-panel__text">{item.label}</span>
                </span>
              </Show>
            </div>
          )
        }}
      </For>
    </div>
  )
}
