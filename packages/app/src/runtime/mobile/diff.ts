const normalizeText = (value: string) =>
  value
    .replaceAll("\r\n", "\n")
    .replaceAll("‘", "'")
    .replaceAll("’", "'")
    .replaceAll("“", '"')
    .replaceAll("”", '"')
    .replace(/[‐‑‒–—―−]/g, "-")

export type EditApplyResult =
  | { readonly ok: true; readonly next: string; readonly count: number }
  | { readonly ok: false; readonly reason: string }

/** Apply an exact or whitespace/quote-tolerant line replacement matching the desktop `edit` tool semantics. */
export function applyTextEdit(content: string, oldString: string, newString: string, replaceAll = false): EditApplyResult {
  if (oldString === newString) return { ok: false, reason: "oldString and newString must differ" }

  const usesCrlf = content.includes("\r\n") && !oldString.includes("\r\n")
  const normalizedOld = usesCrlf ? oldString.replaceAll("\n", "\r\n") : oldString
  const normalizedNew = usesCrlf ? newString.replaceAll("\n", "\r\n") : newString

  const directIndex = content.indexOf(normalizedOld)

  if (directIndex !== -1) {
    if (!replaceAll) {
      const second = content.indexOf(normalizedOld, directIndex + normalizedOld.length)

      if (second !== -1) {
        return { ok: false, reason: "Found multiple matches for oldString; provide more context or set replaceAll" }
      }

      const next =
        content.slice(0, directIndex) + normalizedNew + content.slice(directIndex + normalizedOld.length)

      return { ok: true, next, count: 1 }
    }

    const parts = content.split(normalizedOld)

    return { ok: true, next: parts.join(normalizedNew), count: parts.length - 1 }
  }

  // Fallback: trimmed-end normalized line block matching when punctuation or trailing spaces drift slightly.
  const sourceLines = content.replaceAll("\r\n", "\n").split("\n")
  const targetLines = oldString.replaceAll("\r\n", "\n").split("\n")
  const matches: number[] = []

  for (let start = 0; start <= sourceLines.length - targetLines.length; start++) {
    let matched = true

    for (let offset = 0; offset < targetLines.length; offset++) {
      if (normalizeText(sourceLines[start + offset]!.trimEnd()) !== normalizeText(targetLines[offset]!.trimEnd())) {
        matched = false
        break
      }
    }

    if (matched) matches.push(start)
  }

  if (matches.length === 0) return { ok: false, reason: "oldString not found in file" }

  if (!replaceAll && matches.length > 1) {
    return { ok: false, reason: "Found multiple matches for oldString; provide more context or set replaceAll" }
  }

  const replacementLines = newString.replaceAll("\r\n", "\n").split("\n")
  const out: string[] = []
  let cursor = 0

  for (const start of replaceAll ? matches : [matches[0]!]) {
    if (start < cursor) continue

    while (cursor < start) {
      out.push(sourceLines[cursor]!)
      cursor += 1
    }

    out.push(...replacementLines)
    cursor += targetLines.length
  }

  while (cursor < sourceLines.length) {
    out.push(sourceLines[cursor]!)
    cursor += 1
  }

  const eol = content.includes("\r\n") ? "\r\n" : "\n"

  return { ok: true, next: out.join(eol), count: replaceAll ? matches.length : 1 }
}

/** Build a compact unified diff + line change stats for session-ui FileDiff cards without external dependencies. */
export function buildFileDiffStats(file: string, before: string, after: string) {
  const beforeLines = before === "" ? [] : before.replaceAll("\r\n", "\n").split("\n")
  const afterLines = after === "" ? [] : after.replaceAll("\r\n", "\n").split("\n")

  let prefix = 0

  while (prefix < beforeLines.length && prefix < afterLines.length && beforeLines[prefix] === afterLines[prefix]) {
    prefix += 1
  }

  let suffix = 0

  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1
  }

  const removed = beforeLines.slice(prefix, beforeLines.length - suffix)
  const added = afterLines.slice(prefix, afterLines.length - suffix)

  const patchLines = [
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${prefix + 1},${removed.length} +${prefix + 1},${added.length} @@`,
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ]

  const status: "added" | "deleted" | "modified" =
    before === "" ? "added" : after === "" ? "deleted" : "modified"

  return {
    file,
    before,
    after,
    additions: added.length,
    deletions: removed.length,
    patch: patchLines.join("\n"),
    status,
  }
}
