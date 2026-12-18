export type VoiceInputState =
  | { readonly status: "idle" }
  | { readonly status: "requesting"; readonly attempt: number }
  | { readonly status: "recording"; readonly attempt: number; readonly startedAt: number }
  | { readonly status: "transcribing"; readonly attempt: number }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "disposed" }

export type VoiceInputEvent =
  | { readonly type: "toggle.requested"; readonly supported: boolean }
  | { readonly type: "permission.granted"; readonly attempt: number; readonly startedAt: number }
  | { readonly type: "permission.denied"; readonly attempt: number; readonly message: string }
  | { readonly type: "transcribe.started"; readonly attempt: number }
  | { readonly type: "transcribe.succeeded"; readonly attempt: number; readonly text: string }
  | { readonly type: "transcribe.failed"; readonly attempt: number; readonly message: string }
  | { readonly type: "disposed" }

export type VoiceInputEffect =
  | { readonly type: "recorder.start"; readonly attempt: number }
  | { readonly type: "recorder.stop"; readonly attempt: number; readonly discard?: boolean }
  | { readonly type: "text.insert"; readonly text: string }
  | { readonly type: "notify.error"; readonly message: string }

export const createVoiceInputState = (): VoiceInputState => ({ status: "idle" })

let nextAttempt = 0

/** Pure state transition for composer offline voice capture and Whisper transcription. */
export function transitionVoiceInput(
  state: VoiceInputState,
  event: VoiceInputEvent,
): { readonly state: VoiceInputState; readonly effects: readonly VoiceInputEffect[] } {
  if (state.status === "disposed") return { state, effects: [] }

  if (event.type === "disposed") {
    const effects: VoiceInputEffect[] =
      state.status === "requesting" || state.status === "recording"
        ? [{ type: "recorder.stop", attempt: state.attempt, discard: true }]
        : []
    return { state: { status: "disposed" }, effects }
  }

  if (event.type === "toggle.requested") {
    if (!event.supported) {
      const message = "unsupported"
      return { state: { status: "error", message }, effects: [{ type: "notify.error", message }] }
    }
    if (state.status === "recording") {
      return {
        state: { status: "transcribing", attempt: state.attempt },
        effects: [{ type: "recorder.stop", attempt: state.attempt }],
      }
    }
    if (state.status === "requesting" || state.status === "transcribing") {
      return { state, effects: [] }
    }
    nextAttempt += 1
    const attempt = nextAttempt
    return {
      state: { status: "requesting", attempt },
      effects: [{ type: "recorder.start", attempt }],
    }
  }

  if (event.type === "permission.granted") {
    if (state.status !== "requesting" || state.attempt !== event.attempt) return { state, effects: [] }
    return {
      state: { status: "recording", attempt: state.attempt, startedAt: event.startedAt },
      effects: [],
    }
  }

  if (event.type === "permission.denied") {
    if (state.status !== "requesting" || state.attempt !== event.attempt) return { state, effects: [] }
    return {
      state: { status: "error", message: event.message },
      effects: [{ type: "notify.error", message: event.message }],
    }
  }

  if (event.type === "transcribe.started") {
    if ((state.status !== "recording" && state.status !== "transcribing") || state.attempt !== event.attempt) {
      return { state, effects: [] }
    }
    return {
      state: { status: "transcribing", attempt: state.attempt },
      effects: [],
    }
  }

  if (event.type === "transcribe.succeeded") {
    if (state.status !== "transcribing" || state.attempt !== event.attempt) return { state, effects: [] }
    return {
      state: { status: "idle" },
      effects: event.text ? [{ type: "text.insert", text: event.text }] : [],
    }
  }

  if (state.status !== "transcribing" && state.status !== "recording" && state.status !== "requesting") {
    return { state, effects: [] }
  }
  if (state.attempt !== event.attempt) return { state, effects: [] }
  return {
    state: { status: "error", message: event.message },
    effects: [{ type: "notify.error", message: event.message }],
  }
}

/** Derives UI button flags purely from VoiceInputState without duplicated boolean flags. */
export function voiceInputView(state: VoiceInputState) {
  return {
    recording: state.status === "recording",
    requesting: state.status === "requesting",
    transcribing: state.status === "transcribing",
    busy: state.status === "requesting" || state.status === "transcribing",
    active: state.status === "recording",
    error: state.status === "error" ? state.message : undefined,
  }
}
