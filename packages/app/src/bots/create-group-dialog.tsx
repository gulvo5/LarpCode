import { BotAvatar, type BotAvatarMood, type BotAvatarShape } from "@opencode/ui/bot-avatar"
import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { TextInput } from "@opencode/ui/text-input"
import { createEffect, createMemo, createSignal, For, onMount, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"
import { cachedBots, ensureBotStoreSubscribed, refreshBots } from "./store"

type GroupMode = "mentions" | "round-robin" | "chief"

const GROUP_MODES: readonly GroupMode[] = ["mentions", "round-robin", "chief"]

export function DialogCreateBotGroup(props: {
  readonly directory?: string
  readonly sdk: ServerSDK
  readonly onCreated: (sessionID: string) => void
}) {
  const language = useLanguage()
  const dialog = useDialog()

  const bots = createMemo(() => cachedBots())
  const [name, setName] = createSignal("")
  const [mode, setMode] = createSignal<GroupMode>("round-robin")
  const [selectedIDs, setSelectedIDs] = createSignal<readonly string[]>(
    bots()
      .slice(0, 3)
      .map((b) => b.id),
  )
  const [touchedSelection, setTouchedSelection] = createSignal(false)
  const [creating, setCreating] = createSignal(false)

  onMount(() => {
    ensureBotStoreSubscribed(props.sdk)
    void refreshBots(props.sdk)
  })

  createEffect(() => {
    if (touchedSelection() || selectedIDs().length > 0) return
    const list = bots()
    if (list.length > 0) {
      setSelectedIDs(list.slice(0, 3).map((b) => b.id))
    }
  })

  const selectedSet = createMemo(() => new Set(selectedIDs()))

  const toggleBot = (botID: string) => {
    setTouchedSelection(true)
    setSelectedIDs((prev) =>
      prev.includes(botID) ? prev.filter((item) => item !== botID) : [...prev, botID],
    )
  }

  const handleCreate = async (event: SubmitEvent) => {
    event.preventDefault()
    if (selectedIDs().length === 0) return
    setCreating(true)
    try {
      const result = await props.sdk.api.experimental.bot.groupCreate({
        ...(props.directory ? { directory: props.directory } : {}),
        ...(name().trim() ? { name: name().trim() } : {}),
        mode: mode(),
        members: selectedIDs(),
      })
      dialog.close()
      props.onCreated(result.session.id)
    } catch (error) {
      showToast({
        variant: "error",
        icon: "circle-exclamation",
        title: language.t("common.error"),
        description: formatServerError(error, language.t),
      })
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog size="large" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("bots.groupCreate.title")}
          description={language.t("bots.groupCreate.description")}
        />
      </DialogHeader>
      <form onSubmit={(event) => void handleCreate(event)}>
        <DialogBody class="flex max-h-[68vh] flex-col gap-4 overflow-y-auto px-5 py-2">
          <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
            {language.t("bots.groupCreate.name")}
            <TextInput
              appearance="base"
              value={name()}
              onInput={(event) => setName(event.currentTarget.value)}
              placeholder={language.t("bots.groupCreate.namePlaceholder")}
            />
          </label>

          <div class="flex flex-col gap-1.5">
            <span class="text-12-medium text-v2-text-text-base">{language.t("bots.groupCreate.mode")}</span>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <For each={GROUP_MODES}>
                {(item) => (
                  <button
                    type="button"
                    class="flex flex-col gap-0.5 rounded-lg border p-2.5 text-left transition-colors"
                    classList={{
                      "border-v2-border-border-focus bg-v2-background-bg-layer-02": mode() === item,
                      "border-v2-border-border-muted bg-v2-background-bg-layer-01 hover:bg-v2-background-bg-layer-02/70":
                        mode() !== item,
                    }}
                    onClick={() => setMode(item)}
                  >
                    <span class="text-12-medium text-v2-text-text-strong">
                      {language.t(`bots.groupCreate.mode.${item}`)}
                    </span>
                    <span class="text-11-regular text-v2-text-text-muted">
                      {language.t(`bots.groupCreate.modeHint.${item}`)}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </div>

          <div class="flex flex-col gap-1.5">
            <span class="text-12-medium text-v2-text-text-base">
              {language.t("bots.groupCreate.members")} ({selectedIDs().length})
            </span>
            <Show
              when={bots().length > 0}
              fallback={<p class="text-12-regular text-v2-text-text-muted">{language.t("mainBotsPanel.emptyTitle")}</p>}
            >
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <For each={bots()}>
                  {(bot) => {
                    const active = () => selectedSet().has(bot.id)
                    return (
                      <button
                        type="button"
                        class="flex items-center gap-3 rounded-lg border p-2.5 text-left transition-colors"
                        classList={{
                          "border-v2-border-border-focus bg-v2-background-bg-layer-02": active(),
                          "border-v2-border-border-muted bg-v2-background-bg-layer-01 hover:bg-v2-background-bg-layer-02/60":
                            !active(),
                        }}
                        onClick={() => toggleBot(bot.id)}
                      >
                        <BotAvatar
                          name={bot.name}
                          shape={bot.avatar as BotAvatarShape | undefined}
                          mood={bot.mood as BotAvatarMood | undefined}
                          color={bot.color}
                          chief={bot.chiefOfStaff}
                          size={44}
                        />
                        <div class="flex min-w-0 flex-1 flex-col">
                          <div class="flex items-center gap-1.5">
                            <span class="truncate text-13-medium text-v2-text-text-strong">{bot.name}</span>
                            <Badge variant="neutral">@{bot.handle}</Badge>
                          </div>
                          <span class="truncate text-11-regular text-v2-text-text-muted">{bot.role}</span>
                        </div>
                      </button>
                    )
                  }}
                </For>
              </div>
            </Show>
          </div>
        </DialogBody>

        <DialogFooter>
          <div class="flex w-full items-center justify-end gap-2">
            <Button size="small" variant="ghost" onClick={() => dialog.close()}>
              {language.t("common.cancel")}
            </Button>
            <Button
              type="submit"
              size="small"
              variant="contrast"
              disabled={creating() || selectedIDs().length === 0}
              aria-busy={creating()}
            >
              {language.t("bots.groupCreate.submit")}
            </Button>
          </div>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
