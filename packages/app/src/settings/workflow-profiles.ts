import type { PermissionMode } from "./model"

export type WorkflowProfile = {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly builtin?: boolean
  readonly agent?: string
  readonly providerID?: string
  readonly modelID?: string
  readonly variantPreference?: string
  readonly permissionMode?: PermissionMode
  readonly rulesEnabled?: boolean
  readonly rulesContent?: string
}

export const BUILTIN_WORKFLOW_PROFILES: readonly WorkflowProfile[] = [
  {
    id: "builtin-plan",
    name: "settings.workflows.builtin.plan.name",
    description: "settings.workflows.builtin.plan.description",
    builtin: true,
    agent: "plan",
    variantPreference: "high",
    permissionMode: "supervised",
    rulesEnabled: true,
    rulesContent:
      "Analyze requirements thoroughly, inspect relevant code paths first, outline a concrete step-by-step plan, and ask for clarification when requirements are ambiguous.",
  },
  {
    id: "builtin-fast",
    name: "settings.workflows.builtin.fast.name",
    description: "settings.workflows.builtin.fast.description",
    builtin: true,
    agent: "build",
    variantPreference: "low",
    permissionMode: "edits",
    rulesEnabled: false,
  },
  {
    id: "builtin-review",
    name: "settings.workflows.builtin.review.name",
    description: "settings.workflows.builtin.review.description",
    builtin: true,
    agent: "build",
    variantPreference: "high",
    permissionMode: "supervised",
    rulesEnabled: true,
    rulesContent:
      "Focus strictly on finding concrete bugs, edge cases, regressions, race conditions, and missing deterministic tests before proposing clean minimal fixes.",
  },
  {
    id: "builtin-design",
    name: "settings.workflows.builtin.design.name",
    description: "settings.workflows.builtin.design.description",
    builtin: true,
    agent: "build",
    variantPreference: "medium",
    permissionMode: "edits",
    rulesEnabled: true,
    rulesContent:
      "Follow semantic theme tokens strictly, keep spacing and visual hierarchy balanced, reuse existing UI primitives, and ensure full localization across EN and RU.",
  },
]

const VARIANT_FALLBACKS = new Map<string, readonly string[]>([
  ["max", ["max", "xhigh", "high", "medium", "default"]],
  ["high", ["high", "max", "xhigh", "medium", "default"]],
  ["medium", ["medium", "balanced", "default", "high", "low"]],
  ["low", ["low", "minimal", "fast", "none", "default"]],
])

/** Matches a profile's variant preference against the concrete variants exposed by the active model. */
export function resolveMatchingVariant(
  availableVariants: readonly string[],
  preference: string | undefined,
): string | undefined {
  if (!preference || availableVariants.length === 0) return undefined

  const normalized = availableVariants.map((item) => ({ raw: item, lower: item.toLowerCase() }))
  const exact = normalized.find((item) => item.lower === preference.toLowerCase())
  if (exact) return exact.raw

  const candidates = VARIANT_FALLBACKS.get(preference.toLowerCase()) ?? [preference.toLowerCase()]
  for (const candidate of candidates) {
    const match = normalized.find((item) => item.lower === candidate || item.lower.includes(candidate))
    if (match) return match.raw
  }

  return undefined
}
