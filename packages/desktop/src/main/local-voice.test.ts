import { describe, expect, test } from "bun:test"
import {
  isAllowedVoiceUrl,
  isValidWavBuffer,
  normalizeWhisperLanguage,
  normalizeWhisperTranscript,
  pickPreferredWhisperExecutable,
} from "./local-voice"

describe("local-voice whisper binary & audio helpers", () => {
  test("prefers whisper-cli over deprecated main executable", () => {
    expect(
      pickPreferredWhisperExecutable(
        [
          "C:\\Users\\test\\.larpcode\\bin\\whisper\\Release\\main.exe",
          "C:\\Users\\test\\.larpcode\\bin\\whisper\\Release\\whisper-cli.exe",
        ],
        "win32",
      ),
    ).toBe("C:\\Users\\test\\.larpcode\\bin\\whisper\\Release\\whisper-cli.exe")

    expect(
      pickPreferredWhisperExecutable(
        ["/tmp/whisper/main", "/tmp/whisper/whisper-cli"],
        "linux",
      ),
    ).toBe("/tmp/whisper/whisper-cli")

    expect(pickPreferredWhisperExecutable(["/tmp/whisper/main"], "linux")).toBe("/tmp/whisper/main")
    expect(pickPreferredWhisperExecutable(["/tmp/whisper/bench.exe"], "win32")).toBeUndefined()
  })

  test("validates WAV containers, whisper download URLs, and transcripts", () => {
    const valid = new Uint8Array(64)
    valid.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
    valid.set([0x57, 0x41, 0x56, 0x45], 8) // WAVE
    expect(isValidWavBuffer(valid)).toBe(true)
    expect(isValidWavBuffer(new Uint8Array(12))).toBe(false)

    expect(isAllowedVoiceUrl("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin")).toBe(true)
    expect(isAllowedVoiceUrl("https://us.aws.cdn.hf.co/xet/file")).toBe(true)
    expect(isAllowedVoiceUrl("http://huggingface.co/file")).toBe(false)

    expect(normalizeWhisperTranscript("[BLANK_AUDIO]\nПривет мир\n[SILENCE]\n")).toBe("Привет мир")
    expect(normalizeWhisperTranscript("Редактор субтитров А.Синецкая Корректор А.Егорова\nПривет")).toBe("Привет")
    expect(normalizeWhisperLanguage("ru-RU")).toBe("ru")
    expect(normalizeWhisperLanguage("app")).toBe("auto")
    expect(normalizeWhisperLanguage("zht")).toBe("zh")
    expect(normalizeWhisperLanguage("--bad-flag")).toBe("auto")
  })
})
