export * as LocalImageGenerateTool from "./local-image-generate.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Option, Schema } from "effect"
import { Permission } from "../../permission.js"
import { toolFailure } from "../runtime.js"

export const name = "generate_local_image"

const DEFAULT_FORGE_URL = "http://127.0.0.1:7860"
const DEFAULT_COMFYUI_URL = "http://127.0.0.1:8188"
const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"
const PROBE_TIMEOUT_MS = 2_500

const BLOCKED_MINOR_TERMS_RE =
  /\b(minor|minors|underage|loli|lolicon|shota|shotacon|child|children|kid|kids|preteen|toddler|infant|baby|teen|teens|teenager|youngster|juvenile|pedophil\w*|csam|schoolgirl|middle\s*school|elementary\s*school)\b/i

const OllamaTagsSchema = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      model: Schema.optionalKey(Schema.String),
    }),
  ),
})

const ComfyObjectInfoSchema = Schema.Struct({
  CheckpointLoaderSimple: Schema.optionalKey(
    Schema.Struct({
      input: Schema.optionalKey(
        Schema.Struct({
          required: Schema.optionalKey(
            Schema.Struct({
              ckpt_name: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
            }),
          ),
        }),
      ),
    }),
  ),
})

const ForgeTxt2ImgResponseSchema = Schema.Struct({
  images: Schema.optionalKey(Schema.Array(Schema.String)),
})

const ComfyQueueSchema = Schema.Struct({
  prompt_id: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
})

const ComfyHistorySchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    outputs: Schema.optionalKey(
      Schema.Record(
        Schema.String,
        Schema.Struct({
          images: Schema.optionalKey(
            Schema.Array(
              Schema.Struct({
                filename: Schema.String,
                subfolder: Schema.optionalKey(Schema.String),
                type: Schema.optionalKey(Schema.String),
              }),
            ),
          ),
        }),
      ),
    ),
  }),
)

const OllamaImageGenResponseSchema = Schema.Struct({
  image: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
})

const decodeOllamaTags = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaTagsSchema))
const decodeComfyInfo = Schema.decodeUnknownOption(Schema.fromJsonString(ComfyObjectInfoSchema))
const decodeForgeTxt2Img = Schema.decodeUnknownOption(Schema.fromJsonString(ForgeTxt2ImgResponseSchema))
const decodeComfyQueue = Schema.decodeUnknownOption(Schema.fromJsonString(ComfyQueueSchema))
const decodeComfyHistory = Schema.decodeUnknownOption(Schema.fromJsonString(ComfyHistorySchema))
const decodeOllamaImageGen = Schema.decodeUnknownOption(Schema.fromJsonString(OllamaImageGenResponseSchema))

export const description = [
  "Generates an image locally using a running Forge/Automatic1111, ComfyUI, or Ollama Image engine on the user's PC.",
  "Use when the user asks to generate/draw a photo or image locally.",
].join("\n")

export const Input = Schema.Struct({
  prompt: Schema.String.check(Schema.isMinLength(1)).annotate({
    description: "Text description of the image to generate",
  }),
  negativePrompt: Schema.optionalKey(Schema.String).annotate({
    description: "Optional negative prompt terms to exclude",
  }),
  engine: Schema.optionalKey(Schema.Literals(["auto", "forge", "comfyui", "ollama"])),
  model: Schema.optionalKey(Schema.String),
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.Number),
  steps: Schema.optionalKey(Schema.Number),
  cfgScale: Schema.optionalKey(Schema.Number),
})

export const Output = Schema.Struct({
  path: Schema.String,
  engine: Schema.String,
  seed: Schema.optionalKey(Schema.Number),
})

async function savePng(base64: string, prefix: string): Promise<string> {
  const dir = path.join(os.homedir(), ".larpcode", "generated-images")
  await fs.mkdir(dir, { recursive: true })
  const filePath = path.join(dir, `${prefix}-${Date.now()}.png`)
  await fs.writeFile(filePath, Buffer.from(base64, "base64"))
  return filePath
}

async function generateViaForge(input: typeof Input.Type): Promise<{ readonly path: string; readonly engine: string }> {
  const body: { [key: string]: Schema.Json } = {
    prompt: input.prompt.trim(),
    negative_prompt: input.negativePrompt?.trim() || "",
    width: Math.max(256, Math.min(2048, Math.round(input.width ?? 1024))),
    height: Math.max(256, Math.min(2048, Math.round(input.height ?? 1024))),
    steps: Math.max(1, Math.min(80, Math.round(input.steps ?? 20))),
    cfg_scale: Math.max(1, Math.min(25, input.cfgScale ?? 7)),
  }
  if (input.model?.trim()) body.override_settings = { sd_model_checkpoint: input.model.trim() }

  const res = await fetch(`${DEFAULT_FORGE_URL}/sdapi/v1/txt2img`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  })
  if (!res.ok) throw new ToolFailure({ message: `Forge WebUI returned HTTP ${res.status}` })
  const decoded = decodeForgeTxt2Img(await res.text())
  const b64 = Option.isSome(decoded) ? decoded.value.images?.[0] : undefined
  if (!b64) throw new ToolFailure({ message: "Forge WebUI returned no image payload" })
  const savedPath = await savePng(b64.replace(/^data:image\/[^;]+;base64,/, ""), "chat-forge")
  return { path: savedPath, engine: "forge" }
}

async function generateViaComfy(
  input: typeof Input.Type,
  checkpoint: string,
): Promise<{ readonly path: string; readonly engine: string; readonly seed: number }> {
  const seed = Math.floor(Math.random() * 1_000_000_000)
  const workflow = {
    prompt: {
      "3": {
        class_type: "KSampler",
        inputs: {
          cfg: Math.max(1, Math.min(25, input.cfgScale ?? 7)),
          denoise: 1,
          latent_image: ["5", 0],
          model: ["4", 0],
          negative: ["7", 0],
          positive: ["6", 0],
          sampler_name: "euler",
          scheduler: "normal",
          seed,
          steps: Math.max(1, Math.min(80, Math.round(input.steps ?? 20))),
        },
      },
      "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: checkpoint } },
      "5": {
        class_type: "EmptyLatentImage",
        inputs: {
          batch_size: 1,
          height: Math.max(256, Math.min(2048, Math.round(input.height ?? 1024))),
          width: Math.max(256, Math.min(2048, Math.round(input.width ?? 1024))),
        },
      },
      "6": { class_type: "CLIPTextEncode", inputs: { clip: ["4", 1], text: input.prompt.trim() } },
      "7": { class_type: "CLIPTextEncode", inputs: { clip: ["4", 1], text: input.negativePrompt?.trim() || "" } },
      "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["4", 2] } },
      "9": { class_type: "SaveImage", inputs: { filename_prefix: "larpcode", images: ["8", 0] } },
    },
  }

  const queued = await fetch(`${DEFAULT_COMFYUI_URL}/prompt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(workflow),
    signal: AbortSignal.timeout(15_000),
  })
  const parsedQueue = decodeComfyQueue(await queued.text())
  const promptId = Option.isSome(parsedQueue) ? parsedQueue.value.prompt_id : undefined
  if (!queued.ok || !promptId) {
    throw new ToolFailure({
      message: Option.isSome(parsedQueue) && parsedQueue.value.error ? parsedQueue.value.error : `ComfyUI HTTP ${queued.status}`,
    })
  }

  for (let i = 0; i < 90; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    const histRes = await fetch(`${DEFAULT_COMFYUI_URL}/history/${encodeURIComponent(promptId)}`, {
      signal: AbortSignal.timeout(5_000),
    }).catch(() => undefined)
    if (!histRes?.ok) continue
    const hist = decodeComfyHistory(await histRes.text().catch(() => ""))
    if (Option.isNone(hist)) continue
    const entry = hist.value[promptId]
    const firstImg = entry?.outputs ? Object.values(entry.outputs).flatMap((o) => o.images ?? [])[0] : undefined
    if (!firstImg) continue
    const imgRes = await fetch(
      `${DEFAULT_COMFYUI_URL}/view?filename=${encodeURIComponent(firstImg.filename)}&subfolder=${encodeURIComponent(firstImg.subfolder ?? "")}&type=${encodeURIComponent(firstImg.type ?? "output")}`,
      { signal: AbortSignal.timeout(10_000) },
    )
    if (!imgRes.ok) throw new ToolFailure({ message: "Failed to read rendered image from ComfyUI" })
    const savedPath = await savePng(Buffer.from(await imgRes.arrayBuffer()).toString("base64"), "chat-comfy")
    return { path: savedPath, engine: "comfyui", seed }
  }

  throw new ToolFailure({ message: "Timed out waiting for ComfyUI render" })
}

async function generateViaOllama(input: typeof Input.Type, model: string): Promise<{ readonly path: string; readonly engine: string }> {
  const res = await fetch(`${DEFAULT_OLLAMA_URL}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      prompt: input.prompt.trim(),
      width: Math.max(256, Math.min(2048, Math.round(input.width ?? 1024))),
      height: Math.max(256, Math.min(2048, Math.round(input.height ?? 1024))),
      steps: Math.max(1, Math.min(80, Math.round(input.steps ?? 20))),
      stream: false,
    }),
    signal: AbortSignal.timeout(180_000),
  })
  const parsed = decodeOllamaImageGen(await res.text().catch(() => ""))
  if (!res.ok || Option.isNone(parsed) || parsed.value.error || !parsed.value.image) {
    throw new ToolFailure({
      message: Option.isSome(parsed) && parsed.value.error ? parsed.value.error : `Ollama HTTP ${res.status}`,
    })
  }
  const savedPath = await savePng(parsed.value.image.replace(/^data:image\/[^;]+;base64,/, ""), "chat-ollama")
  return { path: savedPath, engine: "ollama" }
}

async function executeLocalImage(input: typeof Input.Type): Promise<{ readonly path: string; readonly engine: string; readonly seed?: number }> {
  if (BLOCKED_MINOR_TERMS_RE.test(input.prompt) || (input.negativePrompt && BLOCKED_MINOR_TERMS_RE.test(input.negativePrompt))) {
    throw new ToolFailure({ message: "Prompt blocked by safety policy" })
  }

  const [forgeRes, comfyInfoRes, ollamaRes] = await Promise.all([
    fetch(`${DEFAULT_FORGE_URL}/sdapi/v1/sd-models`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(() => undefined),
    fetch(`${DEFAULT_COMFYUI_URL}/object_info/CheckpointLoaderSimple`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(
      () => undefined,
    ),
    fetch(`${DEFAULT_OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).catch(() => undefined),
  ])

  const comfyParsed = comfyInfoRes?.ok ? decodeComfyInfo(await comfyInfoRes.text().catch(() => "")) : Option.none()
  const comfyModels = Option.isSome(comfyParsed)
    ? [...(comfyParsed.value.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] ?? [])]
    : []
  const ollamaParsed = ollamaRes?.ok ? decodeOllamaTags(await ollamaRes.text().catch(() => "")) : Option.none()
  const ollamaImages = Option.isSome(ollamaParsed)
    ? ollamaParsed.value.models
        .map((item) => item.name || item.model || "")
        .filter((item) => /(z-image|flux|sdxl|stable-diffusion|imagen)/i.test(item))
    : []

  const engine = input.engine && input.engine !== "auto"
    ? input.engine
    : forgeRes?.ok
      ? "forge"
      : comfyInfoRes?.ok
        ? "comfyui"
        : ollamaRes?.ok && ollamaImages.length > 0
          ? "ollama"
          : "none"

  if (engine === "forge") {
    if (!forgeRes?.ok) throw new ToolFailure({ message: "Forge WebUI is not running on port 7860" })
    return generateViaForge(input)
  }
  if (engine === "comfyui") {
    const ckpt = input.model?.trim() || comfyModels[0]
    if (!ckpt) throw new ToolFailure({ message: "ComfyUI checkpoint not found on port 8188" })
    return generateViaComfy(input, ckpt)
  }
  if (engine === "ollama") {
    const model = input.model?.trim() || ollamaImages[0]
    if (!model) throw new ToolFailure({ message: "No Ollama image model installed (e.g. x/z-image-turbo)" })
    return generateViaOllama(input, model)
  }

  throw new ToolFailure({
    message: "No local image engine is running. Start Forge WebUI (7860), ComfyUI (8188), or pull x/z-image-turbo in Ollama.",
  })
}

export const Plugin = {
  id: "opencode.tool.local-image-generate",
  effect: Effect.fn("LocalImageGenerateTool.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* permission.assert({
                action: name,
                resources: [input.prompt.slice(0, 80)],
                save: ["*"],
                metadata: input,
                ...Permission.invocation(context),
              })

              const result = yield* Effect.tryPromise({
                try: () => executeLocalImage(input),
                catch: (err) =>
                  err instanceof ToolFailure
                    ? err
                    : new ToolFailure({ message: err instanceof Error ? err.message : String(err) }),
              })

              return {
                output: result,
                content: `Generated image locally via ${result.engine} and saved at: ${result.path}`,
                metadata: { ...result, prompt: input.prompt },
              }
            }).pipe(Effect.mapError(toolFailure("Unable to generate local image"))),
        })
      })
      .pipe(Effect.orDie)
  }),
}
