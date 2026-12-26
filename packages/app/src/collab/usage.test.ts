import { describe, expect, test } from "bun:test"
import type { CollabRoom, SessionMessageInfo } from "@opencode/client/promise"
import { collabInitials, computeCollabParticipantUsage, formatCollabTokens } from "./usage"

function makeUser(id: string, author?: { id: string; name: string; color: string; role: "host" | "guest" }): SessionMessageInfo {
  return {
    id,
    sessionID: "ses_1",
    type: "user",
    text: "prompt",
    time: { created: 1000 },
    agent: "build",
    model: { providerID: "openai", modelID: "gpt-5" },
    ...(author ? { metadata: { author } } : {}),
  } as unknown as SessionMessageInfo
}

function makeAssistant(
  id: string,
  parentID: string,
  tokens: { input: number; output: number; reasoning?: number; cacheRead?: number; cacheWrite?: number },
  cost: number,
): SessionMessageInfo {
  return {
    id,
    sessionID: "ses_1",
    parentID,
    type: "assistant",
    content: [],
    time: { created: 1100, completed: 1200 },
    cost,
    tokens: {
      input: tokens.input,
      output: tokens.output,
      reasoning: tokens.reasoning ?? 0,
      cache: { read: tokens.cacheRead ?? 0, write: tokens.cacheWrite ?? 0 },
    },
  } as unknown as SessionMessageInfo
}

describe("collab usage attribution", () => {
  test("aggregates per-participant tokens and cost from message authors and keeps active zero-spend members", () => {
    const room: CollabRoom = {
      roomId: "room_1",
      sessionID: "ses_1",
      hostID: "host_1",
      hostName: "23:59",
      active: true,
      createdAt: 1000,
      participants: [
        { id: "host_1", name: "23:59", color: "#3b82f6", role: "host", typing: false, joinedAt: 1000, lastSeen: 1000 },
        { id: "guest_1", name: "Alex", color: "#ec4899", role: "guest", typing: true, joinedAt: 1050, lastSeen: 1050 },
        { id: "guest_2", name: "Sam", color: "#10b981", role: "guest", typing: false, joinedAt: 1080, lastSeen: 1080 },
      ],
    }

    const messages: SessionMessageInfo[] = [
      makeUser("u1", { id: "host_1", name: "23:59", color: "#3b82f6", role: "host" }),
      makeAssistant("a1", "u1", { input: 600, output: 200, reasoning: 100, cacheRead: 100 }, 0.04),
      makeUser("u2", { id: "guest_1", name: "Alex", color: "#ec4899", role: "guest" }),
      makeAssistant("a2", "u2", { input: 1500, output: 500, cacheWrite: 500 }, 0.12),
    ]

    const summary = computeCollabParticipantUsage(room, messages)
    expect(summary.totalTokens).toBe(3500)
    expect(summary.totalCost).toBeCloseTo(0.16, 4)
    expect(summary.maxParticipantTokens).toBe(2500)
    expect(summary.participants.map((p) => [p.name, p.tokens, p.online, p.typing])).toEqual([
      ["Alex", 2500, true, true],
      ["23:59", 1000, true, false],
      ["Sam", 0, true, false],
    ])
  })

  test("formats collab initials and token totals cleanly", () => {
    expect(collabInitials("Ada Park")).toBe("AP")
    expect(collabInitials("ImModz")).toBe("IM")
    expect(formatCollabTokens(0)).toBe("0")
    expect(formatCollabTokens(1450)).toBe("1,450")
    expect(formatCollabTokens(12_480)).toBe("12.5k")
    expect(formatCollabTokens(1_500_000)).toBe("1.5M")
  })
})
