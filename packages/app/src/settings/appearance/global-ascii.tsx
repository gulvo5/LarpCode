import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { useLanguage } from "@/runtime/i18n/language"
import { ConfiguredAsciiWordmark } from "@/settings/ascii-wordmark"
import { useSettings } from "@/settings/model"
import "./global-ascii.css"

const [asciiScreenPlacing, setAsciiScreenPlacing] = createSignal(false)

export function isAsciiScreenPlacing() {
  return asciiScreenPlacing()
}

export function startAsciiScreenPlacement() {
  setAsciiScreenPlacing(true)
}

export function stopAsciiScreenPlacement() {
  setAsciiScreenPlacing(false)
}

export function GlobalAsciiOverlay() {
  const language = useLanguage()
  const settings = useSettings()

  const [dragging, setDragging] = createSignal(false)
  let dragStart: { pointerX: number; pointerY: number; baseX: number; baseY: number } | undefined

  const layout = () => settings.appearance.asciiLayout()
  const placing = () => asciiScreenPlacing()
  const visible = () => placing() || layout().layer === "global"

  const finishPlacement = () => {
    dragStart = undefined
    setDragging(false)
    setAsciiScreenPlacing(false)
  }

  onMount(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!asciiScreenPlacing()) return
      if (event.key === "Escape" || event.key === "Enter") {
        event.preventDefault()
        finishPlacement()
        return
      }

      const step = event.shiftKey ? 24 : 6
      const current = settings.appearance.asciiLayout()
      if (event.key === "ArrowLeft") {
        event.preventDefault()
        settings.appearance.setAsciiLayout({ x: current.x - step })
        return
      }
      if (event.key === "ArrowRight") {
        event.preventDefault()
        settings.appearance.setAsciiLayout({ x: current.x + step })
        return
      }
      if (event.key === "ArrowUp") {
        event.preventDefault()
        settings.appearance.setAsciiLayout({ y: current.y - step })
        return
      }
      if (event.key === "ArrowDown") {
        event.preventDefault()
        settings.appearance.setAsciiLayout({ y: current.y + step })
      }
    }

    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))
  })

  const startDrag = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (!placing()) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStart = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      baseX: layout().x,
      baseY: layout().y,
    }
    setDragging(true)
  }

  const moveDrag = (event: PointerEvent) => {
    if (!dragStart) return
    const nextX = Math.round(dragStart.baseX + (event.clientX - dragStart.pointerX))
    const nextY = Math.round(dragStart.baseY + (event.clientY - dragStart.pointerY))
    settings.appearance.setAsciiLayout({ x: nextX, y: nextY })
  }

  const endDrag = () => {
    dragStart = undefined
    setDragging(false)
  }

  const handleWheel = (event: WheelEvent) => {
    if (!placing()) return
    event.preventDefault()
    const delta = event.deltaY < 0 ? 0.08 : -0.08
    settings.appearance.setAsciiLayout({ scale: Number((layout().scale + delta).toFixed(2)) })
  }

  return (
    <Show when={visible()}>
      <div class="global-ascii-layer" data-placing={placing() ? "true" : undefined} aria-hidden={!placing()}>
        <div
          data-slot="global-ascii-wordmark"
          data-placing={placing() ? "true" : undefined}
          data-dragging={dragging() ? "true" : undefined}
          class="global-ascii-anchor"
          style={{
            opacity: String(layout().opacity),
            transform: `translate(calc(-50% + ${layout().x}px), calc(-50% + ${layout().y}px)) scale(${layout().scale}) rotate(${layout().rotate}deg)`,
          }}
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onWheel={handleWheel}
        >
          <ConfiguredAsciiWordmark class="global-ascii-art" />
        </div>

        <Show when={placing()}>
          <div class="global-ascii-hud" role="toolbar" aria-label={language.t("settings.appearance.asciiEditor.screenPlaceHint")}>
            <span class="text-12-medium text-v2-text-text-strong">
              {language.t("settings.appearance.asciiEditor.screenPlaceHint")}
            </span>
            <span class="global-ascii-hud-coords">
              X:{layout().x} · Y:{layout().y} · {layout().scale.toFixed(2)}x
            </span>
            <Button
              size="small"
              variant={layout().layer === "global" ? "neutral" : "ghost"}
              onClick={() => settings.appearance.setAsciiLayout({ layer: "global" })}
            >
              {language.t("settings.appearance.asciiEditor.layer.global")}
            </Button>
            <Button
              size="small"
              variant={layout().layer === "floating" ? "neutral" : "ghost"}
              onClick={() => settings.appearance.setAsciiLayout({ layer: "floating" })}
            >
              {language.t("settings.appearance.asciiEditor.layer.floating")}
            </Button>
            <Button size="small" variant="ghost" onClick={() => settings.appearance.setAsciiLayout({ x: 0, y: 0 })}>
              {language.t("settings.appearance.asciiEditor.center")}
            </Button>
            <Button size="small" variant="contrast" onClick={finishPlacement}>
              {language.t("settings.appearance.asciiEditor.done")}
            </Button>
          </div>
        </Show>
      </div>
    </Show>
  )
}
