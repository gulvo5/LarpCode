import { blackHolePiece } from "./black-hole"
import { earthPiece } from "./earth"
import { galaxyPiece } from "./galaxy"
import { lightningPiece } from "./lightning"
import { rainPiece } from "./rain"
import { rocketPiece } from "./rocket"
import type { AsciiWordmarkPiece, AsciiWordmarkPieceId } from "./types"

const art = String.raw`.-==-.    .-==-.  .-====-. .-====-.  .-===-.  .-==-.  .-====.  .-====-.
:#@@#:   :#@@@@#: :#@@*#*: :#@@*#*: :#@@*=-  :#@@@@#: :#@@@@#: :#@@*=- 
.*@@*.   .*@**@*. .*@**@*. .*@**@*. .*@@*.   .*@**@*. .*@**@*. .*@@*.  
.*@@*.   .*@@@@*. .*@@@=-' .*@@@=-' .*@@*.   .*@**@*. .*@**@*. .*@@@=- 
.*@@*.   .*@**@*. .*@*#@*. .*@@*.   .*@@*.   .*@**@*. .*@**@*. .*@@*.  
:#@@#=-. :#@::@#: :#@::@#: :#@@#:   :#@@*=-. :#@@@@#: :#@@@@#: :#@@*=-.
'-====-' '-'  '-' '-'  '-' '-==-'    '-===-'  '-==-'  '-===='  '-====-'`

// The file pads the art with blank lines and a common left indent; both would offset the ink from the box centre.
const lines = art.split("\n").slice(art.split("\n").findIndex((line) => line.trim() !== ""))

while (lines.length && lines[lines.length - 1].trim() === "") lines.pop()

const indent = Math.min(...lines.map((line) => line.length - line.trimStart().length))

export const ASCII_ART = lines.map((line) => line.slice(indent)).join("\n")

const wordmarkPiece: AsciiWordmarkPiece = {
  meta: {
    name: "LarpCode",
    cols: Math.max(...lines.map((line) => line.length - indent)),
    rows: lines.length,
    fps: 0,
  },
  create: () => () => ASCII_ART,
}

export function getAsciiWordmarkPiece(id: AsciiWordmarkPieceId): AsciiWordmarkPiece {
  switch (id) {
    case "black-hole":
      return blackHolePiece
    case "earth":
      return earthPiece
    case "galaxy":
      return galaxyPiece
    case "rocket":
      return rocketPiece
    case "lightning":
      return lightningPiece
    case "rain":
      return rainPiece
    case "wordmark":
      return wordmarkPiece
  }
}

export {
  ASCII_WORDMARK_PIECES,
  DEFAULT_ASCII_WORDMARK_PIECE,
  isAsciiWordmarkPieceId,
  parseAsciiWordmarkPiece,
  type AsciiWordmarkEnv,
  type AsciiWordmarkFrame,
  type AsciiWordmarkMeta,
  type AsciiWordmarkPiece,
  type AsciiWordmarkPieceId,
} from "./types"
