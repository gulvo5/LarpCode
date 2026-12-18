import fsSync from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect, Option, Schema } from "effect"
import { resolveOpencodeConfigDir } from "./tui-sync"

export function stripJsoncToJson(input: string): string {
  let out = ""
  let inString = false
  let escaped = false
  let i = 0

  while (i < input.length) {
    const ch = input[i]
    const next = input[i + 1]

    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
        i++
        continue
      }
      if (ch === "\\") {
        escaped = true
        i++
        continue
      }
      if (ch === '"') inString = false
      i++
      continue
    }

    if (ch === '"') {
      inString = true
      out += ch
      i++
      continue
    }

    if (ch === "/" && next === "/") {
      while (i < input.length && input[i] !== "\n") i++
      continue
    }

    if (ch === "/" && next === "*") {
      i += 2
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) i++
      i += 2
      continue
    }

    out += ch
    i++
  }

  let noTrailing = ""
  inString = false
  escaped = false

  for (let j = 0; j < out.length; j++) {
    const ch = out[j]

    if (inString) {
      noTrailing += ch
      if (escaped) {
        escaped = false
        continue
      }
      if (ch === "\\") {
        escaped = true
        continue
      }
      if (ch === '"') inString = false
      continue
    }

    if (ch === '"') {
      inString = true
      noTrailing += ch
      continue
    }

    if (ch === ",") {
      let k = j + 1
      while (k < out.length && /\s/.test(out[k])) k++
      if (out[k] === "}" || out[k] === "]") continue
    }

    noTrailing += ch
  }

  return noTrailing.trim() || "{}"
}

const decodeJsonConfigText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)))
const decodeJsonObject = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json))

export function toJsonMap(value: Schema.Json | undefined): Map<string, Schema.Json> {
  if (value === undefined) return new Map<string, Schema.Json>()

  const decoded = decodeJsonObject(value)

  return Option.isSome(decoded) ? new Map(Object.entries(decoded.value)) : new Map<string, Schema.Json>()
}

/** Reads, mutates, and atomically writes the global opencode.jsonc / opencode.json file. */
export const updateGlobalOpencodeConfig = (
  updater: (rootMap: Map<string, Schema.Json>) => void,
): Effect.Effect<{ readonly path: string }, Error> =>
  Effect.tryPromise({
    try: async () => {
      const configDir = resolveOpencodeConfigDir()
      await fs.mkdir(configDir, { recursive: true })
      const jsoncPath = path.join(configDir, "opencode.jsonc")
      const jsonPath = path.join(configDir, "opencode.json")
      const targetPath = fsSync.existsSync(jsoncPath) ? jsoncPath : fsSync.existsSync(jsonPath) ? jsonPath : jsoncPath

      const raw = await fs.readFile(targetPath, "utf8").catch(() => "{}")
      const cleaned = stripJsoncToJson(raw)
      const decoded = decodeJsonConfigText(cleaned)
      const rootMap = new Map<string, Schema.Json>(Option.isSome(decoded) ? Object.entries(decoded.value) : [])

      updater(rootMap)

      const tmpPath = `${targetPath}.tmp`
      await fs.writeFile(tmpPath, JSON.stringify(Object.fromEntries(rootMap), null, 2) + "\n", "utf8")
      await fs.rename(tmpPath, targetPath)

      return { path: targetPath }
    },
    catch: (error) => new Error(error instanceof Error ? error.message : String(error)),
  })

/** Normalizes an HTTP/HTTPS origin string without trailing API suffix, falling back safely. */
export function normalizeHttpRoot(raw: string | undefined, fallback: string): string {
  const candidate = raw?.trim() || fallback
  if (!URL.canParse(candidate)) return fallback
  const parsed = new URL(candidate)
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return fallback
  parsed.pathname = parsed.pathname.replace(/\/+(?:api\/v1|v1|api)\/?$/, "")
  parsed.search = ""
  parsed.hash = ""
  return parsed.toString().replace(/\/+$/, "")
}
