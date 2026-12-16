import { lastAssistantWithUsage } from "@opencode/client/solid"
import type { FileDiffInfo } from "@opencode/client/promise"
import { useDialog } from "@opencode/ui/context/dialog"
import { createMemo, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useServer } from "@/runtime/server/current"
import { buildSessionCheckpoints, collectTouchedFilesCount } from "@/session/checkpoints"
import { DialogCheckpoints } from "@/session/checkpoints-drawer"
import { restoreSingleFileFromDiff } from "@/session/file-restore"
import { DialogScratchpad } from "@/session/scratchpad-dialog"
import { DialogMemory } from "@/settings/memory-dialog"
import { buildMemoryExtractionPrompt, parseAiMemoryExtraction } from "@/settings/memory"
import type { SessionModel } from "@/session/model"
import { showToast } from "@/shell/notifications/toast"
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
  const serverSDK = useServerSDK()
  const dialog = useDialog()

  const enabled = () => settings.appearance.sessionHud()
  const sessionID = () => props.session.identity.sessionID()
  const info = () => props.session.data.info()
  const directory = () => props.session.workspace.directory()
  const projectKey = () => info()?.projectID || directory() || sessionID() || "global"
  const scratchpad = createMemo(() => settings.scratchpad.project(projectKey()))
  const activeMemoryCount = createMemo(
    () =>
      settings.memory.forContext({
        projectKey: projectKey(),
        projectDirectory: directory(),
      }).length,
  )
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

  const checkpoints = createMemo(() =>
    buildSessionCheckpoints(props.session.history.messages(), props.session.data.revertMessageID()),
  )

  const filesCount = createMemo(() =>
    collectTouchedFilesCount(props.session.history.messages(), props.session.data.revertMessageID()),
  )

  const restoreFile = async (diff: FileDiffInfo) => {
    const dir = directory()
    if (!dir) {
      return { ok: false, reason: "error", message: "Missing directory" } as const
    }
    const result = await restoreSingleFileFromDiff({
      api: serverSDK.api,
      directory: dir,
      diff,
    })
    if (result.ok) {
      showToast({
        variant: "success",
        title: language.t("session.checkpoints.fileRestoredTitle"),
        description: diff.file,
      })
      return result
    }
    showToast({
      variant: "error",
      title: language.t("session.checkpoints.fileRestoreFailed"),
      description:
        result.reason === "conflict"
          ? language.t("session.checkpoints.fileConflict")
          : result.reason === "added-unsupported"
            ? language.t("session.checkpoints.fileAddedUnsupported")
            : result.message,
    })
    return result
  }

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

  const openMemory = () => {
    const dir = directory()
    const name = dir ? dir.split(/[\\/]/).filter(Boolean).at(-1) : undefined
    const model = info()?.model
    const snippet = props.session.history
      .messages()
      .slice(-12)
      .flatMap((msg) => {
        if (msg.type === "user" && msg.text.trim()) return [`User: ${msg.text.trim().slice(0, 600)}`]
        if (msg.type === "assistant") {
          const text = msg.content
            .flatMap((part) => (part.type === "text" && part.text.trim() ? [part.text] : []))
            .join("\n")
            .trim()
          return text ? [`Assistant: ${text.slice(0, 800)}`] : []
        }
        return []
      })
      .join("\n\n")

    const onAiDistill = snippet
      ? async () => {
          const prompt = buildMemoryExtractionPrompt({
            messagesText: snippet,
            existingMemories: settings.memory.items(),
            localeLabel: language.locale() === "ru" ? "Russian" : "English",
          })
          const result = await serverSDK.api.experimental.generate.text({
            prompt,
            model: model ? { id: model.id, providerID: model.providerID } : undefined,
          })
          return parseAiMemoryExtraction(result.text)
        }
      : undefined

    dialog.show(() => (
      <DialogMemory
        projectKey={projectKey()}
        projectDirectory={dir}
        projectName={name}
        sessionID={sessionID()}
        modelName={props.modelName ?? model?.id}
        latestAssistantText={latestAssistantText}
        onAiDistill={onAiDistill}
      />
    ))
  }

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
        loadDiffs={(messageID) => serverSDK.api.session.diff({ sessionID: id, from: messageID })}
        onRestoreFile={restoreFile}
        onRedoFile={
          props.onInsertPrompt
            ? (filePath) => props.onInsertPrompt?.(language.t("session.checkpoints.redoFilePrompt", { file: filePath }))
            : undefined
        }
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

        <button type="button" class="session-hud-chip session-hud-action" onClick={openScratchpad}>
          {scratchpad().pins.length > 0
            ? language.t("session.hud.scratchpadCount", { count: scratchpad().pins.length })
            : language.t("session.hud.scratchpad")}
        </button>

        <button type="button" class="session-hud-chip session-hud-action" onClick={openMemory}>
          {activeMemoryCount() > 0
            ? language.t("session.hud.memoryCount", { count: activeMemoryCount() })
            : language.t("session.hud.memory")}
        </button>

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
