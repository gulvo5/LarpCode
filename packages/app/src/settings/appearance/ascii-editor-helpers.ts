export const CUSTOM_ASCII_TEMPLATES = [
  {
    id: "crystal",
    name: "Crystal Pulse",
    fps: 4,
    frames: [
      "      /\\      \n     /  \\     \n    / /\\ \\    \n   / /  \\ \\   \n   \\ \\  / /   \n    \\ \\/ /    \n     \\  /     \n      \\/      ",
      "      /\\      \n    ./  \\.    \n   /  /\\  \\   \n  <  (  )  >  \n   \\  \\/  /   \n    '\\  /'    \n      \\/      \n       ·      ",
      "     * /\\ *   \n    /  ||  \\  \n   /  /||\\  \\ \n  <  ( ** )  >\n   \\  \\||/  / \n    \\  ||  /  \n     * \\/ *   \n              ",
    ],
  },
  {
    id: "bot",
    name: "LarpBot",
    fps: 3,
    frames: [
      "   .-------.   \n  |  o   o  |  \n  |    -    |  \n  '---------'  \n  /|=======|\\  \n   |  LARP |   \n   |_______|   \n    ||   ||    ",
      "   .-------.   \n  |  -   -  |  \n  |    _    |  \n  '---------'  \n  /|=======|\\  \n   |  CODE |   \n   |_______|   \n    ||   ||    ",
    ],
  },
  {
    id: "wave",
    name: "Signal Wave",
    fps: 6,
    frames: [
      "  |     |     |     |  \n  |  |  |  |  |  |  |  \n  |  |  |  |  |  |  |  ",
      "     |     |     |     \n  |  |  |  |  |  |  |  \n  |  |  |  |  |  |  |  ",
      "  |     |     |     |  \n     |     |     |     \n  |  |  |  |  |  |  |  ",
      "  |  |     |  |     |  \n  |  |  |  |  |  |  |  \n     |     |     |     ",
    ],
  },
] as const

const SNAP_THRESHOLD = 8

export function parseAsciiFrames(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, "\n")
  const chunks = normalized.split(/^(?:---+|===FRAME===)\s*$/m)
  return chunks.filter((chunk) => chunk.trim().length > 0)
}

export function joinAsciiFrames(frames: readonly string[]): string {
  return frames.join("\n---\n")
}

export function snapCoordinate(value: number, enabled: boolean): { value: number; snapped: boolean } {
  if (!enabled) return { value: Math.round(value), snapped: false }
  if (Math.abs(value) <= SNAP_THRESHOLD) return { value: 0, snapped: true }
  return { value: Math.round(value), snapped: false }
}
