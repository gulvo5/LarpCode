import { Button } from "@opencode/ui/button"
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings } from "@/settings/model"
import { useGlobalActivity } from "./global-activity"
import "./zen-overlay.css"

function formatClock(now: Date): string {
  const hours = String(now.getHours()).padStart(2, "0")
  const minutes = String(now.getMinutes()).padStart(2, "0")
  return `${hours}:${minutes}`
}

function phaseLabelKey(phase: ReturnType<ReturnType<typeof useGlobalActivity>>["phase"]) {
  if (phase === "thinking") return "activity.phase.thinking"
  if (phase === "exploring") return "activity.phase.exploring"
  if (phase === "editing") return "activity.phase.editing"
  if (phase === "running") return "activity.phase.running"
  if (phase === "waiting") return "activity.phase.waiting"
  if (phase === "failed") return "activity.phase.failed"
  return "activity.phase.idle"
}

export function ZenOverlay() {
  const settings = useSettings()
  const language = useLanguage()
  const activity = useGlobalActivity()
  const [clock, setClock] = createSignal(formatClock(new Date()))
  const [pureView, setPureView] = createSignal(false)

  const zen = () => settings.appearance.zenMode()

  createEffect(() => {
    if (!zen()) {
      setPureView(false)
      delete document.documentElement.dataset.zenPure
      return
    }

    const update = () => setClock(formatClock(new Date()))
    update()
    const timer = window.setInterval(update, 15_000)
    onCleanup(() => {
      window.clearInterval(timer)
      delete document.documentElement.dataset.zenPure
    })
  })

  createEffect(() => {
    if (zen() && pureView()) {
      document.documentElement.dataset.zenPure = "true"
      return
    }
    delete document.documentElement.dataset.zenPure
  })

  return (
    <Show when={zen()}>
      <Show when={pureView()}>
        <div class="zen-screensaver-clock" aria-hidden="true">
          <div class="zen-screensaver-time">{clock()}</div>
          <div class="zen-screensaver-status">
            <span class="zen-status-dot" data-phase={activity().phase} />
            <span>{language.t(phaseLabelKey(activity().phase))}</span>
          </div>
        </div>
      </Show>

      <div class="zen-floating-bar" role="region" aria-label={language.t("command.zen.toggle")}>
        <Show when={!pureView()}>
          <span class="zen-bar-clock">{clock()}</span>
          <span class="zen-bar-divider" aria-hidden="true" />
          <span class="zen-bar-status">
            <span class="zen-status-dot" data-phase={activity().phase} />
            <span>{language.t(phaseLabelKey(activity().phase))}</span>
          </span>
        </Show>

        <Button
          size="small"
          variant="ghost"
          onClick={() => setPureView((value) => !value)}
        >
          {pureView() ? language.t("zen.overlay.showWorkspace") : language.t("zen.overlay.screensaver")}
        </Button>

        <Button
          size="small"
          variant="neutral"
          onClick={() => settings.appearance.setZenMode(false)}
        >
          {language.t("zen.overlay.exit")}
        </Button>
      </div>
    </Show>
  )
}
