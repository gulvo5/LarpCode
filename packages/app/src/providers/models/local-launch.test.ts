import { afterEach, describe, expect, test } from "bun:test"
import type { LocalModelEnsureReadyInput, LocalRuntimesProbe } from "@/runtime/platform/platform"
import type { DownloadedLocalModel } from "@/settings/local-ai"
import {
  clearPendingLocalModel,
  ensureLocalModelReadyForPrompt,
  filterUnstartedLocalModels,
  localSourceBadgeLabel,
  matchesOllamaTag,
  pendingLocalModel,
  selectPendingLocalModel,
} from "./local-launch"

const baseProbe = (overrides?: Partial<LocalRuntimesProbe>): LocalRuntimesProbe => ({
  ollama: {
    status: "stopped",
    url: "http://127.0.0.1:11434",
    models: [],
    runningModels: [],
  },
  lmstudio: {
    status: "stopped",
    url: "http://127.0.0.1:1234",
    models: [],
  },
  ggufFiles: [],
  ...overrides,
})

afterEach(() => {
  clearPendingLocalModel()
})

describe("local-launch helpers", () => {
  test("matches Ollama model tags with and without implicit :latest", () => {
    expect(matchesOllamaTag("qwen3.5-gguf:latest", "qwen3.5-gguf")).toBe(true)
    expect(matchesOllamaTag("qwen3.5-gguf", "qwen3.5-gguf:latest")).toBe(true)
    expect(matchesOllamaTag("qwen3:8b", "qwen3:8b")).toBe(true)
    expect(matchesOllamaTag("qwen3:8b", "qwen3:14b")).toBe(false)
    expect(matchesOllamaTag("", "qwen3:8b")).toBe(false)
  })

  test("maps source badges accurately", () => {
    expect(localSourceBadgeLabel("ollama")).toBe("Ollama")
    expect(localSourceBadgeLabel("lmstudio")).toBe("LM Studio")
    expect(localSourceBadgeLabel("gguf")).toBe("GGUF")
    expect(localSourceBadgeLabel("provider", "Custom")).toBe("Custom")
  })

  test("filters unstarted downloaded local models while skipping connected ones and already imported GGUF stems", () => {
    const probe = baseProbe({
      ollama: {
        status: "stopped",
        url: "http://127.0.0.1:11434",
        models: [
          { name: "qwen3:8b", model: "qwen3:8b", sizeBytes: 5e9 },
          { name: "llama3.2:latest", model: "llama3.2:latest", sizeBytes: 2e9 },
        ],
        runningModels: [],
      },
      lmstudio: {
        status: "stopped",
        url: "http://127.0.0.1:1234",
        models: [{ id: "gemma-3-4b", name: "Gemma 3 4B", loaded: false }],
      },
      ggufFiles: [
        { path: "C:\\models\\Qwen3_Chat.Q4_K_M.gguf", name: "Qwen3_Chat.Q4_K_M.gguf", sizeBytes: 4e9 },
        { path: "C:\\models\\Fresh-Model.gguf", name: "Fresh-Model.gguf", sizeBytes: 3e9 },
      ],
    })

    const unstarted = filterUnstartedLocalModels(probe, [
      {
        providerID: "ollama",
        providerName: "Ollama",
        modelID: "qwen3:8b",
        modelName: "qwen3:8b",
      },
      {
        providerID: "ollama",
        providerName: "Ollama",
        modelID: "qwen3_chat.q4_k_m:latest",
        modelName: "qwen3_chat.q4_k_m:latest",
      },
    ])

    expect(unstarted.map((item) => item.key)).toEqual([
      "ollama:llama3.2:latest",
      "lmstudio:gemma-3-4b",
      "gguf:C:\\models\\Fresh-Model.gguf",
    ])
  })

  test("manages pending local model signal", () => {
    const item: DownloadedLocalModel = {
      key: "gguf:C:\\models\\sample.gguf",
      source: "gguf",
      label: "sample.gguf",
      modelID: "sample.gguf",
      filePath: "C:\\models\\sample.gguf",
      sizeBytes: 1_000_000,
      connected: false,
    }
    selectPendingLocalModel(item)
    expect(pendingLocalModel()?.key).toBe(item.key)
    clearPendingLocalModel()
    expect(pendingLocalModel()).toBeUndefined()
  })

  test("skips activation for cloud models and already-hot local models", async () => {
    let ensureCalls = 0
    const cloudResult = await ensureLocalModelReadyForPrompt({
      platform: {
        probeLocalRuntimes: async () => baseProbe(),
        ensureLocalModelReady: async () => {
          ensureCalls++
          return { ok: true }
        },
      },
      currentModel: {
        id: "gpt-5",
        name: "GPT-5",
        api: { url: "https://api.openai.com/v1" },
        provider: { id: "openai", name: "OpenAI" },
      },
      syncProvider: async () => undefined,
      syncModel: async () => undefined,
      syncConfig: async () => undefined,
      listModels: () => [],
      showModels: () => undefined,
      selectModel: () => undefined,
    })
    expect(cloudResult).toEqual({ ok: true, activated: false })
    expect(ensureCalls).toBe(0)

    const hotOllamaResult = await ensureLocalModelReadyForPrompt({
      platform: {
        probeLocalRuntimes: async () =>
          baseProbe({
            ollama: {
              status: "running",
              url: "http://127.0.0.1:11434",
              models: [{ name: "qwen3:8b", model: "qwen3:8b", sizeBytes: 5e9 }],
              runningModels: ["qwen3:8b"],
            },
          }),
        ensureLocalModelReady: async () => {
          ensureCalls++
          return { ok: true }
        },
      },
      currentModel: {
        id: "qwen3:8b",
        name: "qwen3:8b",
        provider: { id: "ollama", name: "Ollama" },
      },
      syncProvider: async () => undefined,
      syncModel: async () => undefined,
      syncConfig: async () => undefined,
      listModels: () => [],
      showModels: () => undefined,
      selectModel: () => undefined,
    })
    expect(hotOllamaResult).toEqual({ ok: true, activated: false })
    expect(ensureCalls).toBe(0)
  })

  test("auto-starts pending GGUF model, matches :latest tag, selects live model, and clears pending state", async () => {
    const pending: DownloadedLocalModel = {
      key: "gguf:C:\\models\\My-Local-Model.gguf",
      source: "gguf",
      label: "My-Local-Model.gguf",
      modelID: "My-Local-Model.gguf",
      filePath: "C:\\models\\My-Local-Model.gguf",
      sizeBytes: 4e9,
      connected: false,
    }
    selectPendingLocalModel(pending)

    const capturedRequests: LocalModelEnsureReadyInput[] = []
    const progressEvents: string[] = []
    const selected: { providerID: string; modelID: string }[] = []
    const shown: { providerID: string; modelID: string }[][] = []
    let modelsReady = false

    const result = await ensureLocalModelReadyForPrompt({
      platform: {
        probeLocalRuntimes: async () => baseProbe(),
        ensureLocalModelReady: async (req) => {
          capturedRequests.push(req)
          modelsReady = true
          return {
            ok: true,
            providerID: "ollama",
            modelID: "my-local-model",
          }
        },
      },
      pending,
      syncProvider: async () => undefined,
      syncModel: async () => undefined,
      syncConfig: async () => undefined,
      listModels: () =>
        modelsReady ? [{ id: "my-local-model:latest", provider: { id: "ollama" } }] : [],
      showModels: (keys) => {
        shown.push(keys)
      },
      selectModel: (key) => {
        selected.push(key)
      },
      discoveryAttempts: 2,
      onProgressStart: (label) => {
        progressEvents.push(`start:${label}`)
      },
      onProgressEnd: () => {
        progressEvents.push("end")
      },
    })

    expect(result).toEqual({ ok: true, activated: true })
    expect(capturedRequests).toHaveLength(1)
    expect(capturedRequests[0]?.source).toBe("gguf")
    expect(capturedRequests[0]?.filePath).toBe("C:\\models\\My-Local-Model.gguf")
    expect(selected).toEqual([{ providerID: "ollama", modelID: "my-local-model:latest" }])
    expect(shown).toEqual([[{ providerID: "ollama", modelID: "my-local-model:latest" }]])
    expect(pendingLocalModel()).toBeUndefined()
    expect(progressEvents).toEqual(["start:My-Local-Model.gguf", "end"])
  })

  test("returns error and clears progress when runtime startup fails or model never registers", async () => {
    const progressEvents: string[] = []

    const failedStart = await ensureLocalModelReadyForPrompt({
      platform: {
        probeLocalRuntimes: async () => baseProbe(),
        ensureLocalModelReady: async () => ({
          ok: false,
          error: "Ollama binary missing",
        }),
      },
      currentModel: {
        id: "llama3:8b",
        name: "llama3:8b",
        provider: { id: "ollama", name: "Ollama" },
      },
      syncProvider: async () => undefined,
      syncModel: async () => undefined,
      syncConfig: async () => undefined,
      listModels: () => [],
      showModels: () => undefined,
      selectModel: () => undefined,
      discoveryAttempts: 1,
      onProgressStart: (label) => progressEvents.push(`start:${label}`),
      onProgressEnd: () => progressEvents.push("end"),
    })
    expect(failedStart).toEqual({ ok: false, error: "Ollama binary missing" })
    expect(progressEvents).toEqual(["start:llama3:8b", "end"])

    const missingDiscovery = await ensureLocalModelReadyForPrompt({
      platform: {
        probeLocalRuntimes: async () => baseProbe(),
        ensureLocalModelReady: async () => ({
          ok: true,
          providerID: "lmstudio",
          modelID: "qwen3-4b",
        }),
      },
      pending: {
        key: "lmstudio:qwen3-4b",
        source: "lmstudio",
        label: "qwen3-4b",
        modelID: "qwen3-4b",
        connected: false,
      },
      syncProvider: async () => undefined,
      syncModel: async () => undefined,
      syncConfig: async () => undefined,
      listModels: () => [],
      showModels: () => undefined,
      selectModel: () => undefined,
      discoveryAttempts: 1,
    })
    expect(missingDiscovery).toEqual({
      ok: false,
      error: "lmstudio/qwen3-4b was not discovered after runtime startup",
    })
  })
})
