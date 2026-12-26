import { Icon } from "@opencode/ui/icon"
import { Panel, createKeyed, type PanelTab, type Plugin } from "@opencode/plugin/gui"
import { onIdle } from "@opencode/plugin/gui/builtin"
import { activeDockedSite, dockedSitesForSession, pinnedWidgets, sitePreviewOpenSignal } from "@opencode/session-ui/site-preview"
import { lazy, onCleanup, Suspense, untrack } from "solid-js"
import type SitePreview from "./index"

/**
 * Side panel tab hosting AI-generated websites moved out of the chat timeline into the right sidebar.
 */
const setup: Plugin.Setup<typeof SitePreview> = (ctx) => {
  const SitePreviewTab = lazy(() => import("./panel"))
  onCleanup(onIdle(() => void SitePreviewTab.preload()))

  const tabs = new Map<string, PanelTab>()

  createKeyed(
    () => [...ctx.sessions.list().map((session) => session.key), ctx.sessions.current()?.key].join("\u0000"),
    () => {
      const keep = new Set([...ctx.sessions.list().map((session) => session.key), ctx.sessions.current()?.key])
      tabs.forEach((_tab, key) => {
        if (!keep.has(key)) tabs.delete(key)
      })
    },
  )

  createKeyed(
    () => {
      const event = sitePreviewOpenSignal()
      return event ? `${event.sessionID}:${event.seq}` : undefined
    },
    () => {
      const event = untrack(() => sitePreviewOpenSignal())
      if (!event) return

      const session =
        untrack(() => ctx.sessions.list().find((item) => item.id === event.sessionID) ?? ctx.sessions.current())
      if (!session || session.id !== event.sessionID) return

      ctx.layout.open("site-preview:live", session, { tab: "select" })
    },
  )

  ctx.add(Panel, {
    id: "live",
    region: "side",
    transient: true,
    list: (input) => {
      const docked = dockedSitesForSession(input.session.id)
      const pinned = pinnedWidgets()
      const combinedCount = docked.length + pinned.filter((p) => !docked.some((d) => d.id === p.id)).length
      if (combinedCount === 0) {
        tabs.delete(input.session.key)
        return []
      }

      const existing = tabs.get(input.session.key)
      if (existing) return [existing]

      const tab: PanelTab = {
        id: "live",
        get title() {
          return activeDockedSite(input.session.id)?.title ?? pinnedWidgets()[0]?.title ?? ctx.t("tab.title")
        },
        label: (state) => {
          const list = dockedSitesForSession(state.session.id)
          const pinnedList = pinnedWidgets()
          const current = activeDockedSite(state.session.id) ?? pinnedList[0]
          const total = list.length + pinnedList.filter((p) => !list.some((d) => d.id === p.id)).length
          return (
            <span class="flex min-w-0 items-center gap-1.5">
              <Icon name="globe" size="small" />
              <span class="min-w-0 truncate">{current?.title ?? ctx.t("tab.title")}</span>
              {total > 1 && <span class="text-11-regular text-v2-text-text-faint">({total})</span>}
            </span>
          )
        },
      }

      tabs.set(input.session.key, tab)
      return [tab]
    },
    render: (props) => (
      <Suspense>
        <SitePreviewTab
          sessionID={props.session.id}
          onCollapseSidebar={() => ctx.layout.side.toggle(props.session)}
          onEmpty={() => ctx.layout.close("site-preview:live", props.session)}
        />
      </Suspense>
    ),
    close: (input) => {
      tabs.delete(input.session.key)
    },
  })
}

export default setup
