export * as GeminiProvider from "./provider.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Schema } from "effect"
import { spawn } from "node:child_process"
import { Model } from "../../../model.js"
import { Integration } from "../../../integration.js"
import { Provider } from "../../../provider.js"
import { GeminiRuntime } from "./runtime.js"

export const ID = Provider.ID.geminiCli
export const INTEGRATION_ID = Integration.ID.make(ID)
export const PACKAGE = "@opencode/gemini-agent"

const DEFAULT_CONTEXT = 1_048_576
const DEFAULT_OUTPUT = 65_536

export interface GeminiModelSpec {
  readonly id: string
  readonly name: string
  readonly family: string
  readonly releaseDate: string
  readonly description?: string
  readonly context: number
  readonly output: number
}

const CURATED_MODELS: readonly GeminiModelSpec[] = [
  {
    id: "auto",
    name: "Auto (Gemini Engine)",
    family: "gemini-auto",
    releaseDate: "2026-09-02",
    description: "Automatically routes between Gemini Pro and Flash based on the task",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
  {
    id: "gemini-3.8-flash",
    name: "Gemini 3.8 Flash",
    family: "gemini-flash",
    releaseDate: "2026-09-02",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
  {
    id: "gemini-3.1-pro-preview",
    name: "Gemini 3.1 Pro",
    family: "gemini-pro",
    releaseDate: "2026-02-19",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
  {
    id: "gemini-3.5-flash",
    name: "Gemini 3.5 Flash",
    family: "gemini-flash",
    releaseDate: "2026-05-19",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
  {
    id: "gemini-3-pro-preview",
    name: "Gemini 3 Pro",
    family: "gemini-pro",
    releaseDate: "2025-11-18",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
  {
    id: "gemini-3-flash-preview",
    name: "Gemini 3 Flash",
    family: "gemini-flash",
    releaseDate: "2025-12-17",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
  {
    id: "gemini-3.5-flash-lite",
    name: "Gemini 3.5 Flash Lite",
    family: "gemini-flash-lite",
    releaseDate: "2026-07-21",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
  {
    id: "gemini-3.1-flash-lite",
    name: "Gemini 3.1 Flash Lite",
    family: "gemini-flash-lite",
    releaseDate: "2026-05-07",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
  {
    id: "gemini-2.5-pro",
    name: "Gemini 2.5 Pro",
    family: "gemini-pro",
    releaseDate: "2025-06-17",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
  {
    id: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash",
    family: "gemini-flash",
    releaseDate: "2025-06-17",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
]

const CURATED_BY_ID = new Map(CURATED_MODELS.map((spec) => [spec.id, spec]))

function inferFamily(id: string): string {
  if (id === "auto" || id.startsWith("auto-")) return "gemini-auto"
  if (id.includes("flash-lite")) return "gemini-flash-lite"
  if (id.includes("flash")) return "gemini-flash"
  return "gemini-pro"
}

const CliModelListSchema = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      modelId: Schema.optional(Schema.String),
      id: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
      displayName: Schema.optional(Schema.String),
      description: Schema.optional(Schema.String),
      contextLimits: Schema.optional(
        Schema.Struct({
          inputTokens: Schema.optional(Schema.Finite),
          outputTokens: Schema.optional(Schema.Finite),
        }),
      ),
    }),
  ),
)

function formatModelDisplayName(id: string, rawName: string): string {
  const cleaned = rawName.trim()
  if (id === "auto") return "Auto (Gemini Engine)"
  if (cleaned && cleaned !== id) return cleaned
  return id
    .split("-")
    .map((part) => (part === "pro" || part === "flash" || part === "lite" || part === "preview" ? part[0].toUpperCase() + part.slice(1) : part === "gemini" ? "Gemini" : part))
    .join(" ")
}

function parseCliModelsOutput(stdout: string): GeminiModelSpec[] {
  const start = stdout.indexOf("[")
  const end = stdout.lastIndexOf("]")
  if (start === -1 || end <= start) return []

  const decoded = Option.getOrUndefined(Schema.decodeUnknownOption(CliModelListSchema)(stdout.slice(start, end + 1)))
  if (!decoded) return []

  const seen = new Set<string>()
  const parsed: GeminiModelSpec[] = []
  for (const row of decoded) {
    const id = (row.modelId ?? row.id ?? "").trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const context =
      typeof row.contextLimits?.inputTokens === "number" && row.contextLimits.inputTokens > 0
        ? Math.floor(row.contextLimits.inputTokens)
        : DEFAULT_CONTEXT
    const output =
      typeof row.contextLimits?.outputTokens === "number" && row.contextLimits.outputTokens > 0
        ? Math.floor(row.contextLimits.outputTokens)
        : DEFAULT_OUTPUT
    const known = CURATED_BY_ID.get(id)
    parsed.push({
      id,
      name: known?.name ?? formatModelDisplayName(id, row.displayName ?? row.name ?? id),
      family: known?.family ?? inferFamily(id),
      releaseDate: known?.releaseDate ?? "2026-09-02",
      ...((row.description?.trim() || known?.description)
        ? { description: row.description?.trim() || known?.description }
        : {}),
      context,
      output,
    })
  }
  return parsed
}

export function mergeCatalogModels(live: readonly GeminiModelSpec[]): readonly GeminiModelSpec[] {
  const byId = new Map<string, GeminiModelSpec>()
  for (const spec of CURATED_MODELS) byId.set(spec.id, spec)
  for (const spec of live) {
    const curated = byId.get(spec.id)
    byId.set(spec.id, curated ? { ...curated, context: spec.context, output: spec.output } : spec)
  }
  return [...byId.values()]
}

export async function fetchLiveCatalogModels(): Promise<readonly GeminiModelSpec[]> {
  const resolved = GeminiRuntime.resolveGeminiCommand()
  const stdout = await new Promise<string | undefined>((resolve) => {
    const child = spawn(resolved.command, [...resolved.prefixArgs, "models", "list", "--output-format", "json"], {
      shell: resolved.useShell,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: GeminiRuntime.geminiEnv(),
    })
    let out = ""
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {}
      resolve(undefined)
    }, 10_000)
    child.stdout?.setEncoding("utf8")
    child.stdout?.on("data", (chunk: string) => {
      out += chunk
    })
    child.on("error", () => {
      clearTimeout(timer)
      resolve(undefined)
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve(code === 0 ? out : undefined)
    })
  })
  if (!stdout) return CURATED_MODELS

  const live = parseCliModelsOutput(stdout)
  return mergeCatalogModels(live)
}

function toModelInfo(spec: GeminiModelSpec): Model.Info {
  const defaults = Model.Info.default(ID, Model.ID.make(spec.id))
  const releasedMs = Date.parse(spec.releaseDate)
  return {
    ...defaults,
    modelID: Model.ID.make(spec.id),
    canonical: Provider.ID.google,
    family: Model.Family.make(spec.family),
    name: spec.name,
    time: { released: Number.isFinite(releasedMs) ? releasedMs : 0 },
    limit: { context: spec.context, output: spec.output },
    capabilities: {
      tools: true,
      input: ["text", "image"],
      output: ["text"],
    },
    cost: [],
  }
}

export const register = Effect.fn("GeminiProvider.register")(function* (ctx: Context) {
  let models: readonly GeminiModelSpec[] = CURATED_MODELS

  yield* ctx.provider.transform((editor) => {
    editor.add({
      info: {
        id: ID,
        canonical: Provider.ID.google,
        integrationID: INTEGRATION_ID,
        name: "Google Gemini",
        activation: "enabled",
        package: Provider.aisdk(PACKAGE),
      },
      models: models.map(toModelInfo),
    })
  })

  const refresh = Effect.fn("GeminiProvider.refresh")(function* () {
    const live = yield* Effect.promise(fetchLiveCatalogModels).pipe(Effect.orElseSucceed(() => CURATED_MODELS))
    if (live.length === 0) return
    models = live
    yield* ctx.provider.reload()
  })

  yield* refresh().pipe(
    Effect.orElseSucceed(() => undefined),
    Effect.forkScoped({ startImmediately: true }),
  )

  return { refresh }
})
