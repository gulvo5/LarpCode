import { prefersReducedMotion } from "@opencode/ui/motion"
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useGlobalActivity, type AgentActivityPhase } from "@/shell/global-activity"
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

  createEffect(() => {
    const current = activity()
    if (!current.active || current.phase === "waiting" || prefersReducedMotion()) return

    const timer = window.setInterval(() => {
      setFrame((value) => (value + 1) % SPINNER_FRAMES.length)
    }, 90)

    onCleanup(() => window.clearInterval(timer))
  })

  const visible = () => activity().phase !== "idle"
  const animate = () => activity().active && activity().phase !== "waiting" && !prefersReducedMotion()

  return (
    <Show when={visible()}>
      <div
        class="titlebar-activity-hud"
        data-phase={activity().phase}
        data-compact={props.compact ? "true" : undefined}
        role="status"
        aria-live="polite"
      >
        <span class="titlebar-activity-glyph" aria-hidden="true">
          {phaseSymbol(activity().phase, frame(), animate())}
        </span>
        <span class="titlebar-activity-label">{language.t(phaseLabelKey(activity().phase))}</span>
      </div>
    </Show>
  )
}
