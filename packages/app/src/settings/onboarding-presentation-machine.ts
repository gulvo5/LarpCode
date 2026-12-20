export type PresentationStep = "intro" | "account" | "features"

export type QuickFeatureId =
  | "memory"
  | "liquidGlass"
  | "dynamicNotch"
  | "background"
  | "chatStyle"
  | "workflow"
  | "notifications"

export type PresentationDirection = "forward" | "backward"

export type PresentationState =
  | { readonly phase: "closed" }
  | {
      readonly phase: "open"
      readonly step: PresentationStep
      readonly direction: PresentationDirection
      readonly activeFeature: QuickFeatureId
    }

export type PresentationEvent =
  | { readonly type: "open" }
  | { readonly type: "next" }
  | { readonly type: "back" }
  | { readonly type: "step.select"; readonly step: PresentationStep }
  | { readonly type: "feature.select"; readonly feature: QuickFeatureId }
  | { readonly type: "finish" }

export const INITIAL_PRESENTATION_STATE: PresentationState = { phase: "closed" }

const STEPS: readonly PresentationStep[] = ["intro", "account", "features"]

/** Pure slide & feature-preview transitions for the full-screen LarpCode onboarding presentation. */
export function transitionPresentation(state: PresentationState, event: PresentationEvent): PresentationState {
  if (event.type === "open") {
    if (state.phase === "open") return state

    return {
      phase: "open",
      step: "intro",
      direction: "forward",
      activeFeature: "memory",
    }
  }

  if (state.phase === "closed") return state

  if (event.type === "finish") return INITIAL_PRESENTATION_STATE

  if (event.type === "feature.select") {
    if (state.activeFeature === event.feature) return state

    return { ...state, activeFeature: event.feature }
  }

  const currentIndex = STEPS.indexOf(state.step)

  if (event.type === "next") {
    const nextStep = STEPS[currentIndex + 1]

    if (!nextStep) return state

    return {
      ...state,
      step: nextStep,
      direction: "forward",
    }
  }

  if (event.type === "back") {
    const prevStep = STEPS[currentIndex - 1]

    if (!prevStep) return state

    return {
      ...state,
      step: prevStep,
      direction: "backward",
    }
  }

  const targetIndex = STEPS.indexOf(event.step)

  if (targetIndex < 0 || event.step === state.step) return state

  return {
    ...state,
    step: event.step,
    direction: targetIndex > currentIndex ? "forward" : "backward",
  }
}

export function stepIndex(step: PresentationStep): number {
  return STEPS.indexOf(step)
}
