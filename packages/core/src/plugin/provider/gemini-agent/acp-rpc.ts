export * as GeminiAcpRpc from "./acp-rpc.js"

import { Option, Schema } from "effect"
import type { ChildProcess } from "node:child_process"

interface JsonRpcRequest {
  readonly jsonrpc: "2.0"
  readonly id: number
  readonly method: string
  readonly params?: unknown
}

interface JsonRpcNotification {
  readonly jsonrpc: "2.0"
  readonly method: string
  readonly params?: unknown
}

interface PendingRequest {
  readonly resolve: (value: unknown) => void
  readonly reject: (reason: Error) => void
  readonly timer?: ReturnType<typeof setTimeout>
}

export interface RpcError extends Error {
  readonly code?: number
  readonly rpcCode?: number
  readonly data?: unknown
}

const UnknownJsonSchema = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

export class AcpConnection {
  private nextId = 1
  private readonly pending = new Map<number, PendingRequest>()
  private notificationHandler?: (method: string, params: unknown) => void
  private requestHandler?: (method: string, params: unknown) => Promise<unknown>
  private stdoutRemainder = ""
  private stderrTail = ""
  private closed = false

  constructor(private readonly child: ChildProcess) {
    this.child.stdout?.setEncoding("utf8")
    this.child.stdout?.on("data", (chunk: string) => {
      this.stdoutRemainder += chunk
      const lines = this.stdoutRemainder.split(/\r?\n/)
      this.stdoutRemainder = lines.pop() ?? ""
      for (const line of lines) {
        this.handleLine(line)
      }
    })

    this.child.stderr?.setEncoding("utf8")
    this.child.stderr?.on("data", (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4000)
    })

    this.child.on("error", (err) => {
      this.rejectAll(err instanceof Error ? err : new Error(String(err)))
    })

    this.child.on("close", (code) => {
      this.closed = true
      if (this.stdoutRemainder.trim()) {
        this.handleLine(this.stdoutRemainder)
        this.stdoutRemainder = ""
      }
      const snippet = this.stderrTail.trim()
      this.rejectAll(
        new Error(
          snippet
            ? `Antigravity CLI exited (code ${code ?? "unknown"}): ${snippet}`
            : `Antigravity CLI exited (code ${code ?? "unknown"})`,
        ),
      )
    })
  }

  get isClosed(): boolean {
    return this.closed
  }

  onNotification(handler: (method: string, params: unknown) => void): void {
    this.notificationHandler = handler
  }

  onServerRequest(handler: (method: string, params: unknown) => Promise<unknown>): void {
    this.requestHandler = handler
  }

  request<T = unknown>(method: string, params?: unknown, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error("Antigravity CLI connection is closed"))
    }
    if (options?.signal?.aborted) {
      return Promise.reject(options.signal.reason instanceof Error ? options.signal.reason : new Error("Aborted"))
    }

    const id = this.nextId++
    const payload: JsonRpcRequest = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    }

    return new Promise<T>((resolve, reject) => {
      const cleanupAbort = () => {
        if (options?.signal) options.signal.removeEventListener("abort", onAbort)
      }

      const timer = options?.timeoutMs
        ? setTimeout(() => {
            this.pending.delete(id)
            cleanupAbort()
            reject(new Error(`Antigravity CLI request '${method}' timed out`))
          }, options.timeoutMs)
        : undefined

      const onAbort = () => {
        this.pending.delete(id)
        if (timer) clearTimeout(timer)
        reject(options?.signal?.reason instanceof Error ? options.signal.reason : new Error("Aborted"))
      }

      if (options?.signal) {
        options.signal.addEventListener("abort", onAbort, { once: true })
      }

      this.pending.set(id, {
        resolve: (value) => {
          if (timer) clearTimeout(timer)
          cleanupAbort()
          resolve(value as T)
        },
        reject: (err) => {
          if (timer) clearTimeout(timer)
          cleanupAbort()
          reject(err)
        },
        timer,
      })

      this.writeLine(payload)
    })
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) return
    const payload: JsonRpcNotification = {
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    }
    this.writeLine(payload)
  }

  close(): void {
    this.closed = true
    this.rejectAll(new Error("Antigravity CLI connection closed"))
    if (this.child.killed) return
    this.child.kill()
  }

  private writeLine(payload: unknown): void {
    if (!this.child.stdin || this.child.stdin.destroyed) return
    this.child.stdin.write(JSON.stringify(payload) + "\n")
  }

  private handleLine(line: string): void {
    const trimmed = line.trim()
    if (!trimmed) return

    const msg = Option.getOrUndefined(Schema.decodeUnknownOption(UnknownJsonSchema)(trimmed))
    if (!msg) return

    if ("id" in msg && typeof msg.id === "number" && !("method" in msg && typeof msg.method === "string")) {
      const entry = this.pending.get(msg.id)
      if (!entry) return
      this.pending.delete(msg.id)
      if (msg.error && typeof msg.error === "object") {
        const errRec = msg.error as Record<string, unknown>
        const message = typeof errRec.message === "string" && errRec.message.trim() ? errRec.message : "Antigravity CLI error"
        const code = typeof errRec.code === "number" ? errRec.code : undefined
        const err: RpcError = Object.assign(new Error(message), {
          ...(code !== undefined ? { code, rpcCode: code } : {}),
          ...(errRec.data !== undefined ? { data: errRec.data } : {}),
        })
        entry.reject(err)
        return
      }
      entry.resolve(msg.result)
      return
    }

    if ("id" in msg && (typeof msg.id === "number" || typeof msg.id === "string") && typeof msg.method === "string") {
      const reqId = msg.id
      const method = msg.method
      const handler = this.requestHandler
      if (!handler) {
        this.writeLine({ jsonrpc: "2.0", id: reqId, error: { code: -32601, message: `Unsupported method: ${method}` } })
        return
      }
      void handler(method, msg.params).then(
        (result) => {
          this.writeLine({ jsonrpc: "2.0", id: reqId, result: result ?? {} })
        },
        (error) => {
          const message = error instanceof Error ? error.message : String(error)
          this.writeLine({ jsonrpc: "2.0", id: reqId, error: { code: -32000, message } })
        },
      )
      return
    }

    if (typeof msg.method === "string") {
      this.notificationHandler?.(msg.method, msg.params)
    }
  }

  private rejectAll(reason: Error): void {
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer)
      entry.reject(reason)
    }
    this.pending.clear()
  }
}
