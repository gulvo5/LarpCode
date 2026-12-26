import { Icon } from "@opencode/ui/icon"
import { Tooltip } from "@opencode/ui/tooltip"
import { createEffect, createMemo, createSignal, For, onCleanup, Show, type JSX } from "solid-js"

export interface BrowserWindowPage {
  readonly id?: string
  readonly url: string
  readonly title?: string
  readonly html?: string
  readonly src?: string
  readonly alt?: string
  readonly content?: JSX.Element
}

export interface BrowserWindowProps {
  readonly pages?: readonly BrowserWindowPage[]
  readonly children?: JSX.Element
  readonly url?: string
  readonly title?: string
  readonly chrome?: "compact" | "tabs"
  readonly frame?: "solid" | "inset"
  readonly dots?: "mono" | "color"
  readonly theme?: "auto" | "light" | "dark"
  readonly accentColor?: string
  readonly windowColor?: string
  readonly textColor?: string
  readonly radius?: number
  readonly aspect?: number
  readonly height?: number | string
  readonly fit?: "cover" | "contain"
  readonly transition?: "blur" | "slide" | "fade"
  readonly typing?: boolean
  readonly loader?: boolean
  readonly controls?: boolean
  readonly defaultPage?: number
  readonly activePageIndex?: number
  readonly onPageChange?: (index: number) => void
  readonly fill?: boolean
  readonly showResponsiveToggle?: boolean
  readonly pinned?: boolean
  readonly pinLabel?: string
  readonly unpinLabel?: string
  readonly onTogglePin?: () => void
  readonly onDockToSidebar?: () => void
  readonly dockLabel?: string
  readonly onRestoreToChat?: () => void
  readonly restoreLabel?: string
  readonly onCollapseSidebar?: () => void
  readonly collapseLabel?: string
  readonly onCopyHtml?: () => void
  readonly copyLabel?: string
  readonly copiedLabel?: string
  readonly backLabel?: string
  readonly forwardLabel?: string
  readonly reloadLabel?: string
  readonly responsiveLabel?: string
  readonly actions?: JSX.Element
  readonly class?: string
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/**
 * Interactive browser-chrome showcase window modeled on React Bits Pro BrowserWindow,
 * supporting sandboxed live HTML rendering and docking to the session right side panel.
 */
export function BrowserWindow(props: BrowserWindowProps) {
  const effectivePages = createMemo<readonly BrowserWindowPage[]>(() => {
    if (props.pages && props.pages.length > 0) return props.pages
    return [
      {
        id: "default",
        url: props.url ?? "http://localhost:3000",
        title: props.title ?? "Preview",
        content: props.children,
      },
    ]
  })

  const clampPage = (index: number) => {
    const len = effectivePages().length
    return len <= 0 ? 0 : clamp(Math.round(index), 0, len - 1)
  }

  const [history, setHistory] = createSignal<readonly number[]>([clampPage(props.defaultPage ?? 0)])
  const [historyCursor, setHistoryCursor] = createSignal(0)
  const [reloadTick, setReloadTick] = createSignal(0)
  const [loading, setLoading] = createSignal(false)
  const [typedUrl, setTypedUrl] = createSignal(effectivePages()[0]?.url ?? "")
  const [typingActive, setTypingActive] = createSignal(false)
  const [device, setDevice] = createSignal<"desktop" | "mobile">("desktop")
  const [copiedHtml, setCopiedHtml] = createSignal(false)

  createEffect(() => {
    if (props.activePageIndex === undefined) return
    const target = clampPage(props.activePageIndex)
    const current = history()[historyCursor()]
    if (target === current) return
    setHistory([target])
    setHistoryCursor(0)
  })

  const activeIndex = createMemo(() => {
    if (props.activePageIndex !== undefined) return clampPage(props.activePageIndex)
    return clampPage(history()[historyCursor()] ?? 0)
  })

  const currentPage = createMemo(() => effectivePages()[activeIndex()] ?? effectivePages()[0])

  const triggerLoadingSweep = () => {
    if (props.loader === false) return
    setLoading(true)
    const timer = window.setTimeout(() => setLoading(false), 780)
    onCleanup(() => window.clearTimeout(timer))
  }

  // Animated typing of the address bar whenever URL/reload changes
  createEffect(() => {
    const fullUrl = currentPage()?.url ?? "http://localhost:3000"
    reloadTick()

    if (props.typing === false) {
      setTypedUrl(fullUrl)
      setTypingActive(false)
      return
    }

    setTypedUrl("")
    setTypingActive(true)
    const stepMs = clamp(Math.floor(420 / Math.max(fullUrl.length, 8)), 8, 28)
    let pos = 0

    const interval = window.setInterval(() => {
      pos += 1
      setTypedUrl(fullUrl.slice(0, pos))
      if (pos >= fullUrl.length) {
        window.clearInterval(interval)
        const finishTimer = window.setTimeout(() => setTypingActive(false), 450)
        onCleanup(() => window.clearTimeout(finishTimer))
      }
    }, stepMs)

    onCleanup(() => window.clearInterval(interval))
  })

  const selectPage = (index: number) => {
    const target = clampPage(index)
    if (target === activeIndex()) return

    const sliced = history().slice(0, historyCursor() + 1)
    setHistory([...sliced, target])
    setHistoryCursor(sliced.length)
    props.onPageChange?.(target)
    triggerLoadingSweep()
  }

  const canGoBack = () => historyCursor() > 0
  const canGoForward = () => historyCursor() < history().length - 1

  const goBack = () => {
    if (!canGoBack()) return
    const nextCursor = historyCursor() - 1
    setHistoryCursor(nextCursor)
    props.onPageChange?.(clampPage(history()[nextCursor] ?? 0))
    triggerLoadingSweep()
  }

  const goForward = () => {
    if (!canGoForward()) return
    const nextCursor = historyCursor() + 1
    setHistoryCursor(nextCursor)
    props.onPageChange?.(clampPage(history()[nextCursor] ?? 0))
    triggerLoadingSweep()
  }

  const reloadPage = () => {
    setReloadTick((n) => n + 1)
    triggerLoadingSweep()
  }

  const showTabsChrome = () => props.chrome === "tabs" || effectivePages().length > 1
  const radiusPx = () => `${Math.max(4, Math.round(props.radius ?? 16))}px`
  const frameMode = () => props.frame ?? "inset"
  const dotsMode = () => props.dots ?? "mono"
  const themeMode = () => props.theme ?? "auto"
  const transitionMode = () => props.transition ?? "blur"

  const viewportStyle = createMemo<JSX.CSSProperties>(() => {
    if (props.fill) return {}
    if (props.height !== undefined) {
      return {
        height: typeof props.height === "number" ? `${props.height}px` : props.height,
      }
    }
    return {
      "aspect-ratio": String(props.aspect ?? 1.6),
    }
  })

  const handleCopyHtml = () => {
    props.onCopyHtml?.()
    setCopiedHtml(true)
    window.setTimeout(() => setCopiedHtml(false), 1600)
  }

  return (
    <div
      class={`bw-window ${props.class ?? ""}`}
      data-component="browser-window"
      data-frame={frameMode()}
      data-theme={themeMode()}
      data-fill={props.fill ? "true" : "false"}
      style={{
        "--bw-radius": radiusPx(),
        ...(props.accentColor ? { "--bw-accent": props.accentColor } : {}),
        ...(props.windowColor ? { "--bw-chrome-bg": props.windowColor } : {}),
        ...(props.textColor ? { "--bw-text": props.textColor } : {}),
      }}
    >
      <div class="bw-chrome">
        <Show when={showTabsChrome()}>
          <div class="bw-tabs-bar" role="tablist">
            <For each={effectivePages()}>
              {(page, index) => (
                <button
                  type="button"
                  role="tab"
                  class="bw-tab"
                  aria-selected={index() === activeIndex()}
                  data-active={index() === activeIndex() ? "true" : "false"}
                  onClick={() => selectPage(index())}
                >
                  <span class="bw-tab-icon">
                    <Icon name="globe" size="small" />
                  </span>
                  <span class="bw-tab-title">{page.title || page.url}</span>
                </button>
              )}
            </For>
          </div>
        </Show>

        <div class="bw-toolbar">
          <div class="bw-toolbar-left">
            <div class="bw-dots" data-dots={dotsMode()} aria-hidden="true">
              <span class="bw-dot" />
              <span class="bw-dot" />
              <span class="bw-dot" />
            </div>

            <Show when={props.controls !== false}>
              <div class="bw-nav">
                <button
                  type="button"
                  class="bw-icon-btn"
                  disabled={!canGoBack()}
                  aria-label={props.backLabel ?? "Back"}
                  onClick={goBack}
                >
                  <Icon name="chevron-left" size="small" />
                </button>
                <button
                  type="button"
                  class="bw-icon-btn"
                  disabled={!canGoForward()}
                  aria-label={props.forwardLabel ?? "Forward"}
                  onClick={goForward}
                >
                  <Icon name="chevron-right" size="small" />
                </button>
                <button
                  type="button"
                  class="bw-icon-btn"
                  aria-label={props.reloadLabel ?? "Reload"}
                  onClick={reloadPage}
                >
                  <Icon name="refresh" size="small" />
                </button>
              </div>
            </Show>
          </div>

          <div class="bw-address" title={currentPage()?.url}>
            <Icon name="lock" size="small" />
            <span class="bw-address-text">
              {typedUrl()}
              <Show when={typingActive()}>
                <span class="bw-caret" aria-hidden="true" />
              </Show>
            </span>
          </div>

          <div class="bw-toolbar-right">
            <Show when={props.showResponsiveToggle !== false && Boolean(currentPage()?.html)}>
              <Tooltip value={props.responsiveLabel ?? "Mobile / Desktop preview"}>
                <button
                  type="button"
                  class="bw-icon-btn"
                  data-active={device() === "mobile" ? "true" : "false"}
                  aria-label={props.responsiveLabel ?? "Mobile / Desktop preview"}
                  onClick={() => setDevice((prev) => (prev === "desktop" ? "mobile" : "desktop"))}
                >
                  <Icon name="monitor" size="small" />
                </button>
              </Tooltip>
            </Show>

            <Show when={props.onCopyHtml}>
              <Tooltip value={copiedHtml() ? (props.copiedLabel ?? "Copied") : (props.copyLabel ?? "Copy HTML")}>
                <button
                  type="button"
                  class="bw-icon-btn"
                  aria-label={props.copyLabel ?? "Copy HTML"}
                  onClick={handleCopyHtml}
                >
                  <Icon name={copiedHtml() ? "check" : "copy"} size="small" />
                </button>
              </Tooltip>
            </Show>

            {props.actions}

            <Show when={props.onTogglePin}>
              <Tooltip value={props.pinned ? (props.unpinLabel ?? "Unpin from sidebar") : (props.pinLabel ?? "Pin to sidebar")}>
                <button
                  type="button"
                  class="bw-icon-btn"
                  data-active={props.pinned ? "true" : "false"}
                  aria-label={props.pinned ? (props.unpinLabel ?? "Unpin from sidebar") : (props.pinLabel ?? "Pin to sidebar")}
                  onClick={props.onTogglePin}
                >
                  <Icon name="pin" size="small" />
                </button>
              </Tooltip>
            </Show>

            <Show when={props.onRestoreToChat}>
              <button
                type="button"
                class="bw-dock-btn bw-dock-btn--secondary"
                data-action="bw-restore-chat"
                onClick={props.onRestoreToChat}
              >
                <Icon name="chevron-left" size="small" />
                <span class="bw-dock-btn-label">{props.restoreLabel ?? "In chat"}</span>
              </button>
            </Show>

            <Show when={props.onCollapseSidebar}>
              <Tooltip value={props.collapseLabel ?? "Hide sidebar"}>
                <button
                  type="button"
                  class="bw-dock-btn bw-dock-btn--secondary"
                  data-action="bw-collapse-sidebar"
                  aria-label={props.collapseLabel ?? "Hide sidebar"}
                  onClick={props.onCollapseSidebar}
                >
                  <Icon name="layout-right-full" size="small" />
                </button>
              </Tooltip>
            </Show>

            <Show when={props.onDockToSidebar}>
              <Tooltip value={props.dockLabel ?? "Hide to sidebar"}>
                <button
                  type="button"
                  class="bw-dock-btn"
                  data-action="bw-dock-sidebar"
                  onClick={props.onDockToSidebar}
                >
                  <Icon name="layout-right" size="small" />
                  <span class="bw-dock-btn-label">{props.dockLabel ?? "Sidebar"}</span>
                </button>
              </Tooltip>
            </Show>
          </div>
        </div>

        <Show when={props.loader !== false}>
          <div class="bw-loader" data-loading={loading() ? "true" : "false"} aria-hidden="true">
            <div class="bw-loader-bar" />
          </div>
        </Show>
      </div>

      <div class="bw-viewport-wrap" style={viewportStyle()}>
        <div
          class="bw-viewport"
          data-device={device()}
          data-transition={transitionMode()}
          data-loading={loading() ? "true" : "false"}
        >
          <Show
            when={currentPage()?.html}
            fallback={
              <Show
                when={currentPage()?.src}
                fallback={currentPage()?.content ?? props.children}
              >
                {(src) => (
                  <img
                    src={src()}
                    alt={currentPage()?.alt ?? currentPage()?.title ?? ""}
                    class="bw-img"
                    style={{ "object-fit": props.fit ?? "cover" }}
                  />
                )}
              </Show>
            }
          >
            {(htmlDoc) => (
              <For each={[`${activeIndex()}:${reloadTick()}`]}>
                {() => (
                  <iframe
                    class="bw-iframe"
                    title={currentPage()?.title ?? currentPage()?.url ?? "Site preview"}
                    sandbox="allow-scripts allow-forms allow-modals allow-popups"
                    srcdoc={htmlDoc()}
                  />
                )}
              </For>
            )}
          </Show>
        </div>
      </div>
    </div>
  )
}
