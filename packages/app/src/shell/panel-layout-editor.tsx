import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Option, Schema } from "effect"
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import "./panel-layout-editor.css"

const STORAGE_KEY = "opencode:panel-layout:v1"

export type BotsPanelSide = "left" | "right" | "floating"

export type SidebarPanelSide = "left" | "right"

export type SessionOrderMode = "chat-first" | "side-first"

export type TimelineDockMode = "bottom" | "top"

export type ChatWidthMode = "auto" | "custom" | "full"

export interface PanelLayoutConfig {
  readonly botsSide: BotsPanelSide
  readonly botsWidth: number
  readonly botsX: number
  readonly botsY: number
  readonly botsHeight: number
  readonly chatWidth: number
  readonly chatWidthMode: ChatWidthMode
  readonly chatOffsetX: number
  readonly chatOffsetY: number
  readonly sidebarSide: SidebarPanelSide
  readonly sessionOrder: SessionOrderMode
  readonly timelineDock: TimelineDockMode
}

export const DEFAULT_PANEL_LAYOUT: PanelLayoutConfig = {
  botsSide: "left",
  botsWidth: 268,
  botsX: 24,
  botsY: 84,
  botsHeight: 480,
  chatWidth: 880,
  chatWidthMode: "auto",
  chatOffsetX: 0,
  chatOffsetY: 0,
  sidebarSide: "left",
  sessionOrder: "chat-first",
  timelineDock: "bottom",
}

const StoredLayoutSchema = Schema.fromJsonString(
  Schema.Struct({
    botsSide: Schema.Literals(["left", "right", "floating"]).pipe(Schema.optional),
    botsWidth: Schema.Finite.pipe(Schema.optional),
    botsX: Schema.Finite.pipe(Schema.optional),
    botsY: Schema.Finite.pipe(Schema.optional),
    botsHeight: Schema.Finite.pipe(Schema.optional),
    chatWidth: Schema.Finite.pipe(Schema.optional),
    chatWidthMode: Schema.Literals(["auto", "custom", "full"]).pipe(Schema.optional),
    chatOffsetX: Schema.Finite.pipe(Schema.optional),
    chatOffsetY: Schema.Finite.pipe(Schema.optional),
    sidebarSide: Schema.Literals(["left", "right"]).pipe(Schema.optional),
    sessionOrder: Schema.Literals(["chat-first", "side-first"]).pipe(Schema.optional),
    timelineDock: Schema.Literals(["bottom", "top"]).pipe(Schema.optional),
  }),
)

const decodeStoredLayout = Schema.decodeUnknownOption(StoredLayoutSchema)

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)))
}

export function resolvedChatContainerWidth(cfg: PanelLayoutConfig): string | undefined {
  if (cfg.chatWidthMode === "full") return "100%"

  if (cfg.chatWidthMode === "custom") return `${cfg.chatWidth}px`

  if (cfg.botsSide === "floating") return "100%"

  return undefined
}

function loadLayout(): PanelLayoutConfig {
  if (typeof localStorage === "undefined") return DEFAULT_PANEL_LAYOUT

  const raw = Option.getOrUndefined(
    Option.fromNullishOr(
      (() => {
        try {
          return localStorage.getItem(STORAGE_KEY)
        } catch {
          return null
        }
      })(),
    ),
  )

  if (!raw) return DEFAULT_PANEL_LAYOUT
  const decoded = Option.getOrUndefined(decodeStoredLayout(raw))

  if (!decoded) return DEFAULT_PANEL_LAYOUT

  return {
    botsSide: decoded.botsSide ?? DEFAULT_PANEL_LAYOUT.botsSide,
    botsWidth: clamp(decoded.botsWidth ?? DEFAULT_PANEL_LAYOUT.botsWidth, 180, 480),
    botsX: clamp(decoded.botsX ?? DEFAULT_PANEL_LAYOUT.botsX, 8, 2400),
    botsY: clamp(decoded.botsY ?? DEFAULT_PANEL_LAYOUT.botsY, 44, 1600),
    botsHeight: clamp(decoded.botsHeight ?? DEFAULT_PANEL_LAYOUT.botsHeight, 260, 1200),
    chatWidth: clamp(decoded.chatWidth ?? DEFAULT_PANEL_LAYOUT.chatWidth, 420, 1800),
    chatWidthMode: decoded.chatWidthMode ?? DEFAULT_PANEL_LAYOUT.chatWidthMode,
    chatOffsetX: clamp(decoded.chatOffsetX ?? 0, -520, 520),
    chatOffsetY: clamp(decoded.chatOffsetY ?? 0, -240, 280),
    sidebarSide: decoded.sidebarSide ?? DEFAULT_PANEL_LAYOUT.sidebarSide,
    sessionOrder: decoded.sessionOrder ?? DEFAULT_PANEL_LAYOUT.sessionOrder,
    timelineDock: decoded.timelineDock ?? DEFAULT_PANEL_LAYOUT.timelineDock,
  }
}

const [panelLayout, setPanelLayout] = createSignal<PanelLayoutConfig>(loadLayout())

const [layoutEditMode, setLayoutEditMode] = createSignal(false)

export { panelLayout, layoutEditMode, setLayoutEditMode }

export function toggleLayoutEditMode(): void {
  setLayoutEditMode((prev) => !prev)
}

export function updatePanelLayout(patch: Partial<PanelLayoutConfig>): void {
  setPanelLayout((prev) => {
    const next: PanelLayoutConfig = {
      ...prev,
      ...patch,
      botsWidth: clamp(patch.botsWidth ?? prev.botsWidth, 180, 480),
      botsHeight: clamp(patch.botsHeight ?? prev.botsHeight, 260, 1200),
      chatWidth: clamp(patch.chatWidth ?? prev.chatWidth, 420, 1800),
      chatWidthMode: patch.chatWidthMode ?? prev.chatWidthMode,
      chatOffsetX: clamp(patch.chatOffsetX ?? prev.chatOffsetX, -520, 520),
      chatOffsetY: clamp(patch.chatOffsetY ?? prev.chatOffsetY, -240, 280),
    }

    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Ignore storage restrictions cleanly.
      }
    }

    return next
  })
}

export function resetPanelLayout(): void {
  setPanelLayout(DEFAULT_PANEL_LAYOUT)

  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Ignore storage restrictions cleanly.
    }
  }
}

export function startPointerDrag(
  event: PointerEvent,
  onMove: (dx: number, dy: number) => void,
  onEnd?: () => void,
): void {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  const startX = event.clientX
  const startY = event.clientY
  const handleMove = (ev: PointerEvent) => onMove(ev.clientX - startX, ev.clientY - startY)

  const handleUp = () => {
    window.removeEventListener("pointermove", handleMove)
    window.removeEventListener("pointerup", handleUp)
    window.removeEventListener("pointercancel", handleUp)
    onEnd?.()
  }

  window.addEventListener("pointermove", handleMove)
  window.addEventListener("pointerup", handleUp)
  window.addEventListener("pointercancel", handleUp)
}

export function LayoutEditToolbar() {
  const language = useLanguage()
  const cfg = () => panelLayout()
  const [hudOffset, setHudOffset] = createSignal({ x: 0, y: 0 })

  createEffect(() => {
    if (typeof document === "undefined") return
    const resolved = resolvedChatContainerWidth(cfg())

    if (resolved) {
      document.documentElement.style.setProperty("--container-session", resolved)
    }

    if (!resolved) {
      document.documentElement.style.removeProperty("--container-session")
    }

    if (cfg().botsSide === "floating") {
      document.documentElement.dataset.botsFloating = "true"

      return
    }

    delete document.documentElement.dataset.botsFloating
  })

  createEffect(() => {
    if (typeof document === "undefined") return

    if (layoutEditMode()) {
      document.documentElement.dataset.layoutEdit = "true"

      return
    }

    delete document.documentElement.dataset.layoutEdit
    setHudOffset({ x: 0, y: 0 })
  })

  onCleanup(() => {
    if (typeof document === "undefined") return
    document.documentElement.style.removeProperty("--container-session")
    delete document.documentElement.dataset.layoutEdit
    delete document.documentElement.dataset.botsFloating
  })

  const widthLabel = () => {
    const mode = cfg().chatWidthMode

    if (mode === "full" || (mode === "auto" && cfg().botsSide === "floating")) return "100%"

    if (mode === "custom") return `${cfg().chatWidth}px`

    return language.t("layout.editor.auto")
  }

  return (
    <Show when={layoutEditMode()}>
      <div
        class="panel-layout-hud"
        role="toolbar"
        aria-label={language.t("layout.editor.title")}
        style={{
          transform: `translate(calc(-50% + ${hudOffset().x}px), ${hudOffset().y}px)`,
        }}
      >
        <div
          class="panel-layout-hud-group panel-layout-hud-drag"
          onPointerDown={(event) => {
            const origin = hudOffset()
            startPointerDrag(event, (dx, dy) => setHudOffset({ x: origin.x + dx, y: origin.y + dy }))
          }}
        >
          <Icon name="sliders" size="small" />
          <span class="panel-layout-hud-title">{language.t("layout.editor.title")}</span>
        </div>

        <div class="panel-layout-hud-sep" aria-hidden="true" />

        <div class="panel-layout-hud-group">
          <span class="panel-layout-hud-label">{language.t("layout.editor.bots")}:</span>
          <button
            type="button"
            class="panel-layout-hud-pill"
            data-active={cfg().botsSide === "left" ? "true" : undefined}
            onClick={() => updatePanelLayout({ botsSide: "left" })}
          >
            {language.t("layout.editor.left")}
          </button>
          <button
            type="button"
            class="panel-layout-hud-pill"
            data-active={cfg().botsSide === "right" ? "true" : undefined}
            onClick={() => updatePanelLayout({ botsSide: "right" })}
          >
            {language.t("layout.editor.right")}
          </button>
          <button
            type="button"
            class="panel-layout-hud-pill"
            data-active={cfg().botsSide === "floating" ? "true" : undefined}
            onClick={() => updatePanelLayout({ botsSide: "floating" })}
          >
            {language.t("layout.editor.floating")}
          </button>
        </div>

        <div class="panel-layout-hud-sep" aria-hidden="true" />

        <div class="panel-layout-hud-group">
          <span class="panel-layout-hud-label">{language.t("layout.editor.chatWidth")}:</span>
          <button
            type="button"
            class="panel-layout-hud-pill"
            data-active={cfg().chatWidthMode === "auto" ? "true" : undefined}
            onClick={() => updatePanelLayout({ chatWidthMode: "auto" })}
          >
            {language.t("layout.editor.auto")}
          </button>
          <button
            type="button"
            class="panel-layout-hud-pill"
            data-active={cfg().chatWidthMode === "full" ? "true" : undefined}
            onClick={() => updatePanelLayout({ chatWidthMode: "full" })}
          >
            {language.t("layout.editor.full")}
          </button>
          <input
            type="range"
            min="460"
            max="1800"
            step="20"
            class="panel-layout-hud-slider"
            value={cfg().chatWidth}
            aria-label={language.t("layout.editor.chatWidth")}
            onInput={(event) =>
              updatePanelLayout({
                chatWidth: Number(event.currentTarget.value),
                chatWidthMode: "custom",
              })
            }
          />
          <span class="panel-layout-hud-readout">{widthLabel()}</span>
        </div>

        <div class="panel-layout-hud-sep" aria-hidden="true" />

        <div class="panel-layout-hud-group">
          <span class="panel-layout-hud-label">{language.t("layout.editor.sidebar")}:</span>
          <button
            type="button"
            class="panel-layout-hud-pill"
            onClick={() =>
              updatePanelLayout({ sidebarSide: cfg().sidebarSide === "left" ? "right" : "left" })
            }
          >
            {cfg().sidebarSide === "left" ? language.t("layout.editor.left") : language.t("layout.editor.right")}
          </button>
          <button
            type="button"
            class="panel-layout-hud-pill"
            data-active={cfg().sessionOrder === "side-first" ? "true" : undefined}
            onClick={() =>
              updatePanelLayout({ sessionOrder: cfg().sessionOrder === "chat-first" ? "side-first" : "chat-first" })
            }
          >
            {language.t("layout.editor.swapChat")}
          </button>
          <button
            type="button"
            class="panel-layout-hud-pill"
            data-active={cfg().timelineDock === "top" ? "true" : undefined}
            onClick={() =>
              updatePanelLayout({ timelineDock: cfg().timelineDock === "bottom" ? "top" : "bottom" })
            }
          >
            {language.t("layout.editor.swapDock")}
          </button>
        </div>

        <div class="panel-layout-hud-group">
          <Button size="small" variant="ghost" onClick={resetPanelLayout}>
            {language.t("layout.editor.reset")}
          </Button>
          <Button size="small" variant="contrast" onClick={() => setLayoutEditMode(false)}>
            {language.t("layout.editor.done")}
          </Button>
        </div>
      </div>
    </Show>
  )
}
