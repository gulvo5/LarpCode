import { describe, expect, test } from "bun:test"
import { createVoiceInputState, transitionVoiceInput, voiceInputView } from "./voice-machine"
import {
  formatVoiceLanguageBadge,
  normalizeVoiceLanguagePreference,
  resolveWhisperLanguage,
  whisperModelFile,
} from "./voice-language"
import {
  encodeWav16kMono,
  formatVoiceTranscript,
  prepareVoicePcm16k,
  resampleToMono16k,
  WHISPER_SAMPLE_RATE,
} from "./voice-wav"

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

  test("rejects silent buffers and normalizes quiet speech while preserving edge padding", () => {
    expect(prepareVoicePcm16k(new Float32Array(8000))).toBe("no-speech")

    const quiet = new Float32Array(16_000)
    for (let i = 4800; i < 11_200; i++) {
      quiet[i] = 0.04 * Math.sin((2 * Math.PI * 220 * i) / 16_000)
    }
    const prepared = prepareVoicePcm16k(quiet)
    expect(prepared).not.toBe("no-speech")
    if (prepared === "no-speech") throw new Error("expected prepared audio")
    let maxAbs = 0
    for (let i = 0; i < prepared.length; i++) {
      const abs = Math.abs(prepared[i])
      if (abs > maxAbs) maxAbs = abs
    }
    expect(maxAbs).toBeGreaterThan(0.35)
    expect(prepared.length).toBeLessThan(quiet.length)
  })
})

describe("voiceLanguage", () => {
  test("resolves app locale and explicit overrides into whisper language codes", () => {
    expect(resolveWhisperLanguage("app", "ru")).toBe("ru")
    expect(resolveWhisperLanguage("app", "zht")).toBe("zh")
    expect(resolveWhisperLanguage("ru", "en")).toBe("ru")
    expect(resolveWhisperLanguage("auto", "ru")).toBe("auto")
    expect(formatVoiceLanguageBadge("app", "ru")).toBe("RU")
    expect(formatVoiceLanguageBadge("auto", "ru")).toBe("AUTO")
    expect(normalizeVoiceLanguagePreference("EN")).toBe("en")
    expect(normalizeVoiceLanguagePreference("unknown")).toBe("app")
    expect(whisperModelFile("base")).toBe("ggml-base.bin")
    expect(whisperModelFile("small-q5")).toBe("ggml-small-q5_1.bin")
    expect(whisperModelFile("large-v3-turbo-q5")).toBe("ggml-large-v3-turbo-q5_0.bin")
  })
})
