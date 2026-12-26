import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { useI18n } from "@opencode/ui/context/i18n"
import { createEffect, createMemo, Show } from "solid-js"
import { BrowserWindow } from "./browser-window"
import { writeClipboard } from "./copy"
import type { ExtractedWebsite } from "./site-preview-extract"
import {
  dockSiteToSidebar,
  focusDockedSiteInSidebar,
  isSiteDocked,
  isWidgetPinned,
  pinWidgetToSidebar,
  syncDockedSiteIfPresent,
  undockSiteFromSidebar,
  unpinWidgetFromSidebar,
} from "./site-preview-store"

/** Renders a live interactive BrowserWindow inline in chat with top-right dock-to-sidebar controls. */
export function InlineSitePreview(props: { readonly sessionID: string | undefined; readonly site: ExtractedWebsite }) {
  const i18n = useI18n()

  createEffect(() => {
    syncDockedSiteIfPresent(props.sessionID, props.site)
  })

  const docked = createMemo(() => isSiteDocked(props.sessionID, props.site.id))
  const pinned = createMemo(() => isWidgetPinned(props.site.id))
  const pages = createMemo(() => [
    {
      id: props.site.id,
      url: props.site.url,
      title: props.site.title,
      html: props.site.html,
    },
  ])

  const togglePin = () => {
    if (pinned()) {
      unpinWidgetFromSidebar(props.site.id)
      return
    }
    pinWidgetToSidebar(props.site, props.sessionID)
  }

  return (
    <Show
      when={!docked()}
      fallback={
        <div class="bw-site-docked-bar" data-component="site-preview-docked-pill">
          <div class="bw-site-docked-meta">
            <Icon name="globe" size="small" />
            <span class="bw-site-docked-title">{props.site.title}</span>
            <span>{i18n.t("ui.sitePreview.dockedNote")}</span>
          </div>

          <div class="bw-site-docked-actions">
            <Button size="small" variant={pinned() ? "contrast" : "ghost"} icon="pin" onClick={togglePin}>
              {pinned() ? "Pinned" : "Pin"}
            </Button>
            <Button
              size="small"
              variant="ghost"
              icon="layout-right"
              onClick={() => focusDockedSiteInSidebar(props.sessionID, props.site.id)}
            >
              {i18n.t("ui.sitePreview.focusSidebar")}
            </Button>
            <Button
              size="small"
              variant="outline"
              icon="chevron-left"
              onClick={() => undockSiteFromSidebar(props.sessionID, props.site.id)}
            >
              {i18n.t("ui.sitePreview.restoreChat")}
            </Button>
          </div>
        </div>
      }
    >
      <div class="mt-3 w-full">
        <BrowserWindow
          pages={pages()}
          frame="inset"
          chrome="compact"
          dots="mono"
          transition="blur"
          height={420}
          typing
          loader
          controls
          showResponsiveToggle
          pinned={pinned()}
          onTogglePin={togglePin}
          dockLabel={i18n.t("ui.sitePreview.hideToSidebar")}
          copyLabel={i18n.t("ui.sitePreview.copyHtml")}
          copiedLabel={i18n.t("ui.message.copied")}
          backLabel={i18n.t("ui.sitePreview.back")}
          forwardLabel={i18n.t("ui.sitePreview.forward")}
          reloadLabel={i18n.t("ui.sitePreview.reload")}
          responsiveLabel={i18n.t("ui.sitePreview.responsive")}
          onCopyHtml={() => void writeClipboard(props.site.html)}
          onDockToSidebar={() => dockSiteToSidebar(props.sessionID, props.site)}
        />
      </div>
    </Show>
  )
}
