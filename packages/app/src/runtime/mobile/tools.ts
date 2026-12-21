import type { JsonValue, ToolContent } from "@opencode/client/promise"
import {
  getMobileNativeBridge,
  mobileNativeHttpFetch,
  parseJsonObject,
  readJsonBoolean,
  readJsonNumber,
  readJsonString,
  type JsonObject,
  type MobileNativeBridge,
} from "./bridge"
import { applyTextEdit, buildFileDiffStats } from "./diff"
import type { MobileToolDeclaration } from "./providers"

export type MobileToolMutationBackup = {
  readonly path: string
  readonly relativePath: string
  readonly existed: boolean
  readonly content: string
  readonly after: string
  readonly additions: number
  readonly deletions: number
}

export type MobileToolExecContext = {
  readonly directory: string
  readonly agent: "build" | "plan"
  readonly bridge?: MobileNativeBridge
  readonly requestPermission: (input: {
    readonly action: string
    readonly resources: readonly string[]
    readonly message: string
  }) => Promise<boolean>
  readonly recordBackup: (backup: MobileToolMutationBackup) => void
}

export type MobileToolExecResult = {
  readonly ok: boolean
  readonly outputText: string
  readonly content: readonly ToolContent[]
  readonly metadata: Record<string, JsonValue>
  readonly error?: { readonly type: string; readonly message: string }
}

const READ_TOOLS = new Set(["read", "glob", "grep", "list", "webfetch"])

export function mobileToolDeclarations(agent: "build" | "plan"): readonly MobileToolDeclaration[] {
  const all: readonly MobileToolDeclaration[] = [
    {
      name: "read",
      description: "Read a text file (numbered lines) or list a directory inside the iOS workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative or absolute path to file or directory." },
          offset: { type: "number", description: "1-based start line number (optional)." },
          limit: { type: "number", description: "Max lines to read (default 400)." },
        },
        required: ["path"],
      },
    },
    {
      name: "list",
      description: "List files and directories inside the specified path.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative or absolute directory path (default workspace root)." },
        },
        required: [],
      },
    },
    {
      name: "glob",
      description: "Find files matching a wildcard glob pattern (e.g. '**/*.ts', 'src/*') in the workspace.",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Glob pattern to match against workspace relative paths." },
        },
        required: ["pattern"],
      },
    },
    {
      name: "grep",
      description: "Search file contents matching a regular expression inside the workspace.",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Regular expression to search for." },
          path: { type: "string", description: "Optional subfolder path to restrict search." },
        },
        required: ["pattern"],
      },
    },
    {
      name: "write",
      description: "Create or overwrite a file in the iPhone workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative or absolute file path." },
          content: { type: "string", description: "Full UTF-8 file contents to write." },
        },
        required: ["path", "content"],
      },
    },
    {
      name: "edit",
      description: "Edit an existing file on iPhone by replacing exact oldString with newString.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative or absolute file path." },
          oldString: { type: "string", description: "Exact existing text to replace." },
          newString: { type: "string", description: "Replacement text." },
          replaceAll: { type: "boolean", description: "Replace all occurrences (default false)." },
        },
        required: ["path", "oldString", "newString"],
      },
    },
    {
      name: "mkdir",
      description: "Create a directory and parent directories on iPhone.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Directory path to create." },
        },
        required: ["path"],
      },
    },
    {
      name: "delete",
      description: "Delete a file or empty directory in the workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File or directory path to delete." },
        },
        required: ["path"],
      },
    },
    {
      name: "webfetch",
      description: "Fetch content from an HTTP/HTTPS URL and return clean readable text.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "URL to fetch." },
        },
        required: ["url"],
      },
    },
  ]

  if (agent === "plan") return all.filter((tool) => READ_TOOLS.has(tool.name))

  return all
}

export function resolveWorkspacePath(directory: string, inputPath: string) {
  const base = directory.replace(/\/+$/, "") || "/"
  const raw = inputPath.trim()

  if (!raw || raw === ".") return base

  if (raw.startsWith("/")) return raw

  const clean = raw.replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+/, "")

  return base === "/" ? `/${clean}` : `${base}/${clean}`
}

export function toRelativePath(directory: string, absolutePath: string) {
  const base = directory.replace(/\/+$/, "")

  if (absolutePath === base) return "."

  if (absolutePath.startsWith(`${base}/`)) return absolutePath.slice(base.length + 1)

  return absolutePath
}

function globToRegExp(pattern: string) {
  const normalized = pattern.trim().replaceAll("\\", "/").replace(/^\.\//, "")
  let regex = "^"

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!

    if (ch === "*") {
      if (normalized[i + 1] === "*") {
        if (normalized[i + 2] === "/") {
          regex += "(?:.*/)?"
          i += 2
          continue
        }

        regex += ".*"
        i += 1
        continue
      }

      regex += "[^/]*"
      continue
    }

    if (ch === "?") {
      regex += "[^/]"
      continue
    }

    regex += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  }

  return new RegExp(`${regex}$`)
}

function decodeArgsRecord(rawArgs: string): JsonObject {
  return parseJsonObject(rawArgs || "{}") ?? {}
}

function argString(args: JsonObject, key: string) {
  return readJsonString(args, key) ?? ""
}

function argNumber(args: JsonObject, key: string) {
  return readJsonNumber(args, key)
}

function argBoolean(args: JsonObject, key: string) {
  return readJsonBoolean(args, key)
}

function failTool(message: string): MobileToolExecResult {
  return {
    ok: false,
    outputText: message,
    content: [{ type: "text", text: message }],
    metadata: {},
    error: { type: "tool.error", message },
  }
}

function okTool(outputText: string, metadata: Record<string, JsonValue> = {}): MobileToolExecResult {
  return {
    ok: true,
    outputText,
    content: [{ type: "text", text: outputText }],
    metadata,
  }
}

export async function executeMobileTool(
  name: string,
  rawArgs: string,
  ctx: MobileToolExecContext,
): Promise<MobileToolExecResult> {
  const bridge = ctx.bridge ?? getMobileNativeBridge()

  if (!bridge) return failTool("Native iOS filesystem bridge is not available")

  if (ctx.agent === "plan" && !READ_TOOLS.has(name)) {
    return failTool(`Tool "${name}" is disabled in Plan mode (read-only).`)
  }

  const args = decodeArgsRecord(rawArgs)

  if (name === "list") {
    const reqPath = argString(args, "path") || "."
    const abs = resolveWorkspacePath(ctx.directory, reqPath)

    try {
      const listed = await bridge.listDir({ path: abs })

      const text =
        listed.entries.length === 0
          ? "(empty directory)"
          : listed.entries.map((entry) => (entry.type === "directory" ? `${entry.name}/` : entry.name)).join("\n")

      return okTool(text, { count: listed.entries.length })
    } catch (error) {
      return failTool(error instanceof Error ? error.message : String(error))
    }
  }

  if (name === "read") {
    const reqPath = argString(args, "path")

    if (!reqPath) return failTool("Missing required parameter: path")

    const abs = resolveWorkspacePath(ctx.directory, reqPath)
    const rel = toRelativePath(ctx.directory, abs)

    if (/\.env(?:\.|$)/i.test(rel) && !rel.endsWith(".env.example")) {
      const allowed = await ctx.requestPermission({
        action: "read",
        resources: [rel],
        message: `Allow agent to read ${rel}?`,
      })

      if (!allowed) return failTool(`Permission denied reading ${rel}`)
    }

    try {
      const info = await bridge.stat({ path: abs })

      if (!info.exists) return failTool(`File not found: ${reqPath}`)

      if (info.type === "directory") {
        const listed = await bridge.listDir({ path: abs })
        const lines = listed.entries.map((item) => (item.type === "directory" ? `${item.name}/` : item.name))

        return okTool(lines.join("\n") || "(empty directory)")
      }

      const file = await bridge.readFile({ path: abs })

      if (file.binary) return okTool(`[Binary file ${rel} (${file.size} bytes)]`)

      const lines = (file.content ?? "").replaceAll("\r\n", "\n").split("\n")
      const offset = Math.max(1, Math.floor(argNumber(args, "offset") ?? 1))
      const limit = Math.min(2000, Math.max(1, Math.floor(argNumber(args, "limit") ?? 400)))
      const slice = lines.slice(offset - 1, offset - 1 + limit)
      const numbered = slice.map((line, index) => `${offset + index}: ${line}`).join("\n")
      const footer = offset - 1 + slice.length < lines.length ? `\n\n[Showing lines ${offset}-${offset - 1 + slice.length} of ${lines.length}]` : ""

      return okTool(`${numbered}${footer}`, { loaded: [abs] })
    } catch (error) {
      return failTool(error instanceof Error ? error.message : String(error))
    }
  }

  if (name === "glob") {
    const pattern = argString(args, "pattern") || "*"

    try {
      const found = await bridge.findFiles({ root: ctx.directory, type: "file", limit: 1500 })
      const matcher = globToRegExp(pattern)
      const matched = found.entries.filter((entry) => matcher.test(entry.path))
      const text = matched.length === 0 ? "(no matches)" : matched.map((entry) => entry.path).join("\n")

      return okTool(text, { count: matched.length })
    } catch (error) {
      return failTool(error instanceof Error ? error.message : String(error))
    }
  }

  if (name === "grep") {
    const pattern = argString(args, "pattern")

    if (!pattern) return failTool("Missing required parameter: pattern")

    const subpath = argString(args, "path")
    const root = subpath ? resolveWorkspacePath(ctx.directory, subpath) : ctx.directory

    try {
      const res = await bridge.grepFiles({ root, pattern, limit: 150 })

      const text =
        res.matches.length === 0
          ? "(no matches)"
          : res.matches.map((item) => `${item.path}:${item.line}: ${item.text}`).join("\n")

      return okTool(text, { matches: res.matches.length })
    } catch (error) {
      return failTool(error instanceof Error ? error.message : String(error))
    }
  }

  if (name === "write") {
    const reqPath = argString(args, "path")

    if (!reqPath) return failTool("Missing required parameter: path")

    const content = argString(args, "content")
    const abs = resolveWorkspacePath(ctx.directory, reqPath)
    const rel = toRelativePath(ctx.directory, abs)

    try {
      const beforeStat = await bridge.stat({ path: abs })

      const beforeText =
        beforeStat.exists && beforeStat.type === "file" ? ((await bridge.readFile({ path: abs })).content ?? "") : ""

      await bridge.writeFile({ path: abs, content })
      const diff = buildFileDiffStats(rel, beforeText, content)

      ctx.recordBackup({
        path: abs,
        relativePath: rel,
        existed: beforeStat.exists,
        content: beforeText,
        after: content,
        additions: diff.additions,
        deletions: diff.deletions,
      })

      return okTool(`Wrote ${rel} (${content.length} chars)`, { filediff: diff })
    } catch (error) {
      return failTool(error instanceof Error ? error.message : String(error))
    }
  }

  if (name === "edit") {
    const reqPath = argString(args, "path")

    if (!reqPath) return failTool("Missing required parameter: path")

    const oldString = argString(args, "oldString")
    const newString = argString(args, "newString")
    const replaceAll = argBoolean(args, "replaceAll") ?? false
    const abs = resolveWorkspacePath(ctx.directory, reqPath)
    const rel = toRelativePath(ctx.directory, abs)

    try {
      const info = await bridge.stat({ path: abs })

      if (!info.exists || info.type !== "file") return failTool(`File not found: ${reqPath}`)

      const current = await bridge.readFile({ path: abs })

      if (current.binary) return failTool(`Cannot edit binary file: ${rel}`)

      const beforeText = current.content ?? ""
      const applied = applyTextEdit(beforeText, oldString, newString, replaceAll)

      if (!applied.ok) return failTool(applied.reason)

      await bridge.writeFile({ path: abs, content: applied.next })
      const diff = buildFileDiffStats(rel, beforeText, applied.next)

      ctx.recordBackup({
        path: abs,
        relativePath: rel,
        existed: true,
        content: beforeText,
        after: applied.next,
        additions: diff.additions,
        deletions: diff.deletions,
      })

      return okTool(`Edited ${rel} (${applied.count} replacement${applied.count === 1 ? "" : "s"})`, { filediff: diff })
    } catch (error) {
      return failTool(error instanceof Error ? error.message : String(error))
    }
  }

  if (name === "mkdir") {
    const reqPath = argString(args, "path")

    if (!reqPath) return failTool("Missing required parameter: path")

    const abs = resolveWorkspacePath(ctx.directory, reqPath)

    try {
      await bridge.mkdir({ path: abs })

      return okTool(`Created directory ${toRelativePath(ctx.directory, abs)}`)
    } catch (error) {
      return failTool(error instanceof Error ? error.message : String(error))
    }
  }

  if (name === "delete") {
    const reqPath = argString(args, "path")

    if (!reqPath) return failTool("Missing required parameter: path")

    const abs = resolveWorkspacePath(ctx.directory, reqPath)
    const rel = toRelativePath(ctx.directory, abs)

    const allowed = await ctx.requestPermission({
      action: "delete",
      resources: [rel],
      message: `Allow agent to delete ${rel}?`,
    })

    if (!allowed) return failTool(`Permission denied deleting ${rel}`)

    try {
      const info = await bridge.stat({ path: abs })

      if (!info.exists) return failTool(`Path does not exist: ${reqPath}`)

      const beforeText = info.type === "file" ? ((await bridge.readFile({ path: abs })).content ?? "") : ""

      await bridge.deletePath({ path: abs })
      const diff = buildFileDiffStats(rel, beforeText, "")

      if (info.type === "file") {
        ctx.recordBackup({
          path: abs,
          relativePath: rel,
          existed: true,
          content: beforeText,
          after: "",
          additions: diff.additions,
          deletions: diff.deletions,
        })
      }

      return okTool(`Deleted ${rel}`, { filediff: diff })
    } catch (error) {
      return failTool(error instanceof Error ? error.message : String(error))
    }
  }

  if (name === "webfetch") {
    const url = argString(args, "url")

    if (!url || (!url.startsWith("http://") && !url.startsWith("https://"))) {
      return failTool("Invalid URL; must start with http:// or https://")
    }

    try {
      const res = await mobileNativeHttpFetch(url, { method: "GET", headers: { accept: "text/html,application/json,text/plain" } })
      const raw = await res.text()

      const cleaned = raw
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 16_000)

      return okTool(cleaned || "(empty response)", { status: res.status })
    } catch (error) {
      return failTool(error instanceof Error ? error.message : String(error))
    }
  }

  return failTool(`Unknown tool: ${name}`)
}
