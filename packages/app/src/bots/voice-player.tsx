import type { BotInfo, BotVoiceConfig } from "@opencode/client/promise"
import type { Data } from "@opencode/client/solid"
import { BotAvatar } from "@opencode/ui/bot-avatar"
import { Icon } from "@opencode/ui/icon"
import { createEffect, createMemo, createSignal, For, onCleanup, Show, useContext } from "solid-js"
import { resolveWhisperLanguage, whisperModelFile } from "@/composer/voice-language"
import { startVoiceCapture, type ActiveVoiceCapture } from "@/composer/voice-recorder"
import { SettingsContext } from "@/settings/model"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import type { ServerSDK } from "@/runtime/server/client"
import { clearNotchLiveTask, setNotchLiveTask } from "@/shell/notifications/notch-store"
import { showToast } from "@/shell/notifications/toast"
import { cachedBots, readSessionGroupState, resolveBotInfo } from "./store"
import "./voice-call.css"

/** Client-side mirror of `speakableText` for browser `speechSynthesis` fallback. */
export function speakableClientText(raw: string): string {
  let text = raw.replace(/\r\n?/g, "\n")
  text = text.replace(/```([A-Za-z0-9_-]*)[^\n]*\n[\s\S]*?```/g, (_match, lang: string) =>
    lang.trim() ? ` Code block in ${lang.trim()}. ` : " Code block omitted. ",
  )
  text = text.replace(/`([^`]+)`/g, (_match, code: string) =>
    code.length > 48 || /[/{}\\[\]();=]/.test(code) ? " code snippet " : code,
  )
  text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
  text = text.replace(/https?:\/\/\S+/g, "")
  text = text.replace(/^#{1,6}\s+/gm, "")
  text = text.replace(/^>\s?/gm, "")
  text = text.replace(/^\s*[-*+]\s+/gm, "")
  text = text.replace(/^\s*\d+\.\s+/gm, "")
  text = text.replace(/\|/g, ", ")
  text = text.replace(/[*_~]{1,3}/g, "")
  text = text.replace(/<\/?[a-zA-Z0-9_-]+(?:\s+[^>]*)?>/g, " ")
  text = text.replace(/\p{Extended_Pictographic}/gu, " ")
  text = text.replace(/\n+/g, ". ").replace(/\s+/g, " ").trim()

  return /[\p{L}\p{N}]/u.test(text) ? text : ""
}

const [speakingMessageID, setSpeakingMessageID] = createSignal<string | undefined>(undefined)

let activeAudio: HTMLAudioElement | undefined

let activeAudioUrl: string | undefined

let speakSeq = 0

export function primeBotAudioPlayback(): void {
  if (typeof window === "undefined" || typeof Audio === "undefined") return
  if (!activeAudio) {
    activeAudio = new Audio()
    activeAudio.preload = "auto"
  }
}

export function stopBotSpeech(): void {
  speakSeq += 1

  if (activeAudio) {
    activeAudio.onended = null
    activeAudio.onerror = null
    activeAudio.pause()
    activeAudio.removeAttribute("src")
    activeAudio.load()
  }

  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl)
    activeAudioUrl = undefined
  }

  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel()
  }

  setSpeakingMessageID(undefined)
}

export function activeSpeakingMessageID(): string | undefined {
  return speakingMessageID()
}

function playBrowserSpeech(text: string, config: BotVoiceConfig | undefined, token: number): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      resolve()

      return
    }

    const clean = speakableClientText(text)

    if (!clean) {
      resolve()

      return
    }

    const utterance = new SpeechSynthesisUtterance(clean)

    if (config?.rate && config.rate > 0) utterance.rate = Math.max(0.5, Math.min(2, config.rate))

    if (config?.voice?.trim()) {
      const target = config.voice.trim().toLowerCase()

      const matched = window.speechSynthesis
        .getVoices()
        .find((item) => item.name.toLowerCase().includes(target) || item.voiceURI.toLowerCase().includes(target))

      if (matched) utterance.voice = matched
    }

    utterance.onend = () => {
      if (speakSeq === token) setSpeakingMessageID(undefined)
      resolve()
    }

    utterance.onerror = () => {
      if (speakSeq === token) setSpeakingMessageID(undefined)
      resolve()
    }

    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)
  })
}

function playBase64Audio(mimeType: string, audioBase64: string, token: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const raw = atob(audioBase64)
    const bytes = new Uint8Array(raw.length)

    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    const blob = new Blob([bytes], { type: mimeType })
    const url = URL.createObjectURL(blob)
    const audio = activeAudio ?? new Audio()
    audio.onended = null
    audio.onerror = null
    audio.src = url
    activeAudio = audio
    activeAudioUrl = url
    audio.onended = () => {
      if (speakSeq === token) stopBotSpeech()
      resolve()
    }

    audio.onerror = () => {
      if (speakSeq === token) stopBotSpeech()
      reject(new Error("Audio playback failed"))
    }

    void audio.play().catch((err) => {
      if (speakSeq === token) stopBotSpeech()
      reject(err)
    })
  })
}

export async function speakBotText(input: {
  readonly sdk: ServerSDK
  readonly messageID: string
  readonly agentID?: string
  readonly text: string
  readonly voiceConfig?: BotVoiceConfig
  readonly notifyOnError?: boolean
}): Promise<void> {
  const bot = resolveBotInfo(input.agentID)
  const voiceConfig = input.voiceConfig ?? bot?.voice
  const clean = speakableClientText(input.text)

  if (!clean) return

  stopBotSpeech()
  const token = speakSeq
  setSpeakingMessageID(input.messageID)

  let serverError: string | undefined

  const serverAudio = await input.sdk.api.experimental.bot
    .tts({
      text: input.text,
      ...(bot ? { botID: bot.id } : {}),
      ...(input.voiceConfig ? { voiceConfig: input.voiceConfig } : {}),
    })
    .catch((err: unknown) => {
      serverError = err instanceof Error ? err.message : String(err)

      return undefined
    })

  if (speakSeq !== token) return

  if (
    serverError &&
    (input.notifyOnError || isBotVoiceCallActive() || (voiceConfig?.engine && voiceConfig.engine !== "system"))
  ) {
    showToast({
      variant: "error",
      title: "TTS",
      description: serverError,
    })

    if (input.notifyOnError) {
      setSpeakingMessageID(undefined)

      return
    }
  }

  if (serverAudio && serverAudio.audioBase64) {
    let playErr: string | undefined
    const played = await playBase64Audio(serverAudio.mimeType, serverAudio.audioBase64, token)
      .then(() => true)
      .catch((err: unknown) => {
        playErr = err instanceof Error ? err.message : String(err)
        return false
      })

    if (played || speakSeq !== token) return
    if (playErr && (input.notifyOnError || isBotVoiceCallActive())) {
      showToast({ variant: "error", title: "Audio", description: playErr })
    }
  }

  await playBrowserSpeech(clean, voiceConfig, token)
}

export async function toggleBotSpeech(input: {
  readonly sdk: ServerSDK
  readonly messageID: string
  readonly agentID?: string
  readonly text: string
}): Promise<void> {
  if (speakingMessageID() === input.messageID) {
    stopBotSpeech()

    return
  }

  await speakBotText(input)
}

export type BotCallPhase = "connecting" | "ready" | "listening" | "transcribing" | "thinking" | "speaking"

export type BotVoiceTurn = {
  readonly id: string
  readonly speaker: "user" | "bot"
  readonly botName?: string
  readonly botColor?: string
  readonly text: string
}

export type BotCallReply = {
  readonly text?: string
  readonly speakerBot?: BotInfo
}

export type BotCallTurnOptions = {
  readonly groupBots?: readonly BotInfo[]
  readonly onReply?: (reply: BotCallReply) => void
  readonly onError?: (message: string) => void
}

export type BotVoiceCallInput = {
  readonly bot?: BotInfo
  readonly groupBots?: readonly BotInfo[]
  readonly sessionID?: string
  readonly agentName: string
  readonly sdk: ServerSDK
  readonly onSendPrompt: (
    text: string,
    targetBot?: BotInfo,
    options?: BotCallTurnOptions,
  ) => Promise<BotCallReply | string | undefined>
}

type ActiveBotCallState = {
  readonly id: string
  readonly bot?: BotInfo
  readonly groupBots: readonly BotInfo[]
  readonly sessionID?: string
  readonly focusedBotID?: string
  readonly agentName: string
  readonly sdk: ServerSDK
  readonly onSendPrompt: (
    text: string,
    targetBot?: BotInfo,
    options?: BotCallTurnOptions,
  ) => Promise<BotCallReply | string | undefined>
  readonly phase: BotCallPhase
  readonly minimized: boolean
  readonly micMuted: boolean
  readonly speakerMuted: boolean
  readonly handsFree: boolean
  readonly transcriptOpen: boolean
  readonly addPickerOpen: boolean
  readonly speakingBotID?: string
  readonly startedAt: number
  readonly turns: readonly BotVoiceTurn[]
}

const CALL_NOTCH_ID = "bots:voice-call"

const [activeCall, setActiveCall] = createSignal<ActiveBotCallState | undefined>(undefined)

let activeCapture: ActiveVoiceCapture | undefined

let activeConnectTimer: ReturnType<typeof setTimeout> | undefined

let activeHandsFreeTimer: ReturnType<typeof setTimeout> | undefined

function clearCallTimers() {
  if (activeConnectTimer !== undefined) {
    clearTimeout(activeConnectTimer)
    activeConnectTimer = undefined
  }

  if (activeHandsFreeTimer !== undefined) {
    clearTimeout(activeHandsFreeTimer)
    activeHandsFreeTimer = undefined
  }
}

export function isBotVoiceCallActive(): boolean {
  return activeCall() !== undefined
}

export function endBotVoiceCall(): void {
  clearCallTimers()
  activeCapture?.discard()
  activeCapture = undefined
  stopBotSpeech()
  clearNotchLiveTask(CALL_NOTCH_ID)
  setActiveCall(undefined)
}

export type BotVoiceData = {
  readonly session: Pick<Data["session"], "get" | "message" | "status" | "prompt" | "sync">
}

function readMessageErrorText(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined
  const record = error as { message?: unknown; name?: unknown; data?: { message?: unknown } }
  if (typeof record.data?.message === "string" && record.data.message.trim()) return record.data.message.trim()
  if (typeof record.message === "string" && record.message.trim()) return record.message.trim()
  if (typeof record.name === "string" && record.name.trim()) return record.name.trim()
  return undefined
}

export async function sendBotSessionVoiceTurn(input: {
  readonly sdk: ServerSDK
  readonly data: BotVoiceData
  readonly sessionID: string
  readonly transcript: string
  readonly bot?: BotInfo
  readonly directTarget?: BotInfo
  readonly groupBots?: readonly BotInfo[]
  readonly onReply?: (reply: BotCallReply) => void
  readonly onError?: (message: string) => void
}): Promise<BotCallReply | undefined> {
  await input.data.session.sync(input.sessionID).catch(() => undefined)

  const seen = new Set(
    (input.data.session.message.list(input.sessionID) ?? [])
      .filter((msg) => msg.type === "assistant" && msg.time.completed !== undefined)
      .map((msg) => msg.id),
  )

  const info = input.data.session.get(input.sessionID)
  const rosterGroup = input.groupBots && input.groupBots.length > 0 ? input.groupBots : []
  const inGroup = readSessionGroupState(info).members.length > 0 || rosterGroup.length > 1
  const target = input.directTarget ?? (!inGroup ? input.bot : undefined)

  let expectedReplies = 1
  const mentionsInText = (input.transcript.match(/@([a-z0-9_-]+)/gi) ?? []).map((item) => item.slice(1).toLowerCase())

  const mentionedCallBots =
    mentionsInText.length > 0
      ? rosterGroup.filter((member) => mentionsInText.includes(member.handle.toLowerCase()))
      : []

  if (inGroup && !input.directTarget && (mentionedCallBots.length !== 1 || rosterGroup.length > 1)) {
    const requestedIDs =
      mentionedCallBots.length > 0
        ? mentionedCallBots.map((item) => String(item.id))
        : rosterGroup.length > 1
          ? rosterGroup.map((item) => String(item.id))
          : undefined

    const dispatched = await input.sdk.api.experimental.bot
      .groupPrompt({
        sessionID: input.sessionID,
        text: input.transcript,
        ...(requestedIDs && requestedIDs.length > 0 ? { bots: requestedIDs } : {}),
      })
      .catch((err: unknown) => {
        input.onError?.(err instanceof Error ? err.message : String(err))
        return undefined
      })

    if (dispatched?.dispatchedBots.length) {
      expectedReplies = dispatched.dispatchedBots.length
    }
  } else {
    if (!inGroup && target) {
      await input.sdk.api.session.switchAgent({ sessionID: input.sessionID, agent: target.id }).catch(() => undefined)
    }

    const outbound =
      inGroup && target && !input.transcript.includes("@")
        ? `@${target.handle} ${input.transcript}`
        : input.transcript

    await input.data.session
      .prompt(
        inGroup && target
          ? { sessionID: input.sessionID, text: outbound, agents: [{ name: target.handle }] }
          : { sessionID: input.sessionID, text: outbound },
      )
      .catch((err: unknown) => {
        input.onError?.(err instanceof Error ? err.message : String(err))
      })
  }

  return new Promise((resolve) => {
    const dispatchedAt = Date.now()
    const deadline = dispatchedAt + Math.max(90_000, expectedReplies * 60_000)
    const replies: BotCallReply[] = []
    let sawRunning = false
    let idleSince: number | undefined
    let emptyIdleSince: number | undefined

    const timer = setInterval(() => {
      if (!isBotVoiceCallActive()) {
        clearInterval(timer)
        resolve(replies.at(-1))

        return
      }

      const status = input.data.session.status(input.sessionID)
      if (status === "running") {
        sawRunning = true
        emptyIdleSince = undefined
      }
      const messages = input.data.session.message.list(input.sessionID) ?? []

      for (const msg of messages) {
        if (msg.type !== "assistant" || msg.time.completed === undefined || seen.has(msg.id)) continue
        seen.add(msg.id)

        const text = msg.content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n")
          .trim()

        if (!text) {
          const errText = "error" in msg ? readMessageErrorText(msg.error) : undefined
          if (errText) {
            input.onError?.(errText)
            clearInterval(timer)
            resolve(replies.at(-1))
            return
          }
          continue
        }
        const speakerBot = (msg.agent ? resolveBotInfo(msg.agent) : undefined) ?? target ?? input.bot
        const entry: BotCallReply = { text, speakerBot }
        replies.push(entry)
        idleSince = undefined
        emptyIdleSince = undefined
        input.onReply?.(entry)
      }

      if (replies.length >= expectedReplies && status === "idle") {
        clearInterval(timer)
        resolve(replies.at(-1))

        return
      }

      if (replies.length > 0 && status === "idle") {
        idleSince ??= Date.now()

        if (Date.now() - idleSince >= 2_500) {
          clearInterval(timer)
          resolve(replies.at(-1))

          return
        }
      } else {
        idleSince = undefined
      }

      if (replies.length === 0 && status === "idle" && (sawRunning || Date.now() - dispatchedAt >= 3_500)) {
        emptyIdleSince ??= Date.now()
        if (Date.now() - emptyIdleSince >= 1_500) {
          clearInterval(timer)
          resolve(undefined)
          return
        }
      }

      if (Date.now() >= deadline) {
        clearInterval(timer)
        resolve(replies.at(-1))
      }
    }, 150)
  })
}

export function startBotVoiceCall(input: BotVoiceCallInput): void {
  endBotVoiceCall()
  primeBotAudioPlayback()
  const callID = `tg-call-${Date.now()}`

  const participants = input.groupBots?.length
    ? input.groupBots
    : input.bot
      ? [input.bot]
      : []

  const state: ActiveBotCallState = {
    id: callID,
    bot: input.bot ?? (participants.length === 1 ? participants[0] : undefined),
    groupBots: participants,
    sessionID: input.sessionID,
    focusedBotID: undefined,
    agentName: input.bot?.name ?? input.agentName,
    sdk: input.sdk,
    onSendPrompt: input.onSendPrompt,
    phase: "connecting",
    minimized: false,
    micMuted: false,
    speakerMuted: false,
    handsFree: true,
    transcriptOpen: false,
    addPickerOpen: false,
    speakingBotID: undefined,
    startedAt: Date.now(),
    turns: [],
  }

  setActiveCall(state)
  setNotchLiveTask({
    id: CALL_NOTCH_ID,
    label: participants.length > 1 ? `Voice: ${participants.length} bots` : `Call: ${state.agentName}`,
    variant: "loading",
  })

  activeConnectTimer = setTimeout(() => {
    activeConnectTimer = undefined
    setActiveCall((prev) => {
      if (!prev || prev.id !== callID) return prev

      return { ...prev, phase: "ready", startedAt: Date.now() }
    })
  }, 360)
}

function formatCallDuration(startedAt: number, now: number): string {
  const totalSec = Math.max(0, Math.floor((now - startedAt) / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60

  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
}

function PhoneHangupIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.956.956 0 0 1-.29-.7c0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28-.79-.74-1.69-1.36-2.67-1.85a.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9Z" />
    </svg>
  )
}

function SpeakerIcon(props: { muted: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <path d="M11 5L6 9H2v6h4l5 4V5Z" stroke-linecap="round" stroke-linejoin="round" />
      <Show
        when={!props.muted}
        fallback={<path d="M22 9l-6 6M16 9l6 6" stroke-linecap="round" stroke-linejoin="round" />}
      >
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14" stroke-linecap="round" stroke-linejoin="round" />
      </Show>
    </svg>
  )
}

export function BotVoiceCallOverlay() {
  const language = useLanguage()
  const platform = usePlatform()
  const settings = useContext(SettingsContext)
  const [now, setNow] = createSignal(Date.now())
  const [offset, setOffset] = createSignal({ x: 0, y: 0 })

  createEffect(() => {
    const call = activeCall()

    if (!call) {
      setOffset({ x: 0, y: 0 })

      return
    }

    const timer = setInterval(() => setNow(Date.now()), 1000)
    onCleanup(() => clearInterval(timer))
  })

  onCleanup(() => endBotVoiceCall())

  let autoArmedCallID: string | undefined
  createEffect(() => {
    const call = activeCall()
    if (!call) {
      autoArmedCallID = undefined
      return
    }
    if (
      call.phase === "ready" &&
      call.handsFree &&
      !call.micMuted &&
      autoArmedCallID !== call.id &&
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      !("happyDOM" in window)
    ) {
      autoArmedCallID = call.id
      void startHoldListen()
    }
  })

  const primaryBot = createMemo(() => {
    const call = activeCall()

    if (!call) return undefined

    if (call.speakingBotID) {
      const speaking = resolveBotInfo(call.speakingBotID)

      if (speaking) return speaking
    }

    if (call.focusedBotID) {
      const focused = resolveBotInfo(call.focusedBotID)

      if (focused) return focused
    }

    return call.bot ?? call.groupBots[0] ?? cachedBots()[0]
  })

  const accent = createMemo(() => primaryBot()?.color ?? "#6366f1")

  const displayName = createMemo(() => {
    const call = activeCall()

    if (!call) return ""
    const current = primaryBot()

    if (call.groupBots.length > 1 && !call.focusedBotID && !call.speakingBotID) {
      return language.t("bots.call.groupTitle", { count: call.groupBots.length })
    }

    return current?.name ?? call.agentName
  })

  const subtitle = createMemo(() => {
    const call = activeCall()

    if (!call) return ""

    if (call.phase === "connecting") return language.t("bots.call.phase.connecting")

    if (call.phase === "ready") return formatCallDuration(call.startedAt, now())

    return `${formatCallDuration(call.startedAt, now())} · ${language.t(`bots.call.phase.${call.phase}`)}`
  })

  const startHoldListen = async () => {
    const call = activeCall()

    if (!call || (call.phase !== "ready" && call.phase !== "speaking")) return

    if (call.micMuted) {
      setActiveCall((prev) => (prev && prev.id === call.id ? { ...prev, micMuted: false } : prev))
    }

    const permitted = platform.requestMicrophone ? await platform.requestMicrophone().catch(() => false) : true
    const latest = activeCall()

    if (!permitted || !latest || latest.id !== call.id) {
      showToast({ variant: "error", title: language.t("composer.voice.permissionDenied") })

      return
    }

    clearCallTimers()
    stopBotSpeech()
    primeBotAudioPlayback()
    setActiveCall((prev) =>
      prev && prev.id === call.id ? { ...prev, phase: "listening", speakingBotID: undefined } : prev,
    )
    const capture = await startVoiceCapture(
      call.handsFree
        ? {
            silenceMs: 1350,
            onSpeechEnd: () => {
              const cur = activeCall()
              if (cur && cur.id === call.id && cur.phase === "listening" && cur.handsFree) {
                void finishListenAndRespond()
              }
            },
          }
        : undefined,
    ).catch(() => undefined)
    const stillActive = activeCall()

    if (!capture || !stillActive || stillActive.id !== call.id) {
      capture?.discard()
      setActiveCall((prev) => (prev && prev.id === call.id ? { ...prev, phase: "ready" } : prev))

      if (!capture) showToast({ variant: "error", title: language.t("composer.voice.failed") })

      return
    }

    activeCapture = capture
  }

  const finishListenAndRespond = async () => {
    const call = activeCall()
    const capture = activeCapture
    activeCapture = undefined

    if (!call || !capture) return
    const callID = call.id
    setActiveCall((prev) => (prev && prev.id === callID ? { ...prev, phase: "transcribing" } : prev))

    const wav = await capture.stop().catch(() => "no-speech" as const)

    if (activeCall()?.id !== callID) return

    if (typeof wav === "string") {
      setActiveCall((prev) => (prev && prev.id === callID ? { ...prev, phase: "ready" } : prev))
      showToast({ variant: "default", title: language.t("bots.call.noSpeech") })

      return
    }

    if (!platform.transcribeLocalAudio) {
      setActiveCall((prev) => (prev && prev.id === callID ? { ...prev, phase: "ready" } : prev))
      showToast({ variant: "error", title: language.t("composer.voice.unsupported") })

      return
    }

    const stt = await platform
      .transcribeLocalAudio({
        wavBytes: wav,
        language: resolveWhisperLanguage(settings?.general.voiceLanguage() ?? "app", language.locale()),
        model: whisperModelFile(settings?.general.voiceModel() ?? "base"),
      })
      .catch(() => ({ ok: false as const, text: "", error: "" }))

    const currentAfterStt = activeCall()

    if (!currentAfterStt || currentAfterStt.id !== callID) return
    const transcript = stt.ok ? stt.text?.trim() : ""

    if (!transcript) {
      setActiveCall((prev) => (prev && prev.id === callID ? { ...prev, phase: "ready" } : prev))
      showToast({ variant: "default", title: language.t("bots.call.noSpeech") })

      return
    }

    const userTurn: BotVoiceTurn = { id: `u-${Date.now()}`, speaker: "user", text: transcript }

    const targetBot = currentAfterStt.focusedBotID
      ? resolveBotInfo(currentAfterStt.focusedBotID)
      : currentAfterStt.groupBots.length <= 1
        ? currentAfterStt.bot
        : undefined

    setActiveCall((prev) =>
      prev && prev.id === callID
        ? { ...prev, phase: "thinking", transcriptOpen: true, addPickerOpen: false, turns: [...prev.turns, userTurn] }
        : prev,
    )

    let spokenCount = 0
    let speakQueue = Promise.resolve()

    const enqueueReplySpeech = (reply: BotCallReply) => {
      const replyText = reply.text?.trim()

      if (!replyText) return
      spokenCount += 1
      const speakerBot = reply.speakerBot ?? targetBot

      const botTurn: BotVoiceTurn = {
        id: `b-${Date.now()}-${spokenCount}`,
        speaker: "bot",
        botName: speakerBot?.name ?? currentAfterStt.agentName,
        botColor: speakerBot?.color,
        text: replyText,
      }

      setActiveCall((prev) =>
        prev && prev.id === callID
          ? {
              ...prev,
              turns: [...prev.turns, botTurn],
            }
          : prev,
      )
      speakQueue = speakQueue.then(async () => {
        const latest = activeCall()

        if (!latest || latest.id !== callID || latest.speakerMuted) return
        setActiveCall((prev) =>
          prev && prev.id === callID
            ? {
                ...prev,
                phase: "speaking",
                speakingBotID: speakerBot?.id,
              }
            : prev,
        )
        await speakBotText({
          sdk: latest.sdk,
          messageID: `call-${Date.now()}-${speakerBot?.id ?? "bot"}`,
          agentID: speakerBot?.id,
          voiceConfig: speakerBot?.voice,
          text: replyText,
        })
      })
    }

    let promptError: string | undefined
    const rawReply = await currentAfterStt
      .onSendPrompt(transcript, targetBot, {
        groupBots: currentAfterStt.groupBots,
        onReply: enqueueReplySpeech,
        onError: (message) => {
          promptError = message
        },
      })
      .catch((err: unknown) => {
        promptError = err instanceof Error ? err.message : String(err)
        return undefined
      })

    const afterPrompt = activeCall()

    if (!afterPrompt || afterPrompt.id !== callID) return

    if (spokenCount === 0 && rawReply) {
      const fallbackReply: BotCallReply =
        typeof rawReply === "string" ? { text: rawReply, speakerBot: targetBot } : rawReply

      enqueueReplySpeech(fallbackReply)
    }

    await speakQueue

    if (spokenCount === 0 && promptError) {
      showToast({
        variant: "error",
        title: targetBot?.name ?? currentAfterStt.agentName,
        description: promptError,
      })
    }

    const postSpeak = activeCall()

    if (!postSpeak || postSpeak.id !== callID) return
    setActiveCall((prev) =>
      prev && prev.id === callID ? { ...prev, phase: "ready", speakingBotID: undefined } : prev,
    )

    if (postSpeak.handsFree && !postSpeak.micMuted) {
      activeHandsFreeTimer = setTimeout(() => {
        activeHandsFreeTimer = undefined
        const latest = activeCall()

        if (latest?.id === callID && latest.handsFree && !latest.micMuted && latest.phase === "ready") {
          void startHoldListen()
        }
      }, 350)
    }
  }

  const toggleMicAction = () => {
    const call = activeCall()

    if (!call) return

    if (call.phase === "listening") {
      void finishListenAndRespond()

      return
    }

    if (call.phase === "connecting" || call.phase === "transcribing" || call.phase === "thinking") return
    void startHoldListen()
  }

  const toggleSpeakerMute = () => {
    const call = activeCall()

    if (!call) return
    const nextMuted = !call.speakerMuted

    if (nextMuted) stopBotSpeech()
    setActiveCall((prev) =>
      prev && prev.id === call.id
        ? {
            ...prev,
            speakerMuted: nextMuted,
            phase: nextMuted && prev.phase === "speaking" ? "ready" : prev.phase,
            speakingBotID: nextMuted ? undefined : prev.speakingBotID,
          }
        : prev,
    )
  }

  const toggleMicMute = () => {
    const call = activeCall()

    if (!call) return
    const nextMuted = !call.micMuted

    if (nextMuted && activeCapture) {
      activeCapture.discard()
      activeCapture = undefined
    }

    setActiveCall((prev) =>
      prev && prev.id === call.id
        ? {
            ...prev,
            micMuted: nextMuted,
            phase: nextMuted && prev.phase === "listening" ? "ready" : prev.phase,
          }
        : prev,
    )
  }

  const toggleHandsFree = () => {
    const call = activeCall()

    if (!call) return
    const next = !call.handsFree
    setActiveCall((prev) => (prev && prev.id === call.id ? { ...prev, handsFree: next } : prev))

    if (next && call.phase === "ready" && !call.micMuted) {
      void startHoldListen()
    }
  }

  const beginDrag = (event: PointerEvent) => {
    if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest("button")) return
    event.preventDefault()
    const target = event.currentTarget

    if (!(target instanceof HTMLElement)) return
    const startX = event.clientX
    const startY = event.clientY
    const origin = offset()
    target.setPointerCapture(event.pointerId)

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return
      setOffset({
        x: Math.round(origin.x + (moveEvent.clientX - startX)),
        y: Math.round(origin.y + (moveEvent.clientY - startY)),
      })
    }

    const onEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== event.pointerId) return

      if (target.hasPointerCapture(endEvent.pointerId)) target.releasePointerCapture(endEvent.pointerId)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onEnd)
      window.removeEventListener("pointercancel", onEnd)
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onEnd)
    window.addEventListener("pointercancel", onEnd)
  }

  const avatarState = (phase: BotCallPhase) => {
    if (phase === "listening") return "waiting" as const

    if (phase === "connecting" || phase === "transcribing" || phase === "thinking") return "thinking" as const

    if (phase === "speaking") return "working" as const

    return "idle" as const
  }

  return (
    <Show when={activeCall()}>
      {(call) => (
        <Show
          when={!call().minimized}
          fallback={
            <div
              class="bot-tg-pill"
              role="region"
              aria-label={displayName()}
              style={{ "--call-accent": accent() }}
            >
              <div class="bot-tg-pill-wave" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <BotAvatar
                name={primaryBot()?.name ?? call().agentName}
                shape={primaryBot()?.avatar}
                mood={primaryBot()?.mood}
                color={accent()}
                chief={primaryBot()?.chiefOfStaff}
                state={avatarState(call().phase)}
                size={24}
              />
              <button
                type="button"
                class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                onClick={() => setActiveCall((prev) => (prev ? { ...prev, minimized: false } : prev))}
              >
                <span class="truncate font-medium text-white">{displayName()}</span>
                <span class="shrink-0 text-[11px] tabular-nums text-white/70">
                  {formatCallDuration(call().startedAt, now())}
                </span>
              </button>
              <button
                type="button"
                class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                onClick={toggleMicAction}
                aria-label={language.t(call().phase === "listening" ? "bots.call.sendTurn" : "bots.call.speak")}
              >
                <Icon name={call().phase === "listening" ? "stop" : "microphone"} size="small" />
              </button>
              <button
                type="button"
                class="inline-flex h-6 w-6 items-center justify-center rounded-full bg-red-500 text-white hover:bg-red-400"
                onClick={endBotVoiceCall}
                aria-label={language.t("bots.call.hangUp")}
              >
                <PhoneHangupIcon />
              </button>
            </div>
          }
        >
          <section
            class="bot-tg-card"
            role="dialog"
            aria-modal="false"
            aria-label={displayName()}
            style={{
              "--call-accent": accent(),
              transform: `translate3d(${offset().x}px, ${offset().y}px, 0)`,
            }}
          >
            <header class="bot-tg-header" onPointerDown={beginDrag}>
              <div class="flex min-w-0 items-center gap-2">
                <span
                  class="inline-block size-2 shrink-0 rounded-full"
                  classList={{
                    "bg-emerald-400 animate-pulse": call().phase === "speaking" || call().phase === "listening",
                    "bg-amber-400 animate-pulse": call().phase === "connecting" || call().phase === "thinking" || call().phase === "transcribing",
                    "bg-emerald-500": call().phase === "ready",
                  }}
                />
                <span class="truncate text-12-medium text-white/90">{subtitle()}</span>
              </div>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors"
                  classList={{
                    "bg-emerald-500/25 text-emerald-200 border border-emerald-400/40": call().handsFree,
                    "bg-white/10 text-white/75 hover:bg-white/15": !call().handsFree,
                  }}
                  onClick={toggleHandsFree}
                  title={language.t("bots.call.autoLoop")}
                >
                  {language.t("bots.call.autoLoop")}
                </button>
                <button
                  type="button"
                  class="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/80 hover:bg-white/20"
                  onClick={() => setActiveCall((prev) => (prev ? { ...prev, minimized: true } : prev))}
                  aria-label={language.t("bots.call.minimize")}
                >
                  <Icon name="chevron-down" size="small" />
                </button>
              </div>
            </header>

            <div class="bot-tg-stage">
              <div
                class="bot-tg-avatar-halo"
                data-active={call().phase === "speaking" || call().phase === "listening" || call().phase === "thinking"}
              >
                <span class="bot-tg-ring" />
                <span class="bot-tg-ring bot-tg-ring-outer" />
                <BotAvatar
                  name={primaryBot()?.name ?? call().agentName}
                  shape={primaryBot()?.avatar}
                  mood={primaryBot()?.mood}
                  color={accent()}
                  chief={primaryBot()?.chiefOfStaff}
                  state={avatarState(call().phase)}
                  interactive
                  size={86}
                />
              </div>
              <h3 class="mt-2 truncate text-[16px] font-semibold tracking-tight text-white">{displayName()}</h3>
              <p class="text-[12px] text-white/65">
                {primaryBot()?.handle
                  ? `@${primaryBot()!.handle}${primaryBot()?.role ? ` · ${primaryBot()!.role}` : ""}`
                  : language.t("bots.call.description")}
              </p>

              <div class="bot-tg-bars" data-live={call().phase === "speaking" || call().phase === "listening"}>
                <span />
                <span />
                <span />
                <span />
                <span />
              </div>
            </div>

            <div class="bot-tg-group-strip">
              <For each={call().groupBots}>
                {(member) => {
                  const isFocused = () => call().focusedBotID === member.id
                  const isSpeaking = () => call().speakingBotID === member.id
                  const canRemove = () => call().groupBots.length > 1

                  return (
                    <div class="bot-tg-member-wrap">
                      <button
                        type="button"
                        class="bot-tg-member"
                        data-focused={isFocused()}
                        data-speaking={isSpeaking()}
                        style={{ "--member-accent": member.color }}
                        onClick={() =>
                          setActiveCall((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  focusedBotID: prev.focusedBotID === member.id ? undefined : member.id,
                                }
                              : prev,
                          )
                        }
                      >
                        <BotAvatar
                          name={member.name}
                          shape={member.avatar}
                          mood={member.mood}
                          color={member.color}
                          chief={member.chiefOfStaff}
                          state={isSpeaking() ? "working" : isFocused() ? "waiting" : "idle"}
                          size={38}
                        />
                        <span class="max-w-[58px] truncate text-[10px] text-white/85">@{member.handle}</span>
                      </button>
                      <Show when={canRemove()}>
                        <button
                          type="button"
                          class="bot-tg-member-remove"
                          title={language.t("bots.group.remove")}
                          aria-label={language.t("bots.group.remove")}
                          onClick={(event) => {
                            event.stopPropagation()
                            setActiveCall((prev) => {
                              if (!prev) return prev
                              const nextGroup = prev.groupBots.filter((item) => item.id !== member.id)
                              const nextFocused = prev.focusedBotID === member.id ? undefined : prev.focusedBotID
                              const nextBot = prev.bot?.id === member.id ? nextGroup[0] : prev.bot
                              setNotchLiveTask({
                                id: CALL_NOTCH_ID,
                                label:
                                  nextGroup.length > 1
                                    ? `Voice: ${nextGroup.length} bots`
                                    : `Call: ${nextBot?.name ?? prev.agentName}`,
                                variant: "loading",
                              })

                              return {
                                ...prev,
                                bot: nextBot,
                                groupBots: nextGroup,
                                focusedBotID: nextFocused,
                              }
                            })
                          }}
                        >
                          ×
                        </button>
                      </Show>
                    </div>
                  )
                }}
              </For>
              <Show when={cachedBots().some((b) => !call().groupBots.some((m) => m.id === b.id))}>
                <button
                  type="button"
                  class="bot-tg-add-member"
                  data-active={call().addPickerOpen}
                  title={language.t("bots.call.addBot")}
                  aria-label={language.t("bots.call.addBot")}
                  onClick={() => setActiveCall((prev) => (prev ? { ...prev, addPickerOpen: !prev.addPickerOpen } : prev))}
                >
                  <Icon name="plus" size="small" />
                  <span class="text-[10px] font-medium">{language.t("bots.call.addBotShort")}</span>
                </button>
              </Show>
            </div>

            <Show when={call().addPickerOpen}>
              <div class="bot-tg-add-picker">
                <For each={cachedBots().filter((b) => !call().groupBots.some((m) => m.id === b.id))}>
                  {(candidate) => (
                    <button
                      type="button"
                      class="bot-tg-add-option"
                      onClick={() => {
                        setActiveCall((prev) => {
                          if (!prev) return prev

                          if (prev.groupBots.some((m) => m.id === candidate.id)) return prev
                          const nextGroup = [...prev.groupBots, candidate]
                          setNotchLiveTask({
                            id: CALL_NOTCH_ID,
                            label: `Voice: ${nextGroup.length} bots`,
                            variant: "loading",
                          })

                          return {
                            ...prev,
                            groupBots: nextGroup,
                            addPickerOpen: false,
                          }
                        })

                        if (call().sessionID) {
                          void call()
                            .sdk.api.experimental.bot.groupSet({
                              sessionID: call().sessionID!,
                              addMember: candidate.id,
                            })
                            .catch(() => undefined)
                        }
                      }}
                    >
                      <BotAvatar
                        name={candidate.name}
                        shape={candidate.avatar}
                        mood={candidate.mood}
                        color={candidate.color}
                        chief={candidate.chiefOfStaff}
                        size={24}
                      />
                      <span class="truncate text-[11px] font-medium text-white">{candidate.name}</span>
                      <span class="truncate text-[10px] text-white/55">@{candidate.handle}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>

            <Show when={call().transcriptOpen && call().turns.length > 0}>
              <div class="bot-tg-transcript">
                <For each={call().turns}>
                  {(turn) => (
                    <div
                      class="flex flex-col gap-0.5 rounded-xl px-2.5 py-1.5 text-[12px]"
                      classList={{
                        "self-end bg-blue-500/25 text-white max-w-[88%]": turn.speaker === "user",
                        "self-start bg-white/10 text-white/95 max-w-[88%]": turn.speaker === "bot",
                      }}
                    >
                      <span class="text-[10px] font-medium" style={{ color: turn.botColor ?? "#93c5fd" }}>
                        {turn.speaker === "user" ? language.t("bots.call.speakerYou") : turn.botName ?? call().agentName}
                      </span>
                      <span class="whitespace-pre-wrap break-words">{turn.text}</span>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            <div class="bot-tg-controls">
              <button
                type="button"
                class="bot-tg-circle-btn"
                data-active={call().speakerMuted}
                onClick={toggleSpeakerMute}
                aria-label={language.t("bots.call.muteSpeaker")}
                title={language.t("bots.call.muteSpeaker")}
              >
                <SpeakerIcon muted={call().speakerMuted} />
              </button>

              <button
                type="button"
                class="bot-tg-circle-btn"
                data-active={call().micMuted}
                onClick={toggleMicMute}
                aria-label={language.t("bots.call.muteMic")}
                title={language.t("bots.call.muteMic")}
              >
                <Icon name={call().micMuted ? "stop" : "outline-wave-audio"} size="normal" />
              </button>

              <button
                type="button"
                class="bot-tg-mic-btn"
                data-listening={call().phase === "listening"}
                disabled={
                  call().phase === "connecting" || call().phase === "transcribing" || call().phase === "thinking"
                }
                onClick={toggleMicAction}
                aria-label={language.t(call().phase === "listening" ? "bots.call.sendTurn" : "bots.call.speak")}
                title={language.t(call().phase === "listening" ? "bots.call.sendTurn" : "bots.call.speak")}
              >
                <Icon name={call().phase === "listening" ? "stop" : "microphone"} size="large" />
              </button>

              <button
                type="button"
                class="bot-tg-circle-btn"
                data-active={call().transcriptOpen}
                onClick={() => setActiveCall((prev) => (prev ? { ...prev, transcriptOpen: !prev.transcriptOpen } : prev))}
                aria-label={language.t("bots.call.captions")}
                title={language.t("bots.call.captions")}
              >
                <Icon name="comment" size="normal" />
              </button>

              <button
                type="button"
                class="bot-tg-hangup-btn"
                onClick={endBotVoiceCall}
                aria-label={language.t("bots.call.hangUp")}
                title={language.t("bots.call.hangUp")}
              >
                <PhoneHangupIcon />
              </button>
            </div>
          </section>
        </Show>
      )}
    </Show>
  )
}
