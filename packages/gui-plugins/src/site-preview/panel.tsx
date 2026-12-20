import { BrowserWindow } from "@opencode/session-ui/browser-window"
import { writeClipboard } from "@opencode/session-ui/copy"
import {
  activeDockedSite,
  activeDockedSiteId,
  dockedSitesForSession,
  selectDockedSite,
  undockSiteFromSidebar,
} from "@opencode/session-ui/site-preview"
import { usePlugin } from "@opencode/plugin/gui"
import { createMemo, Show } from "solid-js"
import type SitePreview from "./index"

/** Renders the session's docked AI-generated websites inside the BrowserWindow showcase frame. */
export default function SitePreviewPanel(props: {
  readonly sessionID: string
  readonly onCollapseSidebar: () => void
  readonly onEmpty: () => void
}) {
  const ctx = usePlugin<typeof SitePreview>()

  const sites = createMemo(() => dockedSitesForSession(props.sessionID))
  const activeId = createMemo(() => activeDockedSiteId(props.sessionID))
  const activeSite = createMemo(() => activeDockedSite(props.sessionID))

  const activeIndex = createMemo(() => {
    const id = activeId()
    const list = sites()
    const idx = id ? list.findIndex((item) => item.id === id) : -1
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
    if (dockedSitesForSession(props.sessionID).length === 0) {
      props.onEmpty()
    }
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
