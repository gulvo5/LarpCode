import { describe, expect, test } from "bun:test"
import { isPrimaryGgufFilename, parseOllamaManifestSegments } from "./local-ai"

describe("local-ai GGUF and offline Ollama helpers", () => {
  test("accepts standalone and shard-00001 GGUF files while filtering mmproj and secondary shards", () => {
    expect(isPrimaryGgufFilename("Qwen3.5-9B-Q4_K_M.gguf")).toBe(true)
    expect(isPrimaryGgufFilename("model-00001-of-00004.gguf")).toBe(true)
    expect(isPrimaryGgufFilename("model-00002-of-00004.gguf")).toBe(false)
    expect(isPrimaryGgufFilename("mmproj-model-f16.gguf")).toBe(false)
    expect(isPrimaryGgufFilename("Qwen3.5-9B.Q4_K_M.gguf.part")).toBe(false)
    expect(isPrimaryGgufFilename("notes.txt")).toBe(false)
  })

  test("reconstructs Ollama tags from manifest directory segments", () => {
    expect(parseOllamaManifestSegments(["registry.ollama.ai", "library", "qwen3.5", "9b"])).toBe("qwen3.5:9b")
    expect(parseOllamaManifestSegments(["library", "llama3.2", "latest"])).toBe("llama3.2:latest")
    expect(parseOllamaManifestSegments(["registry.ollama.ai", "unsloth", "qwen3-coder", "Q4_K_M"])).toBe(
      "unsloth/qwen3-coder:Q4_K_M",
    )
    expect(parseOllamaManifestSegments(["hf.co", "bartowski", "Model-GGUF", "Q4_K_M"])).toBe(
      "hf.co/bartowski/Model-GGUF:Q4_K_M",
    )
    expect(parseOllamaManifestSegments(["only", "two"])).toBeUndefined()
    expect(parseOllamaManifestSegments(["registry.ollama.ai", "", "qwen", "latest"])).toBeUndefined()
  })
})
