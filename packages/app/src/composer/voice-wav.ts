export const WHISPER_SAMPLE_RATE = 16_000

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
