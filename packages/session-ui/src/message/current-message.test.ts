import { describe, expect, test } from "bun:test"
import type { JsonValue, SessionMessageAssistantTool, SessionMessageInfo } from "@opencode/client/promise"
import { currentContentDefaultOpen, userMessageReceiptStatuses } from "./current-tool-state"

function tool(name: string, files: JsonValue[] = []): SessionMessageAssistantTool {
  return {
    type: "tool",
    id: `tool_${name}`,
    name,
    state: {
      status: "completed",
      input: {},
      content: [{ type: "text", text: "done" }],
      metadata: { files },
    },
    time: { created: 1, completed: 2 },
  }
}

describe("current content default open", () => {
  test("uses the shell disclosure preference", () => {
    expect(currentContentDefaultOpen(tool("shell"), true, false)).toBe(true)
    expect(currentContentDefaultOpen(tool("execute"), false, true)).toBe(false)
  })

  test("uses the file-change disclosure preference", () => {
    expect(currentContentDefaultOpen(tool("edit"), false, true)).toBe(true)
    expect(currentContentDefaultOpen(tool("write"), false, false)).toBe(false)
    expect(currentContentDefaultOpen(tool("patch"), false, false)).toBe(false)
    expect(currentContentDefaultOpen(tool("patch"), false, true)).toBe(true)
  })

  test("collapses errored tools regardless of disclosure preferences", () => {
    const errored = (name: string): SessionMessageAssistantTool => ({
      type: "tool",
      id: `tool_${name}`,
      name,
      state: {
        status: "error",
        input: {},
        error: { type: "ToolError", message: "Tool execution interrupted" },
        metadata: {},
      },
      time: { created: 1, completed: 2 },
    })

    expect(currentContentDefaultOpen(errored("shell"), true, true)).toBe(false)
    expect(currentContentDefaultOpen(errored("execute"), true, true)).toBe(false)
    expect(currentContentDefaultOpen(errored("edit"), true, true)).toBe(false)
    expect(currentContentDefaultOpen(errored("patch"), false, false)).toBe(false)
  })

  test("opens deletion-only patches", () => {
    expect(
      currentContentDefaultOpen(
        tool("patch", [
          { file: "src/one.ts", patch: "", additions: 0, deletions: 1, status: "deleted" },
          { file: "src/two.ts", patch: "", additions: 0, deletions: 1, status: "deleted" },
        ]),
        false,
        true,
      ),
    ).toBe(true)
  })
})

function userMsg(id: string, created = 1): SessionMessageInfo {
  return {
    type: "user",
    id,
    text: id,
    time: { created },
  }
}

function assistantMsg(id: string, completed?: number): SessionMessageInfo {
  return {
    type: "assistant",
    id,
    agent: "build",
    model: { providerID: "openai", id: "gpt-5" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    content: [],
    time: { created: 1, ...(completed !== undefined ? { completed } : {}) },
  }
}

describe("user message receipt statuses", () => {
  test("marks completed replies as read, active or streaming turns as delivered, and unstarted prompts as sent", () => {
    const map = userMessageReceiptStatuses(
      [
        userMsg("u1", 1),
        userMsg("u2", 2),
        assistantMsg("a1", 3),
        userMsg("u3", 4),
        assistantMsg("a2"),
        userMsg("u4", 6),
      ],
      "u3",
    )

    expect(map.get("u1")).toBe("read")
    expect(map.get("u2")).toBe("read")
    expect(map.get("u3")).toBe("delivered")
    expect(map.get("u4")).toBe("sent")
  })

  test("marks the active prompt delivered before its first assistant message arrives", () => {
    const map = userMessageReceiptStatuses([userMsg("u1", 1), assistantMsg("a1", 2), userMsg("u2", 3)], "u2")

    expect(map.get("u1")).toBe("read")
    expect(map.get("u2")).toBe("delivered")
  })
})
