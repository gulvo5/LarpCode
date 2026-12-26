import type { BotInfo, SessionInfo } from "@opencode/client/promise"
import { BotAvatar } from "@opencode/ui/bot-avatar"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Menu } from "@opencode/ui/menu"
import { Tooltip } from "@opencode/ui/tooltip"
import { createMemo, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerSDK } from "@/runtime/server/client"
import { cachedBots, readSessionGroupState, resolveBotInfo } from "./store"

export function SessionBotGroupBar(props: {
  readonly session: SessionInfo | undefined
  readonly sdk: ServerSDK
  readonly activeAgentID?: string
  readonly onTagBot: (handle: string) => void
  readonly onStartCall: (bot: BotInfo | undefined, groupBots: readonly BotInfo[]) => void
}) {
  const language = useLanguage()

  const groupState = createMemo(() => readSessionGroupState(props.session))
  const pausedSet = createMemo(() => new Set(groupState().paused.map((item) => item.toLowerCase())))
  const roster = createMemo(() => cachedBots())

  const groupMembers = createMemo(() => {
    const memberIDs = groupState().members
    if (memberIDs.length === 0) return []
    return memberIDs.map((id) => resolveBotInfo(id)).filter((item): item is BotInfo => item !== undefined)
  })

  const availableToAdd = createMemo(() => {
    const active = new Set(groupState().members.map((item) => item.toLowerCase()))
    return roster().filter((bot) => !active.has(bot.id.toLowerCase()) && !active.has(bot.handle.toLowerCase()))
  })

  const isPaused = (bot: BotInfo) =>
    pausedSet().has(bot.id.toLowerCase()) || pausedSet().has(bot.handle.toLowerCase())

  const togglePause = (bot: BotInfo) => {
    const session = props.session
    if (!session) return
    const currentlyPaused = isPaused(bot)
    void props.sdk.api.experimental.bot.groupSet({
      sessionID: session.id,
      ...(currentlyPaused ? { resumeBot: bot.id } : { pauseBot: bot.id }),
    })
  }

  const addMember = (bot: BotInfo) => {
    const session = props.session
    if (!session) return
    void props.sdk.api.experimental.bot.groupSet({
      sessionID: session.id,
      addMember: bot.id,
    })
  }

  const removeMember = (bot: BotInfo) => {
    const session = props.session
    if (!session) return
    void props.sdk.api.experimental.bot.groupSet({
      sessionID: session.id,
      removeMember: bot.id,
    })
  }

  const cycleMode = () => {
    const session = props.session
    if (!session) return
    const modes = ["mentions", "round-robin", "chief"] as const
    const current = groupState().mode ?? "mentions"
    const next = modes[(modes.indexOf(current) + 1) % modes.length] ?? "mentions"
    void props.sdk.api.experimental.bot.groupSet({
      sessionID: session.id,
      mode: next,
    })
  }

  const activeBot = createMemo(() => resolveBotInfo(props.activeAgentID))

  return (
    <Show when={groupMembers().length > 0 || activeBot()}>
      <div class="mb-1 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-v2-background-bg-layer-01/50 px-2 py-1">
        <div class="flex min-w-0 flex-wrap items-center gap-1.5">
          <Show
            when={groupMembers().length > 0}
            fallback={
              <Show when={activeBot()}>
                {(bot) => (
                  <button
                    type="button"
                    class="inline-flex items-center gap-1.5 rounded-full bg-v2-background-bg-layer-02 px-2.5 py-0.5 text-11-medium text-v2-text-text-strong transition-colors hover:bg-v2-background-bg-layer-03"
                    onClick={() => props.onTagBot(bot().handle)}
                  >
                    <BotAvatar
                      name={bot().name}
                      shape={bot().avatar}
                      mood={bot().mood}
                      color={bot().color}
                      chief={bot().chiefOfStaff}
                      size={28}
                    />
                    <span>{bot().name}</span>
                    <span class="text-v2-text-text-muted">@{bot().handle}</span>
                  </button>
                )}
              </Show>
            }
          >
            <Show when={props.session}>
              <Tooltip value={language.t("bots.groupCreate.mode")}>
                <button
                  type="button"
                  class="inline-flex h-6 items-center gap-1 rounded-full bg-v2-background-bg-layer-02 px-2 text-11-medium text-v2-text-text-base hover:text-v2-text-text-strong"
                  onClick={cycleMode}
                >
                  {language.t(`bots.groupCreate.mode.${groupState().mode ?? "mentions"}`)}
                </button>
              </Tooltip>
            </Show>
            <For each={groupMembers()}>
              {(bot) => {
                const paused = () => isPaused(bot)
                return (
                  <div
                    class="inline-flex items-center gap-1 rounded-full bg-v2-background-bg-base/75 py-0.5 pe-1 ps-1.5"
                    classList={{ "opacity-55": paused() }}
                  >
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 text-11-medium text-v2-text-text-strong hover:underline"
                      onClick={() => props.onTagBot(bot.handle)}
                    >
                      <BotAvatar
                        name={bot.name}
                        shape={bot.avatar}
                        mood={bot.mood}
                        color={bot.color}
                        chief={bot.chiefOfStaff}
                        state={paused() ? "waiting" : "idle"}
                        size={28}
                      />
                      <span>@{bot.handle}</span>
                    </button>
                    <Tooltip value={paused() ? language.t("bots.group.resume") : language.t("bots.group.pause")}>
                      <button
                        type="button"
                        class="inline-flex h-4 w-4 items-center justify-center rounded-full text-v2-text-text-muted hover:bg-v2-background-bg-layer-02 hover:text-v2-text-text-strong"
                        onClick={() => togglePause(bot)}
                        aria-label={paused() ? language.t("bots.group.resume") : language.t("bots.group.pause")}
                      >
                        <Icon name={paused() ? "refresh" : "stop"} size="small" />
                      </button>
                    </Tooltip>
                    <Tooltip value={language.t("bots.group.remove")}>
                      <button
                        type="button"
                        class="inline-flex h-4 w-4 items-center justify-center rounded-full text-v2-text-text-muted hover:bg-v2-background-bg-layer-02 hover:text-v2-text-text-strong"
                        onClick={() => removeMember(bot)}
                        aria-label={language.t("bots.group.remove")}
                      >
                        <Icon name="close" size="small" />
                      </button>
                    </Tooltip>
                  </div>
                )
              }}
            </For>
          </Show>

          <Show when={availableToAdd().length > 0 && props.session}>
            <Menu appearance="standard" placement="top-start" gutter={6}>
              <Menu.Trigger
                as={Button}
                size="small"
                variant="ghost-muted"
                icon="plus"
                class="!h-6 !px-1.5 text-11-regular"
              >
                {language.t("bots.group.add")}
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Content class="min-w-[200px]">
                  <For each={availableToAdd()}>
                    {(bot) => (
                      <Menu.Item onSelect={() => addMember(bot)}>
                        <span class="inline-flex items-center gap-2">
                          <BotAvatar
                            name={bot.name}
                            shape={bot.avatar}
                            mood={bot.mood}
                            color={bot.color}
                            chief={bot.chiefOfStaff}
                            size={24}
                          />
                          <span class="text-12-medium">{bot.name}</span>
                          <span class="text-11-regular text-v2-text-text-muted">@{bot.handle}</span>
                        </span>
                      </Menu.Item>
                    )}
                  </For>
                </Menu.Content>
              </Menu.Portal>
            </Menu>
          </Show>

          <Show when={groupMembers().length > 1}>
            <Button
              size="small"
              variant="ghost-muted"
              class="!h-6 !px-2 text-11-regular"
              onClick={() => props.onTagBot("everyone")}
            >
              @everyone
            </Button>
          </Show>
        </div>

        <Button
          size="small"
          variant="neutral"
          icon="microphone"
          class="!h-6 !px-2 text-11-medium"
          onClick={() => props.onStartCall(activeBot(), groupMembers())}
        >
          {language.t("bots.call.button")}
        </Button>
      </div>
    </Show>
  )
}
