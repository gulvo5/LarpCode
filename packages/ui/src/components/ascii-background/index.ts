import { blackPrismPiece } from "./black-prism"
import { earthrisePiece } from "./earthrise"
import { planetScalePiece } from "./planet-scale"
import { saltFlatPiece } from "./salt-flat"
import type { ActiveAsciiBackgroundPieceId, AsciiBackgroundPiece } from "./types"

const PIECES: Record<ActiveAsciiBackgroundPieceId, AsciiBackgroundPiece> = {
  "black-prism": blackPrismPiece,
  earthrise: earthrisePiece,
  "planet-scale": planetScalePiece,
  "salt-flat": saltFlatPiece,
}

export function getAsciiBackgroundPiece(id: ActiveAsciiBackgroundPieceId): AsciiBackgroundPiece {
  return PIECES[id]
}

export {
  ASCII_BACKGROUND_PIECES,
  isActiveAsciiBackgroundPieceId,
  isAsciiBackgroundPieceId,
  parseAsciiBackgroundPiece,
} from "./types"
export type {
  ActiveAsciiBackgroundPieceId,
  AsciiBackgroundEnv,
  AsciiBackgroundFrame,
  AsciiBackgroundMeta,
  AsciiBackgroundPiece,
  AsciiBackgroundPieceId,
} from "./types"
