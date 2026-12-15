import { Effect, Option, Schema } from "effect"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

export type SyncTuiAppearanceInput = {
  themeJson: string
  themeMode?: "dark" | "light"
  asciiWordmark?: string
}

export function resolveOpencodeConfigDir(): string {
  const xdgConfig = process.env.XDG_CONFIG_HOME?.trim()
  if (xdgConfig) return path.join(xdgConfig, "opencode")
  return path.join(os.homedir(), ".config", "opencode")
}

const partialCliConfigSchema = Schema.Record(Schema.String, Schema.Json)
const cliThemeRecordSchema = Schema.Record(Schema.String, Schema.Json)
const decodeCliConfig = Schema.decodeUnknownOption(Schema.fromJsonString(partialCliConfigSchema))
const decodeCliTheme = Schema.decodeUnknownOption(cliThemeRecordSchema)

export function syncTuiAppearance(input: SyncTuiAppearanceInput): Effect.Effect<{ path: string }, Error> {
  return Effect.tryPromise({
    try: async () => {
      const configDir = resolveOpencodeConfigDir()
      const themesDir = path.join(configDir, "themes")
      await fs.mkdir(themesDir, { recursive: true })

      const themePath = path.join(themesDir, "larpcode-custom.json")
      await fs.writeFile(themePath, input.themeJson, "utf8")

      const cliPath = path.join(configDir, "cli.json")
      const existingRaw = await fs.readFile(cliPath, "utf8").catch(() => "")
      const decoded = existingRaw ? decodeCliConfig(existingRaw) : Option.none()
      const current = Option.isSome(decoded) ? decoded.value : {}

      const decodedTheme = "theme" in current ? decodeCliTheme(current.theme) : Option.none()
      const prevTheme = Option.isSome(decodedTheme) ? decodedTheme.value : {}

      const nextTheme = input.themeMode
        ? { ...prevTheme, name: "larpcode-custom", mode: input.themeMode }
        : { ...prevTheme, name: "larpcode-custom" }

      const nextConfig = input.asciiWordmark
        ? { ...current, theme: nextTheme, asciiWordmark: input.asciiWordmark }
        : { ...current, theme: nextTheme }

      await fs.writeFile(cliPath, JSON.stringify(nextConfig, null, 2) + "\n", "utf8")
      return { path: themePath }
    },
    catch: (error) => new Error(error instanceof Error ? error.message : String(error)),
  })
}
