import { describe, expect, test } from "bun:test"
import { isAdultImageContent } from "./local-image"

describe("local-image album 18+ NSFW classification", () => {
  test("detects adult English and Russian prompts and 18+ model checkpoints", () => {
    expect(isAdultImageContent("sunset over mountain lake, photorealistic", undefined, "DreamShaper_8_pruned.safetensors")).toBe(false)
    expect(isAdultImageContent("cyberpunk neon street with rain", undefined, "x/z-image-turbo")).toBe(false)
    expect(isAdultImageContent("голая женщина на кровати", undefined, undefined)).toBe(true)
    expect(isAdultImageContent("nsfw nude portrait", undefined, undefined)).toBe(true)
    expect(isAdultImageContent("portrait study", undefined, "urpm-sd15.safetensors")).toBe(true)
    expect(isAdultImageContent("anime illustration", undefined, "hassakuXL_illustrious.safetensors")).toBe(true)
  })
})
