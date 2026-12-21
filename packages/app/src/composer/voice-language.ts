import type { Locale } from "@/runtime/i18n/language"

export const VOICE_LANGUAGE_CODES = [
  "app",
  "ru",
  "en",
  "uk",
  "de",
  "fr",
  "es",
  "pl",
  "tr",
  "zh",
  "ja",
  "ko",
  "auto",
] as const

export type VoiceLanguagePreference = (typeof VOICE_LANGUAGE_CODES)[number]

export const VOICE_MODEL_PRESETS = ["base", "small-q5", "large-v3-turbo-q5"] as const

export type VoiceModelPreset = (typeof VOICE_MODEL_PRESETS)[number]

const LOCALE_TO_WHISPER: Record<string, string> = {
  br: "pt",
  nb: "no",
  zht: "zh",
}

const WHISPER_MODEL_FILES: Record<VoiceModelPreset, string> = {
  base: "ggml-base.bin",
  "small-q5": "ggml-small-q5_1.bin",
  "large-v3-turbo-q5": "ggml-large-v3-turbo-q5_0.bin",
}

export function normalizeVoiceLanguagePreference(raw: string | undefined): VoiceLanguagePreference {
  const cleaned = raw?.trim().toLowerCase()
  if (!cleaned) return "app"
  return VOICE_LANGUAGE_CODES.find((code) => code === cleaned) ?? "app"
}

export function normalizeVoiceModelPreset(raw: string | undefined): VoiceModelPreset {
  const cleaned = raw?.trim().toLowerCase()
  if (!cleaned) return "base"
  return VOICE_MODEL_PRESETS.find((preset) => preset === cleaned) ?? "base"
}

/** Resolves UI locale + user override into a concrete whisper.cpp `-l` language argument (or `auto`). */
export function resolveWhisperLanguage(pref: VoiceLanguagePreference, uiLocale: Locale): string {
  if (pref !== "app") return pref
  const mapped = LOCALE_TO_WHISPER[uiLocale] ?? uiLocale
  const base = mapped.split("-")[0]?.trim().toLowerCase()
  return base || "auto"
}

export function formatVoiceLanguageBadge(pref: VoiceLanguagePreference, uiLocale: Locale): string {
  const resolved = resolveWhisperLanguage(pref, uiLocale)
  return resolved === "auto" ? "AUTO" : resolved.toUpperCase()
}

export function whisperModelFile(preset: VoiceModelPreset): string {
  return WHISPER_MODEL_FILES[preset]
}
