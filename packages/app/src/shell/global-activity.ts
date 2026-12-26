import type { SessionMessageAssistant } from "@opencode/client/promise"
import type { HexColor } from "@opencode/ui/theme"
import { useLocation } from "@solidjs/router"
import { createMemo } from "solid-js"
import { useGlobal, type ServerCtx } from "@/runtime/server/runtime"
import { useTabs } from "@/shell/tabs/tabs"
import { currentRoute } from "@/shell/state/layout"

export type AgentActivityPhase = "idle" | "thinking" | "exploring" | "editing" | "running" | "waiting" | "failed"

export type SessionActivityClassification = {
  phase: AgentActivityPhase
  accentColor?: HexColor
  active: boolean
}

export type ActivitySignalInput = {
  running: boolean
  outcome?: "succeeded" | "failed" | "interrupted"
  waiting: boolean
  lastPartType?: "reasoning" | "tool" | "text"
  toolName?: string
  toolRunning?: boolean
}

const EXPLORE_TOOLS = new Set(["read", "list", "glob", "grep", "webfetch", "websearch", "skill"])
const EDIT_TOOLS = new Set(["edit", "write", "patch", "apply_patch"])
const RUN_TOOLS = new Set(["shell", "execute", "bash", "powershell"])

export function classifySessionActivity(input: ActivitySignalInput): SessionActivityClassification {
  if (input.waiting) {
    return { phase: "waiting", accentColor: "#f59e0b", active: true }
  }

  if (input.outcome === "failed" && !input.running) {
    return { phase: "failed", accentColor: "#ef4444", active: false }
  }

  if (!input.running) {
    return { phase: "idle", active: false }
  }

  if (input.lastPartType === "reasoning") {
    return { phase: "thinking", accentColor: "#a855f7", active: true }
  }

  if (input.lastPartType === "tool" && input.toolRunning && input.toolName) {
    const normalized = input.toolName.toLowerCase()
    if (EXPLORE_TOOLS.has(normalized)) {
      return { phase: "exploring", accentColor: "#38bdf8", active: true }
    }
    if (EDIT_TOOLS.has(normalized)) {
      return { phase: "editing", accentColor: "#3b82f6", active: true }
    }
    if (RUN_TOOLS.has(normalized)) {
      return { phase: "running", accentColor: "#10b981", active: true }
    }
  }

  if (input.lastPartType === "text") {
    return { phase: "editing", accentColor: "#3b82f6", active: true }
  }

  return { phase: "running", accentColor: "#38bdf8", active: true }
}

function inspectServerSession(ctx: ServerCtx, sessionId: string): SessionActivityClassification {
  const status = ctx.data.session.status(sessionId)
  const pending = ctx.data.session.pending.list(sessionId) ?? []
  const running = status === "running" || pending.some((item) => item.type !== "synthetic")
  const permissions = ctx.data.session.permission.list(sessionId) ?? []
  const forms = ctx.data.session.form.list(sessionId) ?? []
  const waiting = permissions.length > 0 || forms.length > 0
  const info = ctx.data.session.get(sessionId)
  const messages = ctx.data.session.message.list(sessionId) ?? []
  const latestAssistant = messages.findLast((msg): msg is SessionMessageAssistant => msg.type === "assistant")
  const lastPart = latestAssistant?.content?.at(-1)
  const toolRunning =
    lastPart?.type === "tool" ? lastPart.state?.status === "streaming" || lastPart.state?.status === "running" : false

  return classifySessionActivity({
    running,
    outcome: info?.outcome,
    waiting,
    lastPartType: lastPart?.type,
    toolName: lastPart?.type === "tool" ? lastPart.name : undefined,
    toolRunning,
  })
}

export function useGlobalActivity() {
  const location = useLocation()
  const global = useGlobal()
  const tabs = useTabs()

  return createMemo<SessionActivityClassification>(
    () => {
      const route = currentRoute(location.pathname, location.search)
      if (route?.type === "session") {
        const ctx = global.serverCtx(route.server)
        if (ctx) {
          const direct = inspectServerSession(ctx, route.sessionId)
          if (direct.active || direct.phase === "failed") return direct
        }
      }

      for (const tab of tabs.store ?? []) {
        if (tab.type !== "session") continue
        const ctx = global.serverCtx(tab.server)
        if (!ctx) continue
        const candidate = inspectServerSession(ctx, tab.sessionId)
        if (candidate.phase === "waiting" || candidate.active) return candidate
      }

      return { phase: "idle", active: false }
    },
    { phase: "idle", active: false },
    {
      equals: (prev, next) =>
        prev.phase === next.phase && prev.accentColor === next.accentColor && prev.active === next.active,
    },
  )
}
