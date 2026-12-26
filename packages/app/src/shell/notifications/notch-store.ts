import { createSignal } from "solid-js"

export type NotchVariant = "default" | "success" | "error" | "loading"

export type NotchLiveTask = {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly percent?: number
  readonly variant?: NotchVariant
}

let nextTaskSeq = 1
const liveTasks = new Map<string, { readonly task: NotchLiveTask; readonly seq: number }>()

const [liveTask, setLiveTask] = createSignal<NotchLiveTask | undefined>(undefined)
const [aiCompletedSessions, setAiCompletedSessions] = createSignal<readonly string[]>([])

function pickLatestLiveTask(): NotchLiveTask | undefined {
  let picked: { readonly task: NotchLiveTask; readonly seq: number } | undefined

  for (const entry of liveTasks.values()) {
    if (!picked || entry.seq > picked.seq) picked = entry
  }

  return picked?.task
}

export function setNotchLiveTask(task: NotchLiveTask | undefined) {
  if (!task) {
    liveTasks.clear()
    setLiveTask(undefined)
    return
  }

  liveTasks.set(task.id, { task, seq: nextTaskSeq++ })
  setLiveTask(task)
}

export function clearNotchLiveTask(id: string) {
  if (!liveTasks.delete(id)) return

  setLiveTask(pickLatestLiveTask())
}

export function recordAiCompletion(sessionID: string) {
  if (!sessionID) return
  setAiCompletedSessions((prev) => (prev.includes(sessionID) ? prev : [...prev, sessionID]))
}

export function clearAiCompleted(sessionID?: string) {
  if (!sessionID) {
    if (aiCompletedSessions().length > 0) setAiCompletedSessions([])
    return
  }
  setAiCompletedSessions((prev) => (prev.includes(sessionID) ? prev.filter((id) => id !== sessionID) : prev))
}

export function aiCompletedCount(): number {
  return aiCompletedSessions().length
}

export { aiCompletedSessions, liveTask }
