import { createSignal } from "solid-js"
import { clearNotchLiveTask, setNotchLiveTask } from "@/shell/notifications/notch-store"

export type ChatImageGenerationPhase = "preparing" | "downloading" | "generating" | "done" | "error"

export type ChatImageGenerationJob = {
  readonly id: string
  readonly sessionID: string
  readonly prompt: string
  readonly phase: ChatImageGenerationPhase
  readonly percent: number
  readonly step?: number
  readonly totalSteps?: number
  readonly engine?: string
  readonly statusText?: string
  readonly startedAt: number
  readonly updatedAt: number
}

const NOTCH_TASK_PREFIX = "local-image:"
const [jobs, setJobs] = createSignal<Record<string, ChatImageGenerationJob>>({})

function resolveSessionKey(sessionID?: string) {
  const trimmed = sessionID?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : "draft"
}

function clampPercent(value: number) {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

function syncNotch(job: ChatImageGenerationJob, label?: string) {
  const stepText =
    typeof job.step === "number" && typeof job.totalSteps === "number" && job.totalSteps > 0
      ? `${job.step}/${job.totalSteps}`
      : undefined
  const detailParts = [stepText, job.statusText, job.prompt.slice(0, 64)].filter(
    (part): part is string => !!part && part.trim().length > 0,
  )

  setNotchLiveTask({
    id: `${NOTCH_TASK_PREFIX}${job.sessionID}`,
    label: label ?? "Creating image",
    detail: detailParts.join(" · "),
    percent: job.percent,
    variant: "loading",
  })
}

export function startChatImageGeneration(input: {
  readonly sessionID?: string
  readonly id: string
  readonly prompt: string
  readonly engine?: string
  readonly statusText?: string
  readonly label?: string
}) {
  const sessionID = resolveSessionKey(input.sessionID)
  const now = Date.now()
  const job: ChatImageGenerationJob = {
    id: input.id,
    sessionID,
    prompt: input.prompt,
    phase: "preparing",
    percent: 1,
    engine: input.engine,
    statusText: input.statusText,
    startedAt: now,
    updatedAt: now,
  }
  setJobs((prev) => ({
    ...prev,
    [sessionID]: job,
  }))
  syncNotch(job, input.label)
}

export function updateChatImageGeneration(input: {
  readonly sessionID?: string
  readonly id: string
  readonly phase?: ChatImageGenerationPhase
  readonly percent?: number
  readonly step?: number
  readonly totalSteps?: number
  readonly engine?: string
  readonly statusText?: string
  readonly label?: string
}) {
  const sessionID = resolveSessionKey(input.sessionID)
  const existing = jobs()[sessionID]
  if (!existing || existing.id !== input.id) return

  const nextPhase = input.phase ?? existing.phase
  const incomingPercent = typeof input.percent === "number" ? clampPercent(input.percent) : existing.percent
  const switchedToGenerating = existing.phase === "downloading" && nextPhase === "generating"
  const nextPercent = switchedToGenerating ? incomingPercent : Math.max(existing.percent, incomingPercent)

  const updated: ChatImageGenerationJob = {
    ...existing,
    phase: nextPhase,
    percent: nextPercent,
    step: input.step ?? existing.step,
    totalSteps: input.totalSteps ?? existing.totalSteps,
    engine: input.engine ?? existing.engine,
    statusText: input.statusText ?? existing.statusText,
    updatedAt: Date.now(),
  }

  setJobs((prev) => ({
    ...prev,
    [sessionID]: updated,
  }))
  syncNotch(updated, input.label)
}

export function finishChatImageGeneration(sessionID: string | undefined, id?: string) {
  const key = resolveSessionKey(sessionID)
  const existing = jobs()[key]
  if (!existing) {
    clearNotchLiveTask(`${NOTCH_TASK_PREFIX}${key}`)
    return
  }
  if (id && existing.id !== id) return

  setJobs((prev) => {
    const next = { ...prev }
    delete next[key]
    return next
  })
  clearNotchLiveTask(`${NOTCH_TASK_PREFIX}${key}`)
}

export function activeChatImageGeneration(sessionID: string | undefined) {
  const map = jobs()
  if (sessionID) {
    const exact = map[sessionID]
    if (exact) return exact
  }
  return map.draft
}
