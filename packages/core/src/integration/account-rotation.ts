export * as AccountRotation from "./account-rotation.js"

import type { AIError } from "@opencode/ai/effect"
import type { SessionError } from "@opencode/schema/session-error"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Clock, Context, Duration, Effect, Layer } from "effect"
import { Credential } from "../credential.js"
import { Integration } from "../integration.js"
import { Provider } from "../provider.js"

export const DEFAULT_COOLDOWN_MS = Duration.toMillis("60 seconds")
export const MAX_COOLDOWN_MS = Duration.toMillis("15 minutes")
export const ROTATION_RETRY_DELAY_MS = 250

const RATE_LIMIT_ERROR_TYPES = new Set([
  "provider.rate-limit",
  "provider.quota",
  "provider.free-limit",
  "provider.budget-limit",
  "provider.model-budget-limit",
  "provider.go-limit",
  "provider.chatgpt-limit",
  "provider.chatgpt-workspace-limit",
])

/** Whether an AIError indicates rate limiting, HTTP 429, or quota exhaustion eligible for account failover. */
export const isRateLimitOrQuotaCause = (cause: AIError) =>
  cause.reason._tag === "RateLimit" || cause.reason._tag === "QuotaExceeded" || cause.status === 429

/** Whether a mapped SessionError corresponds to rate limiting, HTTP 429, or quota exhaustion. */
export const isRateLimitOrQuotaError = (error: SessionError.Error) =>
  error.status === 429 || RATE_LIMIT_ERROR_TYPES.has(error.type)

/** Computes bounded credential cooldown duration from provider retry-after hints. */
export const cooldownDurationMs = (retryAfterMs: number | undefined) => {
  if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs > 0)
    return Math.min(Math.ceil(retryAfterMs), MAX_COOLDOWN_MS)
  return DEFAULT_COOLDOWN_MS
}

/** Pure in-memory cooldown state tracker for backup credential selection. */
export const createCooldownTracker = () => {
  const until = new Map<Credential.ID, number>()

  const pruneExpired = (now: number) => {
    for (const [id, deadline] of until) {
      if (deadline <= now) until.delete(id)
    }
  }

  return {
    isCoolingDown: (id: Credential.ID, now: number) => {
      const deadline = until.get(id)
      if (deadline === undefined) return false
      if (deadline <= now) {
        until.delete(id)
        return false
      }
      return true
    },
    mark: (id: Credential.ID, durationMs: number, now: number) => {
      pruneExpired(now)
      until.set(id, now + Math.max(1, durationMs))
    },
    clear: (id: Credential.ID) => {
      until.delete(id)
    },
    pickNext: (credentials: readonly Credential.Info[], failedID: Credential.ID, now: number) => {
      pruneExpired(now)
      return credentials.find((item) => item.id !== failedID && (until.get(item.id) ?? 0) <= now)
    },
  }
}

export type RotationResult =
  | {
      readonly rotated: true
      readonly integrationID: Integration.ID
      readonly fromID: Credential.ID
      readonly toID: Credential.ID
      readonly toLabel: string
      readonly cooldownMs: number
    }
  | { readonly rotated: false }

export interface Interface {
  /** Whether the provider has another non-cooled-down saved credential ready to activate. */
  readonly canRotate: (providerID: Provider.ID) => Effect.Effect<boolean>
  /** Puts the active credential on cooldown and activates the next available backup credential, if any. */
  readonly rotateAfterRateLimit: (input: {
    readonly providerID: Provider.ID
    readonly retryAfterMs?: number
  }) => Effect.Effect<RotationResult>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/AccountRotation") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const providers = yield* Provider.Service
    const credentials = yield* Credential.Service
    const integrations = yield* Integration.Service
    const cooldowns = createCooldownTracker()

    const resolveActiveCredential = Effect.fnUntraced(function* (providerID: Provider.ID) {
      const provider = yield* providers.get(providerID)
      const integrationID = provider?.integrationID ?? Integration.ID.make(providerID)
      const active = yield* integrations.connection.active(integrationID)
      if (active?.type !== "credential") return undefined
      return { integrationID, activeID: active.id }
    })

    const canRotate = Effect.fn("AccountRotation.canRotate")(function* (providerID: Provider.ID) {
      const current = yield* resolveActiveCredential(providerID)
      if (!current) return false
      const list = yield* credentials.list(current.integrationID)
      if (list.length < 2) return false
      const now = yield* Clock.currentTimeMillis
      return cooldowns.pickNext(list, current.activeID, now) !== undefined
    })

    const rotateAfterRateLimit = Effect.fn("AccountRotation.rotateAfterRateLimit")(function* (input: {
      readonly providerID: Provider.ID
      readonly retryAfterMs?: number
    }) {
      const current = yield* resolveActiveCredential(input.providerID)
      if (!current) return { rotated: false as const }
      const now = yield* Clock.currentTimeMillis
      const cooldownMs = cooldownDurationMs(input.retryAfterMs)
      cooldowns.mark(current.activeID, cooldownMs, now)
      const list = yield* credentials.list(current.integrationID)
      const next = cooldowns.pickNext(list, current.activeID, now)
      if (!next) return { rotated: false as const }
      yield* credentials.activate(next.id)
      yield* Effect.logInfo("credential rotated after rate limit", {
        integrationID: current.integrationID,
        providerID: input.providerID,
        fromID: current.activeID,
        toID: next.id,
        toLabel: next.label,
        cooldownMs,
      })
      return {
        rotated: true as const,
        integrationID: current.integrationID,
        fromID: current.activeID,
        toID: next.id,
        toLabel: next.label,
        cooldownMs,
      }
    })

    return Service.of({ canRotate, rotateAfterRateLimit })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Provider.node, Credential.node, Integration.node],
})
