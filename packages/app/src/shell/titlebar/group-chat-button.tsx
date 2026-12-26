import type { SessionInfo } from "@opencode/client/promise"
import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { Menu } from "@opencode/ui/menu"
import { Tooltip } from "@opencode/ui/tooltip"
import { useNavigate } from "@solidjs/router"
import { createMemo, createSignal, Show } from "solid-js"
import { DialogCreateBotGroup } from "@/bots/create-group-dialog"
import { ensureBotStoreSubscribed } from "@/bots/store"
import { DialogCollabRoom } from "@/collab/dialog"
import { collabRoomFor } from "@/collab/store"
import { useLanguage } from "@/runtime/i18n/language"
import { formatServerError } from "@/runtime/server/errors"
import { ServerConnection } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { showToast } from "@/shell/notifications/toast"
import { sessionHref } from "@/shell/routes/session"
import { useLayout } from "@/shell/state/layout"
import type { Tab } from "@/shell/tabs/tabs"
import "./group-chat-button.css"

/** Visible titlebar trigger placed next to the profile chip for creating collaborative or bot group chats. */
export function TitlebarGroupChatButton(props: {
  readonly variant: "horizontal" | "vertical"
  readonly currentTab?: Tab
  readonly session?: SessionInfo
}) {
  const layout = useLayout()
  const global = useGlobal()
  const dialog = useDialog()
  const language = useLanguage()
  const navigate = useNavigate()
  const [busy, setBusy] = createSignal(false)

  const activeSessionID = createMemo(() => {
    const route = layout.route()
    return route.type === "session" ? route.sessionId : undefined
  })

  const activeRoom = createMemo(() => {
    const room = collabRoomFor(activeSessionID())
    return room?.active ? room : undefined
  })

  const participantCount = createMemo(() => activeRoom()?.participants.length ?? 0)

  const resolveTarget = () => {
    const route = layout.route()
    if (route.type === "session") {
      const ctx = global.serverCtx(route.server)
      if (!ctx) return undefined
      return {
        serverKey: route.server,
        ctx,
        sessionID: route.sessionId,
        directory: props.session?.location.directory,
      }
    }

    if (route.type === "draft" && props.currentTab?.type === "draft") {
      const ctx = global.serverCtx(props.currentTab.server)
      if (!ctx) return undefined
      return {
        serverKey: props.currentTab.server,
        ctx,
        sessionID: undefined,
        directory: props.currentTab.directory,
      }
    }

    const selection = layout.home.selection()
    const conn =
      global.servers.list().find((item) => ServerConnection.key(item) === selection.server) ?? global.servers.list()[0]
    if (!conn) return undefined
    const serverKey = ServerConnection.key(conn)
    const ctx = global.serverCtx(serverKey)
    if (!ctx) return undefined
    const directory =
      selection.directory ??
      ctx.projects.last()?.worktree ??
      ctx.projects.list()[0]?.worktree ??
      ctx.data.location.default()?.directory
    return {
      serverKey,
      ctx,
      sessionID: undefined,
      directory,
    }
  }

  const openCollabGroup = async () => {
    const target = resolveTarget()
    if (!target) {
      showToast({
        variant: "error",
        icon: "circle-exclamation",
        title: language.t("common.error"),
        description: language.t("groupChat.noServer"),
      })
      return
    }
    if (target.sessionID) {
      const sid = target.sessionID
      void dialog.show(() => <DialogCollabRoom sessionID={sid} sdk={target.ctx.sdk} data={target.ctx.data} />)
      return
    }
    if (busy()) return
    setBusy(true)
    const created = await target.ctx.sdk.api.session
      .create({
        ...(target.directory ? { location: { directory: target.directory } } : {}),
        title: language.t("collab.dialog.title"),
      })
      .catch((error) => {
        showToast({
          variant: "error",
          icon: "circle-exclamation",
          title: language.t("common.error"),
          description: formatServerError(error, language.t),
        })
        return undefined
      })
    setBusy(false)
    if (!created) return
    navigate(sessionHref(target.serverKey, created.id))
    void dialog.show(() => <DialogCollabRoom sessionID={created.id} sdk={target.ctx.sdk} data={target.ctx.data} />)
  }

  const openJoinByCode = () => {
    const target = resolveTarget()
    if (!target) {
      showToast({
        variant: "error",
        icon: "circle-exclamation",
        title: language.t("common.error"),
        description: language.t("groupChat.noServer"),
      })
      return
    }
    void dialog.show(() => (
      <DialogCollabRoom sessionID={target.sessionID} initialMode="join" sdk={target.ctx.sdk} data={target.ctx.data} />
    ))
  }

  const openBotsGroup = () => {
    const target = resolveTarget()
    if (!target) {
      showToast({
        variant: "error",
        icon: "circle-exclamation",
        title: language.t("common.error"),
        description: language.t("groupChat.noServer"),
      })
      return
    }
    ensureBotStoreSubscribed(target.ctx.sdk)
    void dialog.show(() => (
      <DialogCreateBotGroup
        directory={target.directory}
        sdk={target.ctx.sdk}
        onCreated={(sid) => navigate(sessionHref(target.serverKey, sid))}
      />
    ))
  }

  const isVertical = () => props.variant === "vertical"

  const trigger = () => (
    <Menu.Trigger
      as="button"
      type="button"
      data-slot="titlebar-group-chat-trigger"
      data-variant={props.variant}
      data-active={activeRoom() ? "true" : undefined}
      disabled={busy()}
      aria-label={language.t("groupChat.button")}
      class="[app-region:no-drag] cursor-pointer"
    >
      <span class="flex min-w-0 items-center gap-1.5">
        <Show
          when={activeRoom()}
          fallback={<Icon name="comment" size="small" class="shrink-0 opacity-85" />}
        >
          <span class="group-chat-trigger-dot" aria-hidden="true" />
        </Show>
        <span class={isVertical() ? "truncate" : "hidden sm:inline truncate"}>{language.t("groupChat.button")}</span>
      </span>
      <Show when={participantCount() > 0}>
        <span class="group-chat-trigger-count">{participantCount()}</span>
      </Show>
      <Show when={isVertical() && participantCount() === 0}>
        <Icon name="chevron-down" size="small" class="shrink-0 opacity-70" />
      </Show>
    </Menu.Trigger>
  )

  return (
    <Menu gutter={6} modal={false} placement={isVertical() ? "top-start" : "bottom-end"} appearance="standard">
      <Show when={isVertical()} fallback={<Tooltip value={language.t("groupChat.tooltip")}>{trigger()}</Tooltip>}>
        {trigger()}
      </Show>
      <Menu.Portal>
        <Menu.Content class="min-w-[250px]">
          <Menu.Group>
            <Menu.GroupLabel>{language.t("groupChat.menu.heading")}</Menu.GroupLabel>
            <Menu.Item
              badge={
                participantCount() > 0
                  ? `${participantCount()} ${language.t("collab.live")}`
                  : language.t("groupChat.menu.collabTag")
              }
              onSelect={() => void openCollabGroup()}
            >
              <Icon name="share" size="small" class="shrink-0" />
              <span>{language.t("groupChat.menu.collab")}</span>
            </Menu.Item>
            <Menu.Item badge={language.t("groupChat.menu.joinCodeTag")} onSelect={openJoinByCode}>
              <Icon name="arrow-right" size="small" class="shrink-0" />
              <span>{language.t("groupChat.menu.joinCode")}</span>
            </Menu.Item>
            <Menu.Item badge={language.t("groupChat.menu.botsTag")} onSelect={openBotsGroup}>
              <Icon name="comment" size="small" class="shrink-0" />
              <span>{language.t("groupChat.menu.bots")}</span>
            </Menu.Item>
          </Menu.Group>
        </Menu.Content>
      </Menu.Portal>
    </Menu>
  )
}
