import { describe, expect, test } from "bun:test"
import type { UsageLimitsInfo } from "@opencode/client/promise"
import { initialIvyUsage, transitionIvyUsage, type IvyUsageEvent, type IvyUsageState } from "./ivy-usage-machine"

function replay(events: readonly IvyUsageEvent[], state: IvyUsageState = initialIvyUsage) {
  return events.reduce(
    (current, event) => transitionIvyUsage(current, event),
    state,
  )
}

// A workspace the server is signed in to, with a rolling Go meter and no budgets.
const limits: UsageLimitsInfo = {
  workspace: { id: "wrk_1", usageURL: "https://opencode.ai/workspace/wrk_1" },
  go: {
    rolling: { percent: 42, limited: false, resetsAt: 1_765_900_000_000 },
    weekly: { percent: 12, limited: false, resetsAt: 1_765_900_000_000 },
    monthly: { percent: 30, limited: false, resetsAt: 1_765_900_000_000 },
  },
  budgets: [],
}

describe("ivy usage machine", () => {
  test("a failed load keeps the last read on screen and reports why", () => {
    const loaded = replay([{ type: "load.succeeded", info: limits }])
    expect(loaded).toMatchObject({ info: limits, busy: false, error: undefined })

    const failed = replay([{ type: "load.failed", message: "boom" }], loaded)

    expect(failed.info).toBe(limits)
    expect(failed.busy).toBe(false)
    expect(failed.error).toBe("boom")
  })

  test("a retry clears the previous failure, and a signed-out server stays distinct from never loaded", () => {
    const failed = replay([{ type: "load.failed", message: "boom" }])
    expect(failed.error).toBe("boom")

    const retrying = replay([{ type: "load" }], failed)
    expect(retrying.busy).toBe(true)
    expect(retrying.error).toBeUndefined()

    const signedOut = replay([{ type: "load.succeeded", info: null }], retrying)
    expect(signedOut.info).toBeNull()
    expect(signedOut.busy).toBe(false)
  })

  test("a successful reload replaces the limits and clears an earlier failure", () => {
    const failed = replay([
      { type: "load.succeeded", info: limits },
      { type: "load" },
      { type: "load.failed", message: "boom" },
    ])

    expect(failed).toMatchObject({ busy: false, error: "boom" })

    const succeeded = replay([{ type: "load.succeeded", info: null }], failed)

    expect(succeeded).toEqual({ info: null, busy: false, error: undefined })
  })
})