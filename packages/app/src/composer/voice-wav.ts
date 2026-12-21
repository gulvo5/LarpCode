export const WHISPER_SAMPLE_RATE = 16_000

const MIN_PEAK_THRESHOLD = 0.006
const MIN_FRAME_RMS_THRESHOLD = 0.0025
const TARGET_PEAK = 0.65
const MAX_NORM_GAIN = 10
const RMS_WINDOW_SAMPLES = 640 // 40 ms at 16 kHz
const TRIM_PAD_SAMPLES = 2560 // 160 ms padding preserved on both edges

/** Mixes multi-channel PCM float samples down to mono and resamples cleanly to 16 kHz for whisper.cpp. */
export function resampleToMono16k(channels: readonly Float32Array[], sourceRate: number): Float32Array {
  if (channels.length === 0 || sourceRate <= 0) return new Float32Array(0)
  const inputLength = channels[0]?.length ?? 0
  if (inputLength === 0) return new Float32Array(0)

  const mono = new Float32Array(inputLength)
  const channelCount = channels.length
  for (let i = 0; i < inputLength; i++) {
    let sum = 0
    for (let ch = 0; ch < channelCount; ch++) {
      sum += channels[ch]?.[i] ?? 0
    }
    mono[i] = sum / channelCount
  }

  if (sourceRate === WHISPER_SAMPLE_RATE) return mono

  const ratio = sourceRate / WHISPER_SAMPLE_RATE
  const outputLength = Math.max(1, Math.round(inputLength / ratio))
  const output = new Float32Array(outputLength)

  if (ratio > 1) {
    // Box-filter decimation avoids aliasing high-frequency noise into speech bands when downsampling.
    for (let i = 0; i < outputLength; i++) {
      const start = Math.floor(i * ratio)
      const end = Math.min(inputLength, Math.max(start + 1, Math.floor((i + 1) * ratio)))
      let acc = 0
      for (let j = start; j < end; j++) acc += mono[j]
      output[i] = acc / (end - start)
    }
    return output
  }

  for (let i = 0; i < outputLength; i++) {
    const srcPos = i * ratio
    const idx = Math.floor(srcPos)
    const frac = srcPos - idx
    const a = mono[idx] ?? 0
    const b = mono[Math.min(inputLength - 1, idx + 1)] ?? a
    output[i] = a + (b - a) * frac
  }
  return output
}

/**
 * Removes DC bias, rejects silence/muted mic captures, trims leading/trailing dead air,
 * and gently normalizes quiet microphone input so Whisper auto-detect and Russian decoding stay reliable.
 */
export function prepareVoicePcm16k(samples: Float32Array): Float32Array | "no-speech" {
  if (samples.length < 1600) return "no-speech"

  let sum = 0
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i]
  }
  const mean = sum / samples.length

  const centered = new Float32Array(samples.length)
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    const val = samples[i] - mean
    centered[i] = val
    const abs = Math.abs(val)
    if (abs > peak) peak = abs
  }

  if (peak < MIN_PEAK_THRESHOLD) return "no-speech"

  const frameRms: number[] = []
  let maxFrameRms = 0
  for (let start = 0; start < centered.length; start += RMS_WINDOW_SAMPLES) {
    const end = Math.min(centered.length, start + RMS_WINDOW_SAMPLES)
    let sq = 0
    for (let i = start; i < end; i++) {
      const s = centered[i]
      sq += s * s
    }
    const rms = Math.sqrt(sq / (end - start))
    frameRms.push(rms)
    if (rms > maxFrameRms) maxFrameRms = rms
  }

  if (maxFrameRms < MIN_FRAME_RMS_THRESHOLD) return "no-speech"

  const activeThreshold = Math.max(maxFrameRms * 0.12, MIN_FRAME_RMS_THRESHOLD)
  let firstActive = -1
  let lastActive = -1
  for (let idx = 0; idx < frameRms.length; idx++) {
    if (frameRms[idx] < activeThreshold) continue
    if (firstActive === -1) firstActive = idx
    lastActive = idx
  }

  if (firstActive === -1 || lastActive === -1) return "no-speech"

  const trimStart = Math.max(0, firstActive * RMS_WINDOW_SAMPLES - TRIM_PAD_SAMPLES)
  const trimEnd = Math.min(centered.length, (lastActive + 1) * RMS_WINDOW_SAMPLES + TRIM_PAD_SAMPLES)
  const trimmed = centered.subarray(trimStart, trimEnd)

  if (trimmed.length < 1600) return "no-speech"

  let trimmedPeak = 0
  for (let i = 0; i < trimmed.length; i++) {
    const abs = Math.abs(trimmed[i])
    if (abs > trimmedPeak) trimmedPeak = abs
  }

  const gain = trimmedPeak > 0 && trimmedPeak < TARGET_PEAK ? Math.min(MAX_NORM_GAIN, TARGET_PEAK / trimmedPeak) : 1
  if (gain === 1 && trimmedPeak <= 0.96) return new Float32Array(trimmed)

  const scale = trimmedPeak > 0.96 ? 0.95 / trimmedPeak : gain
  const normalized = new Float32Array(trimmed.length)
  for (let i = 0; i < trimmed.length; i++) {
    normalized[i] = Math.max(-0.98, Math.min(0.98, trimmed[i] * scale))
  }
  return normalized
}

/** Encodes 16 kHz mono float PCM samples into a canonical 16-bit RIFF/WAVE byte buffer. */
export function encodeWav16kMono(samples: Float32Array): Uint8Array {
  const dataBytes = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)

  writeAscii(view, 0, "RIFF")
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(view, 8, "WAVE")
  writeAscii(view, 12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, WHISPER_SAMPLE_RATE, true)
  view.setUint32(28, WHISPER_SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(view, 36, "data")
  view.setUint32(40, dataBytes, true)

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff)
    view.setInt16(44 + i * 2, int16, true)
  }

  return new Uint8Array(buffer)
}

/** Pads recognized text with word-boundary spaces when inserted into existing composer text. */
export function formatVoiceTranscript(existing: string, cursor: number | undefined, recognized: string): string {
  const clean = recognized.trim()
  if (!clean) return ""
  const pos = Math.max(0, Math.min(existing.length, cursor ?? existing.length))
  const before = existing.slice(0, pos)
  const after = existing.slice(pos)
  const prefix = before.length > 0 && !/\s$/.test(before) ? " " : ""
  const suffix = after.length > 0 && !/^\s/.test(after) ? " " : ""
  return `${prefix}${clean}${suffix}`
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i))
  }
}
