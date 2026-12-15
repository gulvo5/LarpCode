type SynthStep = {
  freq: number
  endFreq?: number
  delay: number
  duration: number
  gain: number
  wave: OscillatorType
}

const SYNTH_SOUNDS = {
  "zen-chime": [
    { freq: 440, delay: 0, duration: 0.22, gain: 0.08, wave: "sine" },
    { freq: 659.25, delay: 0.08, duration: 0.28, gain: 0.06, wave: "sine" },
  ],
  "zen-bell": [
    { freq: 523.25, delay: 0, duration: 0.24, gain: 0.08, wave: "sine" },
    { freq: 783.99, delay: 0.09, duration: 0.26, gain: 0.05, wave: "sine" },
  ],
  "zen-drop": [{ freq: 520, endFreq: 760, delay: 0, duration: 0.14, gain: 0.07, wave: "sine" }],
  "zen-warn": [
    { freq: 392, delay: 0, duration: 0.16, gain: 0.07, wave: "sine" },
    { freq: 329.63, delay: 0.12, duration: 0.22, gain: 0.07, wave: "sine" },
  ],
  "mech-confirm": [
    { freq: 1100, delay: 0, duration: 0.035, gain: 0.08, wave: "triangle" },
    { freq: 1480, delay: 0.055, duration: 0.045, gain: 0.07, wave: "triangle" },
  ],
  "mech-tick": [{ freq: 920, delay: 0, duration: 0.03, gain: 0.08, wave: "square" }],
  "mech-ask": [
    { freq: 880, delay: 0, duration: 0.035, gain: 0.07, wave: "triangle" },
    { freq: 1180, delay: 0.06, duration: 0.04, gain: 0.07, wave: "triangle" },
  ],
  "mech-err": [
    { freq: 240, delay: 0, duration: 0.07, gain: 0.09, wave: "sawtooth" },
    { freq: 170, delay: 0.08, duration: 0.1, gain: 0.08, wave: "sawtooth" },
  ],
  "synth-chime": [
    { freq: 523.25, delay: 0, duration: 0.1, gain: 0.06, wave: "triangle" },
    { freq: 659.25, delay: 0.07, duration: 0.12, gain: 0.06, wave: "triangle" },
    { freq: 783.99, delay: 0.14, duration: 0.18, gain: 0.05, wave: "triangle" },
  ],
  "synth-pulse": [
    { freq: 440, delay: 0, duration: 0.09, gain: 0.06, wave: "triangle" },
    { freq: 587.33, delay: 0.08, duration: 0.12, gain: 0.06, wave: "triangle" },
  ],
  "synth-ask": [{ freq: 392, endFreq: 554.37, delay: 0, duration: 0.15, gain: 0.07, wave: "triangle" }],
  "synth-err": [{ freq: 220, endFreq: 138.59, delay: 0, duration: 0.22, gain: 0.08, wave: "sawtooth" }],
} as const

export type SynthSoundID = keyof typeof SYNTH_SOUNDS

function getSynthSteps(id: SynthSoundID): readonly SynthStep[] {
  return SYNTH_SOUNDS[id]
}

let audioFiles: Record<string, () => Promise<string>> | undefined
let audioLoads: Record<AudioAssetID, () => Promise<string>> | undefined
let sharedContext: AudioContext | undefined

function getFiles() {
  if (audioFiles) return audioFiles
  // SAFETY: vite glob for bundled audio assets always resolves to dynamic string URL loaders.
  audioFiles = import.meta.glob("../../../../ui/src/assets/audio/*.aac", { import: "default" }) as Record<
    string,
    () => Promise<string>
  >
  return audioFiles
}

export const SOUND_OPTIONS = [
  { id: "zen-chime", label: "sound.option.zenChime" },
  { id: "zen-bell", label: "sound.option.zenBell" },
  { id: "zen-drop", label: "sound.option.zenDrop" },
  { id: "zen-warn", label: "sound.option.zenWarn" },
  { id: "mech-confirm", label: "sound.option.mechConfirm" },
  { id: "mech-tick", label: "sound.option.mechTick" },
  { id: "mech-ask", label: "sound.option.mechAsk" },
  { id: "mech-err", label: "sound.option.mechErr" },
  { id: "synth-chime", label: "sound.option.synthChime" },
  { id: "synth-pulse", label: "sound.option.synthPulse" },
  { id: "synth-ask", label: "sound.option.synthAsk" },
  { id: "synth-err", label: "sound.option.synthErr" },
  { id: "alert-01", label: "sound.option.alert01" },
  { id: "alert-02", label: "sound.option.alert02" },
  { id: "alert-03", label: "sound.option.alert03" },
  { id: "alert-04", label: "sound.option.alert04" },
  { id: "alert-05", label: "sound.option.alert05" },
  { id: "alert-06", label: "sound.option.alert06" },
  { id: "alert-07", label: "sound.option.alert07" },
  { id: "alert-08", label: "sound.option.alert08" },
  { id: "alert-09", label: "sound.option.alert09" },
  { id: "alert-10", label: "sound.option.alert10" },
  { id: "bip-bop-01", label: "sound.option.bipbop01" },
  { id: "bip-bop-02", label: "sound.option.bipbop02" },
  { id: "bip-bop-03", label: "sound.option.bipbop03" },
  { id: "bip-bop-04", label: "sound.option.bipbop04" },
  { id: "bip-bop-05", label: "sound.option.bipbop05" },
  { id: "bip-bop-06", label: "sound.option.bipbop06" },
  { id: "bip-bop-07", label: "sound.option.bipbop07" },
  { id: "bip-bop-08", label: "sound.option.bipbop08" },
  { id: "bip-bop-09", label: "sound.option.bipbop09" },
  { id: "bip-bop-10", label: "sound.option.bipbop10" },
  { id: "staplebops-01", label: "sound.option.staplebops01" },
  { id: "staplebops-02", label: "sound.option.staplebops02" },
  { id: "staplebops-03", label: "sound.option.staplebops03" },
  { id: "staplebops-04", label: "sound.option.staplebops04" },
  { id: "staplebops-05", label: "sound.option.staplebops05" },
  { id: "staplebops-06", label: "sound.option.staplebops06" },
  { id: "staplebops-07", label: "sound.option.staplebops07" },
  { id: "nope-01", label: "sound.option.nope01" },
  { id: "nope-02", label: "sound.option.nope02" },
  { id: "nope-03", label: "sound.option.nope03" },
  { id: "nope-04", label: "sound.option.nope04" },
  { id: "nope-05", label: "sound.option.nope05" },
  { id: "nope-06", label: "sound.option.nope06" },
  { id: "nope-07", label: "sound.option.nope07" },
  { id: "nope-08", label: "sound.option.nope08" },
  { id: "nope-09", label: "sound.option.nope09" },
  { id: "nope-10", label: "sound.option.nope10" },
  { id: "nope-11", label: "sound.option.nope11" },
  { id: "nope-12", label: "sound.option.nope12" },
  { id: "yup-01", label: "sound.option.yup01" },
  { id: "yup-02", label: "sound.option.yup02" },
  { id: "yup-03", label: "sound.option.yup03" },
  { id: "yup-04", label: "sound.option.yup04" },
  { id: "yup-05", label: "sound.option.yup05" },
  { id: "yup-06", label: "sound.option.yup06" },
] as const

export type SoundPackPreset = {
  id: "default" | "zen" | "mech" | "synth"
  agent: string
  permissions: string
  questions: string
  errors: string
}

export const SOUND_PACK_PRESETS: readonly SoundPackPreset[] = [
  {
    id: "default",
    agent: "staplebops-01",
    permissions: "staplebops-02",
    questions: "staplebops-05",
    errors: "nope-03",
  },
  {
    id: "zen",
    agent: "zen-chime",
    permissions: "zen-bell",
    questions: "zen-drop",
    errors: "zen-warn",
  },
  {
    id: "mech",
    agent: "mech-confirm",
    permissions: "mech-tick",
    questions: "mech-ask",
    errors: "mech-err",
  },
  {
    id: "synth",
    agent: "synth-chime",
    permissions: "synth-pulse",
    questions: "synth-ask",
    errors: "synth-err",
  },
]

type SoundOption = (typeof SOUND_OPTIONS)[number]
type SoundID = SoundOption["id"]
type AudioAssetID = Exclude<SoundID, SynthSoundID>

function isSynthSoundID(id: string): id is SynthSoundID {
  return id in SYNTH_SOUNDS
}

function getLoads() {
  if (audioLoads) return audioLoads
  // SAFETY: filtered glob keys match the `.aac` asset subset of SoundID.
  audioLoads = Object.fromEntries(
    Object.entries(getFiles()).flatMap(([path, load]) => {
      const file = path.split("/").at(-1)
      if (!file) return []
      return [[file.replace(/\.aac$/, ""), load] as const]
    }),
  ) as Record<AudioAssetID, () => Promise<string>>
  return audioLoads
}

const cache = new Map<AudioAssetID, Promise<string | undefined>>()

function soundSrc(id: string | undefined) {
  if (!id || isSynthSoundID(id)) return Promise.resolve(undefined)
  const loads = getLoads()
  if (!(id in loads)) return Promise.resolve(undefined)
  // SAFETY: `id in loads` narrows `id` to a bundled AudioAssetID.
  const key = id as AudioAssetID
  const hit = cache.get(key)
  if (hit) return hit

  const next = loads[key]().catch(() => undefined)
  cache.set(key, next)
  return next
}

function getAudioContext(): AudioContext | undefined {
  if (typeof AudioContext === "undefined") return undefined
  if (!sharedContext || sharedContext.state === "closed") {
    sharedContext = new AudioContext()
  }
  if (sharedContext.state === "suspended") void sharedContext.resume().catch(() => undefined)
  return sharedContext
}

function playSynthSound(id: SynthSoundID) {
  const ctx = getAudioContext()
  if (!ctx) return undefined

  const steps = getSynthSteps(id)
  const now = ctx.currentTime
  const activeNodes: Array<{ stop: () => void }> = []
  let stopped = false

  for (const step of steps) {
    const osc = ctx.createOscillator()
    const amp = ctx.createGain()
    osc.type = step.wave
    const t0 = now + step.delay
    const t1 = t0 + step.duration
    osc.frequency.setValueAtTime(step.freq, t0)
    if (step.endFreq !== undefined) osc.frequency.exponentialRampToValueAtTime(step.endFreq, t1)

    amp.gain.setValueAtTime(0.0001, t0)
    amp.gain.linearRampToValueAtTime(step.gain, t0 + 0.01)
    amp.gain.exponentialRampToValueAtTime(0.0001, t1)

    osc.connect(amp)
    amp.connect(ctx.destination)
    osc.start(t0)
    osc.stop(t1 + 0.02)
    activeNodes.push(osc)
  }

  return () => {
    if (stopped) return
    stopped = true
    for (const node of activeNodes) {
      node.stop()
    }
  }
}

export function playSound(src: string | undefined) {
  if (typeof Audio === "undefined") return
  if (!src) return
  const audio = new Audio(src)
  audio.play().catch(() => undefined)

  return () => {
    audio.pause()
    audio.currentTime = 0
  }
}

export function playSoundById(id: string | undefined) {
  if (id && isSynthSoundID(id)) {
    return Promise.resolve(playSynthSound(id))
  }
  return soundSrc(id).then((src) => playSound(src))
}
