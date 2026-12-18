import { describe, expect, test } from "bun:test"
import { createVoiceInputState, transitionVoiceInput, voiceInputView } from "./voice-machine"
import { encodeWav16kMono, formatVoiceTranscript, resampleToMono16k, WHISPER_SAMPLE_RATE } from "./voice-wav"

describe("voiceInputMachine", () => {
  test("transitions cleanly across record, stop, transcribe, and ignores stale attempts", () => {
    const init = createVoiceInputState()
    const started = transitionVoiceInput(init, { type: "toggle.requested", supported: true })
    expect(started.state.status).toBe("requesting")
    if (started.state.status !== "requesting") throw new Error("expected requesting")
    const attempt = started.state.attempt
    expect(started.effects).toEqual([{ type: "recorder.start", attempt }])

    // Stale permission event from another attempt does not mutate state.
    const stale = transitionVoiceInput(started.state, {
      type: "permission.granted",
      attempt: attempt + 99,
      startedAt: 1000,
    })
    expect(stale.state).toBe(started.state)

    const recording = transitionVoiceInput(started.state, {
      type: "permission.granted",
      attempt,
      startedAt: 1000,
    })
    expect(recording.state).toEqual({ status: "recording", attempt, startedAt: 1000 })
    expect(voiceInputView(recording.state).recording).toBe(true)

    const stopping = transitionVoiceInput(recording.state, { type: "toggle.requested", supported: true })
    expect(stopping.state).toEqual({ status: "transcribing", attempt })
    expect(stopping.effects).toEqual([{ type: "recorder.stop", attempt }])

    const done = transitionVoiceInput(stopping.state, {
      type: "transcribe.succeeded",
      attempt,
      text: "Hello world",
    })
    expect(done.state).toEqual({ status: "idle" })
    expect(done.effects).toEqual([{ type: "text.insert", text: "Hello world" }])
  })
})

describe("voiceWav", () => {
  test("mixes stereo 48kHz down to mono 16kHz and writes valid RIFF PCM header", () => {
    const left = new Float32Array(480).fill(0.5)
    const right = new Float32Array(480).fill(-0.1)
    const mono16k = resampleToMono16k([left, right], 48_000)
    expect(mono16k.length).toBe(160)
    expect(Math.abs(mono16k[0] - 0.2)).toBeLessThan(1e-5)

    const wav = encodeWav16kMono(mono16k)
    expect(wav.byteLength).toBe(44 + 160 * 2)
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF")
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe("WAVE")
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(WHISPER_SAMPLE_RATE)
    expect(view.getUint16(34, true)).toBe(16)
  })

  test("inserts word-boundary spacing around cursor position", () => {
    expect(formatVoiceTranscript("", 0, "hello")).toBe("hello")
    expect(formatVoiceTranscript("fix", 3, "bug")).toBe(" bug")
    expect(formatVoiceTranscript("fix ", 4, "bug")).toBe("bug")
    expect(formatVoiceTranscript("fixnow", 3, "this")).toBe(" this ")
  })
})
