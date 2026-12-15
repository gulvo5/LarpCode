import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle, DialogTitleGroup } from "@opencode/ui/dialog"
import { MenuScroll } from "@opencode/ui/menu-scroll"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { SessionCheckpoint } from "./checkpoints"
import "./checkpoints-drawer.css"

export type CheckpointsDialogProps = {
  sessionID: string
  checkpoints: () => readonly SessionCheckpoint[]
  canRedo: () => boolean
  onRedo: () => void
  onRevert: (messageID: string) => void
  onFork: (messageID: string) => Promise<void>
}

function formatCheckpointTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { timeStyle: "short" })
}

export function DialogCheckpoints(props: CheckpointsDialogProps) {
  const dialog = useDialog()
  const language = useLanguage()
  const [expandedId, setExpandedId] = createSignal<string | undefined>(undefined)

  const list = createMemo(() => props.checkpoints())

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
                              onClick={() => setExpandedId((prev) => (prev === item.id ? undefined : item.id))}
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
                          <For each={item.files}>
                            {(filePath) => <div class="checkpoint-file-item">{filePath}</div>}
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
