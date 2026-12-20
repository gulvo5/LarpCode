import { createSignal } from "solid-js"

export type NotchVariant = "default" | "success" | "error" | "loading"

export type NotchAction = {
  readonly label: string
  readonly onClick: "dismiss" | (() => void)
}

export type NotchNotificationItem = {
  readonly id: number
  readonly variant: NotchVariant
  readonly title: string
  readonly description?: string
  readonly iconName?: string
  readonly progress?: number
  readonly persistent?: boolean
  readonly actions?: readonly NotchAction[]
  readonly createdAt: number
}

export type NotchLiveTask = {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly percent?: number
  readonly variant?: NotchVariant
}

export type NotchBounds = {
  readonly left: number
  readonly right: number
}

let nextId = 1
const timers = new Map<number, ReturnType<typeof setTimeout>>()

const [currentNotification, setCurrentNotification] = createSignal<NotchNotificationItem | undefined>(undefined)
const [notificationHistory, setNotificationHistory] = createSignal<readonly NotchNotificationItem[]>([])
const [liveTask, setLiveTask] = createSignal<NotchLiveTask | undefined>(undefined)
const [notchHovered, setNotchHovered] = createSignal(false)
const [notchExpanded, setNotchExpanded] = createSignal(false)
const [notchPulseKey, setNotchPulseKey] = createSignal(0)
const [notchBounds, setNotchBounds] = createSignal<NotchBounds | undefined>(undefined)
const [notchMounted, setNotchMounted] = createSignal(false)

function clearTimer(id: number) {
  const existing = timers.get(id)
  if (existing !== undefined) {
    clearTimeout(existing)
    timers.delete(id)
  }
}

function scheduleAutoDismiss(item: NotchNotificationItem, durationMs: number) {
  clearTimer(item.id)
  if (item.persistent || durationMs <= 0 || !Number.isFinite(durationMs)) return

  const timer = setTimeout(() => {
    timers.delete(item.id)
    if (notchHovered() || notchExpanded()) {
      scheduleAutoDismiss(item, 1800)
      return
    }
    setCurrentNotification((active) => (active?.id === item.id ? undefined : active))
  }, durationMs)
  timers.set(item.id, timer)
}

export function pushNotchNotification(input: {
  readonly title: string
  readonly description?: string
  readonly variant?: NotchVariant
  readonly iconName?: string
  readonly progress?: number
  readonly duration?: number
  readonly persistent?: boolean
  readonly actions?: readonly NotchAction[]
}): number {
  const id = nextId++
  const variant = input.variant ?? "default"
  const item: NotchNotificationItem = {
    id,
    variant,
    title: input.title,
    description: input.description,
    iconName: input.iconName,
    progress: input.progress,
    persistent: input.persistent,
    actions: input.actions,
    createdAt: Date.now(),
  }

  setCurrentNotification(item)
  setNotchPulseKey((value) => value + 1)

  if (variant !== "loading") {
    setNotificationHistory((prev) => [item, ...prev.filter((entry) => entry.title !== item.title || entry.description !== item.description)].slice(0, 12))
  }

  const duration = input.persistent ? 0 : (input.duration ?? (variant === "error" ? 6000 : 4200))
  scheduleAutoDismiss(item, duration)

  return id
}

export function dismissNotchNotification(id?: number) {
  const targetId = id ?? currentNotification()?.id
  if (targetId === undefined) return
  clearTimer(targetId)
  setCurrentNotification((active) => (active?.id === targetId ? undefined : active))
}

export function clearNotchHistory() {
  setNotificationHistory([])
}

export function setNotchLiveTask(task: NotchLiveTask | undefined) {
  setLiveTask(task)
}

export function clearNotchLiveTask(id: string) {
  setLiveTask((current) => (current?.id === id ? undefined : current))
}

export {
  currentNotification,
  liveTask,
  notchBounds,
  notchExpanded,
  notchHovered,
  notchMounted,
  notchPulseKey,
  notificationHistory,
  setNotchBounds,
  setNotchExpanded,
  setNotchHovered,
  setNotchMounted,
}
