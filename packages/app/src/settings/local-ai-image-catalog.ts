import type { ImageBaseModelFilter, ImageCatalogSort, LocalImageModel } from "../runtime/platform/platform"

/** Returns true if a model matches the selected base architecture filter. */
export function matchesImageBaseFilter(
  item: Pick<LocalImageModel, "baseModel" | "name" | "tags">,
  filter: ImageBaseModelFilter = "all",
): boolean {
  if (filter === "all") return true
  const base = (item.baseModel ?? "").toLowerCase()
  const text = `${base} ${item.name} ${item.tags.join(" ")}`.toLowerCase()

  if (filter === "sd15") return /\bsd\s*1\.?5\b|sd15|v1-5/.test(text)
  if (filter === "illustrious") return /illustrious|noobai|\bwai\b|hassaku/.test(text)
  if (filter === "pony") return /\bpony\b/.test(text)
  if (filter === "sdxl") return /sdxl/.test(base || text)
  return /flux|krea|z-image|sd3|sd\s*3|qwen|chroma|lumina/.test(text)
}

/** Returns true if a catalog entry provides a single-file checkpoint/LoRA weight compatible with sd.cpp or Ollama. */
export function isSdCppReadyCatalogItem(item: Pick<LocalImageModel, "fileName" | "downloadUrl" | "ollamaTag">): boolean {
  if (item.ollamaTag && !item.downloadUrl) return true
  if (!item.downloadUrl) return false
  const lower = (item.fileName ?? "").trim().toLowerCase()
  if (!lower || !/\.(safetensors|ckpt|gguf)$/.test(lower)) return false
  return !/(nvfp4|svdquant|w4a4)/.test(lower)
}

/** Computes ranking score putting models with highest downloads and likes/ratings first. */
export function scoreImageModel(
  item: Pick<LocalImageModel, "downloads" | "likes" | "baseModel" | "fileName" | "downloadUrl" | "ollamaTag">,
  sort: ImageCatalogSort = "popular",
): number {
  const downloads = Math.max(0, item.downloads)
  const likes = Math.max(0, item.likes)
  const base = (item.baseModel ?? "").toLowerCase()
  const isVideo = /\b(wan|minimax|ltx|cogvideo|hunyuan\s*video|svd)\b/.test(base)
  const isRunnable = isSdCppReadyCatalogItem(item)
  const mult = (isVideo ? 0.35 : 1) * (isRunnable ? 1.15 : 0.45)

  if (sort === "downloads") return (downloads + likes * 2) * mult
  if (sort === "rating") return (likes * 35 + downloads * 0.2) * mult
  return (downloads + likes * 28) * mult
}

/** Sorts catalog entries according to the requested ranking mode. */
export function rankImageCatalogModels(
  items: readonly LocalImageModel[],
  sort: ImageCatalogSort = "popular",
): LocalImageModel[] {
  return [...items].sort((a, b) => scoreImageModel(b, sort) - scoreImageModel(a, sort))
}
