export const ASCII_WORDMARK_PIECES = [
  "black-hole",
  "earth",
  "galaxy",
  "rocket",
  "lightning",
  "rain",
  "wordmark",
] as const

export type AsciiWordmarkPieceId = (typeof ASCII_WORDMARK_PIECES)[number]

export const DEFAULT_ASCII_WORDMARK_PIECE: AsciiWordmarkPieceId = "black-hole"

export type AsciiWordmarkEnv = {
  readonly paper?: boolean
}

export type AsciiWordmarkFrame = (t: number, env?: AsciiWordmarkEnv) => string

export type AsciiWordmarkMeta = {
  readonly name: string
  readonly cols: number
  readonly rows: number
  readonly fps: number
  readonly still?: number
}

export type AsciiWordmarkPiece = {
  readonly meta: AsciiWordmarkMeta
  readonly create: () => AsciiWordmarkFrame
}

export function isAsciiWordmarkPieceId(value: string): value is AsciiWordmarkPieceId {
  return (ASCII_WORDMARK_PIECES as readonly string[]).includes(value)
}

export function parseAsciiWordmarkPiece(value: string | null | undefined): AsciiWordmarkPieceId {
  if (!value) return DEFAULT_ASCII_WORDMARK_PIECE

  return isAsciiWordmarkPieceId(value) ? value : DEFAULT_ASCII_WORDMARK_PIECE
}
