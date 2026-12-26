import { applyPatch } from "diff"

export interface ExtractedWebsite {
  readonly id: string
  readonly title: string
  readonly url: string
  readonly html: string
  readonly source: "markdown" | "write" | "edit" | "patch"
  readonly filePath?: string
}

const FENCE_RE = /```([a-zA-Z0-9_-]*)[ \t]*\r?\n([\s\S]*?)```/g
const RAW_HTML_DOC_RE = /(<!DOCTYPE\s+html[\s\S]*?<\/html>|<html\b[^>]*>[\s\S]*?<\/html>)/i
const HTML_TAG_SIGNAL_RE = /<(?:!DOCTYPE\s+html|html|head|body|main|section|header|nav|footer|article|div|form|table|canvas|svg|button|h1)\b/i
const TITLE_TAG_RE = /<title\b[^>]*>([\s\S]*?)<\/title>/i

function cleanTitle(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback
  const cleaned = raw.replace(/\s+/g, " ").trim().slice(0, 64)
  return cleaned || fallback
}

function slugifyUrlSegment(text: string): string {
  const ascii = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
  return ascii || "preview"
}

function looksRenderableHtml(code: string): boolean {
  const trimmed = code.trim()
  if (trimmed.length < 40) return false
  return HTML_TAG_SIGNAL_RE.test(trimmed)
}

function wrapHtmlDocument(rawHtml: string, extraCss: string[], extraJs: string[], fallbackTitle: string): string {
  const trimmed = rawHtml.trim()
  const hasDocShell = /<!DOCTYPE\s+html/i.test(trimmed) || /<html\b/i.test(trimmed)

  let doc = hasDocShell
    ? trimmed
    : [
        "<!DOCTYPE html>",
        '<html lang="en">',
        "<head>",
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${fallbackTitle}</title>`,
        "</head>",
        "<body>",
        trimmed,
        "</body>",
        "</html>",
      ].join("\n")

  if (extraCss.length > 0) {
    const styleBlock = `<style>\n${extraCss.join("\n\n")}\n</style>`
    if (/<\/head>/i.test(doc)) {
      doc = doc.replace(/<\/head>/i, `${styleBlock}\n</head>`)
    } else if (/<body\b/i.test(doc)) {
      doc = doc.replace(/<body\b/i, `<head>\n${styleBlock}\n</head>\n<body`)
    } else {
      doc = `${styleBlock}\n${doc}`
    }
  }

  if (extraJs.length > 0) {
    const scriptBlock = `<script>\n${extraJs.join("\n\n")}\n</script>`
    if (/<\/body>/i.test(doc)) {
      doc = doc.replace(/<\/body>/i, `${scriptBlock}\n</body>`)
    } else if (/<\/html>/i.test(doc)) {
      doc = doc.replace(/<\/html>/i, `${scriptBlock}\n</html>`)
    } else {
      doc = `${doc}\n${scriptBlock}`
    }
  }

  return doc
}

/** Extracts a live HTML website (plus companion CSS/JS fences) from an assistant Markdown message. */
export function extractWebsiteFromAssistantText(
  text: string,
  partID: string,
  streaming = false,
): ExtractedWebsite | undefined {
  if (!text || !text.includes("<")) return undefined
  if (!text.includes("```") && !RAW_HTML_DOC_RE.test(text)) return undefined

  let htmlCandidate: string | undefined
  let candidateIsWidget = false
  const extraCss: string[] = []
  const extraJs: string[] = []

  const fences = Array.from(text.matchAll(FENCE_RE))
  for (const match of fences) {
    const lang = (match[1] || "").trim().toLowerCase()
    const body = (match[2] || "").trim()
    if (!body) continue

    if (lang === "html" || lang === "htm") {
      if (looksRenderableHtml(body)) {
        htmlCandidate = body
        candidateIsWidget = false
      }
      continue
    }

    if (lang === "widget" || lang === "html-widget" || lang === "interactive" || lang === "card") {
      if (looksRenderableHtml(body)) {
        htmlCandidate = body
        candidateIsWidget = true
      }
      continue
    }

    if (!lang && looksRenderableHtml(body) && (/<!DOCTYPE\s+html/i.test(body) || /<html\b/i.test(body))) {
      htmlCandidate = body
      candidateIsWidget = false
      continue
    }

    if (lang === "css") {
      extraCss.push(body)
      continue
    }

    if (lang === "js" || lang === "javascript") {
      extraJs.push(body)
    }
  }

  if (!htmlCandidate && !streaming) {
    const rawMatch = RAW_HTML_DOC_RE.exec(text)
    if (rawMatch?.[1] && looksRenderableHtml(rawMatch[1])) {
      htmlCandidate = rawMatch[1].trim()
    }
  }

  if (!htmlCandidate) return undefined

  // Skip combining redundant style/script if HTML already contains its own closing tags and same blocks inline
  const cssToInject = extraCss.filter((snippet) => !htmlCandidate.includes(snippet))
  const jsToInject = extraJs.filter((snippet) => !htmlCandidate.includes(snippet))
  const defaultTitle = candidateIsWidget ? "Interactive Widget" : "Generated Website"
  const parsedTitle = cleanTitle(TITLE_TAG_RE.exec(htmlCandidate)?.[1], defaultTitle)
  const fullHtml = wrapHtmlDocument(htmlCandidate, cssToInject, jsToInject, parsedTitle)
  const slug = slugifyUrlSegment(parsedTitle)

  return {
    id: `site-md:${partID}`,
    title: parsedTitle,
    url: `http://localhost:3000/${slug}`,
    html: fullHtml,
    source: "markdown",
  }
}

function normalizeRelAssetPath(rawPath: string): string {
  return rawPath
    .replaceAll("\\", "/")
    .replace(/^\.\//, "")
    .replace(/^\//, "")
    .toLowerCase()
}

/** Resolves relative CSS `<link>` and JS `<script src>` tags against known workspace/session assets. */
export function inlineReferencedLocalAssets(
  rawHtml: string,
  lookupAsset: (refPath: string) => string | undefined,
): string {
  let out = rawHtml

  out = out.replace(
    /<link\b[^>]*rel=["']?stylesheet["']?[^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
    (fullTag, href: string) => {
      if (/^(?:https?:|data:|\/\/)/i.test(href.trim())) return fullTag
      const css = lookupAsset(href.trim())
      if (!css) return fullTag
      return `<style data-inlined="${href}">\n${css}\n</style>`
    },
  )

  out = out.replace(
    /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']?stylesheet["']?[^>]*\/?>/gi,
    (fullTag, href: string) => {
      if (/^(?:https?:|data:|\/\/)/i.test(href.trim())) return fullTag
      const css = lookupAsset(href.trim())
      if (!css) return fullTag
      return `<style data-inlined="${href}">\n${css}\n</style>`
    },
  )

  out = out.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (fullTag, _before: string, src: string) => {
      if (/^(?:https?:|data:|\/\/)/i.test(src.trim())) return fullTag
      const js = lookupAsset(src.trim())
      if (!js) return fullTag
      return `<script data-inlined="${src}">\n${js}\n</script>`
    },
  )

  return out
}

/** Extracts added full file text from a unified diff when the file was created from scratch. */
export function extractNewFileFromPatch(patch: string): string | undefined {
  const hunkStart = /@@\s+-0,0\s+\+1(?:,\d+)?\s+@@(?:\r?\n)([\s\S]*)$/.exec(patch)
  if (!hunkStart?.[1]) return undefined

  const lines: string[] = []
  for (const line of hunkStart[1].split(/\r?\n/)) {
    if (line.startsWith("+")) {
      lines.push(line.slice(1))
      continue
    }
    if (line.startsWith("\\ No newline at end of file")) continue
    if (line.startsWith("diff ") || line.startsWith("--- ") || line.startsWith("+++ ")) break
  }

  return lines.length > 0 ? lines.join("\n") : undefined
}

/** Resolves full file contents from a patch metadata entry, including new-file diffs and edits over cached session content. */
export function resolvePatchedFileContent(input: {
  readonly after?: string
  readonly patch?: string
  readonly previousContent?: string
}): string | undefined {
  if (input.after) return input.after
  if (!input.patch) return undefined

  const fromNewFile = extractNewFileFromPatch(input.patch)
  if (fromNewFile) return fromNewFile

  if (input.previousContent) {
    const applied = applyPatch(input.previousContent, input.patch)
    if (typeof applied === "string") return applied
  }

  return undefined
}

export function extractWebsiteFromHtmlFile(input: {
  readonly id: string
  readonly filePath: string
  readonly htmlContent: string
  readonly source: "write" | "edit" | "patch"
  readonly lookupAsset?: (refPath: string) => string | undefined
}): ExtractedWebsite | undefined {
  if (!/\.html?$/i.test(input.filePath)) return undefined
  if (!looksRenderableHtml(input.htmlContent)) return undefined

  const resolvedHtml = input.lookupAsset
    ? inlineReferencedLocalAssets(input.htmlContent, input.lookupAsset)
    : input.htmlContent
  const baseName = input.filePath.replaceAll("\\", "/").split("/").pop() || "index.html"
  const parsedTitle = cleanTitle(TITLE_TAG_RE.exec(resolvedHtml)?.[1], baseName)
  const fullHtml = wrapHtmlDocument(resolvedHtml, [], [], parsedTitle)
  const cleanRel = normalizeRelAssetPath(baseName)

  return {
    id: input.id,
    title: parsedTitle,
    url: `http://localhost:3000/${cleanRel}`,
    html: fullHtml,
    source: input.source,
    filePath: input.filePath,
  }
}
