import { encodeWav16kMono, prepareVoicePcm16k, resampleToMono16k } from "./voice-wav"

export type ActiveVoiceCapture = {
  readonly stop: () => Promise<Uint8Array | "too-short" | "no-speech">
  readonly discard: () => void
}

export type VoiceCaptureOptions = {
  readonly onSpeechEnd?: () => void
  readonly silenceMs?: number
}

const MIN_CAPTURE_MS = 180

/** Starts microphone capture using MediaRecorder and converts recorded frames to 16 kHz mono WAV. */
export async function startVoiceCapture(options?: VoiceCaptureOptions): Promise<ActiveVoiceCapture> {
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
  let vadTimer: ReturnType<typeof setInterval> | undefined
  let vadCtx: AudioContext | undefined

  if (options?.onSpeechEnd && typeof AudioContext !== "undefined") {
    try {
      const ctx = new AudioContext()
      vadCtx = ctx
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      source.connect(analyser)
      const buf = new Float32Array(analyser.fftSize)
      const silenceMs = options.silenceMs ?? 1350
      let heardSpeech = false
      let lastSpeechAt = Date.now()
      let fired = false

      vadTimer = setInterval(() => {
        if (settled || fired) return
        analyser.getFloatTimeDomainData(buf)
        let sum = 0
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
        const rms = Math.sqrt(sum / buf.length)
        const now = Date.now()
        if (rms >= 0.015) {
          heardSpeech = true
          lastSpeechAt = now
          return
        }
        if (heardSpeech && now - lastSpeechAt >= silenceMs && now - startedAt >= 650) {
          fired = true
          options.onSpeechEnd?.()
        }
      }, 80)
    } catch {
      // Ignore AudioContext setup failures in restricted environments.
    }
  }

  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data)
  }

  const releaseStream = () => {
    if (vadTimer !== undefined) {
      clearInterval(vadTimer)
      vadTimer = undefined
    }
    if (vadCtx) {
      void vadCtx.close().catch(() => undefined)
      vadCtx = undefined
    }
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
