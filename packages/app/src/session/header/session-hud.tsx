import { lastAssistantWithUsage } from "@opencode/client/solid"
import { useDialog } from "@opencode/ui/context/dialog"
import { createMemo, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { buildSessionCheckpoints, collectTouchedFilesCount } from "@/session/checkpoints"
import { DialogCheckpoints } from "@/session/checkpoints-drawer"
import type { SessionModel } from "@/session/model"
import { useSettings } from "@/settings/model"
import "./session-hud.css"

export type SessionCheckpointControls = {
  canRedo: () => boolean
  redo: () => void
  to: (messageID: string, sessionID?: string) => void
  fork: (input: { sessionID: string; messageID: string }) => Promise<void>
}

export type SessionHudProps = {
  session: SessionModel
  modelName?: string
  checkpoints?: SessionCheckpointControls
}

function formatTokenCompact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(value)
}

export function SessionHud(props: SessionHudProps) {
  const settings = useSettings()
  const language = useLanguage()
  const server = useServer()
  const dialog = useDialog()

  const enabled = () => settings.appearance.sessionHud()
  const sessionID = () => props.session.identity.sessionID()
  const info = () => props.session.data.info()
  const directory = () => props.session.workspace.directory()

  const branch = createMemo(() => {
    const dir = directory()
    if (!dir) return undefined
    return server.ctx.data.location.vcs.info({ directory: dir })?.branch.current
  })

  const usage = createMemo(() => {
    const messages = props.session.history.messages()
    const boundary = props.session.data.revertMessageID()
    const latest = lastAssistantWithUsage(messages, boundary)
    const tokens = latest?.tokens ?? info()?.tokens
    const total = tokens
      ? tokens.input + tokens.output + tokens.reasoning + tokens.cache.read + tokens.cache.write
      : 0
    const id = sessionID()
    const cost = id ? props.session.shared.data.session.cost(id) : (info()?.cost ?? 0)
    return { total, cost }
  })

  const checkpoints = createMemo(() =>
    buildSessionCheckpoints(props.session.history.messages(), props.session.data.revertMessageID()),
  )

  const filesCount = createMemo(() =>
    collectTouchedFilesCount(props.session.history.messages(), props.session.data.revertMessageID()),
  )

  const openCheckpoints = () => {
    const id = sessionID()
    const controls = props.checkpoints
    if (!id || !controls) return

    dialog.show(() => (
      <DialogCheckpoints
        sessionID={id}
        checkpoints={checkpoints}
        canRedo={controls.canRedo}
        onRedo={controls.redo}
        onRevert={(messageID) => controls.to(messageID, id)}
        onFork={(messageID) => controls.fork({ sessionID: id, messageID }).then(() => undefined)}
      />
    ))
  }

  return (
    <Show when={enabled()}>
      <div class="session-hud-bar" role="region" aria-label={language.t("session.hud.label")}>
        <Show when={props.modelName ?? info()?.model?.id}>
          {(model) => <span class="session-hud-chip session-hud-model">{model()}</span>}
        </Show>

        <Show when={branch()}>
          {(name) => <span class="session-hud-chip session-hud-branch">{name()}</span>}
        </Show>

        <Show when={usage().total > 0 || usage().cost > 0}>
          <span class="session-hud-chip session-hud-usage">
            {formatTokenCompact(usage().total)} tok · ${usage().cost.toFixed(2)}
          </span>
        </Show>

        <Show when={filesCount() > 0}>
          <span class="session-hud-chip">{language.t("session.checkpoints.filesCount", { count: filesCount() })}</span>
        </Show>

        <Show when={props.checkpoints && (checkpoints().length > 0 || props.checkpoints.canRedo())}>
          <button type="button" class="session-hud-chip session-hud-action" onClick={openCheckpoints}>
            {language.t("session.hud.checkpoints", { count: checkpoints().length })}
          </button>
        </Show>

        <Show when={props.checkpoints?.canRedo()}>
          <button
            type="button"
            class="session-hud-chip session-hud-redo"
            onClick={() => props.checkpoints?.redo()}
          >
            {language.t("session.checkpoints.redo")}
          </button>
        </Show>
      </div>
    </Show>
  )
}
