import type { SessionInfo, SessionStatsActivity, SessionStatsModelUsage, TokenUsageInfo } from "@opencode/client/promise"

export type AnalyticsRange = "7d" | "30d" | "90d" | "all"

export type HeatmapCell = {
  readonly date: string
  readonly steps: number
  readonly level: 0 | 1 | 2 | 3 | 4
  readonly glyph: "·" | "░" | "▒" | "▓" | "█"
}

export type ProjectUsageRow = {
  readonly key: string
  readonly name: string
  readonly directory: string
  readonly sessions: number
  readonly cost: number
  readonly tokens: number
}

const HEATMAP_GLYPHS = ["·", "░", "▒", "▓", "█"] as const

export function rangeFromEpoch(range: AnalyticsRange, nowMs = Date.now()): number | undefined {
  if (range === "all") return undefined
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90
  return nowMs - days * 24 * 60 * 60 * 1000
}

export function sumTokens(tokens: TokenUsageInfo | undefined): number {
  if (!tokens) return 0
  return tokens.input + tokens.output + tokens.reasoning + tokens.cache.read + tokens.cache.write
}

export function cacheHitPercent(tokens: TokenUsageInfo | undefined): number {
  if (!tokens) return 0
  const denom = tokens.input + tokens.cache.read
  if (denom <= 0) return 0
  return Math.round((tokens.cache.read / denom) * 100)
}

export function formatIsoDay(ms: number): string {
  const date = new Date(ms)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

export function buildAsciiHeatmap(
  activity: readonly SessionStatsActivity[],
  weeks = 16,
  todayMs = Date.now(),
): HeatmapCell[][] {
  const map = new Map<string, number>()
  let maxSteps = 0

  for (const item of activity) {
    const prev = map.get(item.date) ?? 0
    const next = prev + item.steps
    map.set(item.date, next)
    if (next > maxSteps) maxSteps = next
  }

  const end = new Date(todayMs)
  end.setHours(0, 0, 0, 0)
  const totalDays = weeks * 7
  const start = new Date(end.getTime() - (totalDays - 1) * 24 * 60 * 60 * 1000)

  const columns: HeatmapCell[][] = []
  let column: HeatmapCell[] = []

  for (let i = 0; i < totalDays; i++) {
    const dayMs = start.getTime() + i * 24 * 60 * 60 * 1000
    const date = formatIsoDay(dayMs)
    const steps = map.get(date) ?? 0
    const ratio = maxSteps > 0 ? steps / maxSteps : 0
    const level: 0 | 1 | 2 | 3 | 4 =
      steps <= 0 ? 0 : ratio >= 0.75 ? 4 : ratio >= 0.5 ? 3 : ratio >= 0.25 ? 2 : 1

    column.push({
      date,
      steps,
      level,
      glyph: HEATMAP_GLYPHS[level],
    })

    if (column.length === 7) {
      columns.push(column)
      column = []
    }
  }

  if (column.length > 0) columns.push(column)
  return columns
}

function projectNameFromDir(directory: string): string {
  const parts = directory.split(/[\\/]/).filter((part) => part.length > 0)
  return parts.at(-1) || directory
}

export function aggregateProjectsFromSessions(sessions: readonly SessionInfo[]): ProjectUsageRow[] {
  const map = new Map<string, ProjectUsageRow>()

  for (const session of sessions) {
    if (session.parentID) continue
    const dir = session.location.directory
    const key = session.projectID || dir
    const existing = map.get(key)
    const tokens = sumTokens(session.tokens)

    if (existing) {
      map.set(key, {
        ...existing,
        sessions: existing.sessions + 1,
        cost: existing.cost + session.cost,
        tokens: existing.tokens + tokens,
      })
      continue
    }

    map.set(key, {
      key,
      name: projectNameFromDir(dir),
      directory: dir,
      sessions: 1,
      cost: session.cost,
      tokens,
    })
  }

  return [...map.values()].sort((a, b) => b.cost - a.cost || b.sessions - a.sessions).slice(0, 8)
}

export function sortModelUsage(models: readonly SessionStatsModelUsage[]): SessionStatsModelUsage[] {
  return [...models].sort((a, b) => b.cost - a.cost || sumTokens(b.tokens) - sumTokens(a.tokens)).slice(0, 10)
}
