import type { BotInfo } from "@opencode/client/promise"
import { BotAvatar, type BotAvatarMood, type BotAvatarShape } from "@opencode/ui/bot-avatar"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { ResizeHandle } from "@opencode/ui/resize-handle"
import { Tooltip } from "@opencode/ui/tooltip"
import { Schema } from "effect"
import { createEffect, createMemo, createSignal, For, onCleanup, Show, useContext } from "solid-js"
import { cachedBots, ensureBotStoreSubscribed, readSessionGroupState, resolveLiveBotStates, setCachedBots } from "@/bots/store"
import { DialogCreateBotGroup } from "@/bots/create-group-dialog"
import { sendBotSessionVoiceTurn, startBotVoiceCall } from "@/bots/voice-player"
import { layoutEditMode, panelLayout, startPointerDrag, updatePanelLayout } from "@/shell/panel-layout-editor"
import { useNavigate } from "@solidjs/router"
import { useServer } from "@/runtime/server/current"
import { sessionHref } from "@/shell/routes/session"
import type { ComposerModel } from "@/composer/model"
import { LocalContext } from "@/providers/models/selection"
import { useLanguage } from "@/runtime/i18n/language"
import { Persistence } from "@/runtime/persistence/schema"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { formatServerError } from "@/runtime/server/errors"
import { DialogBotEditor } from "@/settings/bots-view"
import { useSettingsSurface } from "@/settings/surface"
import { showToast } from "@/shell/notifications/toast"
import { useWorkspaceLocation } from "@/workspaces/location"

const MainBotsPanelSchema = Persistence.struct({
  collapsed: Schema.Boolean,
})

function toggleMentionText(composer: ComposerModel | undefined, token: string) {
  if (!composer) return
  composer.actions.addText(`${token} `)
  composer.restoreFocus()
}

export function MainScreenBotsPanel(props: {
  readonly composer?: ComposerModel
  readonly framed?: boolean
  readonly sessionID?: string
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSDK = useServerSDK()
  const data = useData()
  const server = useServer()
  const navigate = useNavigate()
  const surface = useSettingsSurface()
  const local = useContext(LocalContext)
  const location = useWorkspaceLocation()

  const [panelState, setPanelState] = persisted(
    Persist.global("main-bots-panel"),
    MainBotsPanelSchema,
    { collapsed: false },
  )

  const [bots, setBots] = createSignal<readonly BotInfo[]>(cachedBots())
  const [loading, setLoading] = createSignal(cachedBots().length === 0)
  const [installingTeam, setInstallingTeam] = createSignal(false)
  const [clock, setClock] = createSignal(Date.now())

  const collapsed = () => panelState.collapsed

  const syncAgents = async () => {
    const dir = location().directory || data.location.default()?.directory
    await data.location.agent.sync(dir ? { directory: dir } : undefined).catch(() => undefined)
  }

  const refresh = async () => {
    const list = await serverSDK.api.experimental.bot.list().catch(() => undefined)

    if (list) {
      setBots(list)
      setCachedBots(list)
    }

    setLoading(false)
  }

  createEffect(() => {
    ensureBotStoreSubscribed(serverSDK)
    void refresh()

    const stopBot = serverSDK.event.on("bot.updated", () => {
      void refresh()
      void syncAgents()
    })

    onCleanup(stopBot)
  })

  const currentAgentName = () => local?.agent.current()?.name

  const liveBotStates = createMemo(() =>
    resolveLiveBotStates({
      bots: bots(),
      sessionID: props.sessionID,
      sessions: data.session.list(),
      getStatus: (id) => data.session.status(id),
      getMessages: (id) => data.session.message.list(id),
      activeAgentID: currentAgentName(),
      now: clock(),
    }),
  )

  createEffect(() => {
    const expiry = liveBotStates().nextExpiryMs

    if (expiry === undefined) return
    const timer = setTimeout(() => setClock(Date.now()), Math.max(80, expiry + 40))
    onCleanup(() => clearTimeout(timer))
  })

  const activeDirectBot = createMemo(() => {
    const current = currentAgentName()

    if (!current) return undefined

    return bots().find((bot) => bot.id === current || bot.name === current)
  })

  const isDirectActive = (bot: BotInfo) => {
    const current = currentAgentName()

    return current === bot.id || current === bot.name
  }

  const toggleDirectChat = async (bot: BotInfo) => {
    if (!local) return

    if (isDirectActive(bot)) {
      local.agent.set("build")
      props.composer?.restoreFocus()

      return
    }

    await syncAgents()
    local.agent.set(bot.id)
    props.composer?.restoreFocus()
  }

  const clearDirectChat = () => {
    if (!local) return
    local.agent.set("build")
    props.composer?.restoreFocus()
  }

  const openEditor = (bot?: BotInfo) => {
    void dialog.show(() => (
      <DialogBotEditor
        bot={bot}
        onSaved={() => {
          void refresh()
          void syncAgents()
        }}
      />
    ))
  }

  const handleInstallTeam = async () => {
    setInstallingTeam(true)

    const installed = await serverSDK.api.experimental.bot.installTeam().catch((error: unknown) => {
      showToast({
        variant: "error",
        icon: "circle-exclamation",
        title: language.t("common.error"),
        description: formatServerError(error, language.t),
      })

      return undefined
    })

    if (installed) {
      await refresh()
      await syncAgents()
      showToast({
        variant: "success",
        title: language.t("settings.bots.toast.teamInstalled"),
      })
    }

    setInstallingTeam(false)
  }

  const layout = () => panelLayout()
  const isFloating = () => layout().botsSide === "floating"
  const activeWidth = () => (collapsed() ? 64 : layout().botsWidth)

  return (
    <aside
      data-component="main-bots-panel"
      data-collapsed={collapsed() ? "true" : undefined}
      data-layout-editable=""
      aria-label={language.t("mainBotsPanel.title")}
      class="relative hidden md:flex shrink-0 flex-col bg-v2-background-bg-layer-01/95 transition-[border-color,box-shadow] duration-200 ease-out"
      classList={{
        "rounded-[10px] border border-v2-border-border-muted/80 shadow-[var(--v2-elevation-raised)] overflow-hidden":
          Boolean(props.framed) || isFloating(),
        "border-r border-v2-border-border-muted/80": !props.framed && !isFloating() && layout().botsSide === "left",
        "border-l border-v2-border-border-muted/80": !props.framed && !isFloating() && layout().botsSide === "right",
        "fixed z-[65] shadow-2xl": isFloating(),
      }}
      style={
        isFloating()
          ? {
              left: `${layout().botsX}px`,
              top: `${layout().botsY}px`,
              width: `${activeWidth()}px`,
              height: `${layout().botsHeight}px`,
            }
          : {
              width: `${activeWidth()}px`,
            }
      }
    >
      <Show when={!collapsed()}>
        <ResizeHandle
          direction="horizontal"
          edge={layout().botsSide === "right" ? "start" : "end"}
          class={isFloating() ? "!translate-x-0" : undefined}
          size={layout().botsWidth}
          min={180}
          max={480}
          onResize={(width) => updatePanelLayout({ botsWidth: width })}
        />
        <Show when={isFloating()}>
          <ResizeHandle
            direction="vertical"
            edge="end"
            class="!translate-y-0"
            size={layout().botsHeight}
            min={260}
            max={960}
            onResize={(height) => updatePanelLayout({ botsHeight: height })}
          />
        </Show>
      </Show>
      <Show
        when={!collapsed()}
        fallback={
          <div class="flex h-full min-h-0 flex-col items-center justify-between py-2.5">
            <div class="flex w-full flex-col items-center gap-2">
              <Tooltip placement="right" value={language.t("mainBotsPanel.expand")}>
                <IconButton
                  variant="ghost-muted"
                  size="small"
                  icon={<Icon name="chevron-right" size="small" />}
                  aria-label={language.t("mainBotsPanel.expand")}
                  onClick={() => setPanelState("collapsed", false)}
                />
              </Tooltip>
              <div class="h-px w-7 bg-v2-border-border-muted/70" />
            </div>

            <div class="flex min-h-0 flex-1 flex-col items-center gap-2.5 overflow-y-auto py-2">
              <For each={bots()}>
                {(bot) => (
                  <Tooltip placement="right" value={`${bot.name} (@${bot.handle})`}>
                    <button
                      type="button"
                      data-action="main-bot-rail-item"
                      onClick={() => toggleMentionText(props.composer, `@${bot.handle}`)}
                      class="flex size-12 items-center justify-center rounded-xl border transition-colors"
                      classList={{
                        "border-v2-border-border-focus bg-v2-background-bg-layer-02": isDirectActive(bot),
                        "border-transparent hover:bg-v2-background-bg-layer-02/80": !isDirectActive(bot),
                      }}
                    >
                      <BotAvatar
                        name={bot.name}
                        shape={bot.avatar as BotAvatarShape | undefined}
                        mood={bot.mood as BotAvatarMood | undefined}
                        color={bot.color}
                        chief={bot.chiefOfStaff}
                        state={liveBotStates().states[bot.id] ?? "idle"}
                        interactive
                        size={38}
                      />
                    </button>
                  </Tooltip>
                )}
              </For>
            </div>

            <div class="flex w-full flex-col items-center gap-2 border-t border-v2-border-border-muted/70 pt-2">
              <Tooltip placement="right" value={language.t("settings.bots.action.create")}>
                <IconButton
                  variant="ghost-muted"
                  size="small"
                  icon={<Icon name="plus" size="small" />}
                  aria-label={language.t("settings.bots.action.create")}
                  onClick={() => openEditor(undefined)}
                />
              </Tooltip>
              <Tooltip placement="right" value={language.t("mainBotsPanel.studio")}>
                <IconButton
                  variant="ghost-muted"
                  size="small"
                  icon={<Icon name="sliders" size="small" />}
                  aria-label={language.t("mainBotsPanel.studio")}
                  onClick={() => surface.open("bots")}
                />
              </Tooltip>
            </div>
          </div>
        }
      >
        <div
          class="flex items-center justify-between gap-2 border-b border-v2-border-border-muted/70 px-3 py-2.5"
          classList={{ "cursor-grab active:cursor-grabbing": isFloating() || layoutEditMode() }}
          onPointerDown={(event) => {
            if (!isFloating() && !layoutEditMode()) return
            const startX = layout().botsX
            const startY = layout().botsY

            if (!isFloating()) updatePanelLayout({ botsSide: "floating" })
            startPointerDrag(event, (dx, dy) => {
              const maxX = typeof window === "undefined" ? 1200 : Math.max(200, window.innerWidth - activeWidth() - 12)
              const maxY = typeof window === "undefined" ? 800 : Math.max(120, window.innerHeight - 160)
              updatePanelLayout({
                botsX: Math.max(8, Math.min(maxX, startX + dx)),
                botsY: Math.max(44, Math.min(maxY, startY + dy)),
              })
            })
          }}
        >
          <div class="flex min-w-0 items-center gap-2">
            <Icon name="brain" size="small" class="shrink-0 text-v2-icon-icon-muted" />
            <span class="truncate text-13-medium text-v2-text-text-strong">{language.t("mainBotsPanel.title")}</span>
            <Show when={bots().length > 0}>
              <span class="rounded-full bg-v2-background-bg-layer-02 px-1.5 py-0.5 text-11-regular text-v2-text-text-muted">
                {bots().length}
              </span>
            </Show>
          </div>
          <div class="flex items-center gap-0.5">
            <Tooltip placement="right" value={language.t("mainBotsPanel.collapse")}>
              <IconButton
                variant="ghost-muted"
                size="small"
                icon={<Icon name={layout().botsSide === "right" ? "chevron-right" : "chevron-left"} size="small" />}
                aria-label={language.t("mainBotsPanel.collapse")}
                onClick={(event) => {
                  event.stopPropagation()
                  setPanelState("collapsed", true)
                }}
              />
            </Tooltip>
          </div>
        </div>

        <Show when={activeDirectBot()}>
          {(active) => (
            <div class="flex items-center justify-between gap-2 border-b border-v2-border-border-muted/70 bg-v2-background-bg-layer-02/70 px-3 py-1.5">
              <span class="truncate text-11-medium text-v2-text-text-base">
                {language.t("mainBotsPanel.activeBanner", { name: active().name })}
              </span>
              <button
                type="button"
                class="shrink-0 text-11-regular text-v2-text-text-muted hover:text-v2-text-text-strong"
                onClick={clearDirectChat}
              >
                {language.t("mainBotsPanel.clearActive")}
              </button>
            </div>
          )}
        </Show>

        <div class="flex-1 min-h-0 overflow-y-auto px-2 py-2">
          <Show
            when={!loading() && bots().length > 0}
            fallback={
              <Show
                when={!loading()}
                fallback={
                  <div class="flex flex-col gap-2 p-2">
                    <div class="h-11 rounded-lg bg-v2-background-bg-layer-02/60" />
                    <div class="h-11 rounded-lg bg-v2-background-bg-layer-02/50" />
                    <div class="h-11 rounded-lg bg-v2-background-bg-layer-02/40" />
                  </div>
                }
              >
                <div class="flex flex-col gap-2 rounded-lg border border-dashed border-v2-border-border-muted bg-v2-background-bg-base/45 p-3 text-center">
                  <p class="text-12-medium text-v2-text-text-base">{language.t("mainBotsPanel.emptyTitle")}</p>
                  <p class="text-11-regular text-v2-text-text-muted">{language.t("mainBotsPanel.emptyHint")}</p>
                  <div class="mt-1 flex flex-col gap-1.5">
                    <Button
                      size="small"
                      variant="contrast"
                      icon="brain"
                      disabled={installingTeam()}
                      onClick={() => void handleInstallTeam()}
                    >
                      {language.t("settings.bots.action.installTeam")}
                    </Button>
                    <Button size="small" variant="neutral" icon="plus" onClick={() => openEditor(undefined)}>
                      {language.t("settings.bots.action.create")}
                    </Button>
                  </div>
                </div>
              </Show>
            }
          >
            <div class="flex flex-col gap-1">
              <For each={bots()}>
                {(bot) => {
                  const active = () => isDirectActive(bot)

                  return (
                    <div
                      data-slot="main-bot-row"
                      class="group flex items-center gap-1.5 rounded-lg border px-2 py-1.5 transition-colors"
                      classList={{
                        "border-v2-border-border-focus bg-v2-background-bg-layer-02/90": active(),
                        "border-transparent hover:border-v2-border-border-muted hover:bg-v2-background-bg-layer-02/60":
                          !active(),
                      }}
                    >
                      <Tooltip placement="right" value={language.t("mainBotsPanel.mentionHint", { handle: bot.handle })}>
                        <button
                          type="button"
                          data-action="main-bot-mention"
                          class="flex min-w-0 flex-1 items-center gap-2 text-left"
                          onClick={() => toggleMentionText(props.composer, `@${bot.handle}`)}
                        >
                          <BotAvatar
                            name={bot.name}
                            shape={bot.avatar as BotAvatarShape | undefined}
                            mood={bot.mood as BotAvatarMood | undefined}
                            color={bot.color}
                            chief={bot.chiefOfStaff}
                            state={liveBotStates().states[bot.id] ?? "idle"}
                            interactive
                            size={42}
                          />
                          <span class="flex min-w-0 flex-1 flex-col">
                            <span class="flex items-center gap-1 truncate text-12-medium text-v2-text-text-strong">
                              <span class="truncate">{bot.name}</span>
                              <Show when={bot.chiefOfStaff}>
                                <span
                                  class="inline-block size-1.5 shrink-0 rounded-full"
                                  style={{ background: bot.color }}
                                />
                              </Show>
                            </span>
                            <span class="truncate text-11-regular text-v2-text-text-muted">
                              @{bot.handle}
                              {bot.role ? ` · ${bot.role}` : ""}
                            </span>
                          </span>
                        </button>
                      </Tooltip>
                      <div class="flex shrink-0 items-center gap-0.5">
                        <Show when={props.sessionID}>
                          {(sid) => (
                            <>
                              <Tooltip placement="top" value={language.t("bots.call.button")}>
                                <IconButton
                                  variant="ghost-muted"
                                  size="small"
                                  icon={<Icon name="microphone" size="small" />}
                                  aria-label={language.t("bots.call.button")}
                                  class="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    const current = data.session.get(sid())

                                    const rootID =
                                      current?.metadata?.threadKind === "bot-chat" && current.parentID
                                        ? current.parentID
                                        : sid()

                                    const groupIDs = readSessionGroupState(current).members

                                    const groupBots = groupIDs
                                      .map((id) => bots().find((item) => item.id === id || item.handle === id))
                                      .filter((item): item is BotInfo => item !== undefined)

                                    const useGroup = groupBots.some((item) => item.id === bot.id)

                                    if (useGroup) {
                                      startBotVoiceCall({
                                        bot,
                                        groupBots,
                                        sessionID: sid(),
                                        agentName: bot.name,
                                        sdk: serverSDK,
                                        onSendPrompt: (text, target, turnOpts) =>
                                          sendBotSessionVoiceTurn({
                                            sdk: serverSDK,
                                            data,
                                            sessionID: sid(),
                                            transcript: text,
                                            bot,
                                            directTarget: target,
                                            groupBots: turnOpts?.groupBots,
                                            onReply: turnOpts?.onReply,
                                            onError: turnOpts?.onError,
                                          }),
                                      })

                                      return
                                    }

                                    void serverSDK.api.experimental.bot
                                      .thread({ parentSessionID: rootID, botID: bot.id, createIfMissing: true })
                                      .then((created) => {
                                        navigate(sessionHref(server.key, created.id))
                                        startBotVoiceCall({
                                          bot,
                                          groupBots: [bot],
                                          sessionID: created.id,
                                          agentName: bot.name,
                                          sdk: serverSDK,
                                          onSendPrompt: (text, target, turnOpts) =>
                                            sendBotSessionVoiceTurn({
                                              sdk: serverSDK,
                                              data,
                                              sessionID: created.id,
                                              transcript: text,
                                              bot: target ?? bot,
                                              directTarget: target,
                                              groupBots: turnOpts?.groupBots,
                                              onReply: turnOpts?.onReply,
                                              onError: turnOpts?.onError,
                                            }),
                                        })
                                      })
                                      .catch(() => undefined)
                                  }}
                                />
                              </Tooltip>
                              <Tooltip placement="top" value={language.t("bots.thread.openDirect")}>
                                <IconButton
                                  variant="ghost-muted"
                                  size="small"
                                  icon={<Icon name="chat-bubble" size="small" />}
                                  aria-label={language.t("bots.thread.openDirect")}
                                  class="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                                  onClick={(event) => {
                                    event.stopPropagation()

                                    const rootID = (() => {
                                      const cur = data.session.get(sid())

                                      if (cur?.metadata?.threadKind === "bot-chat" && cur.parentID) return cur.parentID

                                      return sid()
                                    })()

                                    void serverSDK.api.experimental.bot
                                      .thread({ parentSessionID: rootID, botID: bot.id, createIfMissing: true })
                                      .then((created) => {
                                        navigate(sessionHref(server.key, created.id))
                                      })
                                      .catch(() => undefined)
                                  }}
                                />
                              </Tooltip>
                            </>
                          )}
                        </Show>
                        <Tooltip placement="top" value={language.t("settings.bots.action.edit")}>
                          <IconButton
                            variant="ghost-muted"
                            size="small"
                            icon={<Icon name="pencil-line" size="small" />}
                            aria-label={language.t("settings.bots.action.edit")}
                            class="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                            onClick={(event) => {
                              event.stopPropagation()
                              openEditor(bot)
                            }}
                          />
                        </Tooltip>
                        <Show when={bot.mode !== "subagent"}>
                          <Tooltip
                            placement="top"
                            value={
                              active()
                                ? language.t("mainBotsPanel.chatDirectActive")
                                : language.t("mainBotsPanel.chatDirect", { name: bot.name })
                            }
                          >
                            <button
                              type="button"
                              data-action="main-bot-direct"
                              aria-pressed={active()}
                              onClick={() => void toggleDirectChat(bot)}
                              class="shrink-0 rounded-md px-1.5 py-0.5 text-11-regular transition-colors"
                              classList={{
                                "bg-v2-background-bg-accent text-v2-text-text-contrast": active(),
                                "text-v2-text-text-muted opacity-0 group-hover:opacity-100 hover:bg-v2-background-bg-layer-03 hover:text-v2-text-text-strong focus-visible:opacity-100":
                                  !active(),
                              }}
                            >
                              {active() ? <Icon name="check" size="small" /> : language.t("mainBotsPanel.directLabel")}
                            </button>
                          </Tooltip>
                        </Show>
                      </div>
                    </div>
                  )
                }}
              </For>
            </div>
          </Show>
        </div>

        <div class="flex flex-col gap-1.5 border-t border-v2-border-border-muted/70 px-2.5 py-2">
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            <div class="flex min-w-0 items-center gap-1">
              <Button
                size="small"
                variant="neutral"
                icon="plus"
                class="shrink-0 whitespace-nowrap"
                onClick={() => openEditor(undefined)}
              >
                {language.t("settings.bots.action.create")}
              </Button>
              <Button
                size="small"
                variant="ghost-muted"
                icon="chat-bubble"
                class="shrink-0 whitespace-nowrap"
                onClick={() => {
                  const dir = location().directory || data.location.default()?.directory
                  void dialog.show(() => (
                    <DialogCreateBotGroup
                      directory={dir}
                      sdk={serverSDK}
                      onCreated={(sid) => navigate(sessionHref(server.key, sid))}
                    />
                  ))
                }}
              >
                {language.t("bots.groupCreate.short")}
              </Button>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <Button
                size="small"
                variant="ghost-muted"
                class="shrink-0 whitespace-nowrap"
                onClick={() => toggleMentionText(props.composer, "/setup")}
              >
                /setup
              </Button>
              <Tooltip placement="top" value={language.t("mainBotsPanel.studio")}>
                <IconButton
                  size="small"
                  variant="ghost-muted"
                  icon={<Icon name="sliders" size="small" />}
                  aria-label={language.t("mainBotsPanel.studio")}
                  onClick={() => surface.open("bots")}
                />
              </Tooltip>
            </div>
          </div>
        </div>
      </Show>
    </aside>
  )
}
