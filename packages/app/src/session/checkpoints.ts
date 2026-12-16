import type { SessionMessageInfo } from "@opencode/client/promise"

export type SessionCheckpoint = {
  id: string
  time: number
  prompt: string
  files: string[]
  cost: number
  reverted: boolean
}

export function buildSessionCheckpoints(
  messages: readonly SessionMessageInfo[],
  revertBoundaryID?: string,
): SessionCheckpoint[] {
  const result: Array<{
    id: string
    time: number
    prompt: string
    files: Set<string>
    cost: number
    reverted: boolean
  }> = []

  for (const message of messages) {
    if (message.type === "user") {
      result.push({
        id: message.id,
        time: message.time.created,
        prompt: (message.text ?? "").trim(),
        files: new Set<string>(),
        cost: 0,
        reverted: Boolean(revertBoundaryID && message.id >= revertBoundaryID),
      })
      continue
    }

    if (message.type !== "assistant") continue
    const current = result.at(-1)
    if (!current) continue

    if (message.cost !== undefined) current.cost += message.cost
    if (!message.snapshot?.files) continue
    for (const file of message.snapshot.files) current.files.add(file)
  }

  return result
    .map((item) => ({
      id: item.id,
      time: item.time,
      prompt: item.prompt,
      files: [...item.files].sort(),
      cost: item.cost,
      reverted: item.reverted,
    }))
    .reverse()
}

export function collectTouchedFilesCount(
  messages: readonly SessionMessageInfo[],
  revertBoundaryID?: string,
): number {
  const unique = new Set<string>()
  for (const message of messages) {
    if (revertBoundaryID && message.id >= revertBoundaryID) break
    if (message.type !== "assistant" || !message.snapshot?.files) continue
    for (const file of message.snapshot.files) unique.add(file)
  }
  return unique.size
}
