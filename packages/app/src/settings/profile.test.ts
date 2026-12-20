import { describe, expect, test } from "bun:test"
import {
  buildUserProfileSystem,
  DEFAULT_USER_PROFILE,
  parseProfileBundle,
  PROFILE_STACK_MAX,
  PROFILE_STACK_TAG_MAX,
  sanitizeProfileStack,
  serializeProfileBundle,
} from "./profile"

describe("profile stack tags and AI system context", () => {
  test("sanitizes, deduplicates case-insensitively, and caps stack tags", () => {
    const raw = [
      " TypeScript ",
      "typescript",
      "Rust\n\x00",
      "   ",
      "A".repeat(40),
      ...Array.from({ length: 25 }, (_, i) => `Tag-${i}`),
    ]

    const cleaned = sanitizeProfileStack(raw)

    expect(cleaned[0]).toBe("TypeScript")
    expect(cleaned[1]).toBe("Rust")
    expect(cleaned[2]?.length).toBe(PROFILE_STACK_TAG_MAX)
    expect(cleaned.length).toBe(PROFILE_STACK_MAX)
  })

  test("includes tech_stack line in buildUserProfileSystem", () => {
    const prompt = buildUserProfileSystem({
      ...DEFAULT_USER_PROFILE,
      nickname: "23:59",
      stack: ["TypeScript", "SolidJS", "Rust"],
    })

    expect(prompt).toContain("- nickname: 23:59")
    expect(prompt).toContain("- tech_stack: TypeScript, SolidJS, Rust")
  })

  test("emits profile prompt when only stack is set and omits when includeInPrompt is false", () => {
    const stackOnly = buildUserProfileSystem({
      ...DEFAULT_USER_PROFILE,
      stack: ["Python", "PyTorch"],
    })

    expect(stackOnly).toContain("- tech_stack: Python, PyTorch")

    const disabled = buildUserProfileSystem({
      ...DEFAULT_USER_PROFILE,
      nickname: "23:59",
      stack: ["Python"],
      includeInPrompt: false,
    })

    expect(disabled).toBeUndefined()
  })

  test("preserves stack in portable backup JSON while omitting secret GitHub tokens", () => {
    const json = serializeProfileBundle({
      exportedAt: 123456,
      profile: {
        ...DEFAULT_USER_PROFILE,
        nickname: "Leon",
        stack: ["TypeScript", "Bun", "Electron"],
        githubToken: "ghp_superSecretShouldNeverExport",
      },
    })

    expect(json).not.toContain("ghp_superSecretShouldNeverExport")

    const parsed = parseProfileBundle(json)
    expect(parsed?.profile.nickname).toBe("Leon")
    expect(parsed?.profile.stack).toEqual(["TypeScript", "Bun", "Electron"])
  })
})
