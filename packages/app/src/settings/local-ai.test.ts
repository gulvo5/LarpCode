import { describe, expect, test } from "bun:test"
import type { LocalHardwareProfile } from "@/runtime/platform/platform"
import { analyzeWithLlmFit } from "./llmfit-engine"
import {
  buildCatalogEntryFromHfModel,
  collectDownloadedLocalModels,
  evaluateLocalHardwareCatalog,
  isLocalProviderEndpoint,
} from "./local-ai"

const GIB = 1024 * 1024 * 1024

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


describe("llmfit engine port", () => {
  const hw24Gb: LocalHardwareProfile = {
    platform: "win32",
    arch: "x64",
    cpuName: "Ryzen 9 7950X",
    cpuCores: 32,
    ramTotalBytes: 64 * GIB,
    ramFreeBytes: 48 * GIB,
    diskFreeBytes: 200 * GIB,
    diskPath: "C:\\",
    unifiedMemory: false,
    effectiveVramBytes: 24 * GIB,
    totalVramBytes: 24 * GIB,
    backend: "cuda",
    gpuBandwidthGbps: 1008,
    gpus: [{ name: "NVIDIA GeForce RTX 4090", vramBytes: 24 * GIB, vendor: "nvidia", dedicated: true }],
  }

  const hw8Gb: LocalHardwareProfile = {
    platform: "win32",
    arch: "x64",
    cpuName: "Core i5-12400F",
    cpuCores: 12,
    ramTotalBytes: 32 * GIB,
    ramFreeBytes: 22 * GIB,
    diskFreeBytes: 120 * GIB,
    diskPath: "C:\\",
    unifiedMemory: false,
    effectiveVramBytes: 8 * GIB,
    totalVramBytes: 8 * GIB,
    backend: "cuda",
    gpuBandwidthGbps: 272,
    gpus: [{ name: "NVIDIA GeForce RTX 4060", vramBytes: 8 * GIB, vendor: "nvidia", dedicated: true }],
  }

  test("picks highest quality quant fitting VRAM budget and computes bandwidth tok/s", () => {
    const qwen9b = analyzeWithLlmFit({
      hf: {
        id: "unsloth/Qwen3.5-9B-GGUF",
        author: "unsloth",
        name: "Qwen3.5-9B",
        downloads: 900_000,
        likes: 1200,
        paramsTotal: 9e9,
        architecture: "qwen3_5",
        contextLength: 131_072,
        tags: ["coding", "qwen3"],
        quants: ["Q8_0", "Q6_K", "Q5_K_M", "Q4_K_M", "Q3_K_M"],
      },
      hardware: hw24Gb,
    })

    expect(qwen9b.bestQuant).toBe("Q8_0")
    expect(qwen9b.fitLevel).toBe("perfect")
    expect(qwen9b.runMode).toBe("gpu")
    expect(qwen9b.estimatedTps).toBeGreaterThan(45)
  })

  test("offloads sparse MoE inactive experts to RAM when active experts fit VRAM", () => {
    const advice = evaluateLocalHardwareCatalog(hw8Gb, [], [
      {
        id: "unsloth/Qwen4-35B-A3B-GGUF",
        author: "unsloth",
        name: "Qwen4-35B-A3B",
        downloads: 1_200_000,
        likes: 2000,
        paramsTotal: 35e9,
        activeParamsTotal: 3.1e9,
        architecture: "qwen3_moe",
        contextLength: 262_144,
        tags: ["coding", "moe"],
        quants: ["Q4_K_M", "UD-Q4_K_XL", "Q3_K_M"],
      },
      {
        id: "unsloth/Qwen3.5-9B-GGUF",
        author: "unsloth",
        name: "Qwen3.5-9B",
        downloads: 800_000,
        likes: 1000,
        paramsTotal: 9e9,
        architecture: "qwen3_5",
        contextLength: 131_072,
        tags: ["coding"],
        quants: ["Q4_K_M", "Q3_K_M"],
      },
    ])

    const moeEval = advice.evaluations.find((item) => item.entry.isMoe)
    expect(moeEval).toBeDefined()
    expect(moeEval?.executionMode).toBe("hybrid")
    expect(moeEval?.fit).toBe("good")
    expect(moeEval?.estimatedTps).toBeGreaterThan(5)

    const denseEntry = buildCatalogEntryFromHfModel(
      {
        id: "unsloth/Qwen3.5-9B-GGUF",
        author: "unsloth",
        name: "Qwen3.5-9B",
        downloads: 800_000,
        likes: 1000,
        paramsTotal: 9e9,
        architecture: "qwen3_5",
        contextLength: 131_072,
        tags: ["coding"],
        quants: ["Q4_K_M", "Q3_K_M"],
      },
      hw8Gb,
    )
    expect(denseEntry.quantization).toBe("Q4_K_M")
  })
})
