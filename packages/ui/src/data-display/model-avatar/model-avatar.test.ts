import { describe, expect, test } from "bun:test"
import { resolveModelBrand } from "./model-avatar"

describe("resolveModelBrand", () => {
  test("matches major model families by modelID regardless of router provider", () => {
    expect(resolveModelBrand("openrouter/qwen/qwen3-coder-480b", "openrouter").id).toBe("qwen")
    expect(resolveModelBrand("hf.co/unsloth/Qwen3.5-0.8B-GGUF", "ollama").id).toBe("qwen")
    expect(resolveModelBrand("deepseek-r1-distill-qwen-7b", "lmstudio").id).toBe("deepseek")
    expect(resolveModelBrand("claude-sonnet-4-5", "anthropic").id).toBe("claude")
    expect(resolveModelBrand("gemini-2.5-pro", "google").id).toBe("gemini")
    expect(resolveModelBrand("gemma-3-12b-it", "ollama").id).toBe("gemma")
    expect(resolveModelBrand("gpt-5", "openai").id).toBe("openai")
    expect(resolveModelBrand("o3-mini", "openai").id).toBe("openai")
    expect(resolveModelBrand("grok-4", "xai").id).toBe("grok")
    expect(resolveModelBrand("meta-llama-3.3-70b-instruct", "groq").id).toBe("llama")
    expect(resolveModelBrand("devstral-small-2505", "mistral").id).toBe("mistral")
    expect(resolveModelBrand("kimi-k2-instruct", "moonshot").id).toBe("kimi")
    expect(resolveModelBrand("glm-4.5-air", "zai").id).toBe("glm")
    expect(resolveModelBrand("MiniMax-M1", "minimax").id).toBe("minimax")
    expect(resolveModelBrand("command-a-03-2025", "cohere").id).toBe("cohere")
    expect(resolveModelBrand("sonar-pro", "perplexity").id).toBe("perplexity")
  })

  test("falls back to providerID or generic monogram for unknown local files", () => {
    expect(resolveModelBrand("custom-finetune.gguf", "ollama").id).toBe("ollama")
    expect(resolveModelBrand("my-model-v1", "lmstudio").id).toBe("lmstudio")
    const generic = resolveModelBrand("completely-custom-local", "local")
    expect(generic.id).toBe("generic")
    expect(generic.icon).toBeUndefined()
  })
})
