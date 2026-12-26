import { createEffect, createSignal, on } from "solid-js"

export function SuccessCheck(props: {
  readonly open?: boolean
  readonly trigger?: unknown
  readonly size?: number
  readonly compact?: boolean
  readonly strokeWidth?: number
  readonly class?: string
}) {
  const [state, setState] = createSignal<"in" | "out">(props.open === false ? "out" : "in")
  let ref: HTMLSpanElement | undefined
  let rafId = 0

  const replay = () => {
    if (typeof requestAnimationFrame === "undefined") {
      setState("in")
      return
    }
    setState("out")
    cancelAnimationFrame(rafId)
    rafId = requestAnimationFrame(() => {
      if (ref) void ref.offsetWidth
      setState("in")
    })
  }

  createEffect(
    on(
      () => [props.open ?? true, props.trigger] as const,
      ([open], prev) => {
        if (!open) {
          cancelAnimationFrame(rafId)
          setState("out")
          return
        }
        if (prev) replay()
        else setState("in")
      },
      { defer: false },
    ),
  )

  const px = () => props.size ?? 16

  return (
    <span
      ref={ref}
      class={`t-success-check ${props.class ?? ""}`}
      data-state={state()}
      data-compact={props.compact ? "true" : undefined}
      aria-hidden="true"
    >
      <svg
        width={px()}
        height={px()}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width={props.strokeWidth ?? 2.4}
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M5 13l4 4L19 7" />
      </svg>
    </span>
  )
}
