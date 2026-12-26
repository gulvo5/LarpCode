import { createEffect, createSignal, onCleanup, onMount, type JSX } from "solid-js"

export function ListRowEnterExit(props: {
  readonly isNew?: boolean
  readonly closing?: boolean
  readonly class?: string
  readonly children: JSX.Element
}) {
  const [open, setOpen] = createSignal(!props.isNew)
  const [highlight, setHighlight] = createSignal(Boolean(props.isNew))
  let rafA = 0
  let rafB = 0
  let flashTimer: ReturnType<typeof setTimeout> | undefined

  onMount(() => {
    if (!props.isNew) return
    if (typeof requestAnimationFrame === "undefined") {
      setOpen(true)
      return
    }
    // Paint two closed frames first so grid-template-rows: 0fr -> 1fr always interpolates.
    rafA = requestAnimationFrame(() => {
      rafB = requestAnimationFrame(() => setOpen(true))
    })
    flashTimer = setTimeout(() => setHighlight(false), 1450)
  })

  createEffect(() => {
    if (props.isNew && !props.closing) {
      setHighlight(true)
      clearTimeout(flashTimer)
      flashTimer = setTimeout(() => setHighlight(false), 1450)
    }
  })

  onCleanup(() => {
    cancelAnimationFrame(rafA)
    cancelAnimationFrame(rafB)
    clearTimeout(flashTimer)
  })

  return (
    <div
      class={`t-row ${props.class ?? ""}`}
      data-state={open() && !props.closing ? "open" : "closed"}
      data-new={highlight() ? "" : undefined}
    >
      <div class="t-row-clip">
        <div class="t-row-inner">{props.children}</div>
      </div>
    </div>
  )
}
