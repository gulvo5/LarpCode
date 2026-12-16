import type { ExperimentalFileWriteOutput, FileDiffInfo } from "@opencode/client/promise"

type DiffHunkLine = {
  readonly kind: " " | "+" | "-"
  readonly text: string
}

type DiffHunk = {
  readonly newStart: number
  readonly lines: readonly DiffHunkLine[]
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

function parseUnifiedHunks(patch: string): DiffHunk[] {
  const normalized = patch.replace(/\r\n/g, "\n").split("\n")
  const hunks: DiffHunk[] = []
  let current: { newStart: number; lines: DiffHunkLine[] } | undefined

  for (const raw of normalized) {
    const header = HUNK_HEADER.exec(raw)
    if (header) {
      if (current) hunks.push(current)
      current = {
        newStart: Math.max(1, Number.parseInt(header[2] ?? "1", 10)),
        lines: [],
      }
      continue
    }

    if (!current) continue
    if (raw.startsWith("\\")) continue

    const prefix = raw[0]
    if (prefix === " " || prefix === "+" || prefix === "-") {
      current.lines.push({ kind: prefix, text: raw.slice(1) })
    }
  }

  if (current) hunks.push(current)
  return hunks
}

function splitLinesPreservingEol(text: string): { readonly eol: "\r\n" | "\n"; readonly lines: string[] } {
  const eol: "\r\n" | "\n" = text.includes("\r\n") ? "\r\n" : "\n"
  const lines = text.replace(/\r\n/g, "\n").split("\n")
  return { eol, lines }
}

function expectedNewLines(hunk: DiffHunk): string[] {
  return hunk.lines.flatMap((line) => (line.kind === " " || line.kind === "+" ? [line.text] : []))
}

function restoredOldLines(hunk: DiffHunk): string[] {
  return hunk.lines.flatMap((line) => (line.kind === " " || line.kind === "-" ? [line.text] : []))
}

function matchesAt(haystack: readonly string[], startIndex: number, needle: readonly string[]): boolean {
  if (startIndex < 0 || startIndex + needle.length > haystack.length) return false
  for (let i = 0; i < needle.length; i++) {
    if (haystack[startIndex + i] !== needle[i]) return false
  }
  return true
}

function findHunkMatchIndex(lines: readonly string[], targetIndex: number, needle: readonly string[]): number | undefined {
  if (needle.length === 0) return Math.max(0, Math.min(lines.length, targetIndex))
  if (matchesAt(lines, targetIndex, needle)) return targetIndex

  const maxOffset = 30
  for (let delta = 1; delta <= maxOffset; delta++) {
    if (matchesAt(lines, targetIndex - delta, needle)) return targetIndex - delta
    if (matchesAt(lines, targetIndex + delta, needle)) return targetIndex + delta
  }
  return undefined
}

/**
 * Reconstructs pre-turn text for a single file by inverting unified diff hunks against the current file text.
 * Returns undefined if later edits conflict with the patch context.
 */
export function reverseUnifiedPatch(currentText: string, patch: string): string | undefined {
  const hunks = parseUnifiedHunks(patch)
  if (hunks.length === 0) return undefined

  const { eol, lines } = splitLinesPreservingEol(currentText)
  const working = [...lines]
  let lineShift = 0

  for (const hunk of hunks) {
    const newSlice = expectedNewLines(hunk)
    const oldSlice = restoredOldLines(hunk)
    const hint = Math.max(0, hunk.newStart - 1 + lineShift)
    const matchIndex = findHunkMatchIndex(working, hint, newSlice)

    if (matchIndex === undefined) return undefined

    working.splice(matchIndex, newSlice.length, ...oldSlice)
    lineShift += oldSlice.length - newSlice.length
  }

  return working.join(eol)
}

/** Extracts original content directly for a file deleted in a diff patch. */
export function extractDeletedFileContent(patch: string): string | undefined {
  const hunks = parseUnifiedHunks(patch)
  if (hunks.length === 0) return undefined
  const restored = hunks.flatMap((hunk) => restoredOldLines(hunk))
  return restored.join("\n")
}

export type FileRestoreApi = {
  readonly file: {
    readonly read: (input: { readonly path: string; readonly location?: { readonly directory?: string } }) => Promise<Uint8Array>
  }
  readonly experimental: {
    readonly file: {
      readonly write: (input: {
        readonly path: string
        readonly payload: Uint8Array | Blob
        readonly location?: { readonly directory?: string }
      }) => Promise<ExperimentalFileWriteOutput | void>
    }
  }
}

export type FileRestoreResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "added-unsupported" | "conflict" | "error"; readonly message?: string }

/** Restores a single modified or deleted file from a turn diff back to its pre-checkpoint content. */
export async function restoreSingleFileFromDiff(input: {
  readonly api: FileRestoreApi
  readonly directory: string
  readonly diff: FileDiffInfo
}): Promise<FileRestoreResult> {
  if (input.diff.status === "added") {
    return { ok: false, reason: "added-unsupported" }
  }

  const location = { directory: input.directory }

  if (input.diff.status === "deleted") {
    const recovered = extractDeletedFileContent(input.diff.patch)
    if (recovered === undefined) {
      return { ok: false, reason: "conflict" }
    }
    const writeErr = await input.api.experimental.file
      .write({ location, path: input.diff.file, payload: new TextEncoder().encode(recovered) })
      .then(() => undefined)
      .catch((error) => (error instanceof Error ? error : new Error(String(error))))
    return writeErr ? { ok: false, reason: "error", message: writeErr.message } : { ok: true }
  }

  const readRes = await input.api.file
    .read({ location, path: input.diff.file })
    .catch((error) => (error instanceof Error ? error : new Error(String(error))))

  if (readRes instanceof Error) {
    return { ok: false, reason: "error", message: readRes.message }
  }

  const currentText = new TextDecoder().decode(readRes)
  const revertedText = reverseUnifiedPatch(currentText, input.diff.patch)
  if (revertedText === undefined) {
    return { ok: false, reason: "conflict" }
  }

  const writeErr = await input.api.experimental.file
    .write({ location, path: input.diff.file, payload: new TextEncoder().encode(revertedText) })
    .then(() => undefined)
    .catch((error) => (error instanceof Error ? error : new Error(String(error))))

  return writeErr ? { ok: false, reason: "error", message: writeErr.message } : { ok: true }
}
