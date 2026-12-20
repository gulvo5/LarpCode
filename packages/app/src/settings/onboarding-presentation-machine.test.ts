import { describe, expect, test } from "bun:test"
import {
  INITIAL_PRESENTATION_STATE,
  stepIndex,
  transitionPresentation,
  type PresentationEvent,
  type PresentationState,
} from "./onboarding-presentation-machine"

function replay(events: readonly PresentationEvent[], initial: PresentationState = INITIAL_PRESENTATION_STATE) {
  return events.reduce((state, event) => transitionPresentation(state, event), initial)
}

describe("onboarding presentation machine", () => {
  test("moves forward and backward across intro, account, and features", () => {
    const opened = replay([{ type: "open" }])
    expect(opened).toEqual({
      phase: "open",
      step: "intro",
      direction: "forward",
      activeFeature: "memory",
    })

    const account = replay([{ type: "next" }], opened)
    expect(account).toMatchObject({ phase: "open", step: "account", direction: "forward" })
    expect(stepIndex("account")).toBe(1)

    const features = replay([{ type: "next" }], account)
    expect(features).toMatchObject({ phase: "open", step: "features", direction: "forward" })

    const pastEnd = transitionPresentation(features, { type: "next" })
    expect(pastEnd).toBe(features)

    const back = transitionPresentation(features, { type: "back" })
    expect(back).toMatchObject({ phase: "open", step: "account", direction: "backward" })
  })

  test("switches feature previews, jumps between steps, and resets cleanly on finish", () => {
    const jumped = replay([
      { type: "open" },
      { type: "step.select", step: "features" },
      { type: "feature.select", feature: "workflow" },
      { type: "feature.select", feature: "dynamicNotch" },
      { type: "feature.select", feature: "liquidGlass" },
    ])

    expect(jumped).toEqual({
      phase: "open",
      step: "features",
      direction: "forward",
      activeFeature: "liquidGlass",
    })

    const returned = transitionPresentation(jumped, { type: "step.select", step: "intro" })
    expect(returned).toMatchObject({ step: "intro", direction: "backward" })

    const finished = transitionPresentation(returned, { type: "finish" })
    expect(finished).toEqual(INITIAL_PRESENTATION_STATE)
    expect(transitionPresentation(finished, { type: "next" })).toBe(finished)
  })
})
