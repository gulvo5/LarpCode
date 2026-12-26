import { createMemo, createSignal, For, Show } from "solid-js"
import { AsciiWordmark, type AsciiWordmarkPieceId } from "@opencode/ui/ascii-wordmark"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { TextInput } from "@opencode/ui/text-input"
import { useLanguage } from "@/runtime/i18n/language"
import { showToast } from "@/shell/notifications/toast"
import { startAsciiScreenPlacement } from "@/settings/appearance/global-ascii"
import { useSettings, type CustomAsciiModel } from "@/settings/model"
import {
  CUSTOM_ASCII_TEMPLATES,
  joinAsciiFrames,
  parseAsciiFrames,
  snapCoordinate,
} from "./ascii-editor-helpers"
import "./ascii-editor-dialog.css"

type EditorTab = "layout" | "custom"

export function DialogAsciiEditor(props: { initialTab?: EditorTab }) {
  const dialog = useDialog()
  const language = useLanguage()
  const settings = useSettings()

  const [tab, setTab] = createSignal<EditorTab>(props.initialTab ?? "layout")
  const [snapEnabled, setSnapEnabled] = createSignal(true)
  const [dragging, setDragging] = createSignal(false)
  const [editingId, setEditingId] = createSignal<string | undefined>(settings.appearance.activeCustomAsciiId())

  const initialCustom = settings.appearance.activeCustomAscii()
  const [name, setName] = createSignal(initialCustom?.name ?? "My ASCII")
  const [fps, setFps] = createSignal(initialCustom?.fps ?? 6)
  const [color, setColor] = createSignal(initialCustom?.color ?? "")
  const [framesRaw, setFramesRaw] = createSignal(
    initialCustom ? joinAsciiFrames(initialCustom.frames) : joinAsciiFrames(CUSTOM_ASCII_TEMPLATES[0].frames),
  )

  const layout = () => settings.appearance.asciiLayout()
  const customModels = () => settings.appearance.customAsciiModels()
  const activeCustom = () => settings.appearance.activeCustomAscii()

  const stagePreviewFrames = createMemo(() => parseAsciiFrames(framesRaw()))

  const displayedCustom = createMemo(() => {
    if (tab() === "custom" && stagePreviewFrames().length > 0) {
      return {
        frames: stagePreviewFrames(),
        fps: fps(),
        color: color().trim() || undefined,
      }
    }
    return activeCustom()
  })

  const snappedX = () => snapEnabled() && layout().x === 0
  const snappedY = () => snapEnabled() && layout().y === 0

  let dragStart:
    | { pointerX: number; pointerY: number; baseX: number; baseY: number; scaleX: number; scaleY: number }
    | undefined
  let stageRef: HTMLDivElement | undefined
  let fileInputRef: HTMLInputElement | undefined

  const maxX = () => Math.max(960, typeof window !== "undefined" ? Math.round(window.innerWidth * 0.6) : 960)
  const maxY = () => Math.max(600, typeof window !== "undefined" ? Math.round(window.innerHeight * 0.6) : 600)

  const stageScale = () => {
    const rect = stageRef?.getBoundingClientRect()
    const winW = typeof window !== "undefined" ? window.innerWidth : 1440
    const winH = typeof window !== "undefined" ? window.innerHeight : 900
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0.4, y: 0.4 }
    return {
      x: Math.min(0.6, rect.width / Math.max(640, winW)),
      y: Math.min(0.6, rect.height / Math.max(480, winH)),
    }
  }

  const startDrag = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const ratio = stageScale()
    dragStart = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      baseX: layout().x,
      baseY: layout().y,
      scaleX: ratio.x,
      scaleY: ratio.y,
    }
    setDragging(true)
  }

  const moveDrag = (event: PointerEvent) => {
    if (!dragStart) return
    const nextX = snapCoordinate(dragStart.baseX + (event.clientX - dragStart.pointerX) / dragStart.scaleX, snapEnabled())
    const nextY = snapCoordinate(dragStart.baseY + (event.clientY - dragStart.pointerY) / dragStart.scaleY, snapEnabled())
    settings.appearance.setAsciiLayout({ x: nextX.value, y: nextY.value })
  }

  const launchDirectScreenPlacement = () => {
    if (layout().layer === "inline") {
      settings.appearance.setAsciiLayout({ layer: "global" })
    }
    dialog.close()
    startAsciiScreenPlacement()
  }

  const moveToCorner = (rx: number, ry: number) => {
    const w = typeof window !== "undefined" ? window.innerWidth : 1440
    const h = typeof window !== "undefined" ? window.innerHeight : 900
    const layer = layout().layer === "inline" ? "global" : layout().layer
    settings.appearance.setAsciiLayout({
      layer,
      x: Math.round(rx * (w * 0.36)),
      y: Math.round(ry * (h * 0.34)),
    })
  }

  const endDrag = () => {
    dragStart = undefined
    setDragging(false)
  }

  const handleStageKeyDown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 12 : 2
    if (event.key === "ArrowLeft") {
      event.preventDefault()
      settings.appearance.setAsciiLayout({ x: layout().x - step })
      return
    }
    if (event.key === "ArrowRight") {
      event.preventDefault()
      settings.appearance.setAsciiLayout({ x: layout().x + step })
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      settings.appearance.setAsciiLayout({ y: layout().y - step })
      return
    }
    if (event.key === "ArrowDown") {
      event.preventDefault()
      settings.appearance.setAsciiLayout({ y: layout().y + step })
    }
  }

  const loadModelIntoEditor = (model: CustomAsciiModel) => {
    setEditingId(model.id)
    setName(model.name)
    setFps(model.fps)
    setColor(model.color ?? "")
    setFramesRaw(joinAsciiFrames(model.frames))
    settings.appearance.setActiveCustomAsciiId(model.id)
  }

  const saveCustomModel = () => {
    const parsed = parseAsciiFrames(framesRaw())
    if (parsed.length === 0) {
      showToast({ variant: "error", title: language.t("settings.appearance.asciiEditor.emptyFrames") })
      return
    }
    const savedId = settings.appearance.saveCustomAsciiModel({
      id: editingId(),
      name: name(),
      frames: parsed,
      fps: fps(),
      color: color(),
    })
    if (savedId) {
      setEditingId(savedId)
      showToast({ variant: "success", title: language.t("settings.appearance.asciiEditor.saved") })
    }
  }

  const handleImportFile = async (event: Event & { currentTarget: HTMLInputElement }) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ""
    if (!file) return

    const content = await file.text()
    setEditingId(undefined)
    setName(file.name.replace(/\.[^.]+$/, "") || "Imported ASCII")
    setFramesRaw(content)
  }

  return (
    <Dialog size="x-large" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("settings.appearance.asciiEditor.title")}
          description={language.t("settings.appearance.asciiEditor.description")}
        />
        <div class="flex shrink-0 items-center gap-2">
          <Button size="small" variant={tab() === "layout" ? "neutral" : "ghost"} onClick={() => setTab("layout")}>
            {language.t("settings.appearance.asciiEditor.tabLayout")}
          </Button>
          <Button size="small" variant={tab() === "custom" ? "neutral" : "ghost"} onClick={() => setTab("custom")}>
            {language.t("settings.appearance.asciiEditor.tabCustom")}
          </Button>
        </div>
      </DialogHeader>

      <DialogBody>
        <div class="ascii-editor-grid">
          <div class="ascii-stage-shell">
            <div
              ref={stageRef}
              class="ascii-stage-viewport"
              tabIndex={0}
              onKeyDown={handleStageKeyDown}
              aria-label={language.t("settings.appearance.asciiEditor.stageAria")}
            >
              <div class="ascii-stage-gridlines" />
              <div class="ascii-guide-x" data-active={snappedX() ? "true" : undefined} />
              <div class="ascii-guide-y" data-active={snappedY() ? "true" : undefined} />

              <div class="ascii-stage-mock-titlebar">
                <span>LarpCode</span>
                <span>dev</span>
              </div>

              <div class="ascii-stage-mock-composer">Ask LarpCode anything...</div>

              <div
                class="ascii-stage-draggable"
                data-dragging={dragging() ? "true" : undefined}
                data-layer={layout().layer}
                style={{
                  opacity: String(layout().opacity),
                  transform: `translate(calc(-50% + ${layout().x * stageScale().x}px), calc(-50% + ${layout().y * stageScale().y}px)) scale(${layout().scale}) rotate(${layout().rotate}deg)`,
                }}
                onPointerDown={startDrag}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                <AsciiWordmark
                  piece={settings.appearance.asciiWordmark()}
                  custom={displayedCustom()}
                  animate
                  class="ascii-stage-art"
                />
              </div>

              <div class="ascii-stage-badge">
                X:{layout().x} · Y:{layout().y} · {layout().scale.toFixed(2)}x · {Math.round(layout().opacity * 100)}%
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-11-regular text-v2-text-text-muted">
                {language.t("settings.appearance.asciiEditor.dragHint")}
              </span>
              <div class="flex flex-wrap items-center gap-1.5">
                <Button size="small" variant="contrast" onClick={launchDirectScreenPlacement}>
                  {language.t("settings.appearance.asciiEditor.dragOnScreen")}
                </Button>
                <Button
                  size="small"
                  variant={snapEnabled() ? "neutral" : "ghost"}
                  onClick={() => setSnapEnabled((prev) => !prev)}
                >
                  {language.t("settings.appearance.asciiEditor.snap")}
                </Button>
                <Button size="small" variant="ghost" onClick={() => settings.appearance.setAsciiLayout({ x: 0, y: 0 })}>
                  {language.t("settings.appearance.asciiEditor.center")}
                </Button>
                <Button size="small" variant="ghost" onClick={() => settings.appearance.resetAsciiLayout()}>
                  {language.t("settings.appearance.asciiEditor.reset")}
                </Button>
              </div>
            </div>
          </div>

          <div class="ascii-editor-sidebar">
            <Show
              when={tab() === "layout"}
              fallback={
                <div class="flex flex-col gap-2.5">
                  <div class="flex flex-wrap items-center justify-between gap-1.5">
                    <span class="text-12-medium text-v2-text-text-strong">
                      {language.t("settings.appearance.asciiEditor.myModels")}
                    </span>
                    <div class="flex items-center gap-1">
                      <Button
                        size="small"
                        variant="ghost"
                        onClick={() => {
                          setEditingId(undefined)
                          setName("Custom ASCII")
                          setFps(6)
                          setColor("")
                          setFramesRaw(joinAsciiFrames(CUSTOM_ASCII_TEMPLATES[0].frames))
                        }}
                      >
                        {language.t("settings.appearance.asciiEditor.newModel")}
                      </Button>
                      <Button size="small" variant="ghost" onClick={() => fileInputRef?.click()}>
                        {language.t("settings.appearance.asciiEditor.importFile")}
                      </Button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".txt,.asc,.nfo,.md"
                        class="hidden"
                        onChange={(event) => void handleImportFile(event)}
                      />
                    </div>
                  </div>

                  <Show when={customModels().length > 0}>
                    <div class="flex flex-wrap gap-1">
                      <For each={customModels()}>
                        {(item) => (
                          <Button
                            size="small"
                            variant={activeCustom()?.id === item.id ? "neutral" : "ghost"}
                            onClick={() => loadModelIntoEditor(item)}
                          >
                            {item.name}
                          </Button>
                        )}
                      </For>
                      <Show when={activeCustom()}>
                        <Button
                          size="small"
                          variant="ghost"
                          onClick={() => settings.appearance.setActiveCustomAsciiId(undefined)}
                        >
                          {language.t("settings.appearance.asciiEditor.useBuiltin")}
                        </Button>
                      </Show>
                    </div>
                  </Show>

                  <div class="flex flex-wrap items-center gap-1">
                    <For each={CUSTOM_ASCII_TEMPLATES}>
                      {(tpl) => (
                        <Button
                          size="small"
                          variant="ghost"
                          onClick={() => {
                            setEditingId(undefined)
                            setName(tpl.name)
                            setFps(tpl.fps)
                            setFramesRaw(joinAsciiFrames(tpl.frames))
                          }}
                        >
                          {tpl.name}
                        </Button>
                      )}
                    </For>
                  </div>

                  <TextInput
                    type="text"
                    appearance="base"
                    value={name()}
                    onInput={(event) => setName(event.currentTarget.value)}
                    placeholder={language.t("settings.appearance.asciiEditor.namePlaceholder")}
                  />

                  <div class="grid grid-cols-2 gap-2">
                    <div class="flex flex-col gap-1">
                      <span class="text-11-regular text-v2-text-text-muted">FPS: {fps()}</span>
                      <input
                        type="range"
                        min="0"
                        max="24"
                        step="1"
                        value={fps()}
                        onInput={(event) => setFps(Number(event.currentTarget.value))}
                        class="accent-[var(--surface-interactive-base)]"
                      />
                    </div>
                    <div class="flex flex-col gap-1">
                      <span class="text-11-regular text-v2-text-text-muted">
                        {language.t("settings.appearance.asciiEditor.color")}
                      </span>
                      <TextInput
                        type="text"
                        appearance="base"
                        value={color()}
                        onInput={(event) => setColor(event.currentTarget.value)}
                        placeholder="#38bdf8"
                      />
                    </div>
                  </div>

                  <textarea
                    class="ascii-frames-textarea"
                    value={framesRaw()}
                    onInput={(event) => setFramesRaw(event.currentTarget.value)}
                    spellcheck={false}
                    placeholder={language.t("settings.appearance.asciiEditor.framesPlaceholder")}
                  />

                  <div class="flex items-center justify-between gap-2">
                    <Show when={editingId()}>
                      {(id) => (
                        <Button
                          size="small"
                          variant="ghost"
                          onClick={() => {
                            settings.appearance.removeCustomAsciiModel(id())
                            setEditingId(undefined)
                          }}
                        >
                          {language.t("composer.snippets.delete")}
                        </Button>
                      )}
                    </Show>
                    <Button size="small" variant="contrast" class="ms-auto" onClick={saveCustomModel}>
                      {language.t("settings.appearance.asciiEditor.saveUse")}
                    </Button>
                  </div>
                </div>
              }
            >
              <div class="flex flex-col gap-3">
                <div class="flex flex-col gap-1">
                  <span class="text-12-medium text-v2-text-text-strong">
                    {language.t("settings.appearance.asciiEditor.layer")}
                  </span>
                  <div class="grid grid-cols-1 gap-1">
                    <For each={["inline", "floating", "global"] as const}>
                      {(mode) => (
                        <Button
                          size="small"
                          variant={layout().layer === mode ? "neutral" : "ghost"}
                          onClick={() => settings.appearance.setAsciiLayout({ layer: mode })}
                        >
                          {language.t(`settings.appearance.asciiEditor.layer.${mode}`)}
                        </Button>
                      )}
                    </For>
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-1">
                  <Button size="small" variant="ghost" onClick={() => moveToCorner(-1, -1)}>
                    ↖
                  </Button>
                  <Button size="small" variant="ghost" onClick={() => moveToCorner(0, -1)}>
                    ↑
                  </Button>
                  <Button size="small" variant="ghost" onClick={() => moveToCorner(1, -1)}>
                    ↗
                  </Button>
                  <Button size="small" variant="ghost" onClick={() => moveToCorner(-1, 0)}>
                    ←
                  </Button>
                  <Button size="small" variant="ghost" onClick={() => settings.appearance.setAsciiLayout({ x: 0, y: 0 })}>
                    ·
                  </Button>
                  <Button size="small" variant="ghost" onClick={() => moveToCorner(1, 0)}>
                    →
                  </Button>
                  <Button size="small" variant="ghost" onClick={() => moveToCorner(-1, 1)}>
                    ↙
                  </Button>
                  <Button size="small" variant="ghost" onClick={() => moveToCorner(0, 1)}>
                    ↓
                  </Button>
                  <Button size="small" variant="ghost" onClick={() => moveToCorner(1, 1)}>
                    ↘
                  </Button>
                </div>

                <label class="flex flex-col gap-1">
                  <div class="flex justify-between text-11-regular text-v2-text-text-muted">
                    <span>X</span>
                    <span>{layout().x}px</span>
                  </div>
                  <input
                    type="range"
                    min={-maxX()}
                    max={maxX()}
                    step="4"
                    value={layout().x}
                    onInput={(event) => settings.appearance.setAsciiLayout({ x: Number(event.currentTarget.value) })}
                    class="accent-[var(--surface-interactive-base)]"
                  />
                </label>

                <label class="flex flex-col gap-1">
                  <div class="flex justify-between text-11-regular text-v2-text-text-muted">
                    <span>Y</span>
                    <span>{layout().y}px</span>
                  </div>
                  <input
                    type="range"
                    min={-maxY()}
                    max={maxY()}
                    step="4"
                    value={layout().y}
                    onInput={(event) => settings.appearance.setAsciiLayout({ y: Number(event.currentTarget.value) })}
                    class="accent-[var(--surface-interactive-base)]"
                  />
                </label>

                <label class="flex flex-col gap-1">
                  <div class="flex justify-between text-11-regular text-v2-text-text-muted">
                    <span>{language.t("settings.appearance.asciiEditor.scale")}</span>
                    <span>{layout().scale.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min="0.25"
                    max="3.5"
                    step="0.05"
                    value={layout().scale}
                    onInput={(event) => settings.appearance.setAsciiLayout({ scale: Number(event.currentTarget.value) })}
                    class="accent-[var(--surface-interactive-base)]"
                  />
                </label>

                <label class="flex flex-col gap-1">
                  <div class="flex justify-between text-11-regular text-v2-text-text-muted">
                    <span>{language.t("settings.appearance.asciiEditor.opacity")}</span>
                    <span>{Math.round(layout().opacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0.1"
                    max="1"
                    step="0.05"
                    value={layout().opacity}
                    onInput={(event) => settings.appearance.setAsciiLayout({ opacity: Number(event.currentTarget.value) })}
                    class="accent-[var(--surface-interactive-base)]"
                  />
                </label>

                <label class="flex flex-col gap-1">
                  <div class="flex justify-between text-11-regular text-v2-text-text-muted">
                    <span>{language.t("settings.appearance.asciiEditor.rotate")}</span>
                    <span>{layout().rotate}°</span>
                  </div>
                  <input
                    type="range"
                    min="-180"
                    max="180"
                    step="1"
                    value={layout().rotate}
                    onInput={(event) => settings.appearance.setAsciiLayout({ rotate: Number(event.currentTarget.value) })}
                    class="accent-[var(--surface-interactive-base)]"
                  />
                </label>

                <div class="pt-1 text-11-regular text-v2-text-text-muted">
                  {language.t("settings.appearance.asciiEditor.activeScene")}:{" "}
                  <strong class="text-v2-text-text-base">
                    {activeCustom()?.name ?? (settings.appearance.asciiWordmark() satisfies AsciiWordmarkPieceId)}
                  </strong>
                </div>
              </div>
            </Show>
          </div>
        </div>
      </DialogBody>

      <DialogFooter>
        <Button size="small" variant="neutral" onClick={() => dialog.close()}>
          {language.t("settings.appearance.asciiEditor.done")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
