import { hasBlockedImageTerm } from "@/settings/local-ai-image"

export type LocalImageGenerationIntent = {
  readonly prompt: string
  readonly kind: "slash" | "natural" | "direct"
}

export type ChatGeneratedImageInfo = {
  readonly path: string
  readonly engine: string
  readonly prompt: string
  readonly seed?: number
}

const SLASH_IMAGE_RE = /^\/(?:image|img|photo|imagine)(?:\s+([\s\S]*))?$/i

const CODE_CONTEXT_RE =
  /(?:```|`|<\w+|tsx|jsx|html|css|svg|json|react|svelte|solid|vue|typescript|javascript|python|sql|api\b|компонент|кнопк|вёрстк|верстк|функц|скрипт|код\b|тест\b|рефактор|баг\b|файл\b|readme|layout|component|button|endpoint)/i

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

/** Appends a configured LoRA prompt tag when enabled and not already present in the prompt. */
export function applyActiveLoraToPrompt(prompt: string, activeLora?: string): string {
  const tag = activeLora?.trim() ?? ""
  if (!tag) return prompt
  if (prompt.includes(tag)) return prompt
  return `${prompt}, ${tag}`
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
