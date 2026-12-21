import { describe, expect, test } from "bun:test"
import type { LocalHardwareProfile, LocalImageModel } from "@/runtime/platform/platform"
import {
  applyActiveLoraToPrompt,
  detectLocalImageGenerationRequest,
  formatImageReplayPrompt,
  parseImagePromptModifiers,
} from "../composer/local-image-intent"
import { analyzeWithLlmFit } from "./llmfit-engine"
import {
  buildCatalogEntryFromHfModel,
  collectDownloadedLocalModels,
  evaluateLocalHardwareCatalog,
  isLocalProviderEndpoint,
} from "./local-ai"
import {
  disableIncompatibleActiveLora,
  filterImageModels,
  formatActiveLoraEntries,
  isLoraCompatibleWithCheckpoint,
  loraTagBaseName,
  parseActiveLoraEntries,
  readStoredImageSettings,
  resolveAutoPresetForModel,
  saveStoredImageSettings,
} from "./local-ai-image"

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

  test("clears persisted active LoRA only when it matches a skipped incompatible LoRA", () => {
    expect(loraTagBaseName("<lora:Verite_realism:0.8>")).toBe("Verite_realism")
    expect(loraTagBaseName("Verite_realism.safetensors")).toBe("Verite_realism")

    saveStoredImageSettings({
      ...readStoredImageSettings(),
      activeLora: "<lora:Verite_realism:0.8>",
    })

    expect(disableIncompatibleActiveLora(["OtherLora"])).toBeUndefined()
    expect(readStoredImageSettings().activeLora).toBe("<lora:Verite_realism:0.8>")

    expect(disableIncompatibleActiveLora(["Verite_realism"])).toBe("Verite_realism")
    expect(readStoredImageSettings().activeLora).toBe("")
  })

  test("filters and ranks image catalog models by downloads, ratings, base architecture, GPU fit, and ready weights", () => {
    const catalog: LocalImageModel[] = [
      {
        id: "civitai:popular",
        source: "civitai",
        kind: "checkpoint",
        name: "Juggernaut XL",
        author: "RunDiffusion",
        baseModel: "SDXL 1.0",
        downloads: 500_000,
        likes: 25_000,
        nsfw: false,
        pageUrl: "https://civitai.com/models/1",
        downloadUrl: "https://civitai.com/api/download/models/1",
        fileName: "juggernaut_xl.safetensors",
        sizeBytes: 6.4 * GIB,
        tags: ["sdxl", "photorealistic"],
      },
      {
        id: "hf:high-downloads",
        source: "huggingface",
        kind: "diffusion",
        name: "FLUX.1-dev",
        author: "black-forest-labs",
        baseModel: "FLUX.1",
        downloads: 900_000,
        likes: 3_000,
        nsfw: false,
        pageUrl: "https://huggingface.co/bfl/flux1-dev",
        downloadUrl: "https://huggingface.co/bfl/resolve/main/flux1-dev.safetensors",
        fileName: "flux1-dev.safetensors",
        sizeBytes: 22 * GIB,
        tags: ["flux", "dit"],
      },
      {
        id: "civitai:high-rating",
        source: "civitai",
        kind: "checkpoint",
        name: "Hassaku XL Illustrious",
        author: "iroha",
        baseModel: "Illustrious",
        downloads: 120_000,
        likes: 40_000,
        nsfw: false,
        pageUrl: "https://civitai.com/models/2",
        downloadUrl: "https://civitai.com/api/download/models/2",
        fileName: "hassaku_illustrious.safetensors",
        sizeBytes: 6.5 * GIB,
        tags: ["illustrious", "anime"],
      },
      {
        id: "hf:no-weight",
        source: "huggingface",
        kind: "checkpoint",
        name: "SD15 Diffusers Only",
        author: "org",
        baseModel: "SD 1.5",
        downloads: 1_500_000,
        likes: 5_000,
        nsfw: false,
        pageUrl: "https://huggingface.co/org/sd15-diffusers",
        tags: ["sd15"],
      },
    ]

    const popular = filterImageModels(catalog, { source: "all", kind: "all", allowAdult: false, sort: "popular" })
    expect(popular.map((m) => m.id)).toEqual([
      "civitai:high-rating",
      "civitai:popular",
      "hf:high-downloads",
      "hf:no-weight",
    ])

    const byDownloads = filterImageModels(catalog, { source: "all", kind: "all", allowAdult: false, sort: "downloads" })
    expect(byDownloads[0]?.id).toBe("hf:high-downloads")

    const byRating = filterImageModels(catalog, { source: "all", kind: "all", allowAdult: false, sort: "rating" })
    expect(byRating[0]?.id).toBe("civitai:high-rating")

    const illustrious = filterImageModels(catalog, {
      source: "all",
      kind: "all",
      allowAdult: false,
      baseFilter: "illustrious",
    })
    expect(illustrious.map((m) => m.id)).toEqual(["civitai:high-rating"])

    const fitReady = filterImageModels(catalog, {
      source: "all",
      kind: "all",
      allowAdult: false,
      fitOnly: true,
      sdCppReadyOnly: true,
      hardware: hw8Gb,
    })
    expect(fitReady.map((m) => m.id)).toEqual(["civitai:high-rating", "civitai:popular"])
  })

  test("resolves checkpoint auto-presets and manages multi-LoRA weights and prompt injection", () => {
    expect(resolveAutoPresetForModel("DreamShaper_8_pruned.safetensors", "sd15")).toMatchObject({
      sizePresetId: "512x512",
      steps: 24,
      cfgScale: 7,
    })
    expect(resolveAutoPresetForModel("WAI-illustrious-SDXL.safetensors", "sdxl")).toMatchObject({
      sizePresetId: "1024x1024",
      steps: 26,
      cfgScale: 5.5,
    })
    expect(resolveAutoPresetForModel("z-image-turbo.safetensors", "dit")).toMatchObject({
      sizePresetId: "1024x1024",
      steps: 8,
      cfgScale: 1.5,
    })

    const multi = "<lora:Detailer:0.95> <lora:FilmGrain:0.4>"
    expect(parseActiveLoraEntries(multi)).toEqual([
      { name: "Detailer", weight: 0.95 },
      { name: "FilmGrain", weight: 0.4 },
    ])
    expect(formatActiveLoraEntries([{ name: "Detailer", weight: 0.95 }, { name: "FilmGrain", weight: 0.4 }])).toBe(
      multi,
    )

    expect(isLoraCompatibleWithCheckpoint("sd15", "sdxl")).toBe(false)
    expect(isLoraCompatibleWithCheckpoint("sdxl", "sdxl")).toBe(true)
    expect(isLoraCompatibleWithCheckpoint(undefined, "sdxl")).toBe(true)

    saveStoredImageSettings({ ...readStoredImageSettings(), activeLora: multi })
    expect(disableIncompatibleActiveLora(["Detailer"])).toBe("Detailer")
    expect(readStoredImageSettings().activeLora).toBe("<lora:FilmGrain:0.4>")

    expect(applyActiveLoraToPrompt("studio portrait, <lora:Detailer:0.95>", multi)).toBe(
      "studio portrait, <lora:Detailer:0.95>, <lora:FilmGrain:0.4>",
    )

    expect(detectLocalImageGenerationRequest("нарисуй красивую кнопку в стиле стекла")?.prompt).toBe(
      "красивую кнопку в стиле стекла",
    )
    expect(detectLocalImageGenerationRequest("нарисуй ```tsx\n<Button />\n```")).toBeUndefined()

    const mods = parseImagePromptModifiers("neon cyber city --seed 424242 --strength 0.55")
    expect(mods).toEqual({
      prompt: "neon cyber city",
      seed: 424242,
      strength: 0.55,
    })
    expect(
      formatImageReplayPrompt({
        prompt: "neon cyber city --seed 111",
        seed: 424242,
        strength: 0.65,
      }),
    ).toBe("neon cyber city --seed 424242 --strength 0.65")
  })
})
