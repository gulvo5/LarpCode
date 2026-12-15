import { RGBA, TextAttributes } from "@opentui/core"
import {
  getAsciiWordmarkPiece,
  isAsciiWordmarkPieceId,
} from "@opencode/ui/ascii-wordmark/pieces"
import { For, Show, createEffect, createMemo, createSignal, onCleanup, type JSX } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import { useOptionalConfig } from "../config"
import { useTheme } from "../context/theme"
import { tint } from "../theme/color"
import { go, logo } from "../logo"

export function Logo() {
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  const config = useOptionalConfig()

  const pieceId = createMemo(() => {
    const configured = config?.data.asciiWordmark
    if (!configured || !isAsciiWordmarkPieceId(configured) || configured === "wordmark") return undefined
    return configured
  })

  const piece = createMemo(() => {
    const id = pieceId()
    if (!id) return undefined
    return getAsciiWordmarkPiece(id)
  })

  const showAnimatedPiece = createMemo(() => {
    const current = piece()
    if (!current) return false
    return dimensions().width >= current.meta.cols && dimensions().height >= current.meta.rows + 12
  })

  const [lines, setLines] = createSignal<string[]>([])

  createEffect(() => {
    const current = piece()
    if (!current || !showAnimatedPiece()) {
      setLines([])
      return
    }

    const animate = config?.data.animations !== false && current.meta.fps > 0
    const nextFrame = current.create()
    let t = animate ? 0 : current.meta.still ?? 0
    setLines(nextFrame(t, { paper: false }).split("\n"))

    if (!animate) return

    const stepMs = Math.max(32, Math.round(1000 / current.meta.fps))
    const timer = setInterval(() => {
      t += stepMs / 1000
      setLines(nextFrame(t, { paper: false }).split("\n"))
    }, stepMs)

    onCleanup(() => clearInterval(timer))
  })

  const renderLine = (line: string, fg: RGBA, bold: boolean): JSX.Element[] => {
    const shadow = tint(theme.background.base, fg, 0.25)
    const attrs = bold ? TextAttributes.BOLD : undefined
    return Array.from(line).map((char) => {
      if (char === "_") {
        return (
          <text fg={fg} bg={shadow} attributes={attrs} selectable={false}>
            {" "}
          </text>
        )
      }
      if (char === "^") {
        return (
          <text fg={fg} bg={shadow} attributes={attrs} selectable={false}>
            ▀
          </text>
        )
      }
      if (char === "~") {
        return (
          <text fg={shadow} attributes={attrs} selectable={false}>
            ▀
          </text>
        )
      }
      if (char === ",") {
        return (
          <text fg={shadow} attributes={attrs} selectable={false}>
            ▄
          </text>
        )
      }
      return (
        <text fg={fg} attributes={attrs} selectable={false}>
          {char}
        </text>
      )
    })
  }

  return (
    <Show
      when={!showAnimatedPiece()}
      fallback={
        <box flexDirection="column" alignItems="center">
          <For each={lines()}>
            {(line) => (
              <text fg={theme.text.base} selectable={false}>
                {line}
              </text>
            )}
          </For>
        </box>
      }
    >
      <box>
        {dimensions().height < 12 ? null : dimensions().width < 22 ? (
          <For each={go.right.slice(1)}>
            {(line) => <box flexDirection="row">{renderLine(line, theme.text.base, true)}</box>}
          </For>
        ) : dimensions().width < 44 ? (
          <>
            <For each={logo.left.slice(1)}>
              {(line) => <box flexDirection="row">{renderLine(line, theme.text.muted, false)}</box>}
            </For>
            <For each={logo.right}>
              {(line) => <box flexDirection="row">{renderLine(line, theme.text.base, true)}</box>}
            </For>
          </>
        ) : (
          <For each={logo.left}>
            {(line, index) => (
              <box flexDirection="row" gap={1}>
                <box flexDirection="row">{renderLine(line, theme.text.muted, false)}</box>
                <box flexDirection="row">{renderLine(logo.right[index()], theme.text.base, true)}</box>
              </box>
            )}
          </For>
        )}
      </box>
    </Show>
  )
}
