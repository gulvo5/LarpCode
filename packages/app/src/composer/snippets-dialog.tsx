import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogHeader, DialogTitle, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { MenuScroll } from "@opencode/ui/menu-scroll"
import { TextInput } from "@opencode/ui/text-input"
import { Textarea } from "@opencode/ui/textarea"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettings, type PromptSnippet } from "@/settings/model"
import "./snippets-dialog.css"

export type DialogSnippetsProps = {
  onInsert: (content: string) => void
}

export function DialogSnippets(props: DialogSnippetsProps) {
  const dialog = useDialog()
  const settings = useSettings()
  const language = useLanguage()

  const [query, setQuery] = createSignal("")
  const [editing, setEditing] = createSignal<boolean>(false)
  const [editId, setEditId] = createSignal<string | undefined>(undefined)
  const [trigger, setTrigger] = createSignal("")
  const [title, setTitle] = createSignal("")
  const [content, setContent] = createSignal("")

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase()
    const items = settings.snippets.list()
    if (!q) return items
    return items.filter(
      (item) =>
        item.trigger.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q),
    )
  })

  const startNew = () => {
    setEditId(undefined)
    setTrigger("")
    setTitle("")
    setContent("")
    setEditing(true)
  }

  const startEdit = (snippet: PromptSnippet) => {
    setEditId(snippet.id)
    setTrigger(snippet.trigger)
    setTitle(snippet.title)
    setContent(snippet.content)
    setEditing(true)
  }

  const save = () => {
    if (!trigger().trim() || !content().trim()) return
    settings.snippets.save({
      id: editId(),
      trigger: trigger(),
      title: title(),
      content: content(),
    })
    setEditing(false)
  }

  return (
    <Dialog size="large" class="snippets-dialog" fit>
      <DialogHeader>
        <DialogTitleGroup description={language.t("composer.snippets.description")}>
          <DialogTitle>{language.t("composer.snippets.title")}</DialogTitle>
        </DialogTitleGroup>
        <div class="snippets-header-actions">
          <Button size="small" variant="ghost-muted" onClick={() => settings.snippets.reset()}>
            {language.t("composer.snippets.reset")}
          </Button>
          <Button size="small" variant="neutral" onClick={startNew}>
            {language.t("composer.snippets.new")}
          </Button>
        </div>
      </DialogHeader>

      <DialogBody class="snippets-dialog-body">
        <Show when={!editing()}>
          <div class="snippets-search">
            <TextInput
              type="search"
              appearance="base"
              class="!w-full"
              leadingIcon={<Icon name="magnifying-glass" />}
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
              placeholder={language.t("composer.snippets.search")}
              autofocus
            />
          </div>

          <MenuScroll class="min-h-0 flex-1">
            <Show
              when={filtered().length > 0}
              fallback={<div class="snippets-empty">{language.t("composer.snippets.empty")}</div>}
            >
              <div class="snippets-list">
                <For each={filtered()}>
                  {(snippet) => (
                    <div class="snippet-row">
                      <button
                        type="button"
                        class="snippet-row-main"
                        onClick={() => {
                          props.onInsert(snippet.content)
                          dialog.close()
                        }}
                      >
                        <div class="snippet-row-head">
                          <span class="snippet-trigger">/s:{snippet.trigger}</span>
                          <span class="snippet-title">{snippet.title}</span>
                        </div>
                        <div class="snippet-preview">{snippet.content}</div>
                      </button>
                      <div class="snippet-row-actions">
                        <Button size="small" variant="ghost" onClick={() => startEdit(snippet)}>
                          {language.t("composer.snippets.edit")}
                        </Button>
                        <Button size="small" variant="ghost-danger" onClick={() => settings.snippets.remove(snippet.id)}>
                          {language.t("composer.snippets.delete")}
                        </Button>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </MenuScroll>
        </Show>

        <Show when={editing()}>
          <div class="snippets-editor">
            <div class="snippets-editor-fields">
              <TextInput
                appearance="base"
                value={trigger()}
                onInput={(event) => setTrigger(event.currentTarget.value)}
                placeholder={language.t("composer.snippets.triggerPlaceholder")}
              />
              <TextInput
                appearance="base"
                value={title()}
                onInput={(event) => setTitle(event.currentTarget.value)}
                placeholder={language.t("composer.snippets.titlePlaceholder")}
              />
            </div>
            <Textarea
              value={content()}
              onChange={(value) => setContent(value)}
              onInput={(event) => setContent(event.currentTarget.value)}
              placeholder={language.t("composer.snippets.contentPlaceholder")}
              rows={5}
            />
            <div class="snippets-editor-actions">
              <Button size="small" variant="ghost" onClick={() => setEditing(false)}>
                {language.t("common.cancel")}
              </Button>
              <Button
                size="small"
                variant="contrast"
                disabled={!trigger().trim() || !content().trim()}
                onClick={save}
              >
                {language.t("composer.snippets.save")}
              </Button>
            </div>
          </div>
        </Show>
      </DialogBody>
    </Dialog>
  )
}
