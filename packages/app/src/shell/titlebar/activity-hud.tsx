import { prefersReducedMotion } from "@opencode/ui/motion"
import { NotificationBadge, SuccessCheck } from "@opencode/ui/transitions"
import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useGlobalActivity, type AgentActivityPhase } from "@/shell/global-activity"
import { aiCompletedCount, clearAiCompleted, liveTask } from "@/shell/notifications/notch-store"
import "./activity-hud.css"

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠇", "⠏"]

function phaseLabelKey(phase: AgentActivityPhase) {
  if (phase === "thinking") return "activity.phase.thinking"
  if (phase === "exploring") return "activity.phase.exploring"
  if (phase === "editing") return "activity.phase.editing"
  if (phase === "running") return "activity.phase.running"
  if (phase === "waiting") return "activity.phase.waiting"
  if (phase === "failed") return "activity.phase.failed"
  return "activity.phase.idle"
}

function phaseSymbol(phase: AgentActivityPhase, frame: number, animate: boolean): string {
  if (phase === "waiting") return "◆"
  if (phase === "failed") return "!"
  if (!animate) return "●"
  return SPINNER_FRAMES[frame % SPINNER_FRAMES.length]
}

export function TitlebarActivityHud(props: { compact?: boolean }) {
  const activity = useGlobalActivity()
  const language = useLanguage()
  const [frame, setFrame] = createSignal(0)

  const currentTask = () => liveTask()
  const completedCount = () => aiCompletedCount()

  createEffect(() => {
    const active = Boolean(currentTask()) || (activity().active && activity().phase !== "waiting")
    if (!active || prefersReducedMotion()) return

    const timer = window.setInterval(() => {
      setFrame((value) => (value + 1) % SPINNER_FRAMES.length)
    }, 140)

    onCleanup(() => window.clearInterval(timer))
  })

  const phase = createMemo(() => {
    const task = currentTask()
    if (task) return task.variant === "error" ? "failed" : "running"
    if (activity().phase !== "idle") return activity().phase
    if (completedCount() > 0) return "done"
    return "idle"
  })

  const label = createMemo(() => {
    const task = currentTask()
    if (task) {
      return typeof task.percent === "number" ? `${task.label} · ${Math.round(task.percent)}%` : task.label
    }
    if (activity().phase !== "idle") return language.t(phaseLabelKey(activity().phase))
    if (completedCount() > 0) return language.t("notification.session.responseReady.title")
    return ""
  })

  const visible = () => phase() !== "idle"
  const animate = () =>
    (Boolean(currentTask()) || (activity().active && activity().phase !== "waiting")) && !prefersReducedMotion()
  const shimmering = () =>
    (Boolean(currentTask()) || (activity().active && activity().phase !== "waiting" && activity().phase !== "failed")) &&
    phase() !== "done"

  return (
    <Show when={visible()}>
      <button
        type="button"
        class="titlebar-activity-hud [app-region:no-drag]"
        data-phase={phase()}
        data-compact={props.compact ? "true" : undefined}
        role="status"
        aria-live="polite"
        onClick={() => clearAiCompleted()}
      >
        <Show
          when={phase() === "done"}
          fallback={
            <span class="titlebar-activity-glyph" aria-hidden="true">
              {phaseSymbol(activity().phase, frame(), animate())}
            </span>
          }
        >
          <SuccessCheck compact size={12} trigger={completedCount()} class="text-[#10b981]" />
        </Show>

        <Show
          when={shimmering()}
          fallback={<span class="titlebar-activity-label">{label()}</span>}
        >
          <span class="titlebar-activity-label t-shimmer" data-text={label()}>
            {label()}
          </span>
        </Show>

        <NotificationBadge
          open={completedCount() > 0}
          count={completedCount()}
          tone="success"
          class="!top-[-5px] !right-[-6px]"
        />
      </button>
    </Show>
  )
}
