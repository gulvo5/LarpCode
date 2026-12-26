import { createSignal, createUniqueId, Show, type JSX } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import "./drawer.css"

export function SettingsAppearanceDrawer(props: {
  title: string
  description?: string
  summary?: string
  meta?: JSX.Element
  action?: string
  defaultOpen?: boolean
  children: JSX.Element
}) {
  const [open, setOpen] = createSignal(Boolean(props.defaultOpen))
  const panelId = createUniqueId()

  return (
    <div class="settings-drawer" data-action={props.action} data-open={open() ? "true" : undefined}>
      <button
        type="button"
        class="settings-drawer-trigger"
        aria-expanded={open()}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <span class="settings-drawer-lead">
          <span class="settings-drawer-title-row">{props.title}</span>
          <Show when={props.description}>
            {(desc) => <span class="settings-drawer-desc">{desc()}</span>}
          </Show>
        </span>

        <span class="settings-drawer-side">
          {props.meta}
          <Show when={props.summary}>
            {(summary) => <span class="settings-drawer-summary">{summary()}</span>}
          </Show>
          <span class="settings-drawer-chevron" aria-hidden="true">
            <Icon name="chevron-down" size="small" />
          </span>
        </span>
      </button>

      <div id={panelId} class="settings-drawer-panel" inert={!open() ? true : undefined}>
        <div class="settings-drawer-inner">
          <div class="settings-drawer-content">{props.children}</div>
        </div>
      </div>
    </div>
  )
}
