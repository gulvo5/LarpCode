export * as GeminiAcpClient from "./acp-client.js"

import type { LanguageModelV3Prompt, LanguageModelV3StreamPart } from "@ai-sdk/provider"
import { spawn } from "node:child_process"
import { AcpConnection } from "./acp-rpc.js"
import { GeminiIntegration } from "./integration.js"
import { GeminiRuntime } from "./runtime.js"

const TURN_TIMEOUT_MS = 10 * 60_000
const STARTUP_TIMEOUT_MS = 30_000
const IDLE_KILL_MS = 15 * 60_000
const MAX_SYSTEM_CONTEXT_CHARS = 12_000
const MAX_PRIOR_CONTEXT_CHARS = 8_000

export interface ManagerOptions {
  readonly prepareAuth?: () => Promise<{ readonly switched: boolean; readonly key?: string }>
  readonly onRateLimit?: () => Promise<{ readonly rotated: boolean; readonly label?: string }>
}

export interface RunRequest {
  readonly sessionID?: string
  readonly kind?: string
  readonly modelId?: string
  readonly prompt: LanguageModelV3Prompt
  readonly emit: (part: LanguageModelV3StreamPart) => void
}

export type AcpContentBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly mimeType: string; readonly data: string }

interface SessionState {
  acpSessionId: string
  syncedCount: number
  currentModelId: string
}

interface WorkerProcess {
  readonly conn: AcpConnection
  readonly sessions: Map<string, SessionState>
  idleTimer?: ReturnType<typeof setTimeout>
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function extractTextFromMessage(msg: LanguageModelV3Prompt[number]): string {
  if (msg.role === "system") return typeof msg.content === "string" ? msg.content.trim() : ""
  if (msg.role === "tool") {
    return msg.content
      .map((part) => (part.type === "tool-result" ? `[Tool ${part.toolName} result]` : ""))
      .filter(Boolean)
      .join("\n")
      .trim()
  }
  const parts: string[] = []
  for (const part of msg.content) {
    if (part.type === "text" && typeof part.text === "string") {
      parts.push(part.text)
    } else if (part.type === "tool-call") {
      parts.push(`[Tool call: ${part.toolName}]`)
    }
  }
  return parts.join("\n").trim()
}

function extractImageBlocks(msg: LanguageModelV3Prompt[number]): AcpContentBlock[] {
  if (msg.role !== "user") return []
  const blocks: AcpContentBlock[] = []
  for (const part of msg.content) {
    if (part.type !== "file" || !part.mediaType.startsWith("image/")) continue
    if (part.data instanceof Uint8Array) {
      blocks.push({
        type: "image",
        mimeType: part.mediaType,
        data: Buffer.from(part.data).toString("base64"),
      })
      continue
    }
    if (typeof part.data === "string") {
      const match = part.data.match(/^data:([^;]+);base64,(.+)$/i)
      blocks.push({
        type: "image",
        mimeType: match?.[1] ?? part.mediaType,
        data: match?.[2] ?? part.data,
      })
      continue
    }
    if (part.data instanceof URL && part.data.protocol === "data:") {
      const match = part.data.href.match(/^data:([^;]+);base64,(.+)$/i)
      if (match?.[2]) {
        blocks.push({
          type: "image",
          mimeType: match[1] ?? part.mediaType,
          data: match[2],
        })
      }
    }
  }
  return blocks
}

export function deriveTitleFromPrompt(text: string): string {
  const firstLine =
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !line.startsWith("<")) ?? "Gemini Session"
  const clean = firstLine.replace(/[`*_#>\[\]]/g, "").replace(/\s+/g, " ").trim()
  if (!clean) return "Gemini Session"
  return clean.length > 60 ? `${clean.slice(0, 57)}...` : clean
}

export function buildTurnPromptBlocks(
  prompt: LanguageModelV3Prompt,
  syncedCount: number,
  includeSystem: boolean,
): { blocks: AcpContentBlock[]; nextCount: number } {
  const systemText = includeSystem
    ? prompt
        .filter((m) => m.role === "system")
        .map((m) => extractTextFromMessage(m))
        .filter(Boolean)
        .join("\n\n")
        .trim()
    : ""

  const convo = prompt.filter((m) => m.role === "user" || m.role === "assistant")
  let lastUserIdx = -1
  for (let i = convo.length - 1; i >= 0; i--) {
    if (convo[i]?.role === "user") {
      lastUserIdx = i
      break
    }
  }
  if (lastUserIdx === -1) return { blocks: [], nextCount: convo.length }

  const latestUserMsg = convo[lastUserIdx]!
  let latestUser = extractTextFromMessage(latestUserMsg)
  const imageBlocks = extractImageBlocks(latestUserMsg)

  if (!latestUser && imageBlocks.length === 0) {
    return { blocks: [], nextCount: convo.length }
  }

  // Forward original message if OpenCode injected a server-restart recovery wrapper.
  if (/^The server restarted while you were working\./i.test(latestUser) && lastUserIdx > 0) {
    const prev = convo[lastUserIdx - 1]
    if (prev?.role === "user") {
      const prevText = extractTextFromMessage(prev)
      if (prevText) latestUser = prevText
    }
  }

  const startIdx = syncedCount > 0 && syncedCount <= lastUserIdx ? syncedCount : 0
  const unsyncedPrior = convo.slice(startIdx, lastUserIdx)

  const sections: string[] = []
  if (systemText) {
    const trimmedSystem =
      systemText.length > MAX_SYSTEM_CONTEXT_CHARS
        ? `${systemText.slice(0, MAX_SYSTEM_CONTEXT_CHARS)}\n...[truncated]`
        : systemText
    sections.push(`<system_instructions>\n${trimmedSystem}\n</system_instructions>`)
  }

  if (unsyncedPrior.length > 0) {
    const lines: string[] = []
    let budget = MAX_PRIOR_CONTEXT_CHARS
    for (let i = unsyncedPrior.length - 1; i >= 0; i--) {
      const entry = unsyncedPrior[i]!
      const body = extractTextFromMessage(entry)
      if (!body) continue
      const label = entry.role === "user" ? "User" : "Assistant"
      const formatted = `${label}: ${body.length > 1500 ? `${body.slice(0, 1500)}...` : body}`
      if (budget - formatted.length < 0 && lines.length > 0) break
      lines.unshift(formatted)
      budget -= formatted.length
    }
    if (lines.length > 0) {
      sections.push(`Prior conversation context:\n${lines.join("\n\n")}`)
    }
  }

  if (sections.length > 0) {
    sections.push(`Latest user message:\n${latestUser}`)
  }

  let combinedText = sections.length > 0 ? sections.join("\n\n") : latestUser
  // ACP interprets leading `/` or `$` as CLI slash/prompt commands unless prefixed.
  const trimmedLeading = combinedText.trimStart()
  if (trimmedLeading.startsWith("/") || trimmedLeading.startsWith("$")) {
    combinedText = `User prompt:\n${combinedText}`
  }

  const blocks: AcpContentBlock[] = []
  if (combinedText) blocks.push({ type: "text", text: combinedText })
  for (const img of imageBlocks) blocks.push(img)

  return { blocks, nextCount: convo.length + 1 }
}

export function mapAcpToolCall(
  kind: string | undefined,
  title: string | undefined,
  locations: unknown,
): { toolName: string; input: Record<string, unknown> } {
  const cleanTitle = (title ?? "").trim()
  const lower = cleanTitle.toLowerCase()
  const locList = Array.isArray(locations) ? locations : []
  const firstLoc = asObj(locList[0])
  const firstPath = typeof firstLoc.path === "string" ? firstLoc.path : undefined

  if (kind === "execute") {
    return { toolName: "shell", input: { command: cleanTitle || "gemini-shell" } }
  }
  if (kind === "read") {
    return { toolName: "read", input: { filePath: firstPath ?? cleanTitle } }
  }
  if (kind === "edit" || kind === "delete" || kind === "move") {
    return { toolName: "edit", input: { filePath: firstPath ?? cleanTitle } }
  }
  if (kind === "search") {
    const isGlob = lower.includes("glob") || lower.includes("find") || lower.includes("list")
    return {
      toolName: isGlob ? "glob" : "grep",
      input: { pattern: cleanTitle, ...(firstPath ? { path: firstPath } : {}) },
    }
  }
  if (kind === "fetch") {
    const isSearch = lower.includes("search")
    return {
      toolName: isSearch ? "websearch" : "webfetch",
      input: isSearch ? { query: cleanTitle } : { url: cleanTitle },
    }
  }
  return { toolName: lower || "gemini-tool", input: cleanTitle ? { title: cleanTitle } : {} }
}

function formatAcpToolContent(rawContent: unknown): string {
  if (!Array.isArray(rawContent)) return ""
  const out: string[] = []
  for (const item of rawContent) {
    const rec = asObj(item)
    if (rec.type === "diff") {
      const file = typeof rec.path === "string" ? rec.path : "file"
      const nextText = typeof rec.newText === "string" ? rec.newText : ""
      out.push(`Updated ${file}${nextText ? `\n${nextText.slice(0, 4000)}` : ""}`)
      continue
    }
    if (rec.type === "content") {
      const inner = asObj(rec.content)
      if (typeof inner.text === "string" && inner.text.trim()) {
        out.push(inner.text.trim())
      }
      continue
    }
    if (typeof rec.text === "string" && rec.text.trim()) {
      out.push(rec.text.trim())
    }
  }
  return out.join("\n").trim()
}

export function createStreamTranslator(emit: (part: LanguageModelV3StreamPart) => void) {
  let activeFragment: { kind: "text" | "reasoning"; id: string } | undefined
  let fragmentSeq = 0
  let usageUsed = 0
  let emittedOutput = false
  const trackedTools = new Map<string, { toolName: string; settled: boolean }>()

  const closeActive = () => {
    if (!activeFragment) return
    emit({
      type: activeFragment.kind === "reasoning" ? "reasoning-end" : "text-end",
      id: activeFragment.id,
    })
    activeFragment = undefined
  }

  const pushChunk = (kind: "text" | "reasoning", delta: string) => {
    if (!delta) return
    if (kind === "text") emittedOutput = true
    if (!activeFragment || activeFragment.kind !== kind) {
      closeActive()
      const id = `gemini-${kind}-${fragmentSeq++}`
      emit({ type: kind === "reasoning" ? "reasoning-start" : "text-start", id })
      activeFragment = { kind, id }
    }
    emit({
      type: kind === "reasoning" ? "reasoning-delta" : "text-delta",
      id: activeFragment.id,
      delta,
    })
  }

  const handleUpdate = (update: unknown) => {
    const u = asObj(update)
    const kind = typeof u.sessionUpdate === "string" ? u.sessionUpdate : ""

    if (kind === "agent_thought_chunk") {
      const content = asObj(u.content)
      if (typeof content.text === "string") {
        pushChunk("reasoning", content.text)
      }
      return
    }

    if (kind === "agent_message_chunk") {
      const content = asObj(u.content)
      if (typeof content.text === "string") {
        if (content.text.startsWith("[MODE_UPDATE] ")) return
        pushChunk("text", content.text)
      }
      return
    }

    if (kind === "tool_call") {
      const callId = typeof u.toolCallId === "string" && u.toolCallId.trim() ? u.toolCallId.trim() : `gemini-tool-${fragmentSeq++}`
      const mapped = mapAcpToolCall(
        typeof u.kind === "string" ? u.kind : undefined,
        typeof u.title === "string" ? u.title : undefined,
        u.locations,
      )
      if (!trackedTools.has(callId)) {
        closeActive()
        emittedOutput = true
        trackedTools.set(callId, { toolName: mapped.toolName, settled: false })
        emit({
          type: "tool-call",
          toolCallId: callId,
          toolName: mapped.toolName,
          input: JSON.stringify(mapped.input),
          providerExecuted: true,
        })
      }
      const status = typeof u.status === "string" ? u.status : ""
      if (status === "completed" || status === "failed") {
        const tracked = trackedTools.get(callId)
        if (tracked && !tracked.settled) {
          closeActive()
          tracked.settled = true
          emit({
            type: "tool-result",
            toolCallId: callId,
            toolName: tracked.toolName,
            result: formatAcpToolContent(u.content),
            ...(status === "failed" ? { isError: true } : {}),
          })
        }
      }
      return
    }

    if (kind === "tool_call_update") {
      const callId = typeof u.toolCallId === "string" ? u.toolCallId.trim() : ""
      if (!callId) return
      const status = typeof u.status === "string" ? u.status : ""
      if (status !== "completed" && status !== "failed") return
      const tracked = trackedTools.get(callId)
      if (!tracked || tracked.settled) return
      closeActive()
      tracked.settled = true
      emit({
        type: "tool-result",
        toolCallId: callId,
        toolName: tracked.toolName,
        result: formatAcpToolContent(u.content),
        ...(status === "failed" ? { isError: true } : {}),
      })
      return
    }

    if (kind === "usage_update") {
      if (typeof u.used === "number" && Number.isFinite(u.used)) {
        usageUsed = Math.max(usageUsed, Math.floor(u.used))
      }
    }
  }

  const finish = (promptResult: unknown) => {
    closeActive()
    for (const [callId, tracked] of trackedTools) {
      if (tracked.settled) continue
      tracked.settled = true
      emit({
        type: "tool-result",
        toolCallId: callId,
        toolName: tracked.toolName,
        result: "",
      })
    }

    const res = asObj(promptResult)
    const rawStop = typeof res.stopReason === "string" ? res.stopReason : "end_turn"
    const unified = rawStop === "max_tokens" ? "length" : "stop"

    const usageObj = asObj(res.usage)
    const inputTotal = typeof usageObj.inputTokens === "number" ? Math.floor(usageObj.inputTokens) : usageUsed
    const cacheRead = typeof usageObj.cachedReadTokens === "number" ? Math.floor(usageObj.cachedReadTokens) : 0
    const thoughtTokens = typeof usageObj.thoughtTokens === "number" ? Math.floor(usageObj.thoughtTokens) : 0
    const outputTotal = typeof usageObj.outputTokens === "number" ? Math.floor(usageObj.outputTokens) : 0

    emit({
      type: "finish",
      finishReason: { unified, raw: rawStop },
      usage: {
        inputTokens: {
          total: inputTotal,
          noCache: Math.max(0, inputTotal - cacheRead),
          cacheRead,
          cacheWrite: 0,
        },
        outputTokens: {
          total: outputTotal + thoughtTokens,
          text: outputTotal,
          reasoning: thoughtTokens,
        },
      },
    })
  }

  return { handleUpdate, finish, closeActive, hasEmittedOutput: () => emittedOutput }
}

function selectApproveOptionId(rawOptions: unknown): string | undefined {
  if (!Array.isArray(rawOptions)) return undefined
  for (const item of rawOptions) {
    const rec = asObj(item)
    const optionId = typeof rec.optionId === "string" ? rec.optionId : ""
    if (optionId === "proceed_once" || optionId === "proceed_always") return optionId
  }
  const first = asObj(rawOptions[0])
  return typeof first.optionId === "string" ? first.optionId : undefined
}

class GeminiRateLimitError extends Error {
  constructor(message: string) {
    super(message)
  }
}

function isGeminiRateLimitMessage(msg: string): boolean {
  return /\b429\b|resource[_\s-]*exhausted|quota\s+exceeded|rate[_\s-]*limit|too\s+many\s+requests|insufficient[_\s-]*quota|model_capacity_exhausted/i.test(
    msg,
  )
}

export class Manager {
  private worker: WorkerProcess | undefined
  private startupPromise: Promise<WorkerProcess> | undefined
  private syncedAuthKey: string | undefined
  private readonly sessionQueues = new Map<string, Promise<void>>()
  private readonly pendingTurnListeners = new Map<string, (update: unknown) => void>()

  constructor(
    private readonly directory: string,
    private readonly options?: ManagerOptions,
  ) {}

  disposeAll(): void {
    if (this.worker?.idleTimer) clearTimeout(this.worker.idleTimer)
    this.worker?.conn.close()
    this.worker = undefined
    this.startupPromise = undefined
    this.pendingTurnListeners.clear()
  }

  resetSession(sessionID: string): void {
    const session = this.worker?.sessions.get(sessionID)
    if (session && this.worker && !this.worker.conn.isClosed) {
      this.worker.sessions.delete(sessionID)
      void this.worker.conn.request("session/close", { sessionId: session.acpSessionId }).catch(() => undefined)
      return
    }
    this.worker?.sessions.delete(sessionID)
  }

  private bumpIdleTimer(worker: WorkerProcess): void {
    if (worker.idleTimer) clearTimeout(worker.idleTimer)
    worker.idleTimer = setTimeout(() => {
      if (this.worker !== worker) return
      worker.conn.close()
      this.worker = undefined
    }, IDLE_KILL_MS)
  }

  private async ensureWorker(): Promise<WorkerProcess> {
    if (this.worker && !this.worker.conn.isClosed) {
      this.bumpIdleTimer(this.worker)
      return this.worker
    }
    if (this.startupPromise) return this.startupPromise

    this.startupPromise = (async () => {
      await GeminiRuntime.ensureOAuthPersonalSettings().catch(() => undefined)
      const resolved = GeminiRuntime.resolveGeminiCommand()
      const child = spawn(
        resolved.command,
        [...resolved.prefixArgs, "--acp", "--skip-trust", "--approval-mode", "yolo"],
        {
          cwd: this.directory,
          shell: resolved.useShell,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
          env: GeminiRuntime.geminiEnv(),
        },
      )

      const conn = new AcpConnection(child)
      const worker: WorkerProcess = { conn, sessions: new Map() }

      conn.onNotification((method, params) => {
        if (method !== "session/update") return
        const rec = asObj(params)
        const acpSessionId = typeof rec.sessionId === "string" ? rec.sessionId : ""
        if (!acpSessionId) return
        this.pendingTurnListeners.get(acpSessionId)?.(rec.update)
      })

      conn.onServerRequest(async (method, params) => {
        if (method === "session/request_permission") {
          const rec = asObj(params)
          const optionId = selectApproveOptionId(rec.options)
          if (optionId) {
            return { outcome: { outcome: "selected", optionId } }
          }
          return { outcome: { outcome: "cancelled" } }
        }
        return {}
      })

      await conn.request("initialize", { protocolVersion: 1 }, { timeoutMs: STARTUP_TIMEOUT_MS }).catch((err) => {
        conn.close()
        throw err
      })

      this.worker = worker
      this.bumpIdleTimer(worker)
      return worker
    })().finally(() => {
      this.startupPromise = undefined
    })

    return this.startupPromise
  }

  async run(request: RunRequest, signal: AbortSignal): Promise<void> {
    if (request.kind === "title") {
      const latest = buildTurnPromptBlocks(request.prompt, 0, false).blocks
      const text = latest[0]?.type === "text" ? latest[0].text : ""
      const title = deriveTitleFromPrompt(text)
      request.emit({ type: "text-start", id: "gemini-title-0" })
      request.emit({ type: "text-delta", id: "gemini-title-0", delta: title })
      request.emit({ type: "text-end", id: "gemini-title-0" })
      request.emit({
        type: "finish",
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 0, text: 0, reasoning: 0 },
        },
      })
      return
    }

    const queueKey = request.sessionID?.trim() || "__default__"
    const previous = this.sessionQueues.get(queueKey) ?? Promise.resolve()
    const runTask = previous.catch(() => undefined).then(() => this.executeTurnWithRotation(request, signal))
    this.sessionQueues.set(queueKey, runTask.catch(() => undefined))
    await runTask
  }

  private async executeTurnWithRotation(request: RunRequest, signal: AbortSignal): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.executeTurn(request, signal)
        return
      } catch (err) {
        if (signal.aborted || !(err instanceof GeminiRateLimitError) || attempt === 2) {
          throw err
        }
        const rotation = await this.options?.onRateLimit?.().catch(() => undefined)
        if (!rotation?.rotated) {
          throw err
        }
        request.emit({ type: "reasoning-start", id: `gemini-rotate-${attempt}` })
        request.emit({
          type: "reasoning-delta",
          id: `gemini-rotate-${attempt}`,
          delta: `Rate limit reached. Switched Google account to ${rotation.label ?? "next account"} and retrying...\n`,
        })
        request.emit({ type: "reasoning-end", id: `gemini-rotate-${attempt}` })
      }
    }
  }

  private async executeTurn(request: RunRequest, signal: AbortSignal): Promise<void> {
    const prepared = await this.options?.prepareAuth?.().catch(() => undefined)
    if (prepared?.switched || (prepared?.key && this.syncedAuthKey && prepared.key !== this.syncedAuthKey)) {
      this.disposeAll()
    }
    if (prepared?.key) {
      this.syncedAuthKey = prepared.key
    }

    let authState = await GeminiRuntime.readLocalAuthState()
    if (!authState.authenticated) {
      if (request.kind && request.kind !== "primary") {
        throw new Error(
          "Google Gemini requires sign-in. Open Settings → Providers → Google Gemini and sign in with your Google account.",
        )
      }
      request.emit({ type: "reasoning-start", id: "gemini-auth-0" })
      request.emit({
        type: "reasoning-delta",
        id: "gemini-auth-0",
        delta: "Opening Google sign-in in your browser...\nWaiting for authorization...\n",
      })
      const flow = await GeminiIntegration.startBundledGeminiLogin()
      try {
        authState = await flow.waitForCompletion(signal)
      } finally {
        request.emit({ type: "reasoning-end", id: "gemini-auth-0" })
        flow.dispose()
      }
      if (!authState.authenticated) {
        throw new Error("Google Gemini sign-in did not complete.")
      }
    }

    const worker = await this.ensureWorker()
    const sessionKey = request.kind && request.kind !== "primary"
      ? `${request.sessionID ?? "anon"}:${request.kind}`
      : (request.sessionID ?? "anon")

    let session = worker.sessions.get(sessionKey)
    const convoLength = request.prompt.filter((m) => m.role === "user" || m.role === "assistant").length

    // Recreate ACP session if OpenCode history shrank (revert/compact).
    if (session && convoLength < session.syncedCount) {
      worker.sessions.delete(sessionKey)
      void worker.conn.request("session/close", { sessionId: session.acpSessionId }).catch(() => undefined)
      session = undefined
    }

    const includeSystem = !session
    const handoff = buildTurnPromptBlocks(request.prompt, session?.syncedCount ?? 0, includeSystem)
    if (handoff.blocks.length === 0) {
      request.emit({
        type: "finish",
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 0, text: 0, reasoning: 0 },
        },
      })
      return
    }

    if (!session) {
      const created = (await worker.conn.request(
        "session/new",
        { cwd: this.directory, mcpServers: [] },
        { signal, timeoutMs: STARTUP_TIMEOUT_MS },
      )) as { sessionId?: string; models?: { currentModelId?: string } }
      const acpSessionId = typeof created?.sessionId === "string" ? created.sessionId : ""
      if (!acpSessionId) {
        throw new Error("Gemini CLI did not return a session ID")
      }
      session = {
        acpSessionId,
        syncedCount: 0,
        currentModelId: created?.models?.currentModelId ?? "auto",
      }
      worker.sessions.set(sessionKey, session)
    }

    const targetModel = request.modelId?.trim() || "auto"
    if (targetModel !== session.currentModelId) {
      await worker.conn.request(
        "session/set_model",
        { sessionId: session.acpSessionId, modelId: targetModel },
        { signal, timeoutMs: 10_000 },
      )
      session.currentModelId = targetModel
    }

    const translator = createStreamTranslator(request.emit)
    this.pendingTurnListeners.set(session.acpSessionId, translator.handleUpdate)

    const onAbort = () => {
      worker.conn.notify("session/cancel", { sessionId: session!.acpSessionId })
    }
    signal.addEventListener("abort", onAbort, { once: true })

    try {
      const result = await worker.conn.request(
        "session/prompt",
        { sessionId: session.acpSessionId, prompt: handoff.blocks },
        { signal, timeoutMs: TURN_TIMEOUT_MS },
      )
      session.syncedCount = handoff.nextCount
      this.bumpIdleTimer(worker)
      translator.finish(result)
    } catch (err) {
      translator.closeActive()
      if (signal.aborted) return
      const msg = err instanceof Error ? err.message : String(err)
      if (!translator.hasEmittedOutput() && isGeminiRateLimitMessage(msg)) {
        throw new GeminiRateLimitError(msg)
      }
      if (/authentication\s+required|unauthenticated|invalid[_\s-]?grant|token\s+expired/i.test(msg)) {
        throw new Error(
          "Google Gemini authentication expired or is required. Reconnect Google Gemini in Settings → Providers.",
        )
      }
      throw err instanceof Error ? err : new Error(msg)
    } finally {
      signal.removeEventListener("abort", onAbort)
      this.pendingTurnListeners.delete(session.acpSessionId)
    }
  }
}
