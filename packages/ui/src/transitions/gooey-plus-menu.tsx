import { Icon, type IconProps } from "../icons/icon/icon"
import { IconButton } from "../actions/icon-button/icon-button"
import { Menu } from "../navigation/menu/menu"
import { Tooltip } from "../overlays/tooltip/tooltip"
import { Keybind } from "../data-display/keybind/keybind"
import { createEffect, createSignal, createUniqueId, For, onCleanup, Show, type JSX } from "solid-js"
import { Portal } from "solid-js/web"

export type GooeyPlusItem = {
  readonly id: string
  readonly label: string
  readonly icon: IconProps["name"]
  readonly shortcut?: string
  readonly onSelect: () => void
}

export function GooeyPlusMenu(props: {
  readonly disabled?: boolean
  readonly title: string
  readonly keybind?: readonly string[]
  readonly items: readonly GooeyPlusItem[]
  readonly extraLabel?: string
  readonly extraActiveCount?: number
  readonly extraMenu?: () => JSX.Element
  readonly triggerClass?: string
  readonly onMouseDown?: (event: MouseEvent) => void
  readonly onRestoreFocus?: () => void
}) {
  const filterId = `oc-gooey-${createUniqueId()}`
  const [open, setOpen] = createSignal(false)
  const [extraOpen, setExtraOpen] = createSignal(false)
  const [anchor, setAnchor] = createSignal<{ readonly left: number; readonly top: number; readonly size: number }>({
    left: 16,
    top: 200,
    size: 32,
  })
  let triggerRef: HTMLButtonElement | undefined
  let portalRef: HTMLDivElement | undefined

  const syncAnchor = () => {
    if (!triggerRef) return
    const rect = triggerRef.getBoundingClientRect()
    setAnchor({
      left: rect.left,
      top: rect.top,
      size: Math.max(28, Math.round(rect.width)),
    })
  }

  const closeMenu = (restore = false) => {
    setExtraOpen(false)
    setOpen(false)
    if (restore) props.onRestoreFocus?.()
  }

  const toggleMenu = () => {
    if (props.disabled) return
    if (open()) {
      closeMenu(true)
      return
    }
    syncAnchor()
    setExtraOpen(false)
    setOpen(true)
  }

  createEffect(() => {
    if (!open()) return

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (triggerRef?.contains(target) || portalRef?.contains(target)) return
      // Keep open while clicking inside portaled Kobalte submenus spawned by extraMenu
      if (
        target instanceof Element &&
        target.closest(
          '[role="menu"], [data-slot="menu-v2-content"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]',
        )
      ) {
        return
      }
      closeMenu(false)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (extraOpen()) return
      event.preventDefault()
      event.stopPropagation()
      closeMenu(true)
    }

    const onRelayout = () => syncAnchor()

    window.addEventListener("pointerdown", onPointerDown, true)
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("resize", onRelayout)
    window.addEventListener("scroll", onRelayout, true)

    onCleanup(() => {
      window.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("resize", onRelayout)
      window.removeEventListener("scroll", onRelayout, true)
    })
  })

  return (
    <Tooltip
      inactive={open()}
      placement="top"
      value={
        <>
          {props.title}
          <Show when={(props.keybind?.length ?? 0) > 0}>
            <Keybind keys={[...(props.keybind ?? [])]} variant="neutral" />
          </Show>
        </>
      }
    >
      <div class="relative inline-flex">
        <IconButton
          ref={(el) => {
            triggerRef = el
          }}
          data-action="composer-attach"
          type="button"
          icon={
            <span class="t-gooey-fab-glyph" data-open={open() ? "true" : "false"}>
              <Icon name="plus" />
            </span>
          }
          variant="ghost-muted"
          size="large"
          class={props.triggerClass}
          disabled={props.disabled}
          aria-label={props.title}
          aria-expanded={open()}
          aria-haspopup="menu"
          onMouseDown={props.onMouseDown}
          onClick={toggleMenu}
        />

        <Show when={(props.extraActiveCount ?? 0) > 0}>
          <span
            aria-hidden="true"
            class="pointer-events-none absolute top-1.5 right-1.5 size-1.5 rounded-full bg-v2-background-bg-accent"
          />
        </Show>

        <Show when={open()}>
          <Portal>
            <svg class="sr-only" width="0" height="0" aria-hidden="true">
              <defs>
                <filter id={filterId}>
                  <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur" />
                  <feColorMatrix
                    in="blur"
                    type="matrix"
                    values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7"
                    result="goo"
                  />
                  <feComposite in="SourceGraphic" in2="goo" operator="atop" />
                </filter>
              </defs>
            </svg>
            <div
              ref={portalRef}
              role="menu"
              aria-label={props.title}
              data-component="gooey-plus-menu"
              class="fixed z-[160] flex items-end gap-2.5"
              style={{
                left: `${anchor().left}px`,
                bottom: `${(typeof window === "undefined" ? 800 : window.innerHeight) - anchor().top - anchor().size}px`,
              }}
            >
              <div class="t-gooey-filter-stage">
                <button
                  type="button"
                  class="t-gooey-fab"
                  data-open="true"
                  style={{ width: `${anchor().size}px`, height: `${anchor().size}px` }}
                  aria-label={props.title}
                  onMouseDown={props.onMouseDown}
                  onClick={() => closeMenu(true)}
                >
                  <span class="t-gooey-fab-glyph">
                    <Icon name="plus" />
                  </span>
                </button>

                <div class="t-gooey-blobs" style={{ filter: `url(#${filterId})` }}>
                  <For each={props.items}>
                    {(item, idx) => (
                      <div
                        class="t-gooey-sat-row"
                        data-open="true"
                        style={{
                          "--gooey-delay": `${idx() * 34}ms`,
                          "--gooey-travel-y": `${(idx() + 1) * 26}px`,
                          "--gooey-fan-x": `${Math.min(18, idx() * 4)}px`,
                        }}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          class="t-gooey-sat-btn"
                          onMouseDown={props.onMouseDown}
                          onClick={() => {
                            closeMenu(false)
                            item.onSelect()
                          }}
                        >
                          <span class="t-gooey-sat-icon">
                            <Icon name={item.icon} size="small" />
                          </span>
                          <span>{item.label}</span>
                          <Show when={item.shortcut}>
                            {(key) => <span class="t-gooey-sat-shortcut">{key()}</span>}
                          </Show>
                        </button>
                      </div>
                    )}
                  </For>

                  <Show when={props.extraMenu}>
                    {(renderExtra) => (
                      <div
                        class="t-gooey-sat-row"
                        data-open="true"
                        style={{
                          "--gooey-delay": `${props.items.length * 34}ms`,
                          "--gooey-travel-y": `${(props.items.length + 1) * 26}px`,
                          "--gooey-fan-x": `${Math.min(18, props.items.length * 4)}px`,
                        }}
                      >
                        <Menu
                          gutter={8}
                          modal={false}
                          placement="right-end"
                          open={extraOpen()}
                          onOpenChange={setExtraOpen}
                        >
                          <Menu.Trigger
                            type="button"
                            class="t-gooey-sat-btn"
                            onMouseDown={props.onMouseDown}
                          >
                            <span class="t-gooey-sat-icon">
                              <Icon name="sliders" size="small" />
                            </span>
                            <span>{props.extraLabel ?? "Tools"}</span>
                            <Show when={(props.extraActiveCount ?? 0) > 0}>
                              <span class="t-gooey-sat-shortcut">{props.extraActiveCount}</span>
                            </Show>
                          </Menu.Trigger>
                          <Menu.Portal>
                            <Menu.Content
                              class="[&_[data-slot=menu-v2-item-shortcut]]:w-5 [&_[data-slot=menu-v2-item-shortcut]]:justify-center"
                              style={{ "min-width": "220px" }}
                            >
                              {renderExtra()()}
                            </Menu.Content>
                          </Menu.Portal>
                        </Menu>
                      </div>
                    )}
                  </Show>
                </div>
              </div>
            </div>
          </Portal>
        </Show>
      </div>
    </Tooltip>
  )
}
