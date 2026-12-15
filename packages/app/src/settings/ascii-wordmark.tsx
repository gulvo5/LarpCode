import { useContext } from "solid-js"
import { AsciiWordmark, DEFAULT_ASCII_WORDMARK_PIECE, type AsciiWordmarkProps } from "@opencode/ui/ascii-wordmark"
import { SettingsContext } from "./model"

/** Renders the configured ASCII scene, falling back to the default outside SettingsProvider. */
export function ConfiguredAsciiWordmark(props: AsciiWordmarkProps) {
  const settings = useContext(SettingsContext)

  return (
    <AsciiWordmark
      {...props}
      piece={props.piece ?? settings?.appearance.asciiWordmark() ?? DEFAULT_ASCII_WORDMARK_PIECE}
    />
  )
}
