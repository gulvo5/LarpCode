export * as GeminiProvider from "./provider.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { spawn } from "node:child_process"
import { Integration } from "../../../integration.js"
import { Model } from "../../../model.js"
import { Provider } from "../../../provider.js"
import { AcpConnection } from "./acp-rpc.js"
import { GeminiRuntime } from "./runtime.js"

export const ID = Provider.ID.geminiCli
export const INTEGRATION_ID = Integration.ID.make(ID)
export const PACKAGE = "@opencode/gemini-agent"
export const DEFAULT_ANTIGRAVITY_MODEL = "gemini-4-hydrogen"

const DEFAULT_CONTEXT = 1_048_576
const DEFAULT_OUTPUT = 65_536
const DEFAULT_THINKING_VARIANTS = ["low", "medium", "high", "xhigh"] as const

const DEPRECATED_PREFIXES = [
  "gemini-2.5",
  "gemini-3.1",
  "gemini-3.5",
  "gemini-3.6",
  "gemini-3.7",
  "gemini-3.8",
] as const

export interface GeminiModelSpec {
  readonly id: string
  readonly name: string
  readonly family: string
  readonly releaseDate: string
  readonly description?: string
  readonly context: number
  readonly output: number
  readonly variants?: readonly string[]
}

export function isDeprecatedAntigravityModel(id: string): boolean {
  const normalized = id.trim().toLowerCase()
  return DEPRECATED_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}-`))
}

export function normalizeAntigravityModelId(id: string | undefined): string {
  const trimmed = id?.trim()
  if (!trimmed || isDeprecatedAntigravityModel(trimmed)) return DEFAULT_ANTIGRAVITY_MODEL
  return trimmed
}

const CURATED_MODELS: readonly GeminiModelSpec[] = [
  {
    id: "gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen",
    family: "gemini",
    releaseDate: "2026-11-12",
    description: "Fast everyday Antigravity model available across all plans",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
    variants: DEFAULT_THINKING_VARIANTS,
  },
  {
    id: "gemini-helium",
    name: "Gemini Helium",
    family: "gemini",
    releaseDate: "2026-11-12",
    description: "High-efficiency Antigravity model for rapid interactive coding",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
    variants: DEFAULT_THINKING_VARIANTS,
  },
  {
    id: "gemini-4-neon",
    name: "Gemini 4 Neon",
    family: "gemini",
    releaseDate: "2026-11-18",
    description: "Flagship Antigravity reasoning model (AI Pro / Ultra / Enterprise)",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
    variants: DEFAULT_THINKING_VARIANTS,
  },
  {
    id: "gemini-4-carbon",
    name: "Gemini 4 Carbon",
    family: "gemini",
    releaseDate: "2026-11-10",
    description: "Frontier Antigravity planner model (AI Pro / Ultra / Enterprise)",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
    variants: ["low", "medium", "high"],
  },
  {
    id: "gemini-4-argon",
    name: "Gemini 4 Argon",
    family: "gemini",
    releaseDate: "2026-10-13",
    description: "Enterprise Antigravity model for complex production workloads",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
    variants: ["low", "medium", "high"],
  },
  {
    id: "gemini-pro-orchestrator",
    name: "Orchestrator",
    family: "gemini-auto",
    releaseDate: "2026-11-18",
    description: "Pairs a deep planning model with fast execution across turns",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
  {
    id: "auto",
    name: "Auto (Antigravity)",
    family: "gemini-auto",
    releaseDate: "2026-11-18",
    description: "Automatically routes between available Antigravity models",
    context: DEFAULT_CONTEXT,
    output: DEFAULT_OUTPUT,
  },
]

const CURATED_BY_ID = new Map(CURATED_MODELS.map((spec) => [spec.id, spec]))

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function inferFamily(id: string): string {
  const lower = id.toLowerCase()
  if (lower === "auto" || lower.startsWith("auto-") || lower.includes("orchestrator")) return "gemini-auto"
  if (
    lower.startsWith("gemini-4") ||
    lower.startsWith("gemini-helium") ||
    lower.includes("hydrogen") ||
    lower.includes("argon") ||
    lower.includes("neon") ||
    lower.includes("carbon") ||
    lower.includes("helium")
  ) {
    return "gemini"
  }
  if (lower.includes("claude")) return "claude"
  if (lower.includes("flash-lite")) return "gemini-flash-lite"
  if (lower.includes("flash")) return "gemini-flash"
  return "gemini-pro"
}

function formatModelDisplayName(id: string, rawName: string): string {
  const cleaned = rawName.trim()
  if (id === "auto") return "Auto (Antigravity)"
  if (id === "gemini-pro-orchestrator") return "Orchestrator"
  if (cleaned && cleaned !== id) return cleaned
  return id
    .split("-")
    .map((part) => {
      if (part === "pro" || part === "flash" || part === "lite" || part === "preview") {
        return part[0].toUpperCase() + part.slice(1)
      }
      if (part === "gemini") return "Gemini"
      return part[0] ? part[0].toUpperCase() + part.slice(1) : part
    })
    .join(" ")
}

function flattenSelectOptions(raw: unknown): Array<{ id: string; label: string }> {
  if (!Array.isArray(raw)) return []
  const result: Array<{ id: string; label: string }> = []
  const seen = new Set<string>()
  const visit = (entry: unknown) => {
    const rec = asObj(entry)
    if (Array.isArray(rec.options)) {
      rec.options.forEach(visit)
      return
    }
    const rawId =
      typeof rec.value === "string"
        ? rec.value
        : typeof rec.modelId === "string"
          ? rec.modelId
          : typeof rec.id === "string"
            ? rec.id
            : ""
    const id = rawId.trim()
    if (!id || seen.has(id) || isDeprecatedAntigravityModel(id)) return
    seen.add(id)
    const label = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : id
    result.push({ id, label })
  }
  raw.forEach(visit)
  return result
}

export function extractVariantConfigOption(configOptions: unknown): {
  readonly id: string
  readonly options: readonly string[]
} | undefined {
  if (!Array.isArray(configOptions)) return undefined
  for (const item of configOptions) {
    const rec = asObj(item)
    const id = typeof rec.id === "string" ? rec.id : ""
    const name = typeof rec.name === "string" ? rec.name.toLowerCase() : ""
    const category = typeof rec.category === "string" ? rec.category.toLowerCase() : ""
    if (rec.type !== "select") continue
    const matches =
      id === "variant" ||
      id === "thinking" ||
      id === "thinking_level" ||
      id === "reasoning" ||
      id === "reasoning_effort" ||
      id === "effort" ||
      category === "thought_level" ||
      name.includes("thinking") ||
      name.includes("reasoning")
    if (!matches || !id) continue
    const values = flattenSelectOptions(rec.options).map((option) => option.id)
    if (values.length > 0) return { id, options: values }
  }
  return undefined
}

export function catalogFromConfigOptions(
  configOptions: unknown,
  modelsBlock?: unknown,
): GeminiModelSpec[] {
  const optList = Array.isArray(configOptions) ? configOptions.map(asObj) : []
  const modelOpt = optList.find(
    (option) => (option.id === "model" || option.category === "model") && option.type === "select",
  )
  const blockObj = asObj(modelsBlock)
  const availableList = Array.isArray(blockObj.availableModels) ? blockObj.availableModels : []
  const options = [
    ...flattenSelectOptions(modelOpt?.options),
    ...flattenSelectOptions(availableList),
  ]
  const deduped: Array<{ id: string; label: string }> = []
  const seen = new Set<string>()
  for (const item of options) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    deduped.push(item)
  }
  if (deduped.length === 0) return []
  const variantOpt = extractVariantConfigOption(configOptions)
  const currentValue = typeof modelOpt?.currentValue === "string" ? modelOpt.currentValue.trim() : ""

  return deduped.map((entry) => {
    const known = CURATED_BY_ID.get(entry.id)
    const variants =
      entry.id === currentValue && variantOpt?.options.length
        ? variantOpt.options
        : known?.variants
    return {
      id: entry.id,
      name: known?.name ?? formatModelDisplayName(entry.id, entry.label),
      family: known?.family ?? inferFamily(entry.id),
      releaseDate: known?.releaseDate ?? "2026-11-12",
      ...(known?.description ? { description: known.description } : {}),
      context: known?.context ?? DEFAULT_CONTEXT,
      output: known?.output ?? DEFAULT_OUTPUT,
      ...(variants?.length ? { variants } : {}),
    }
  })
}

export function splitAntigravityThinking(
  modelId: string,
  specs: readonly Pick<GeminiModelSpec, "id" | "variants">[] = CURATED_MODELS,
): { readonly modelId: string; readonly variant: string } | undefined {
  if (specs.some((spec) => spec.id === modelId)) return undefined
  let best: { readonly modelId: string; readonly variant: string } | undefined
  for (const spec of specs) {
    if (!modelId.startsWith(`${spec.id}-`)) continue
    if (best && best.modelId.length >= spec.id.length) continue
    const suffix = modelId.slice(spec.id.length + 1)
    const allowed = spec.variants?.length ? spec.variants : DEFAULT_THINKING_VARIANTS
    if (allowed.includes(suffix)) best = { modelId: spec.id, variant: suffix }
  }
  return best
}

export function mergeCatalogModels(live: readonly GeminiModelSpec[]): readonly GeminiModelSpec[] {
  const filteredLive = live.filter((spec) => !isDeprecatedAntigravityModel(spec.id))
  if (filteredLive.length === 0) return CURATED_MODELS

  const byId = new Map<string, GeminiModelSpec>()
  for (const spec of filteredLive) {
    const curated = CURATED_BY_ID.get(spec.id)
    byId.set(
      spec.id,
      curated
        ? {
            ...curated,
            name: spec.name && spec.name !== spec.id ? spec.name : curated.name,
            context: spec.context,
            output: spec.output,
            variants: spec.variants?.length ? spec.variants : curated.variants,
          }
        : spec,
    )
  }
  const autoSpec = CURATED_BY_ID.get("auto")
  if (autoSpec && !byId.has("auto")) {
    byId.set("auto", autoSpec)
  }
  return [...byId.values()]
}

export async function fetchLiveCatalogModels(profileDir?: string): Promise<readonly GeminiModelSpec[]> {
  const cli = await GeminiRuntime.resolveExistingAntigravityCli()
  if (!cli) return CURATED_MODELS

  const activeProfile = profileDir ?? GeminiRuntime.defaultProfileDir()
  const auth = await GeminiRuntime.readLocalAuthState(activeProfile).catch(() => undefined)
  if (!auth?.authenticated) return CURATED_MODELS

  const preparedProfile = await GeminiRuntime.prepareProfileDir(activeProfile).catch(() => undefined)
  if (!preparedProfile) return CURATED_MODELS

  const child = spawn(cli.command, [...cli.prefixArgs, ...GeminiRuntime.antigravityAcpArgs(preparedProfile)], {
    cwd: preparedProfile,
    shell: cli.useShell,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: GeminiRuntime.antigravityEnv(preparedProfile),
  })
  const conn = new AcpConnection(child)

  const live = await (async () => {
    await conn.request("initialize", { protocolVersion: 1 }, { timeoutMs: 20_000 })
    const created = (await conn.request(
      "session/new",
      { cwd: preparedProfile, mcpServers: [] },
      { timeoutMs: 25_000 },
    )) as { sessionId?: unknown; configOptions?: unknown; models?: unknown }
    if (typeof created?.sessionId === "string") {
      await conn.request("session/close", { sessionId: created.sessionId }, { timeoutMs: 3_000 }).catch(() => undefined)
    }
    return catalogFromConfigOptions(created?.configOptions, created?.models)
  })()
    .catch(() => [] as GeminiModelSpec[])
    .finally(() => {
      conn.close()
    })

  if (live.length === 0) return CURATED_MODELS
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
    variants: (spec.variants ?? []).map((id) => ({ id: Model.VariantID.make(id) })),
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

export const register = Effect.fn("GeminiProvider.register")(function* (
  ctx: Context,
  initialProfileDir?: string,
) {
  let models: readonly GeminiModelSpec[] = CURATED_MODELS

  yield* ctx.provider.transform((editor) => {
    editor.add({
      info: {
        id: ID,
        canonical: Provider.ID.google,
        integrationID: INTEGRATION_ID,
        name: "Google Gemini (Antigravity)",
        activation: "enabled",
        package: Provider.aisdk(PACKAGE),
      },
      models: models.map(toModelInfo),
    })
  })

  const refresh = Effect.fn("GeminiProvider.refresh")(function* (profileDir?: string) {
    const live = yield* Effect.promise(() => fetchLiveCatalogModels(profileDir)).pipe(
      Effect.orElseSucceed(() => CURATED_MODELS),
    )
    if (live.length === 0) return
    models = live
    yield* ctx.provider.reload()
  })

  yield* refresh(initialProfileDir).pipe(
    Effect.orElseSucceed(() => undefined),
    Effect.forkScoped({ startImmediately: true }),
  )

  return { refresh }
})
