import { createEffect, createSignal, For, on, onCleanup } from "solid-js"
import { prefersReducedMotion } from "../motion/reduced"

type ReelColumn = {
  readonly cells: HTMLSpanElement[]
  readonly digit: number
  from: number
  done?: boolean
  landAt?: number
  landFrom?: { readonly angle: number; readonly scale: number; readonly back: number }
}

const STEP = (50 * Math.PI) / 180
const ENTER_MS = 120
const FADE_END = 1.8
const LAND_AT = 0.6
const ARRIVE_AT = 0.29
const CLEAR_MS = 200

function tokenNum(name: string, fallback: number): number {
  if (typeof document === "undefined") return fallback
  const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))
  return Number.isNaN(value) ? fallback : value
}

function measureEm(el: HTMLElement, name: string, fallbackEm: number): number {
  if (typeof document === "undefined") return fallbackEm * 14
  const probe = document.createElement("span")
  probe.style.cssText = `position:absolute;visibility:hidden;width:var(${name})`
  el.appendChild(probe)
  const px = probe.getBoundingClientRect().width
  probe.remove()
  return px || fallbackEm * (Number.parseFloat(getComputedStyle(el).fontSize) || 14)
}

function readReelTokens(el: HTMLElement) {
  const css = getComputedStyle(document.documentElement)
  const matched = css.getPropertyValue("--reel-ease").match(/cubic-bezier\(([^)]+)\)/)
  const curve = matched ? matched[1]!.split(",").map(Number.parseFloat) : [0.35, -0.02, 0.43, 1]
  return {
    stepDur: tokenNum("--reel-step-dur", 130),
    stagger: tokenNum("--reel-stagger", 90),
    ease: bezier(curve[0] ?? 0.35, curve[1] ?? -0.02, curve[2] ?? 0.43, curve[3] ?? 1),
    offset: measureEm(el, "--reel-side-offset", 0.52),
    sideScale: tokenNum("--reel-side-scale", 0.7),
    sideBlur: measureEm(el, "--reel-side-blur", 0.083),
    sideOpacity: tokenNum("--reel-side-opacity", 0.17),
    centerScale: tokenNum("--reel-center-scale", 0.9),
    centerBlur: measureEm(el, "--reel-center-blur", 0.042),
    anticDur: tokenNum("--reel-antic-dur", 100),
    anticScale: tokenNum("--reel-antic-scale", 0.94),
    anticLift: measureEm(el, "--reel-antic-lift", 0.125),
    landDur: tokenNum("--reel-land-dur", 740),
    landPeak: tokenNum("--reel-land-peak", 1.03),
  }
}

function bezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, t: number) => 3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t
  return (x: number) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let lo = 0
    let hi = 1
    let t = x
    for (let i = 0; i < 16; i++) {
      if (at(x1, x2, t) < x) lo = t
      else hi = t
      t = (lo + hi) * 0.5
    }
    return at(y1, y2, t)
  }
}

function smooth(x: number) {
  const clamped = Math.max(0, Math.min(1, x))
  return clamped * clamped * (3 - 2 * clamped)
}

function wave(s: number) {
  return s >= 1 ? 0 : Math.exp(-3 * s) * Math.cos(3 * Math.PI * s) * (1 - s)
}

const WAVE_TROUGH = (() => {
  let low = 0
  for (let i = 1; i < 400; i++) low = Math.min(low, wave(i / 400))
  return -low
})()

function buildColumns(el: HTMLElement, text: string): ReelColumn[] {
  el.replaceChildren()
  const cols: ReelColumn[] = []
  for (const ch of text) {
    if (ch < "0" || ch > "9") {
      const sep = document.createElement("span")
      sep.className = "t-reel-sep"
      sep.textContent = ch
      el.appendChild(sep)
      continue
    }
    const col = document.createElement("span")
    col.className = "t-reel-col"
    const sizer = document.createElement("span")
    sizer.className = "t-reel-sizer"
    sizer.textContent = "0"
    col.appendChild(sizer)
    const cells: HTMLSpanElement[] = []
    for (let d = 0; d < 10; d++) {
      const cell = document.createElement("span")
      cell.className = "t-reel-digit"
      cell.textContent = String(d)
      col.appendChild(cell)
      cells.push(cell)
    }
    el.appendChild(col)
    cols.push({ cells, digit: Number(ch), from: Number(ch) })
  }
  return cols
}

function restColumn(col: ReelColumn, digit: number) {
  col.cells.forEach((cell, d) => {
    cell.style.transform = "none"
    cell.style.filter = "none"
    cell.style.zIndex = ""
    cell.style.opacity = d === digit ? "1" : "0"
  })
}

function look(dist: number, middle: number, tokens: ReturnType<typeof readReelTokens>) {
  const angle = Math.min(dist * STEP, Math.PI / 2)
  const face = (Math.cos(angle) - Math.cos(STEP)) / (1 - Math.cos(STEP))
  return {
    angle,
    scale: tokens.sideScale + (middle - tokens.sideScale) * face,
    back:
      dist <= 1
        ? 1 + (tokens.sideOpacity - 1) * dist
        : tokens.sideOpacity * (1 - (dist - 1) / (FADE_END - 1)),
  }
}

function placeColumn(
  col: ReelColumn,
  pos: number,
  spread: number,
  middle: number,
  tokens: ReturnType<typeof readReelTokens>,
  land: { scale: number; lift: number; opacity: number; arrive: number } | null,
) {
  const radius = tokens.offset / Math.sin(STEP)
  col.cells.forEach((cell, d) => {
    let p = (((d - pos) % 10) + 10) % 10
    if (p > 5) p -= 10
    const dist = Math.abs(p)
    if (dist >= FADE_END) {
      cell.style.opacity = "0"
      return
    }
    const lookState = look(dist, middle, tokens)
    let y = (p < 0 ? 1 : -1) * radius * Math.sin(lookState.angle)
    const blur = (tokens.centerBlur + (tokens.sideBlur - tokens.centerBlur) * Math.min(dist, 1)) * spread
    const away = Math.max(0, Math.min(1, (dist - 0.3) / 0.5))
    let opacity = lookState.back * (1 - (1 - spread) * away)
    let scale = lookState.scale
    let z = 100 - Math.round(dist * 10)
    if (land && d === col.digit) {
      y = y * land.arrive + land.lift
      scale = land.scale
      opacity = land.opacity
      z = 200
    }
    cell.style.transform = `translateY(${y.toFixed(2)}px) scale(${scale.toFixed(4)})`
    cell.style.filter = blur > 0.01 ? `blur(${blur.toFixed(2)}px)` : "none"
    cell.style.opacity = opacity.toFixed(3)
    cell.style.zIndex = String(z)
  })
}

function rollDigits(el: HTMLElement, prevStr: string, nextStr: string): () => void {
  el.setAttribute("aria-label", nextStr)
  const cols = buildColumns(el, nextStr)
  if (prefersReducedMotion() || typeof requestAnimationFrame === "undefined") {
    cols.forEach((c) => restColumn(c, c.digit))
    return () => undefined
  }
  const prevDigits = prevStr.replace(/[^0-9]/g, "")
  const padded = prevDigits.padStart(cols.length, "0").slice(-cols.length)
  cols.forEach((c, i) => {
    c.from = Number(padded[i] ?? 0)
    restColumn(c, c.from)
    if (c.from === c.digit) c.done = true
  })

  const tokens = readReelTokens(el)
  const t0 = performance.now()
  let raf = 0

  const tick = () => {
    const t = performance.now() - t0
    let running = false
    cols.forEach((c, i) => {
      if (c.done) return
      const local = t - i * tokens.stagger
      if (local <= 0) {
        running = true
        return
      }
      const total = (c.digit - c.from + 10) % 10
      const pos = c.from + total * tokens.ease(local / (total * tokens.stepDur))
      const enter = Math.min(1, local / ENTER_MS)
      if (c.landAt === undefined && c.from + total - pos < LAND_AT) c.landAt = t
      const since = c.landAt === undefined ? -1 : t - c.landAt
      if (since >= tokens.anticDur + tokens.landDur) {
        restColumn(c, c.digit)
        c.done = true
        return
      }
      running = true
      const middle = 1 + (tokens.centerScale - 1) * enter
      let spread = enter
      let land: { scale: number; lift: number; opacity: number; arrive: number } | null = null
      if (since >= 0) {
        if (!c.landFrom) c.landFrom = look(c.from + total - pos, middle, tokens)
        const arrive = 1 - smooth(since / (tokens.anticDur + tokens.landDur * ARRIVE_AT))
        if (since < tokens.anticDur) {
          const a = smooth(since / tokens.anticDur)
          land = {
            scale: c.landFrom.scale + (tokens.anticScale - c.landFrom.scale) * a,
            lift: -tokens.anticLift * a,
            opacity: c.landFrom.back + (1 - c.landFrom.back) * a,
            arrive,
          }
        } else {
          const sp = since - tokens.anticDur
          const sn = sp / tokens.landDur
          const w = wave(sn)
          land = {
            scale: sn < 1 / 6 ? 1 + (tokens.anticScale - 1) * w : 1 - ((tokens.landPeak - 1) * w) / WAVE_TROUGH,
            lift: -tokens.anticLift * w,
            opacity: 1,
            arrive,
          }
          spread = 1 - Math.min(1, sp / CLEAR_MS)
        }
      }
      placeColumn(c, pos, spread, middle, tokens, land)
    })
    if (running) raf = requestAnimationFrame(tick)
  }

  tick()
  return () => cancelAnimationFrame(raf)
}

export function SpinningCounter(props: {
  readonly value: number
  readonly format?: (value: number) => string
  readonly class?: string
}) {
  let hostRef: HTMLSpanElement | undefined
  const formatValue = (n: number) => (props.format ? props.format(n) : Math.round(n).toLocaleString("en-US"))
  let prevFormatted = formatValue(props.value)

  createEffect(() => {
    const el = hostRef
    const formatted = formatValue(props.value)
    if (!el) return
    if (formatted === prevFormatted && el.childElementCount > 0) return

    if (el.childElementCount === 0 || prefersReducedMotion()) {
      el.setAttribute("aria-label", formatted)
      buildColumns(el, formatted).forEach((col) => restColumn(col, col.digit))
      prevFormatted = formatted
      return
    }

    const cancel = rollDigits(el, prevFormatted, formatted)
    prevFormatted = formatted
    onCleanup(cancel)
  })

  return <span ref={hostRef} class={`t-reel ${props.class ?? ""}`} />
}

export function NumberSubtleChange(props: {
  readonly value: number
  readonly format?: (value: number) => string
  readonly class?: string
}) {
  const formatValue = (n: number) => (props.format ? props.format(n) : Math.round(n).toLocaleString("en-US"))
  const [animating, setAnimating] = createSignal(false)
  const [dir, setDir] = createSignal<1 | -1>(1)
  const [oldFormatted, setOldFormatted] = createSignal(formatValue(props.value))
  const [currentFormatted, setCurrentFormatted] = createSignal(formatValue(props.value))
  let prevValue = props.value
  let timer: ReturnType<typeof setTimeout> | undefined

  createEffect(
    on(
      () => props.value,
      (next) => {
        if (next === prevValue) return
        const nextStr = formatValue(next)
        const prevStr = formatValue(prevValue)
        setOldFormatted(prevStr)
        setCurrentFormatted(nextStr)
        setDir(next >= prevValue ? 1 : -1)
        prevValue = next

        if (prefersReducedMotion()) return
        setAnimating(false)
        clearTimeout(timer)
        requestAnimationFrame(() => {
          setAnimating(true)
          timer = setTimeout(() => setAnimating(false), 480)
        })
      },
      { defer: true },
    ),
  )

  onCleanup(() => clearTimeout(timer))

  const chars = () => currentFormatted().split("")
  const oldChars = () => oldFormatted().split("")
  const sameLength = () => chars().length === oldChars().length

  return (
    <span
      class={`t-subtle-number ${animating() ? "is-animating" : ""} ${props.class ?? ""}`}
      style={{ "--subtle-dir": String(dir()) }}
      aria-label={currentFormatted()}
    >
      <For each={chars()}>
        {(ch, idx) => {
          const changed = () => !sameLength() || oldChars()[idx()] !== ch
          return changed() ? (
            <span class="t-subtle-slot">
              {sameLength() && animating() && (
                <span class="t-subtle-old" aria-hidden="true">
                  {oldChars()[idx()]}
                </span>
              )}
              <span class="t-subtle-new">{ch}</span>
            </span>
          ) : (
            <span>{ch}</span>
          )
        }}
      </For>
    </span>
  )
}
