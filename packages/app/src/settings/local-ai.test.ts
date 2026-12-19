import { describe, expect, test } from "bun:test"
import { collectDownloadedLocalModels, isLocalProviderEndpoint } from "./local-ai"

describe("local-ai downloaded model helpers", () => {
  test("detects local endpoints and local provider names cleanly", () => {
    expect(isLocalProviderEndpoint({ providerID: "ollama" })).toBe(true)
    expect(isLocalProviderEndpoint({ providerID: "lmstudio" })).toBe(true)
    expect(
      isLocalProviderEndpoint({
        providerID: "custom-llamacpp",
        providerName: "Local llama.cpp",
        apiUrl: "http://127.0.0.1:8080/v1",
      }),
    ).toBe(true)
    expect(
      isLocalProviderEndpoint({
        providerID: "openai",
        providerName: "OpenAI",
        apiUrl: "https://api.openai.com/v1",
      }),
    ).toBe(false)
  })

  test("collects and deduplicates Ollama, LM Studio, connected local providers, and GGUF files", () => {
    const list = collectDownloadedLocalModels({
      probe: {
        ollama: {
          status: "running",
          url: "http://127.0.0.1:11434",
          models: [
            {
              name: "qwen3.5:9b",
              model: "qwen3.5:9b",
              sizeBytes: 6_000_000_000,
              parameterSize: "9B",
              quantization: "Q4_K_M",
            },
          ],
          runningModels: ["qwen3.5:9b"],
        },
        lmstudio: {
          status: "running",
          url: "http://127.0.0.1:1234",
          models: [{ id: "qwen/qwen3-coder-30b", name: "Qwen3 Coder 30B", loaded: true }],
        },
        ggufFiles: [
          {
            name: "DeepSeek-R1-8B-Q4_K_M.gguf",
            path: "C:\\Users\\demo\\Downloads\\DeepSeek-R1-8B-Q4_K_M.gguf",
            sizeBytes: 5_200_000_000,
          },
        ],
      },
      connectedLocal: [
        {
          providerID: "ollama",
          providerName: "Ollama",
          modelID: "qwen3.5:9b",
          modelName: "qwen3.5:9b",
        },
        {
          providerID: "local-cpp",
          providerName: "Local llama.cpp",
          modelID: "qwen4-35b-a3b",
          modelName: "Qwen4 35B-A3B (Local)",
        },
      ],
      extraGgufFiles: [
        {
          name: "DeepSeek-R1-8B-Q4_K_M.gguf",
          path: "C:\\Users\\demo\\Downloads\\DeepSeek-R1-8B-Q4_K_M.gguf",
          sizeBytes: 5_200_000_000,
        },
      ],
    })

    expect(list).toHaveLength(4)
    expect(list[0]).toMatchObject({ source: "ollama", modelID: "qwen3.5:9b", connected: true, loaded: true })
    expect(list[1]).toMatchObject({ source: "lmstudio", modelID: "qwen/qwen3-coder-30b", loaded: true })
    expect(list[2]).toMatchObject({ source: "provider", providerID: "local-cpp", modelID: "qwen4-35b-a3b" })
    expect(list[3]).toMatchObject({ source: "gguf", label: "DeepSeek-R1-8B-Q4_K_M.gguf" })
  })
})
