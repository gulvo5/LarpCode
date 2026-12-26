import { BrowserWindow } from "@opencode/session-ui/browser-window"
import { writeClipboard } from "@opencode/session-ui/copy"
import {
  activeDockedSite,
  activeDockedSiteId,
  dockedSitesForSession,
  isWidgetPinned,
  pinWidgetToSidebar,
  pinnedWidgets,
  selectDockedSite,
  undockSiteFromSidebar,
  unpinWidgetFromSidebar,
} from "@opencode/session-ui/site-preview"
import { usePlugin } from "@opencode/plugin/gui"
import { createMemo, Show } from "solid-js"
import type SitePreview from "./index"

/** Renders the session's docked AI-generated websites & globally pinned widgets inside the BrowserWindow showcase frame. */
export default function SitePreviewPanel(props: {
  readonly sessionID: string
  readonly onCollapseSidebar: () => void
  readonly onEmpty: () => void
}) {
  const ctx = usePlugin<typeof SitePreview>()

  const sites = createMemo(() => {
    const docked = dockedSitesForSession(props.sessionID)
    const pinned = pinnedWidgets()
    const seen = new Set(docked.map((item) => item.id))
    return [...docked, ...pinned.filter((item) => !seen.has(item.id))]
  })
  const activeId = createMemo(() => activeDockedSiteId(props.sessionID))
  const activeSite = createMemo(() => {
    const list = sites()
    const id = activeId()
    return (id ? list.find((item) => item.id === id) : undefined) ?? activeDockedSite(props.sessionID) ?? list[0]
  })

  const activeIndex = createMemo(() => {
    const current = activeSite()
    const list = sites()
    const idx = current ? list.findIndex((item) => item.id === current.id) : -1
    return idx >= 0 ? idx : 0
  })

  const pages = createMemo(() =>
    sites().map((site) => ({
      id: site.id,
      url: site.url,
      title: site.title,
      html: site.html,
    })),
  )

  const restoreActiveToChat = () => {
    const site = activeSite()
    if (!site) return
    undockSiteFromSidebar(props.sessionID, site.id)
    unpinWidgetFromSidebar(site.id)
    if (sites().length <= 1) {
      props.onEmpty()
    }
  }

  const toggleActivePin = () => {
    const site = activeSite()
    if (!site) return
    if (isWidgetPinned(site.id)) {
      unpinWidgetFromSidebar(site.id)
      if (dockedSitesForSession(props.sessionID).length === 0 && pinnedWidgets().length === 0) {
        props.onEmpty()
      }
      return
    }
    pinWidgetToSidebar(site, props.sessionID)
  }

  return (
    <div
      class="flex h-full min-h-0 flex-col bg-v2-background-bg-base p-2"
      data-slot="session-site-preview-panel"
    >
      <Show
        when={pages().length > 0}
        fallback={
          <div class="flex flex-1 items-center justify-center p-4 text-center text-12-regular text-v2-text-text-muted">
            {ctx.t("empty")}
          </div>
        }
      >
        <BrowserWindow
          fill
          pages={pages()}
          activePageIndex={activeIndex()}
          onPageChange={(index) => {
            const target = sites()[index]
            if (target) selectDockedSite(props.sessionID, target.id)
          }}
          chrome={pages().length > 1 ? "tabs" : "compact"}
          frame="inset"
          dots="mono"
          transition="blur"
          typing
          loader
          controls
          showResponsiveToggle
          pinned={activeSite() ? isWidgetPinned(activeSite()!.id) : false}
          pinLabel={ctx.t("actions.pin")}
          unpinLabel={ctx.t("actions.unpin")}
          onTogglePin={toggleActivePin}
          restoreLabel={ctx.t("actions.restoreChat")}
          collapseLabel={ctx.t("actions.collapsePanel")}
          copyLabel={ctx.t("actions.copyHtml")}
          copiedLabel={ctx.t("actions.copied")}
          backLabel={ctx.t("actions.back")}
          forwardLabel={ctx.t("actions.forward")}
          reloadLabel={ctx.t("actions.reload")}
          responsiveLabel={ctx.t("actions.responsive")}
          onCopyHtml={() => {
            const current = activeSite()
            if (current) void writeClipboard(current.html)
          }}
          onRestoreToChat={restoreActiveToChat}
          onCollapseSidebar={props.onCollapseSidebar}
        />
      </Show>
    </div>
  )
}
