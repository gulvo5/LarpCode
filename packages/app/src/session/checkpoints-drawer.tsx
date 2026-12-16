import type { FileDiffInfo } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle, DialogTitleGroup } from "@opencode/ui/dialog"
import { MenuScroll } from "@opencode/ui/menu-scroll"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { SessionCheckpoint } from "./checkpoints"
import type { FileRestoreResult } from "./file-restore"
import "./checkpoints-drawer.css"

export type CheckpointsDialogProps = {
  sessionID: string
  checkpoints: () => readonly SessionCheckpoint[]
  canRedo: () => boolean
  onRedo: () => void
  onRevert: (messageID: string) => void
  onFork: (messageID: string) => Promise<void>
  loadDiffs?: (messageID: string) => Promise<readonly FileDiffInfo[]>
  onRestoreFile?: (diff: FileDiffInfo) => Promise<FileRestoreResult>
  onRedoFile?: (path: string) => void
}

function formatCheckpointTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { timeStyle: "short" })
}

export function DialogCheckpoints(props: CheckpointsDialogProps) {
  const dialog = useDialog()
  const language = useLanguage()
  const [expandedId, setExpandedId] = createSignal<string | undefined>(undefined)
  const [diffsByCheckpoint, setDiffsByCheckpoint] = createSignal<Map<string, readonly FileDiffInfo[]>>(new Map())
  const [loadingCheckpoint, setLoadingCheckpoint] = createSignal<string | undefined>(undefined)
  const [expandedPatch, setExpandedPatch] = createSignal<string | undefined>(undefined)
  const [restoringKey, setRestoringKey] = createSignal<string | undefined>(undefined)
  const [restoredKeys, setRestoredKeys] = createSignal<Set<string>>(new Set())

  const list = createMemo(() => props.checkpoints())

  const toggleFiles = (messageID: string) => {
    const next = expandedId() === messageID ? undefined : messageID
    setExpandedId(next)
    if (!next || !props.loadDiffs || diffsByCheckpoint().has(next)) return
    setLoadingCheckpoint(next)
    void props.loadDiffs(next)
      .then((diffs) => setDiffsByCheckpoint((prev) => new Map(prev).set(next, diffs)))
      .catch(() => undefined)
      .finally(() => setLoadingCheckpoint((cur) => (cur === next ? undefined : cur)))
  }

  const restoreFile = async (checkpointID: string, diff: FileDiffInfo) => {
    if (!props.onRestoreFile) return
    const key = `${checkpointID}:${diff.file}`
    if (restoringKey() === key) return
    setRestoringKey(key)
    const outcome = await props.onRestoreFile(diff).finally(() =>
      setRestoringKey((cur) => (cur === key ? undefined : cur)),
    )
    if (outcome.ok) {
      setRestoredKeys((prev) => new Set(prev).add(key))
    }
  }

  return (
    <Dialog size="large" class="checkpoints-dialog" fit>
      <DialogHeader>
        <DialogTitleGroup description={language.t("session.checkpoints.description")}>
          <DialogTitle>{language.t("session.checkpoints.title")}</DialogTitle>
        </DialogTitleGroup>
        <Show when={props.canRedo()}>
          <Button
            size="small"
            variant="neutral"
            onClick={() => {
              props.onRedo()
              dialog.close()
            }}
          >
            {language.t("session.checkpoints.redo")}
          </Button>
        </Show>
      </DialogHeader>

      <DialogBody class="checkpoints-dialog-body">
        <Show
          when={list().length > 0}
          fallback={<div class="checkpoints-empty">{language.t("session.checkpoints.empty")}</div>}
        >
          <MenuScroll class="min-h-0 flex-1">
            <div class="checkpoints-list">
              <For each={list()}>
                {(item, index) => {
                  const expanded = () => expandedId() === item.id
                  const title = () => item.prompt.replace(/\s+/g, " ").slice(0, 140) || language.t("session.checkpoints.noPrompt")
                  return (
                    <div class="checkpoint-card" data-reverted={item.reverted ? "true" : undefined}>
                      <div class="checkpoint-card-head">
                        <div class="checkpoint-card-meta">
                          <span class="checkpoint-index">#{list().length - index()}</span>
                          <span class="checkpoint-time">{formatCheckpointTime(item.time)}</span>
                          <Show when={item.files.length > 0}>
                            <button
                              type="button"
                              class="checkpoint-files-toggle"
                              onClick={() => toggleFiles(item.id)}
                            >
                              {language.t("session.checkpoints.filesCount", { count: item.files.length })}
                            </button>
                          </Show>
                          <Show when={item.cost > 0}>
                            <span class="checkpoint-cost">${item.cost.toFixed(3)}</span>
                          </Show>
                          <Show when={item.reverted}>
                            <span class="checkpoint-reverted-tag">{language.t("session.checkpoints.reverted")}</span>
                          </Show>
                        </div>

                        <div class="checkpoint-card-actions">
                          <Button
                            size="small"
                            variant="ghost"
                            onClick={() => {
                              void props.onFork(item.id)
                              dialog.close()
                            }}
                          >
                            {language.t("session.checkpoints.fork")}
                          </Button>
                          <Show when={!item.reverted}>
                            <Button
                              size="small"
                              variant="neutral"
                              onClick={() => {
                                props.onRevert(item.id)
                                dialog.close()
                              }}
                            >
                              {language.t("session.checkpoints.restore")}
                            </Button>
                          </Show>
                        </div>
                      </div>

                      <div class="checkpoint-prompt" dir="auto">
                        {title()}
                      </div>

                      <Show when={expanded() && item.files.length > 0}>
                        <div class="checkpoint-files-list">
                          <Show when={loadingCheckpoint() === item.id}>
                            <div class="text-11-regular text-v2-text-text-muted">
                              {language.t("session.checkpoints.loadingDiffs")}
                            </div>
                          </Show>
                          <For each={diffsByCheckpoint().get(item.id) ?? item.files.map((file) => ({ file }))}>
                            {(entry) => {
                              const diff = () => ("patch" in entry ? entry : undefined)
                              const patchKey = () => `${item.id}:${entry.file}`
                              const patchOpen = () => expandedPatch() === patchKey()
                              const restored = () => restoredKeys().has(patchKey())
                              const canRestore = () => {
                                const d = diff()
                                return !!props.onRestoreFile && !!d && d.status !== "added" && !restored()
                              }
                              return (
                                <div class="checkpoint-file-item">
                                  <div class="checkpoint-file-head">
                                    <span class="checkpoint-file-path" title={entry.file}>
                                      {entry.file}
                                    </span>
                                    <div class="checkpoint-file-stats">
                                      <Show when={diff()}>
                                        {(d) => (
                                          <>
                                            <span class="checkpoint-stat-add">+{d().additions}</span>
                                            <span class="checkpoint-stat-del">-{d().deletions}</span>
                                            <Show when={d().patch.trim().length > 0}>
                                              <Button
                                                size="small"
                                                variant="ghost"
                                                onClick={() =>
                                                  setExpandedPatch((cur) => (cur === patchKey() ? undefined : patchKey()))
                                                }
                                              >
                                                {patchOpen()
                                                  ? language.t("session.checkpoints.hidePatch")
                                                  : language.t("session.checkpoints.viewPatch")}
                                              </Button>
                                            </Show>
                                            <Show when={canRestore()}>
                                              <Button
                                                size="small"
                                                variant="neutral"
                                                disabled={restoringKey() === patchKey()}
                                                onClick={() => void restoreFile(item.id, d())}
                                              >
                                                {language.t("session.checkpoints.restoreFile")}
                                              </Button>
                                            </Show>
                                            <Show when={restored()}>
                                              <span class="checkpoint-reverted-tag">
                                                {language.t("session.checkpoints.fileRestored")}
                                              </span>
                                            </Show>
                                          </>
                                        )}
                                      </Show>
                                      <Show when={props.onRedoFile}>
                                        <Button
                                          size="small"
                                          variant="ghost"
                                          onClick={() => {
                                            props.onRedoFile?.(entry.file)
                                            dialog.close()
                                          }}
                                        >
                                          {language.t("session.checkpoints.redoFile")}
                                        </Button>
                                      </Show>
                                    </div>
                                  </div>
                                  <Show when={patchOpen() && diff()?.patch}>
                                    {(patchText) => <pre class="checkpoint-diff-patch">{patchText()}</pre>}
                                  </Show>
                                </div>
                              )
                            }}
                          </For>
                        </div>
                      </Show>
                    </div>
                  )
                }}
              </For>
            </div>
          </MenuScroll>
        </Show>
      </DialogBody>
    </Dialog>
  )
}
