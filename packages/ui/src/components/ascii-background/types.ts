export const ASCII_BACKGROUND_PIECES = [
  "none",
  "black-prism",
  "earthrise",
  "planet-scale",
  "salt-flat",
] as const

export type AsciiBackgroundPieceId = (typeof ASCII_BACKGROUND_PIECES)[number]

export type ActiveAsciiBackgroundPieceId = Exclude<AsciiBackgroundPieceId, "none">

export type AsciiBackgroundEnv = {
  color?: Uint8Array
}

export type AsciiBackgroundFrame = (time: number, env?: AsciiBackgroundEnv) => string

export type AsciiBackgroundMeta = {
  name: string
  cols: number
  rows: number
  cell: number
  fps: number
  ground: string
  palette: readonly string[]
}

export type AsciiBackgroundPiece = {
  meta: AsciiBackgroundMeta
  create: () => AsciiBackgroundFrame
}

export function isAsciiBackgroundPieceId(value: string): value is AsciiBackgroundPieceId {
  return ASCII_BACKGROUND_PIECES.some((piece) => piece === value)
}

export function isActiveAsciiBackgroundPieceId(value: string): value is ActiveAsciiBackgroundPieceId {
  return value !== "none" && isAsciiBackgroundPieceId(value)
}

export function parseAsciiBackgroundPiece(
  value: string,
  fallback: AsciiBackgroundPieceId = "none",
): AsciiBackgroundPieceId {
  if (isAsciiBackgroundPieceId(value)) return value
  return fallback
}
