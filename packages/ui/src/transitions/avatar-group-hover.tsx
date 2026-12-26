import { For, type JSX } from "solid-js"
import { computeAvatarShift } from "./math"

export { computeAvatarShift } from "./math"

function readRootNumber(name: string, fallback: number): number {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") return fallback
  const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))
  return Number.isFinite(value) ? value : fallback
}

function readRootEase(name: string, fallback: string): string {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") return fallback
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

export function AvatarGroupHover<T>(props: {
  readonly items: readonly T[]
  readonly class?: string
  readonly lift?: number
  readonly falloff?: number
  readonly scale?: number
  readonly children: (item: T, index: () => number) => JSX.Element
}) {
  let rootRef: HTMLDivElement | undefined

  const setShifts = (activeIdx: number | null, phase: "in" | "out") => {
    if (!rootRef) return
    const lift = props.lift ?? readRootNumber("--avatar-lift", -5)
    const falloff = props.falloff ?? readRootNumber("--avatar-falloff", 0.45)
    const scale = props.scale ?? readRootNumber("--avatar-scale", 1.08)
    const easing =
      phase === "out"
        ? readRootEase("--avatar-ease-out", "cubic-bezier(0.34, 3.85, 0.64, 1)")
        : readRootEase("--avatar-ease-in", "cubic-bezier(0.22, 1, 0.36, 1)")

    const nodes = rootRef.querySelectorAll<HTMLElement>(".t-avatar")
    nodes.forEach((node, index) => {
      node.style.transitionTimingFunction = easing
      const next = computeAvatarShift(index, activeIdx, { lift, falloff, scale })
      node.style.setProperty("--shift", `${next.shiftPx}px`)
      node.style.setProperty("--scale-active", String(next.scale))
    })
  }

  return (
    <div
      ref={rootRef}
      class={`t-avatar-group ${props.class ?? ""}`}
      onMouseLeave={() => setShifts(null, "out")}
    >
      <For each={props.items}>
        {(item, idx) => (
          <div class="t-avatar" onMouseEnter={() => setShifts(idx(), "in")}>
            {props.children(item, idx)}
          </div>
        )}
      </For>
    </div>
  )
}
