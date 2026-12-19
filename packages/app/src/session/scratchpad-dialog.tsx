import { createMemo, createSignal, For, Show } from "solid-js"
import { writeClipboard } from "@opencode/session-ui/copy"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { MenuScroll } from "@opencode/ui/menu-scroll"
import { TextInput } from "@opencode/ui/text-input"
import { useLanguage } from "@/runtime/i18n/language"
import { showToast } from "@/shell/notifications/toast"
import { SCRATCHPAD_TAGS, useSettings, type ScratchpadTag } from "@/settings/model"
import "./scratchpad-dialog.css"

export type ScratchpadDialogProps = {
  readonly projectKey: string
  readonly projectName?: string
  readonly latestAssistantText?: () => string | undefined
  readonly onInsertPrompt?: (text: string) => void
}

export function DialogScratchpad(props: ScratchpadDialogProps) {
  const dialog = useDialog()
  const language = useLanguage()
  const settings = useSettings()

  const [adding, setAdding] = createSignal(false)
  const [tag, setTag] = createSignal<ScratchpadTag>("note")
  const [title, setTitle] = createSignal("")
  const [content, setContent] = createSignal("")

  const entry = createMemo(() => settings.scratchpad.project(props.projectKey))

  const pinLatestAssistant = () => {
    const reply = props.latestAssistantText?.()?.trim()
    if (!reply) return
    settings.scratchpad.addPin(props.projectKey, {
      title: language.t("session.scratchpad.lastReplyTitle"),
      content: reply.slice(0, 2000),
      tag: "reply",
    })
    showToast({ variant: "success", title: language.t("session.scratchpad.pinnedToast") })
  }

  const savePin = () => {
    const clean = content().trim()
    if (!clean) return
    settings.scratchpad.addPin(props.projectKey, {
      title: title(),
      content: clean,
      tag: tag(),
    })
    setTitle("")
    setContent("")
    setAdding(false)
  }

  const insertIntoPrompt = (text: string) => {
    if (!text.trim() || !props.onInsertPrompt) return
    props.onInsertPrompt(text)
    dialog.close()
  }

  return (
    <Dialog size="large" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("session.scratchpad.title")}
          description={language.t("session.scratchpad.description", {
            project: props.projectName ?? props.projectKey,
          })}
        />
        <div class="flex shrink-0 items-center gap-2">
          <Show when={props.latestAssistantText?.()}>
            <Button size="small" variant="ghost" onClick={pinLatestAssistant}>
              {language.t("session.scratchpad.pinReply")}
            </Button>
          </Show>
          <Button size="small" variant="neutral" onClick={() => setAdding((prev) => !prev)}>
            {adding() ? language.t("composer.snippets.delete") : language.t("session.scratchpad.addPin")}
          </Button>
        </div>
      </DialogHeader>

      <DialogBody class="scratchpad-dialog-body">
        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-12-medium text-v2-text-text-strong">
              {language.t("session.scratchpad.notesLabel")}
            </span>
            <Show when={props.onInsertPrompt && entry().notes.trim().length > 0}>
              <Button size="small" variant="ghost" onClick={() => insertIntoPrompt(entry().notes)}>
                {language.t("session.scratchpad.insertToPrompt")}
              </Button>
            </Show>
          </div>
          <textarea
            class="scratchpad-notes-area"
            value={entry().notes}
            onInput={(event) => settings.scratchpad.setNotes(props.projectKey, event.currentTarget.value)}
            placeholder={language.t("session.scratchpad.notesPlaceholder")}
          />
        </div>

        <Show when={adding()}>
          <div class="flex flex-col gap-2 rounded-lg border border-v2-border-base bg-v2-background-bg-stronger p-3">
            <div class="flex flex-wrap items-center gap-1.5">
              <For each={[...SCRATCHPAD_TAGS]}>
                {(kind) => (
                  <Button size="small" variant={tag() === kind ? "neutral" : "ghost"} onClick={() => setTag(kind)}>
                    {language.t(`session.scratchpad.tag.${kind}`)}
                  </Button>
                )}
              </For>
            </div>
            <TextInput
              type="text"
              appearance="base"
              value={title()}
              onInput={(event) => setTitle(event.currentTarget.value)}
              placeholder={language.t("session.scratchpad.pinTitlePlaceholder")}
            />
            <textarea
              class="scratchpad-notes-area"
              value={content()}
              onInput={(event) => setContent(event.currentTarget.value)}
              placeholder={language.t("session.scratchpad.pinContentPlaceholder")}
            />
            <div class="flex justify-end gap-2">
              <Button size="small" variant="contrast" onClick={savePin}>
                {language.t("composer.snippets.save")}
              </Button>
            </div>
          </div>
        </Show>

        <MenuScroll class="min-h-0 flex-1">
          <Show
            when={entry().pins.length > 0}
            fallback={
              <div class="py-4 text-center text-12-regular text-v2-text-text-muted">
                {language.t("session.scratchpad.emptyPins")}
              </div>
            }
          >
            <div class="flex flex-col gap-2">
              <For each={entry().pins}>
                {(pin) => (
                  <div class="scratchpad-pin-card">
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex items-center gap-2 min-w-0">
                        <span class="scratchpad-pin-tag">{language.t(`session.scratchpad.tag.${pin.tag}`)}</span>
                        <span class="truncate text-12-medium text-v2-text-text-strong">{pin.title}</span>
                      </div>
                      <div class="flex items-center gap-2 shrink-0">
                        <Show when={props.onInsertPrompt}>
                          <Button size="small" variant="neutral" onClick={() => insertIntoPrompt(pin.content)}>
                            {language.t("session.scratchpad.insertToPrompt")}
                          </Button>
                        </Show>
                        <Button
                          size="small"
                          variant="ghost"
                          onClick={() => void writeClipboard(pin.content)}
                        >
                          {language.t("session.scratchpad.copy")}
                        </Button>
                        <Button
                          size="small"
                          variant="ghost"
                          onClick={() => settings.scratchpad.removePin(props.projectKey, pin.id)}
                        >
                          {language.t("composer.snippets.delete")}
                        </Button>
                      </div>
                    </div>
                    <div class="scratchpad-pin-content">{pin.content}</div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </MenuScroll>
      </DialogBody>
    </Dialog>
  )
}
