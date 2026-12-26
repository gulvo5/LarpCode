export * as BotTts from "./bot-tts.js"

import type { Bot } from "@opencode/schema/bot"
import { execFile } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { LocalTts } from "./local-tts.js"

/**
 * Strips Markdown syntax, fenced code, tool blocks, paths, and emoji clutter so TTS
 * reads natural prose aloud instead of spelling out punctuation or raw source code.
 */
export function speakableText(raw: string): string {
  let text = raw.replace(/\r\n?/g, "\n")

  // Summarize fenced code blocks by language instead of reading syntax aloud.
  text = text.replace(/```([A-Za-z0-9_-]*)[^\n]*\n[\s\S]*?```/g, (_match, lang: string) => {
    const cleanLang = lang.trim()
    return cleanLang ? ` Code block in ${cleanLang}. ` : " Code block omitted. "
  })
  text = text.replace(/`([^`]+)`/g, (_match, code: string) => {
    if (code.length > 48 || /[/{}\\[\]();=]/.test(code)) return " code snippet "
    return code
  })

  // Markdown links [label](url) -> label; strip raw URLs.
  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
  text = text.replace(/https?:\/\/\S+/g, "")

  // Headings, blockquotes, list markers, emphasis, tables.
  text = text.replace(/^#{1,6}\s+/gm, "")
  text = text.replace(/^>\s?/gm, "")
  text = text.replace(/^\s*[-*+]\s+/gm, "")
  text = text.replace(/^\s*\d+\.\s+/gm, "")
  text = text.replace(/\|/g, ", ")
  text = text.replace(/[*_~]{1,3}/g, "")

  // Remove HTML/XML tags injected for widgets or instructions.
  text = text.replace(/<\/?[a-zA-Z0-9_-]+(?:\s+[^>]*)?>/g, " ")

  // Remove surrogate/pictographic emojis so speech engines don't pronounce unicode names.
  text = text.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu, "")

  text = text.replace(/\n{2,}/g, ". ").replace(/\n/g, ". ")
  text = text.replace(/\s+/g, " ")
  text = text.replace(/\s+([.,!?;:])/g, "$1")
  text = text.replace(/(?:\.\s*){2,}/g, ". ")
  text = text.trim()

  return /[\p{L}\p{N}]/u.test(text) ? text : ""
}

export interface SynthesizeResult {
  readonly mimeType: string
  readonly audioBase64: string
  readonly speakable: string
}

export interface VoiceOption {
  readonly id: string
  readonly name: string
  readonly hint?: string
}

export interface ListVoicesResult {
  readonly voices: readonly VoiceOption[]
  readonly detectedEndpoint?: string
  readonly models?: readonly string[]
}

const DEFAULT_LOCAL_CANDIDATES = [
  { url: "http://127.0.0.1:8880/v1", kind: "Kokoro-FastAPI" },
  { url: "http://127.0.0.1:8004/v1", kind: "Chatterbox TTS" },
  { url: "http://127.0.0.1:8000/v1", kind: "OpenedAI / XTTS" },
  { url: "http://127.0.0.1:5000", kind: "Piper HTTP" },
] as const

const ELEVENLABS_MODELS = [
  "eleven_multilingual_v2",
  "eleven_flash_v2_5",
  "eleven_turbo_v2_5",
  "eleven_v3",
] as const

const ELEVENLABS_FALLBACK_VOICES: readonly VoiceOption[] = [
  { id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel", hint: "Warm conversational" },
  { id: "CwhRBWXzGAHq8TQ4Fs17", name: "Roger", hint: "Confident male" },
  { id: "EXAVITQu4vr4xnSDxMaL", name: "Sarah", hint: "Soft expressive" },
  { id: "IKne3meq5aSn9XLyUdCD", name: "Charlie", hint: "Natural upbeat" },
  { id: "JBFqnCBsd6RMkjVDRZzb", name: "George", hint: "Deep narrator" },
  { id: "N2lVS1w4EtoT3dr4eOWO", name: "Callum", hint: "Crisp assistant" },
  { id: "TX3LPaxmHKxFdv7VOQHJ", name: "Liam", hint: "Young articulate" },
  { id: "XB0fDUnXU5powFXDhCwa", name: "Charlotte", hint: "Multilingual female" },
  { id: "pNInz6obpgDQGcFmaJgB", name: "Adam", hint: "Studio narrator" },
  { id: "pqHfZKP75CvOlQylNhV4", name: "Bill", hint: "Clear documentary" },
]

const LOCAL_CURATED_VOICES: readonly VoiceOption[] = [
  { id: "af_heart", name: "Heart (Kokoro)", hint: "Expressive female (ElevenLabs style)" },
  { id: "af_bella", name: "Bella (Kokoro)", hint: "Warm natural female" },
  { id: "af_nicole", name: "Nicole (Kokoro)", hint: "Soft whispery" },
  { id: "am_adam", name: "Adam (Kokoro)", hint: "Confident male" },
  { id: "am_michael", name: "Michael (Kokoro)", hint: "Deep calm male" },
  { id: "bf_emma", name: "Emma (Kokoro UK)", hint: "Crisp British female" },
  { id: "bm_george", name: "George (Kokoro UK)", hint: "Rich British male" },
  { id: "ru_irina", name: "Irina / Default", hint: "Russian neural / OS voice" },
  { id: "alloy", name: "Alloy (Compat)", hint: "OpenAI-compatible alias" },
]

const OPENAI_VOICES: readonly VoiceOption[] = [
  { id: "alloy", name: "Alloy", hint: "Balanced neutral" },
  { id: "ash", name: "Ash", hint: "Expressive" },
  { id: "ballad", name: "Ballad", hint: "Warm storytelling" },
  { id: "coral", name: "Coral", hint: "Clear conversational" },
  { id: "echo", name: "Echo", hint: "Warm male" },
  { id: "fable", name: "Fable", hint: "Dramatic" },
  { id: "nova", name: "Nova", hint: "Bright female" },
  { id: "onyx", name: "Onyx", hint: "Deep authoritative" },
  { id: "sage", name: "Sage", hint: "Calm measured" },
  { id: "shimmer", name: "Shimmer", hint: "Light energetic" },
  { id: "verse", name: "Verse", hint: "Smooth dynamic" },
]

const GROK_VOICES: readonly VoiceOption[] = [
  { id: "eve", name: "Eve", hint: "Expressive conversational" },
  { id: "ara", name: "Ara", hint: "Warm upbeat" },
  { id: "rex", name: "Rex", hint: "Crisp male" },
  { id: "sal", name: "Sal", hint: "Balanced studio" },
  { id: "leo", name: "Leo", hint: "Deep authoritative" },
]

function validateTtsEndpoint(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "")
  const parsed = URL.parse(trimmed)
  if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
    throw new Error("TTS endpoint must be a valid HTTP or HTTPS URL.")
  }
  const host = parsed.hostname.toLowerCase()
  if (host === "169.254.169.254" || host === "metadata.google.internal") {
    throw new Error("TTS endpoint host is not allowed.")
  }
  return trimmed
}

function buildOpenAiSpeechUrl(base: string): string {
  if (/\/(?:audio\/speech|tts|tts-generate)$/i.test(base)) return base
  if (base.endsWith("/v1")) return `${base}/audio/speech`
  return `${base}/v1/audio/speech`
}

function execFileStdout(command: string, args: string[], timeoutMs = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true, encoding: "utf8" }, (error, stdout) => {
      if (error) {
        reject(error)
        return
      }
      resolve(stdout)
    })
  })
}

async function listSystemVoices(): Promise<readonly VoiceOption[]> {
  if (process.platform === "win32") {
    const script = [
      "Add-Type -AssemblyName System.Speech",
      "$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer",
      "$synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { \"$($_.VoiceInfo.Name)|$($_.VoiceInfo.Culture.Name)|$($_.VoiceInfo.Gender)\" }",
      "$synth.Dispose()",
    ].join("; ")
    const output = await execFileStdout("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], 8_000).catch(
      () => "",
    )
    return output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [name, culture, gender] = line.split("|")
        return {
          id: name,
          name,
          hint: [culture, gender].filter(Boolean).join(" · ") || undefined,
        }
      })
  }
  if (process.platform === "darwin") {
    const output = await execFileStdout("say", ["-v", "?"], 6_000).catch(() => "")
    return output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 60)
      .map((line) => {
        const match = /^(.+?)\s{2,}([a-z]{2}[_-][A-Z]{2})/.exec(line)
        const name = match?.[1]?.trim() || line.split(/\s+/)[0] || line
        const locale = match?.[2]
        return { id: name, name, hint: locale }
      })
  }
  return []
}

async function synthesizeSystemSpeech(text: string, voice?: string, rate?: number): Promise<SynthesizeResult> {
  const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  if (process.platform === "win32") {
    const outPath = path.join(os.tmpdir(), `larpcode-tts-${token}.wav`)
    const b64Text = Buffer.from(text, "utf8").toString("base64")
    const clampedRate = typeof rate === "number" ? Math.max(-10, Math.min(10, Math.round((rate - 1) * 5))) : 0
    const voiceSetup = voice?.trim()
      ? `try { $synth.SelectVoice('${voice.trim().replaceAll("'", "''")}') } catch {}`
      : ""
    const script = [
      "Add-Type -AssemblyName System.Speech",
      "$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer",
      `$synth.Rate = ${clampedRate}`,
      voiceSetup,
      `$synth.SetOutputToWaveFile('${outPath.replaceAll("'", "''")}')`,
      `$msg = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Text}'))`,
      "$synth.Speak($msg)",
      "$synth.Dispose()",
    ]
      .filter(Boolean)
      .join("; ")

    try {
      await execFileStdout("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], 30_000)
      const wav = await fs.readFile(outPath)
      return {
        mimeType: "audio/wav",
        audioBase64: wav.toString("base64"),
        speakable: text,
      }
    } finally {
      await fs.rm(outPath, { force: true }).catch(() => undefined)
    }
  }

  if (process.platform === "darwin") {
    const outPath = path.join(os.tmpdir(), `larpcode-tts-${token}.wav`)
    const args = [
      ...(voice?.trim() ? ["-v", voice.trim()] : []),
      ...(typeof rate === "number" && rate > 0 ? ["-r", String(Math.round(175 * rate))] : []),
      "-o",
      outPath,
      "--data-format=LEI16@22050",
      text,
    ]
    try {
      await execFileStdout("say", args, 30_000)
      const wav = await fs.readFile(outPath)
      return {
        mimeType: "audio/wav",
        audioBase64: wav.toString("base64"),
        speakable: text,
      }
    } finally {
      await fs.rm(outPath, { force: true }).catch(() => undefined)
    }
  }

  throw new Error("System TTS synthesis on this OS runs through browser speechSynthesis.")
}

async function fetchAudio(
  url: string,
  init: RequestInit,
  fallbackMime: string,
  speakable: string,
): Promise<SynthesizeResult> {
  const response = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(20_000),
  })
  if (!response.ok) {
    const detail = await response.text().catch(() => "")
    throw new Error(`TTS provider HTTP ${response.status}: ${detail.slice(0, 240) || response.statusText}`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  const mime = response.headers.get("content-type")?.split(";")[0]?.trim() || fallbackMime
  return {
    mimeType: mime,
    audioBase64: bytes.toString("base64"),
    speakable,
  }
}

async function fetchJsonSafe(url: string, init?: RequestInit, timeoutMs = 2_000): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
  }).catch(() => undefined)
  if (!response || !response.ok) return undefined
  return response.json().catch(() => undefined)
}

function parseLocalVoicesPayload(payload: unknown): VoiceOption[] {
  if (!payload || typeof payload !== "object") return []
  const record = payload as { voices?: unknown; data?: unknown }
  const rawList = Array.isArray(record.voices) ? record.voices : Array.isArray(record.data) ? record.data : []
  const items: VoiceOption[] = []
  for (const item of rawList) {
    if (typeof item === "string") {
      items.push({ id: item, name: item })
      continue
    }
    if (!item || typeof item !== "object") continue
    const obj = item as { id?: unknown; name?: unknown; voice_id?: unknown; language?: unknown }
    const id = typeof obj.id === "string" ? obj.id : typeof obj.voice_id === "string" ? obj.voice_id : undefined
    if (!id) continue
    const name = typeof obj.name === "string" ? obj.name : id
    const hint = typeof obj.language === "string" ? obj.language : undefined
    items.push({ id, name, hint })
  }
  return items
}

async function probeLocalEndpoint(customEndpoint?: string): Promise<{
  detectedEndpoint?: string
  voices: readonly VoiceOption[]
  models: readonly string[]
}> {
  const candidates = customEndpoint?.trim()
    ? [{ url: validateTtsEndpoint(customEndpoint), kind: "Custom Local TTS" }]
    : DEFAULT_LOCAL_CANDIDATES

  for (const candidate of candidates) {
    const base = candidate.url.replace(/\/v1$/i, "")
    const [audioVoices, rootVoices, modelsPayload] = await Promise.all([
      fetchJsonSafe(`${base}/v1/audio/voices`, undefined, 1_100),
      fetchJsonSafe(`${base}/voices`, undefined, 1_100),
      fetchJsonSafe(`${base}/v1/models`, undefined, 1_100),
    ])

    const parsedVoices = [
      ...parseLocalVoicesPayload(audioVoices),
      ...parseLocalVoicesPayload(rootVoices),
    ]
    const models = parseLocalVoicesPayload(modelsPayload).map((m) => m.id)

    if (audioVoices !== undefined || rootVoices !== undefined || modelsPayload !== undefined) {
      return {
        detectedEndpoint: candidate.url,
        voices: parsedVoices.length > 0 ? parsedVoices : LOCAL_CURATED_VOICES,
        models: models.length > 0 ? models : ["kokoro", "chatterbox", "tts-1"],
      }
    }

    const health = await fetch(`${base}/health`, { signal: AbortSignal.timeout(900) }).catch(() => undefined)
    if (health && health.ok) {
      return {
        detectedEndpoint: candidate.url,
        voices: LOCAL_CURATED_VOICES,
        models: ["kokoro", "chatterbox", "tts-1"],
      }
    }
  }

  return {
    detectedEndpoint: undefined,
    voices: LOCAL_CURATED_VOICES,
    models: ["kokoro", "chatterbox", "piper", "tts-1"],
  }
}

async function synthesizeOpenAiCompatible(input: {
  readonly baseUrl: string
  readonly model: string
  readonly voice: string
  readonly text: string
  readonly rate?: number
  readonly apiKey?: string
}): Promise<SynthesizeResult> {
  const url = buildOpenAiSpeechUrl(input.baseUrl)
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (input.apiKey?.trim()) headers.Authorization = `Bearer ${input.apiKey.trim()}`
  return fetchAudio(
    url,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: input.model,
        input: input.text,
        voice: input.voice,
        response_format: "mp3",
        ...(input.rate ? { speed: Math.max(0.25, Math.min(4, input.rate)) } : {}),
      }),
    },
    "audio/mpeg",
    input.text,
  )
}

/** Discovers available voices and local TTS endpoints for the given engine. */
export async function listVoices(input: {
  readonly engine: Bot.VoiceEngine
  readonly endpoint?: string
  readonly apiKey?: string
}): Promise<ListVoicesResult> {
  if (input.engine === "elevenlabs") {
    const key = input.apiKey?.trim() || process.env.ELEVENLABS_API_KEY?.trim()
    const base = validateTtsEndpoint(input.endpoint?.trim() || "https://api.elevenlabs.io")
    if (!key) {
      return { voices: ELEVENLABS_FALLBACK_VOICES, models: ELEVENLABS_MODELS }
    }
    const response = await fetch(`${base}/v1/voices`, {
      headers: { "xi-api-key": key },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined)
    if (!response || !response.ok) {
      return { voices: ELEVENLABS_FALLBACK_VOICES, models: ELEVENLABS_MODELS }
    }
    const payload = (await response.json().catch(() => undefined)) as
      | {
          voices?: Array<{
            voice_id?: string
            name?: string
            category?: string
            labels?: Record<string, string>
          }>
        }
      | undefined
    const fetched =
      payload?.voices
        ?.filter((item): item is { voice_id: string; name?: string; category?: string; labels?: Record<string, string> } =>
          Boolean(item.voice_id),
        )
        .map((item) => {
          const tags = [item.labels?.accent, item.labels?.gender, item.category].filter(Boolean)
          return {
            id: item.voice_id,
            name: item.name?.trim() || item.voice_id,
            hint: tags.length > 0 ? tags.join(" · ") : undefined,
          }
        }) ?? []
    return {
      voices: fetched.length > 0 ? fetched : ELEVENLABS_FALLBACK_VOICES,
      models: ELEVENLABS_MODELS,
    }
  }

  if (input.engine === "local" || input.engine === "chatterbox") {
    const custom = input.endpoint?.trim() || (input.engine === "chatterbox" ? "http://127.0.0.1:8004/v1" : undefined)
    const [piperStatus, probe, sysVoices] = await Promise.all([
      input.engine === "local" ? LocalTts.getStatus().catch(() => undefined) : Promise.resolve(undefined),
      probeLocalEndpoint(custom),
      listSystemVoices(),
    ])
    const piperVoices: VoiceOption[] =
      piperStatus?.models.map((item) => ({
        id: item.id,
        name: `${item.name}${item.installed ? " ✓" : ""}`,
        hint: `${item.languageLabel} · ${item.installed ? "установлена" : "автоскачивание"}`,
      })) ?? []
    return {
      detectedEndpoint: probe.detectedEndpoint,
      voices: [...piperVoices, ...probe.voices, ...sysVoices],
      models: probe.models,
    }
  }

  if (input.engine === "system") {
    return { voices: await listSystemVoices() }
  }

  if (input.engine === "openai") {
    return { voices: OPENAI_VOICES, models: ["gpt-4o-mini-tts", "tts-1-hd", "tts-1"] }
  }

  if (input.engine === "grok") {
    return { voices: GROK_VOICES, models: ["grok-2-tts"] }
  }

  return { voices: [] }
}

/** Synthesizes speech using OS voices, local neural servers, OpenAI, ElevenLabs, Fish Audio, Grok, or Chatterbox. */
export async function synthesize(input: {
  readonly text: string
  readonly voiceConfig?: Bot.VoiceConfig
}): Promise<SynthesizeResult> {
  const clean = speakableText(input.text)
  if (!clean) {
    throw new Error("No speakable words in message.")
  }

  const cfg = input.voiceConfig ?? { engine: "system" as const }
  const clipped = clean.slice(0, 4000)

  if (cfg.engine === "system") {
    return synthesizeSystemSpeech(clipped, cfg.voice, cfg.rate)
  }

  if (cfg.engine === "local") {
    const explicitEndpoint = cfg.endpoint?.trim()
    if (explicitEndpoint) {
      const base = validateTtsEndpoint(explicitEndpoint)
      return synthesizeOpenAiCompatible({
        baseUrl: base,
        model: cfg.model?.trim() || "kokoro",
        voice: cfg.voice?.trim() || "af_heart",
        text: clipped,
        rate: cfg.rate,
        apiKey: cfg.apiKey,
      })
    }

    const cleanVoice = cfg.voice?.trim() ?? ""
    const isPiperVoice =
      cleanVoice.length === 0 ||
      cleanVoice === "auto" ||
      cleanVoice === "ru_irina" ||
      /^(ru_RU|en_US|en_GB|[a-z]{2}_[A-Z]{2})-/.test(cleanVoice)
    const [localCfg, installedIDs, piperExe] = await Promise.all([
      LocalTts.readConfig(),
      LocalTts.listInstalledVoiceIDs(),
      LocalTts.resolvePiperExecutable(),
    ])
    const hasPiper = Boolean(piperExe) && installedIDs.length > 0

    if (!isPiperVoice && !hasPiper) {
      const envEndpoint = process.env.OPENCODE_LOCAL_TTS_URL?.trim() || process.env.LOCAL_TTS_URL?.trim()
      const probe = await probeLocalEndpoint(envEndpoint || undefined)
      if (probe.detectedEndpoint) {
        return synthesizeOpenAiCompatible({
          baseUrl: probe.detectedEndpoint,
          model: cfg.model?.trim() || probe.models[0] || "kokoro",
          voice: cleanVoice || "af_heart",
          text: clipped,
          rate: cfg.rate,
          apiKey: cfg.apiKey,
        })
      }
    }

    if (hasPiper || localCfg.autoDownload) {
      return LocalTts.synthesizeWithLocalPiper({
        text: clipped,
        voiceID: cfg.voice,
        rate: cfg.rate,
      })
    }

    return synthesizeSystemSpeech(clipped, cfg.voice, cfg.rate)
  }

  if (cfg.engine === "openai" || cfg.engine === "chatterbox") {
    const fallbackUrl = cfg.engine === "chatterbox" ? "http://127.0.0.1:8004/v1" : "https://api.openai.com/v1"
    const base = validateTtsEndpoint(cfg.endpoint?.trim() || fallbackUrl)
    return synthesizeOpenAiCompatible({
      baseUrl: base,
      model: cfg.model?.trim() || (cfg.engine === "chatterbox" ? "chatterbox" : "gpt-4o-mini-tts"),
      voice: cfg.voice?.trim() || "alloy",
      text: clipped,
      rate: cfg.rate,
      apiKey: cfg.apiKey,
    })
  }

  if (cfg.engine === "grok") {
    const key = cfg.apiKey?.trim()
    if (!key) throw new Error("Grok (xAI) TTS requires an xAI API key on the bot voice profile.")
    const base = validateTtsEndpoint(cfg.endpoint?.trim() || "https://api.x.ai/v1")
    return synthesizeOpenAiCompatible({
      baseUrl: base,
      model: cfg.model?.trim() || "grok-2-tts",
      voice: cfg.voice?.trim() || "eve",
      text: clipped,
      rate: cfg.rate,
      apiKey: key,
    })
  }

  if (cfg.engine === "elevenlabs") {
    const key = cfg.apiKey?.trim() || process.env.ELEVENLABS_API_KEY?.trim()
    if (!key) throw new Error("ElevenLabs TTS requires an API key on the bot voice profile.")
    const voiceID = cfg.voice?.trim() || "21m00Tcm4TlvDq8ikWAM"
    const base = validateTtsEndpoint(cfg.endpoint?.trim() || "https://api.elevenlabs.io")
    return fetchAudio(
      `${base}/v1/text-to-speech/${encodeURIComponent(voiceID)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "xi-api-key": key,
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text: clipped,
          model_id: cfg.model?.trim() || "eleven_multilingual_v2",
          voice_settings: {
            stability: 0.45,
            similarity_boost: 0.8,
            style: 0.15,
            use_speaker_boost: true,
          },
        }),
      },
      "audio/mpeg",
      clipped,
    )
  }

  if (cfg.engine === "fish") {
    const key = cfg.apiKey?.trim()
    if (!key) throw new Error("Fish Audio TTS requires an API key on the bot voice profile.")
    const base = validateTtsEndpoint(cfg.endpoint?.trim() || "https://api.fish.audio")
    return fetchAudio(
      `${base}/v1/tts`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          text: clipped,
          ...(cfg.voice?.trim() ? { reference_id: cfg.voice.trim() } : {}),
          format: "mp3",
        }),
      },
      "audio/mpeg",
      clipped,
    )
  }

  throw new Error(`Unsupported voice engine: ${String(cfg.engine)}`)
}
