import { BotAvatar, type BotAvatarMood, type BotAvatarShape } from "@opencode/ui/bot-avatar"
import { Icon } from "@opencode/ui/icon"
import { Menu } from "@opencode/ui/menu"
import type { SessionInfo } from "@opencode/client/promise"
import { createMemo, For, Show } from "solid-js"
import { cachedBots, resolveBotInfo } from "@/bots/store"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { useOpenSessionRoute } from "@/session/session-identity-header"

export function BotThreadTabs(props: { readonly sessionID: string; readonly session?: SessionInfo }) {
  const server = useServer()
  const language = useLanguage()
  const openRoute = useOpenSessionRoute()

  const isBotThread = createMemo(() => props.session?.metadata?.threadKind === "bot-chat")
  const rootSessionID = createMemo(() => {
    const info = props.session ?? server.ctx.data.session.get(props.sessionID)
    if (info?.metadata?.threadKind === "bot-chat" && info.parentID) return info.parentID
    return props.sessionID
  })

  const botThreads = createMemo(() => {
    const rootID = rootSessionID()
    return server.ctx.data.session
      .list()
      .filter((item) => item.parentID === rootID && !item.time.archived && item.metadata?.threadKind === "bot-chat")
      .toSorted((a, b) => a.time.created - b.time.created)
  })

  const roster = createMemo(() => cachedBots())

  const openBotThread = async (botID: string) => {
    const rootID = rootSessionID()
    const created = await server.ctx.sdk.api.experimental.bot
      .thread({ parentSessionID: rootID, botID, createIfMissing: true })
      .catch(() => undefined)
    if (!created) return
    openRoute(props.sessionID, created.id)
  }

  return (
    <Show when={botThreads().length > 0 || isBotThread()}>
      <div class="mt-1 flex flex-wrap items-center gap-1.5 px-1">
        <button
          type="button"
          class="inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-11-medium transition-colors"
          classList={{
            "bg-v2-background-bg-accent text-v2-text-text-contrast": props.sessionID === rootSessionID(),
            "bg-v2-background-bg-layer-01 text-v2-text-text-muted hover:text-v2-text-text-strong":
              props.sessionID !== rootSessionID(),
          }}
          onClick={() => openRoute(props.sessionID, rootSessionID())}
        >
          <Icon name="chat-bubble" size="small" />
          <span>{language.t("bots.thread.main")}</span>
        </button>

        <For each={botThreads()}>
          {(thread) => {
            const active = () => thread.id === props.sessionID
            const bot = createMemo(() => {
              const metaBot = typeof thread.metadata?.botID === "string" ? thread.metadata.botID : thread.agent
              return resolveBotInfo(metaBot)
            })
            return (
              <button
                type="button"
                class="inline-flex h-6 items-center gap-1.5 rounded-full px-2 py-0.5 text-11-medium transition-colors"
                classList={{
                  "bg-v2-background-bg-accent text-v2-text-text-contrast": active(),
                  "bg-v2-background-bg-layer-01 text-v2-text-text-base hover:text-v2-text-text-strong": !active(),
                }}
                onClick={() => openRoute(props.sessionID, thread.id)}
              >
                <Show when={bot()}>
                  {(b) => (
                    <BotAvatar
                      name={b().name}
                      shape={b().avatar as BotAvatarShape | undefined}
                      mood={b().mood as BotAvatarMood | undefined}
                      color={b().color}
                      chief={b().chiefOfStaff}
                      size={18}
                    />
                  )}
                </Show>
                <span>{bot() ? `@${bot()!.handle}` : thread.title || thread.agent}</span>
              </button>
            )
          }}
        </For>

        <Show when={roster().length > 0}>
          <Menu appearance="standard" placement="bottom-start" gutter={6}>
            <Menu.Trigger
              as="button"
              type="button"
              class="inline-flex h-6 items-center gap-1 rounded-full bg-v2-background-bg-layer-01 px-2 text-11-regular text-v2-text-text-muted hover:text-v2-text-text-strong"
            >
              <Icon name="plus" size="small" />
              <span>{language.t("bots.thread.open")}</span>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content class="min-w-[190px]">
                <For each={roster()}>
                  {(bot) => (
                    <Menu.Item onSelect={() => void openBotThread(bot.id)}>
                      <span class="inline-flex items-center gap-2">
                        <BotAvatar
                          name={bot.name}
                          shape={bot.avatar as BotAvatarShape | undefined}
                          mood={bot.mood as BotAvatarMood | undefined}
                          color={bot.color}
                          chief={bot.chiefOfStaff}
                          size={22}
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
      </div>
    </Show>
  )
}
