import { encodeWav16kMono, prepareVoicePcm16k, resampleToMono16k } from "./voice-wav"

export type ActiveVoiceCapture = {
  readonly stop: () => Promise<Uint8Array | "too-short" | "no-speech">
  readonly discard: () => void
}

const MIN_CAPTURE_MS = 180

/** Starts microphone capture using MediaRecorder and converts recorded frames to 16 kHz mono WAV. */
export async function startVoiceCapture(): Promise<ActiveVoiceCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  })

  const chunks: Blob[] = []

  const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
    ? "audio/webm;codecs=opus"
    : MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : undefined

  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
  const startedAt = Date.now()
  let settled = false

  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data)
  }

  const releaseStream = () => {
    stream.getTracks().forEach((track) => track.stop())
  }

  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve()
    recorder.onerror = () => resolve()
  })

  recorder.start(120)

  return {
    discard: () => {
      if (settled) return
      settled = true

      if (recorder.state !== "inactive") recorder.stop()

      releaseStream()
    },
    stop: async () => {
      if (settled) return "too-short"
      settled = true

      if (recorder.state !== "inactive") recorder.stop()

      await stopped
      releaseStream()

      const elapsed = Date.now() - startedAt

      if (elapsed < MIN_CAPTURE_MS || chunks.length === 0) return "too-short"

      const fallbackType = chunks[0]?.type || (MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "audio/webm")
      const blob = new Blob(chunks, { type: recorder.mimeType || fallbackType })

      if (blob.size === 0) return "too-short"

      const audioCtx = new AudioContext()

      try {
        const buffer = await audioCtx.decodeAudioData(await blob.arrayBuffer())
        const channels: Float32Array[] = []

        for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
          channels.push(buffer.getChannelData(ch))
        }

        const mono = resampleToMono16k(channels, buffer.sampleRate)

        if (mono.length < 1600) return "too-short"

        const prepared = prepareVoicePcm16k(mono)

        if (prepared === "no-speech") return "no-speech"

        return encodeWav16kMono(prepared)
      } finally {
        await audioCtx.close().catch(() => undefined)
      }
    },
  }
}
