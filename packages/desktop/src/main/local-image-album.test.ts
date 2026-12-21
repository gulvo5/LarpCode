import { Effect } from "effect"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, test } from "bun:test"
import {
  cancelImageGeneration,
  deleteImageGenModel,
  detectModelArchFromHeader,
  extractIncompatibleLoraNames,
  findOrProvisionCheckpoint,
  formatSdCppError,
  isAdultImageContent,
  isLoraMismatchFailure,
  isSdCppCompatibleCheckpointCandidate,
  mapBaseModelToArch,
  normalizeBaseModelFromHeader,
  pickCompatibleLocalCheckpoint,
  resolveEffectiveLorasDir,
  stripLoraTagsFromPrompt,
} from "./local-image"

describe("local-image album 18+ NSFW classification", () => {
  test("detects adult English and Russian prompts and 18+ model checkpoints", () => {
    expect(isAdultImageContent("sunset over mountain lake, photorealistic", undefined, "DreamShaper_8_pruned.safetensors")).toBe(false)
    expect(isAdultImageContent("cyberpunk neon street with rain", undefined, "x/z-image-turbo")).toBe(false)
    expect(isAdultImageContent("голая женщина на кровати", undefined, undefined)).toBe(true)
    expect(isAdultImageContent("nsfw nude portrait", undefined, undefined)).toBe(true)
    expect(isAdultImageContent("portrait study", undefined, "urpm-sd15.safetensors")).toBe(true)
    expect(isAdultImageContent("anime illustration", undefined, "hassakuXL_illustrious.safetensors")).toBe(true)
  })

  test("detects SD 1.5, SDXL, and DiT/Z-Image model architectures from safetensors header keys", () => {
    expect(detectModelArchFromHeader('"cond_stage_model.transformer.text_model.weight"', "custom.safetensors")).toBe("sd15")
    expect(detectModelArchFromHeader('"conditioner.embedders.1.model.transformer.weight"', "custom.safetensors")).toBe("sdxl")
    expect(detectModelArchFromHeader('"diffusion_model.blocks.0.attn.wq.lora_A.weight"', "Verite_realism.safetensors")).toBe("dit")
  })
})

describe("local-image LoRA mismatch detection and recovery", () => {
  test("detects incompatible LoRA errors from sd.cpp stderr and strips matching tags cleanly", () => {
    const sampleStderr =
      "load_backend: loaded CPU backend from C:\\Users\\geras\\.larpcode\\bin\\sdcpp-cpu\\ggml-cpu-haswell.dll\n" +
      "[E] generate failed: line 42, column 15: LoRA 'C:\\Users\\geras\\.larpcode\\image-models\\loras\\Verite_realism.safetensors' has no matching model weights --- main.cpp:835"

    expect(isLoraMismatchFailure(sampleStderr)).toBe(true)
    const names = extractIncompatibleLoraNames(sampleStderr)
    expect(names).toEqual(["Verite_realism"])

    const stripped = stripLoraTagsFromPrompt(
      "portrait photo, realistic skin, <lora:Verite_realism:0.8>, <lora:GoodDetail:0.6>",
      names,
    )
    expect(stripped.prompt).toBe("portrait photo, realistic skin, <lora:GoodDetail:0.6>")
    expect(stripped.removed).toEqual(["Verite_realism"])

    const strippedAll = stripLoraTagsFromPrompt("portrait photo, <lora:Verite_realism:0.8>")
    expect(strippedAll.prompt).toBe("portrait photo")
    expect(strippedAll.removed).toEqual(["Verite_realism"])

    expect(formatSdCppError(sampleStderr)).toContain("Verite_realism.safetensors")
    expect(formatSdCppError(sampleStderr)).not.toContain("ggml-cpu-haswell.dll")
  })

  test("maps LoRA base models to architectures, ranks sd.cpp checkpoint weights, and picks matching local checkpoints", () => {
    expect(mapBaseModelToArch("Krea 2")).toBe("dit")
    expect(mapBaseModelToArch("Pony")).toBe("sdxl")
    expect(mapBaseModelToArch("Illustrious")).toBe("sdxl")
    expect(mapBaseModelToArch("SD 1.5")).toBe("sd15")

    expect(normalizeBaseModelFromHeader("krea2", "dit")).toBe("Krea 2")
    expect(normalizeBaseModelFromHeader(undefined, "sdxl")).toBe("SDXL 1.0")

    expect(isSdCppCompatibleCheckpointCandidate("PornMaster-Pro-SDXL-V8-VAE.safetensors")).toBe(true)
    expect(isSdCppCompatibleCheckpointCandidate("WF_Ultimate.json")).toBe(false)
    expect(isSdCppCompatibleCheckpointCandidate("Moody-Krea2_clean-nvfp4.safetensors")).toBe(false)
    expect(isSdCppCompatibleCheckpointCandidate("gonzaLomoKrea2_v50_SVDQuant-W4A4.safetensors")).toBe(false)

    const downloaded = [
      {
        name: "DreamShaper_8_pruned.safetensors",
        path: "C:\\weights\\checkpoints\\DreamShaper_8_pruned.safetensors",
        sizeBytes: 2_000_000_000,
        kind: "checkpoint" as const,
        arch: "sd15" as const,
      },
      {
        name: "PornMaster-Pro-SDXL-V8-VAE.safetensors",
        path: "C:\\weights\\checkpoints\\PornMaster-Pro-SDXL-V8-VAE.safetensors",
        sizeBytes: 6_500_000_000,
        kind: "checkpoint" as const,
        arch: "sdxl" as const,
      },
      {
        name: "ponyRealism_v21.safetensors",
        path: "C:\\weights\\checkpoints\\ponyRealism_v21.safetensors",
        sizeBytes: 6_500_000_000,
        kind: "checkpoint" as const,
        arch: "sdxl" as const,
      },
    ]

    expect(pickCompatibleLocalCheckpoint(downloaded, "dit", "Krea 2")).toBeUndefined()
    expect(pickCompatibleLocalCheckpoint(downloaded, "sdxl", "Pony")?.name).toBe("ponyRealism_v21.safetensors")
    expect(pickCompatibleLocalCheckpoint(downloaded, "sdxl", "SDXL 1.0")?.name).toBe(
      "PornMaster-Pro-SDXL-V8-VAE.safetensors",
    )
    expect(pickCompatibleLocalCheckpoint(downloaded, "sd15", "SD 1.5")?.name).toBe(
      "DreamShaper_8_pruned.safetensors",
    )
  })

  test("deletes only managed weight files inside image-models directory", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "larpcode-del-test-"))
    const managedCkptDir = path.join(tmpRoot, "checkpoints")
    const externalDir = await fs.mkdtemp(path.join(os.tmpdir(), "larpcode-ext-test-"))
    try {
      await fs.mkdir(managedCkptDir, { recursive: true })
      const insideFile = path.join(managedCkptDir, "test_model.safetensors")
      const outsideFile = path.join(externalDir, "comfy_model.safetensors")
      await fs.writeFile(insideFile, "weights")
      await fs.writeFile(outsideFile, "external")

      const outsideRes = await Effect.runPromise(deleteImageGenModel({ filePath: outsideFile, modelsDir: tmpRoot }))
      expect(outsideRes.ok).toBe(false)

      const insideRes = await Effect.runPromise(deleteImageGenModel({ filePath: insideFile, modelsDir: tmpRoot }))
      expect(insideRes.ok).toBe(true)
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => undefined)
      await fs.rm(externalDir, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  test("prefers exact checkpoint filename match and stages multi-folder LoRAs cleanly", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "larpcode-img-res-"))
    const externalDir = await fs.mkdtemp(path.join(os.tmpdir(), "larpcode-ext-lora-"))
    try {
      await fs.mkdir(path.join(tmpRoot, "checkpoints"), { recursive: true })
      await fs.mkdir(path.join(tmpRoot, "loras"), { recursive: true })
      await fs.mkdir(path.join(externalDir, "loras"), { recursive: true })

      await fs.writeFile(path.join(tmpRoot, "checkpoints", "pony_v6_turbo.safetensors"), Buffer.alloc(2048))
      await fs.writeFile(path.join(tmpRoot, "checkpoints", "pony_v6.safetensors"), Buffer.alloc(2048))
      const foundExact = await findOrProvisionCheckpoint(tmpRoot, "pony_v6.safetensors")
      expect(path.basename(foundExact.checkpointPath ?? "")).toBe("pony_v6.safetensors")

      await fs.writeFile(path.join(tmpRoot, "loras", "InternalStyle.safetensors"), Buffer.alloc(2048))
      await fs.writeFile(
        path.join(externalDir, "loras", "ExternalDetail.safetensors"),
        Buffer.alloc(2 * 1024 * 1024 + 64),
      )

      const resolved = await resolveEffectiveLorasDir(
        tmpRoot,
        "portrait, <lora:InternalStyle:0.8>, <lora:ExternalDetail:0.6>",
        [externalDir],
      )
      expect(resolved.dir).not.toBe(path.join(tmpRoot, "loras"))
      expect(typeof resolved.cleanup).toBe("function")
      await expect(fs.stat(path.join(resolved.dir, "InternalStyle.safetensors"))).resolves.toBeDefined()
      await expect(fs.stat(path.join(resolved.dir, "ExternalDetail.safetensors"))).resolves.toBeDefined()
      await resolved.cleanup?.()

      const idleCancel = await Effect.runPromise(cancelImageGeneration())
      expect(idleCancel).toEqual({ cancelled: false })
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => undefined)
      await fs.rm(externalDir, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
