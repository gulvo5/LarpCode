import { describe, expect, test } from "bun:test"
import { AIError, QuotaExceededError, RateLimitError } from "@opencode/ai/effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { AccountRotation } from "@opencode/core/integration/account-rotation"
import { Credential } from "@opencode/core/credential"
import { Integration } from "@opencode/core/integration"
import { Provider } from "@opencode/core/provider"
import { Location } from "@opencode/core/location"
import { AbsolutePath } from "@opencode/schema/schema"
import { Clock, Duration, Effect } from "effect"
import { TestClock } from "effect/testing"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([AccountRotation.node, Credential.node, Integration.node, Provider.node]), [
    Location.node.replace(Location.boundNode({ directory: AbsolutePath.make("/project") })),
  ]),
)

describe("AccountRotation", () => {
  test("recognizes rate limit and quota causes and computes bounded cooldowns", () => {
    const rateLimit = new AIError({ reason: new RateLimitError({ message: "429 Too Many Requests" }) })
    const quota = new AIError({ reason: new QuotaExceededError({ message: "Quota exhausted" }) })

    expect(AccountRotation.isRateLimitOrQuotaCause(rateLimit)).toBe(true)
    expect(AccountRotation.isRateLimitOrQuotaCause(quota)).toBe(true)
    expect(AccountRotation.cooldownDurationMs(undefined)).toBe(AccountRotation.DEFAULT_COOLDOWN_MS)
    expect(AccountRotation.cooldownDurationMs(12_000)).toBe(12_000)
    expect(AccountRotation.cooldownDurationMs(99_999_999)).toBe(AccountRotation.MAX_COOLDOWN_MS)
  })

  it.effect("rotates away from a rate-limited account and falls back cleanly after cooldowns", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const integrations = yield* Integration.Service
      const rotation = yield* AccountRotation.Service
      const google = Integration.ID.make("google")
      const providerID = Provider.ID.make("google")

      const first = yield* credentials.create({
        integrationID: google,
        label: "Google A",
        value: Credential.Key.make({ type: "key", key: "key-a" }),
        activate: true,
      })

      expect(yield* rotation.canRotate(providerID)).toBe(false)

      const second = yield* credentials.create({
        integrationID: google,
        label: "Google B",
        value: Credential.Key.make({ type: "key", key: "key-b" }),
        activate: false,
      })

      expect((yield* integrations.connection.active(google))?.type).toBe("credential")
      expect(yield* rotation.canRotate(providerID)).toBe(true)

      const firstSwitch = yield* rotation.rotateAfterRateLimit({ providerID, retryAfterMs: 30_000 })
      expect(firstSwitch.rotated).toBe(true)
      if (firstSwitch.rotated) {
        expect(firstSwitch.fromID).toBe(first.id)
        expect(firstSwitch.toID).toBe(second.id)
      }

      const activeAfterFirst = yield* integrations.connection.active(google)
      expect(activeAfterFirst).toMatchObject({ type: "credential", id: second.id })

      // Second account also hits 429 while first is still on 30s cooldown: no backup left yet.
      expect(yield* rotation.canRotate(providerID)).toBe(false)
      const exhausted = yield* rotation.rotateAfterRateLimit({ providerID, retryAfterMs: 10_000 })
      expect(exhausted).toEqual({ rotated: false })

      // Advance clock past both cooldowns -> first account recovers as backup candidate.
      yield* TestClock.adjust(Duration.millis(31_000))
      expect(yield* rotation.canRotate(providerID)).toBe(true)

      const secondSwitch = yield* rotation.rotateAfterRateLimit({ providerID })
      expect(secondSwitch.rotated).toBe(true)
      if (secondSwitch.rotated) {
        expect(secondSwitch.fromID).toBe(second.id)
        expect(secondSwitch.toID).toBe(first.id)
      }
      expect(yield* Clock.currentTimeMillis).toBeGreaterThan(0)
    }),
  )
})
