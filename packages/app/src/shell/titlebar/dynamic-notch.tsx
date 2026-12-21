import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { prefersReducedMotion } from "@opencode/ui/motion"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useGlobalActivity, type AgentActivityPhase } from "@/shell/global-activity"
import {
  clearNotchHistory,
  currentNotification,
  dismissNotchNotification,
  liveTask,
  notchExpanded,
  notchPulseKey,
  notificationHistory,
  setNotchBounds,
  setNotchExpanded,
  setNotchHovered,
  setNotchMounted,
} from "@/shell/notifications/notch-store"
import "./dynamic-notch.css"

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠇", "⠏"]

function phaseLabelKey(phase: AgentActivityPhase) {
  if (phase === "thinking") return "activity.phase.thinking" as const
  if (phase === "exploring") return "activity.phase.exploring" as const
  if (phase === "editing") return "activity.phase.editing" as const
  if (phase === "running") return "activity.phase.running" as const
  if (phase === "waiting") return "activity.phase.waiting" as const
  if (phase === "failed") return "activity.phase.failed" as const
  return "activity.phase.idle" as const
}

function formatNotchTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
}

/**
 * Top-center macOS DynamicNotch surface ported from jackson-storm/dynamicnotch,
 * styled dynamically with LarpCode's semantic theme and Liquid Glass tokens.
 */
export function TitlebarDynamicNotch() {
  const language = useLanguage()
  const activity = useGlobalActivity()
  const [frame, setFrame] = createSignal(0)
  const [pulsing, setPulsing] = createSignal(false)
  let rootRef: HTMLDivElement | undefined
  let hoverExpandTimer: ReturnType<typeof setTimeout> | undefined
  let hoverCollapseTimer: ReturnType<typeof setTimeout> | undefined
  let pulseTimer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => {
    clearTimeout(hoverExpandTimer)
    clearTimeout(hoverCollapseTimer)
    clearTimeout(pulseTimer)
    setNotchBounds(undefined)
    setNotchMounted(false)
  })

  const measureBounds = () => {
    if (!rootRef) return
    const rect = rootRef.getBoundingClientRect()
    if (rect.width <= 0) {
      setNotchBounds(undefined)
      return
    }
    setNotchBounds((prev) =>
      prev && Math.abs(prev.left - rect.left) < 0.5 && Math.abs(prev.right - rect.right) < 0.5
        ? prev
        : { left: rect.left, right: rect.right },
    )
  }

  onMount(() => {
    setNotchMounted(true)
    measureBounds()
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => measureBounds()) : undefined
    if (rootRef) {
      observer?.observe(rootRef)
      rootRef.addEventListener("transitionend", measureBounds)
    }
    window.addEventListener("resize", measureBounds)
    onCleanup(() => {
      observer?.disconnect()
      rootRef?.removeEventListener("transitionend", measureBounds)
      window.removeEventListener("resize", measureBounds)
    })
  })

  createEffect(() => {
    mode()
    const frameId = window.requestAnimationFrame(measureBounds)
    onCleanup(() => window.cancelAnimationFrame(frameId))
  })

  createEffect(() => {
    const key = notchPulseKey()
    if (key === 0 || prefersReducedMotion()) return
    setPulsing(true)
    clearTimeout(pulseTimer)
    pulseTimer = setTimeout(() => setPulsing(false), 480)
  })

  createEffect(() => {
    const active = currentNotification()?.variant === "loading" || !!liveTask() || activity().active
    if (!active || activity().phase === "waiting" || prefersReducedMotion()) return
    const interval = window.setInterval(() => {
      setFrame((prev) => (prev + 1) % SPINNER_FRAMES.length)
    }, 85)
    onCleanup(() => window.clearInterval(interval))
  })

  const clearHoverTimers = () => {
    clearTimeout(hoverExpandTimer)
    clearTimeout(hoverCollapseTimer)
    hoverExpandTimer = undefined
    hoverCollapseTimer = undefined
  }

  createEffect(() => {
    if (!notchExpanded()) return
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef && event.target instanceof Node && !rootRef.contains(event.target)) {
        clearHoverTimers()
        setNotchExpanded(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        clearHoverTimers()
        setNotchExpanded(false)
      }
    }
    window.addEventListener("pointerdown", onPointerDown, true)
    window.addEventListener("keydown", onKeyDown, true)
    onCleanup(() => {
      window.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("keydown", onKeyDown, true)
    })
  })

  const activeNotif = () => currentNotification()
  const activeTask = () => liveTask()
  const sessionActivity = () => activity()

  const mode = createMemo<"idle" | "activity" | "notification">(() => {
    if (activeNotif()) return "notification"
    if (activeTask() || sessionActivity().phase !== "idle") return "activity"
    return "idle"
  })

  const accentTone = createMemo<"idle" | "active" | "loading" | "success" | "error" | "waiting">(() => {
    const notif = activeNotif()
    if (notif) {
      if (notif.variant === "success") return "success"
      if (notif.variant === "error") return "error"
      if (notif.variant === "loading") return "loading"
      return "active"
    }
    if (activeTask()) return activeTask()?.variant === "error" ? "error" : "loading"
    const phase = sessionActivity().phase
    if (phase === "waiting") return "waiting"
    if (phase === "failed") return "error"
    if (phase !== "idle") return "active"
    return "idle"
  })

  const compactTitle = createMemo(() => {
    const notif = activeNotif()
    if (notif) return notif.title || notif.description || "LarpCode"
    const task = activeTask()
    if (task) return task.label
    const act = sessionActivity()
    if (act.phase !== "idle") return language.t(phaseLabelKey(act.phase))
    return "LarpCode"
  })

  const compactPercent = createMemo(() => {
    const notif = activeNotif()
    if (typeof notif?.progress === "number") return `${Math.round(notif.progress)}%`
    const task = activeTask()
    if (typeof task?.percent === "number") return `${Math.round(task.percent)}%`
    return undefined
  })

  const showSpinner = createMemo(() => {
    if (prefersReducedMotion()) return false
    if (activeNotif()?.variant === "loading") return true
    if (activeTask()) return true
    return sessionActivity().active && sessionActivity().phase !== "waiting"
  })

  const handleMouseEnter = () => {
    setNotchHovered(true)
    clearHoverTimers()
    hoverExpandTimer = setTimeout(() => {
      setNotchExpanded(true)
    }, 150)
  }

  const handleMouseLeave = () => {
    setNotchHovered(false)
    clearHoverTimers()
    hoverCollapseTimer = setTimeout(() => {
      setNotchExpanded(false)
    }, 260)
  }

  const handleToggleExpanded = () => {
    clearHoverTimers()
    setNotchExpanded((prev) => !prev)
  }

  return (
    <div
      ref={rootRef}
      data-slot="titlebar-dynamic-notch"
      class="dynamic-notch-slot"
      data-mode={mode()}
      data-reduced-motion={prefersReducedMotion() ? "true" : undefined}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <div
        class="dynamic-notch-shell"
        data-expanded={notchExpanded() ? "true" : undefined}
        data-accent={accentTone()}
        data-pulse={pulsing() ? "true" : undefined}
        role="region"
        aria-label={language.t("notch.history.title")}
      >
        <div class="dynamic-notch-compact">
          <button
            type="button"
            class="dynamic-notch-compact-main"
            aria-expanded={notchExpanded()}
            onClick={handleToggleExpanded}
          >
            <Show
              when={showSpinner()}
              fallback={<span class="dynamic-notch-compact-dot" data-tone={accentTone()} aria-hidden="true" />}
            >
              <span class="dynamic-notch-spinner" aria-hidden="true">
                {SPINNER_FRAMES[frame() % SPINNER_FRAMES.length]}
              </span>
            </Show>

            <span class="dynamic-notch-title">{compactTitle()}</span>

            <Show when={compactPercent()}>{(pct) => <span class="dynamic-notch-pill-meta">{pct()}</span>}</Show>

            <Show when={mode() === "idle" && notificationHistory().length > 0}>
              <span class="dynamic-notch-badge-count">{notificationHistory().length}</span>
            </Show>
          </button>

          <Show when={activeNotif()}>
            {(notif) => (
              <button
                type="button"
                class="dynamic-notch-dismiss"
                aria-label={language.t("notch.dismiss")}
                onClick={(event) => {
                  event.stopPropagation()
                  dismissNotchNotification(notif().id)
                }}
              >
                <Icon name="close" size="small" />
              </button>
            )}
          </Show>
        </div>

        <div
          class="dynamic-notch-collapse"
          inert={!notchExpanded() || undefined}
          aria-hidden={!notchExpanded() ? "true" : undefined}
        >
          <div class="dynamic-notch-collapse-inner">
            <div class="dynamic-notch-expanded-body">
            <Show when={activeNotif()}>
              {(notif) => (
                <div class="dynamic-notch-active-card">
                  <div class="dynamic-notch-active-head">
                    <div class="min-w-0 flex-1">
                      <div class="dynamic-notch-active-title">{notif().title}</div>
                      <Show when={notif().description}>
                        {(desc) => <div class="dynamic-notch-active-desc mt-0.5">{desc()}</div>}
                      </Show>
                    </div>
                    <button
                      type="button"
                      class="dynamic-notch-dismiss"
                      aria-label={language.t("notch.dismiss")}
                      onClick={() => dismissNotchNotification(notif().id)}
                    >
                      <Icon name="close" size="small" />
                    </button>
                  </div>
                  <Show when={typeof notif().progress === "number"}>
                    <div class="dynamic-notch-progress-track">
                      <div
                        class="dynamic-notch-progress-fill"
                        style={{ width: `${Math.max(0, Math.min(100, notif().progress ?? 0))}%` }}
                      />
                    </div>
                  </Show>
                  <Show when={notif().actions?.length}>
                    <div class="flex flex-wrap justify-end gap-2 pt-1">
                      <For each={notif().actions}>
                        {(action) => (
                          <Button
                            size="small"
                            variant={action.onClick === "dismiss" ? "ghost" : "contrast"}
                            onClick={() => {
                              if (action.onClick !== "dismiss") action.onClick()
                              dismissNotchNotification(notif().id)
                            }}
                          >
                            {action.label}
                          </Button>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              )}
            </Show>

            <Show when={activeTask() || sessionActivity().phase !== "idle"}>
              <div class="dynamic-notch-active-card">
                <div class="dynamic-notch-active-head">
                  <div class="flex min-w-0 items-center gap-2">
                    <span class="dynamic-notch-compact-dot" data-tone={accentTone()} />
                    <span class="dynamic-notch-active-title">
                      {activeTask()?.label ?? language.t(phaseLabelKey(sessionActivity().phase))}
                    </span>
                  </div>
                  <Show when={compactPercent()}>
                    {(pct) => <span class="dynamic-notch-pill-meta">{pct()}</span>}
                  </Show>
                </div>
                <Show when={activeTask()?.detail}>
                  {(detail) => <div class="dynamic-notch-active-desc">{detail()}</div>}
                </Show>
                <Show when={typeof activeTask()?.percent === "number"}>
                  <div class="dynamic-notch-progress-track">
                    <div
                      class="dynamic-notch-progress-fill"
                      style={{ width: `${Math.max(0, Math.min(100, activeTask()?.percent ?? 0))}%` }}
                    />
                  </div>
                </Show>
              </div>
            </Show>

            <div class="dynamic-notch-history-head">
              <span>{language.t("notch.history.title")}</span>
              <Show when={notificationHistory().length > 0}>
                <button
                  type="button"
                  class="text-[12px] text-white/60 hover:text-white cursor-pointer bg-transparent border-0"
                  onClick={() => clearNotchHistory()}
                >
                  {language.t("notch.history.clear")}
                </button>
              </Show>
            </div>

            <Show
              when={notificationHistory().length > 0}
              fallback={<div class="text-[12.5px] text-white/55 py-1">{language.t("notch.history.empty")}</div>}
            >
              <div class="dynamic-notch-history-list">
                <For each={notificationHistory()}>
                  {(entry) => (
                    <div class="dynamic-notch-history-item">
                      <span
                        class="dynamic-notch-compact-dot mt-1"
                        data-tone={entry.variant === "success" ? "success" : entry.variant === "error" ? "error" : "active"}
                      />
                      <div class="min-w-0 flex-1">
                        <div class="text-[12.5px] font-[520] text-[#f4f6f9] truncate">{entry.title}</div>
                        <Show when={entry.description}>
                          {(desc) => <div class="text-[12px] text-[#9ba3b2] truncate">{desc()}</div>}
                        </Show>
                      </div>
                      <span class="dynamic-notch-history-time">{formatNotchTime(entry.createdAt)}</span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
          </div>
        </div>
      </div>
    </div>
  )
}
