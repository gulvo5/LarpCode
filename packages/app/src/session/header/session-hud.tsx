import { NumberSubtleChange, SpinningCounter } from "@opencode/ui/transitions"
import { lastAssistantWithUsage } from "@opencode/client/solid"
import { useDialog } from "@opencode/ui/context/dialog"
import { createMemo, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { collectTouchedFilesCount } from "@/session/checkpoints"
import { DialogScratchpad } from "@/session/scratchpad-dialog"
import { ProjectBackupButton } from "@/session/project-backup-button"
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
  onInsertPrompt?: (text: string) => void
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
  const projectKey = () => info()?.projectID || directory() || sessionID() || "global"
  const scratchpad = createMemo(() => settings.scratchpad.project(projectKey()))
  const latestAssistantText = createMemo(() => {
    const latest = props.session.history.messages().findLast((msg) => msg.type === "assistant")
    if (!latest || latest.type !== "assistant") return undefined
    const chunks = latest.content.flatMap((part) => (part.type === "text" && part.text.trim() ? [part.text] : []))
    const joined = chunks.join("\n").trim()
    return joined || undefined
  })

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

  const filesCount = createMemo(() =>
    collectTouchedFilesCount(props.session.history.messages(), props.session.data.revertMessageID()),
  )

  const openScratchpad = () => {
    const dir = directory()
    const name = dir ? dir.split(/[\\/]/).filter(Boolean).at(-1) : undefined
    dialog.show(() => (
      <DialogScratchpad
        projectKey={projectKey()}
        projectName={name}
        latestAssistantText={latestAssistantText}
        onInsertPrompt={props.onInsertPrompt}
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
          <span class="session-hud-chip session-hud-usage gap-1">
            <SpinningCounter value={usage().total} format={formatTokenCompact} />
            <span>tok ·</span>
            <NumberSubtleChange value={usage().cost} format={(n) => `$${n.toFixed(2)}`} />
          </span>
        </Show>

        <Show when={filesCount() > 0}>
          <span class="session-hud-chip gap-1">
            <NumberSubtleChange value={filesCount()} />
            <span>{language.t("session.hud.filesSuffix")}</span>
          </span>
        </Show>

        <div class="ms-auto flex items-center gap-1.5">
          <ProjectBackupButton
            compact
            directory={directory()}
            projectName={directory()?.split(/[\\/]/).filter(Boolean).at(-1)}
          />
          <button type="button" class="session-hud-chip session-hud-action" onClick={openScratchpad}>
            <Show
              when={scratchpad().pins.length > 0}
              fallback={<span>{language.t("session.hud.scratchpad")}</span>}
            >
              <span class="inline-flex items-center gap-1">
                <span>{language.t("session.hud.scratchpad")}</span>
                <span>·</span>
                <NumberSubtleChange value={scratchpad().pins.length} />
              </span>
            </Show>
          </button>
        </div>
      </div>
    </Show>
  )
}
