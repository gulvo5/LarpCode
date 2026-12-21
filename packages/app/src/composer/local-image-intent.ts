import { createSignal } from "solid-js"
import { hasBlockedImageTerm } from "@/settings/local-ai-image"

export type LocalImageGenerationIntent = {
  readonly prompt: string
  readonly kind: "slash" | "natural" | "direct"
}

export type LocalImageReplayRequest = {
  readonly id: string
  readonly prompt: string
  readonly seed?: number
  readonly initImagePath?: string
  readonly initImageDataUrl?: string
  readonly initImageName?: string
  readonly strength?: number
}

const [pendingLocalImageReplay, setPendingLocalImageReplay] = createSignal<LocalImageReplayRequest | undefined>(undefined)

/** Queues a seed replay, variation, or img2img handoff into the active chat composer. */
export function requestLocalImageReplay(input: Omit<LocalImageReplayRequest, "id">) {
  setPendingLocalImageReplay({
    ...input,
    id: `replay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  })
}

/** Marks a queued local-image replay draft as consumed by the active composer. */
export function clearPendingLocalImageReplay(id: string) {
  setPendingLocalImageReplay((current) => (current?.id === id ? undefined : current))
}

export { pendingLocalImageReplay }

/** Extracts inline `--seed` / `--strength` (or `--denoise`) flags from a chat image prompt. */
export function parseImagePromptModifiers(raw: string): {
  readonly prompt: string
  readonly seed?: number
  readonly strength?: number
} {
  let seed: number | undefined
  let strength: number | undefined

  const stripped = raw
    .replace(/(?:^|\s)(?:--seed|seed:)\s*(-?\d+)\b/gi, (full, numRaw: string) => {
      const val = Number(numRaw)
      if (Number.isInteger(val) && val >= 0) seed = val
      return full.startsWith(" ") ? " " : ""
    })
    .replace(/(?:^|\s)(?:--(?:strength|denoise)|strength:|denoise:)\s*(0?\.\d+|1(?:\.0+)?)\b/gi, (full, strRaw: string) => {
      const val = Number(strRaw)
      if (Number.isFinite(val)) strength = Math.max(0.05, Math.min(0.98, val))
      return full.startsWith(" ") ? " " : ""
    })
    .replace(/\s{2,}/g, " ")
    .trim()

  return {
    prompt: stripped,
    ...(seed !== undefined ? { seed } : {}),
    ...(strength !== undefined ? { strength } : {}),
  }
}

/** Formats a prompt string with optional inline `--seed` and `--strength` modifiers for composer prefill. */
export function formatImageReplayPrompt(input: {
  readonly prompt: string
  readonly seed?: number
  readonly strength?: number
}): string {
  const cleaned = parseImagePromptModifiers(input.prompt).prompt
  const parts = [cleaned]
  if (typeof input.seed === "number" && input.seed >= 0) parts.push(`--seed ${Math.round(input.seed)}`)
  if (typeof input.strength === "number" && Number.isFinite(input.strength)) {
    parts.push(`--strength ${input.strength.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}`)
  }
  return parts.filter(Boolean).join(" ").trim()
}

export type ChatGeneratedImageInfo = {
  readonly path: string
  readonly engine: string
  readonly prompt: string
  readonly seed?: number
}

const SLASH_IMAGE_RE = /^\/(?:image|img|photo|imagine)(?:\s+([\s\S]*))?$/i

const CODE_CONTEXT_RE =
  /(?:```|`|<\w+|tsx|jsx|html|css|svg|json|react|svelte|solid|vue|typescript|javascript|python|sql|\bapi\b|readme|endpoint|рефактор|скрипт|функц|код\b|тест\b|баг\b)/i

const RU_IMAGE_NOUN_RE =
  /^(?:пожалуйста[,\s]+)?(?:можешь\s+|сможешь\s+|давай\s+)?(?:сгенериру(?:й|йте)|сгенерировать|созда(?:й|йте|ть)|нарису(?:й|йте)|нарисовать|сдела(?:й|йте|ть)|покаж(?:и|ите)|показать|выда(?:й|йте|ть))\s+(?:мне\s+)?(?:(?:одно|другое|ещё|еще|новое?|красивое?|крутое?|реалистичное?|аниме|18\+|nsfw)\s+)*(?:фото(?:графию|графии|чку)?|картинк(?:у|и)|изображени(?:е|я)|арт|рисунок|портрет|обои|пикчу)(?:(?:\s*[:,—-]\s*|\s+)([\s\S]*))?$/i

const RU_DRAW_RE =
  /^(?:пожалуйста[,\s]+)?(?:можешь\s+|сможешь\s+)?(?:нарису(?:й|йте)|нарисовать)\s+(?:мне\s+)?([\s\S]+)$/i

const EN_IMAGE_NOUN_RE =
  /^(?:please\s+)?(?:can\s+you\s+|could\s+you\s+)?(?:generate|create|draw|make|render|paint)\s+(?:me\s+)?(?:a\s+|an\s+|another\s+|new\s+|realistic\s+|anime\s+)*(?:image|photo|picture|illustration|portrait|wallpaper|artwork)(?:(?:\s+(?:of|with|showing|featuring|for)\s+|\s*[:,-]\s*|\s+)([\s\S]*))?$/i

function cleanPromptBody(raw: string | undefined): string {
  if (!raw) return ""
  return raw
    .replace(/^[:\s,—-]+/, "")
    .replace(/^(?:с|про|на\s+тему)\s+(?!поз(?:а|ой|ы|у|е))/i, "")
    .replace(/[,\s]+пожалуйста[.!?\s]*$/i, "")
    .trim()
}

/** Detects explicit `/image` commands, direct chat image mode, or natural photo/image prompts. */
export function detectLocalImageGenerationRequest(
  text: string,
  options?: { readonly force?: boolean },
): LocalImageGenerationIntent | undefined {
  const trimmed = text.trim()
  if (!trimmed) return undefined

  const slash = SLASH_IMAGE_RE.exec(trimmed)
  if (slash) {
    const prompt = cleanPromptBody(slash[1])
    if (prompt.length < 2) return undefined
    return { prompt, kind: "slash" }
  }

  const force = Boolean(options?.force)
  if (force && trimmed.startsWith("/")) return undefined

  if (!force && (trimmed.length > 500 || trimmed.includes("\n\n") || CODE_CONTEXT_RE.test(trimmed))) {
    return undefined
  }

  const ruNoun = RU_IMAGE_NOUN_RE.exec(trimmed)
  if (ruNoun) {
    const prompt = cleanPromptBody(ruNoun[1])
    if (prompt.length >= 2) return { prompt, kind: force ? "direct" : "natural" }
    if (!force) return undefined
  }

  const ruDraw = RU_DRAW_RE.exec(trimmed)
  if (ruDraw) {
    const prompt = cleanPromptBody(ruDraw[1])
    if (prompt.length >= 2) return { prompt, kind: force ? "direct" : "natural" }
    if (!force) return undefined
  }

  const enNoun = EN_IMAGE_NOUN_RE.exec(trimmed)
  if (enNoun) {
    const prompt = cleanPromptBody(enNoun[1])
    if (prompt.length >= 2) return { prompt, kind: force ? "direct" : "natural" }
    if (!force) return undefined
  }

  if (force) return { prompt: trimmed, kind: "direct" }

  return undefined
}

/** Returns true if a chat image prompt violates the non-negotiable minor/underage safety rule. */
export function isBlockedChatImagePrompt(prompt: string): boolean {
  return hasBlockedImageTerm(prompt)
}

/** Appends enabled `<lora:name:weight>` tags not already present in the prompt. */
export function applyActiveLoraToPrompt(prompt: string, activeLora?: string): string {
  const raw = activeLora?.trim() ?? ""
  if (!raw) return prompt

  const tags = raw.match(/<lora:[^>]+>/gi) ?? [raw]
  const lower = prompt.toLowerCase()
  const missing = tags.filter((tag) => {
    const stemMatch = /^<lora:([^:>]+)/i.exec(tag)
    const token = stemMatch?.[1] ? `<lora:${stemMatch[1].trim().toLowerCase()}` : tag.toLowerCase()
    return !lower.includes(token)
  })

  if (missing.length === 0) return prompt
  return `${prompt}, ${missing.join(", ")}`
}

/** Extracts persisted generated-image metadata stored on a chat user message. */
export function readChatGeneratedImage(metadata?: object): ChatGeneratedImageInfo | undefined {
  if (!metadata || typeof metadata !== "object") return undefined
  const raw = Object.getOwnPropertyDescriptor(metadata, "generatedImage")?.value
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const filePathRaw = Object.getOwnPropertyDescriptor(raw, "path")?.value
  const filePath = typeof filePathRaw === "string" ? filePathRaw.trim() : ""
  if (!filePath) return undefined
  const engineRaw = Object.getOwnPropertyDescriptor(raw, "engine")?.value
  const promptRaw = Object.getOwnPropertyDescriptor(raw, "prompt")?.value
  const seedRaw = Object.getOwnPropertyDescriptor(raw, "seed")?.value
  return {
    path: filePath,
    engine: typeof engineRaw === "string" && engineRaw.trim() ? engineRaw.trim() : "local",
    prompt: typeof promptRaw === "string" ? promptRaw : "",
    seed: typeof seedRaw === "number" && Number.isFinite(seedRaw) ? seedRaw : undefined,
  }
}
