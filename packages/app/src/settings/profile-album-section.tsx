import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type { GeneratedAlbumItem } from "@/runtime/platform/platform"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { AccordionGallery, type AccordionGalleryItem } from "@/settings/accordion-gallery"
import { useSettingsSurface } from "@/settings/surface"
import { showToast } from "@/shell/notifications/toast"

type AlbumFilter = "all" | "sfw" | "nsfw"

/** Profile section showcasing AI-generated photos via AccordionGallery with 18+ safety blur. */
export function ProfileAlbumSection() {
  const language = useLanguage()
  const platform = usePlatform()
  const surface = useSettingsSurface()

  const [items, setItems] = createSignal<GeneratedAlbumItem[]>([])
  const [albumDir, setAlbumDir] = createSignal<string>("")
  const [loading, setLoading] = createSignal(false)
  const [activeIndex, setActiveIndex] = createSignal(0)
  const [revealedIds, setRevealedIds] = createSignal<Set<string>>(new Set())
  const [filter, setFilter] = createSignal<AlbumFilter>("all")
  const [orientation, setOrientation] = createSignal<"horizontal" | "vertical">("horizontal")
  const [inspectedId, setInspectedId] = createSignal<string | undefined>(undefined)
  const [deletingId, setDeletingId] = createSignal<string | undefined>(undefined)

  const refreshAlbum = async () => {
    if (!platform.listGeneratedImages || loading()) return
    setLoading(true)
    const res = await platform.listGeneratedImages({ limit: 24 }).catch(() => undefined)
    setLoading(false)
    if (!res) return
    setItems(res.items)
    setAlbumDir(res.dir)
  }

  createEffect(() => {
    if (platform.listGeneratedImages) void refreshAlbum()
  })

  const filteredItems = createMemo(() => {
    const mode = filter()
    const list = items()
    if (mode === "nsfw") return list.filter((item) => item.nsfw)
    if (mode === "sfw") return list.filter((item) => !item.nsfw)
    return list
  })

  const adultCount = createMemo(() => items().filter((item) => item.nsfw).length)
  const anyRevealed = createMemo(() => revealedIds().size > 0)

  const galleryItems = createMemo<AccordionGalleryItem[]>(() => {
    const revealed = revealedIds()
    return filteredItems().map((item) => {
      const isRevealed = revealed.has(item.id)
      const label =
        item.nsfw && !isRevealed
          ? language.t("settings.profile.album.adultHiddenTitle")
          : item.prompt?.trim() || item.fileName
      return {
        id: item.id,
        src: item.dataUrl,
        label,
        alt: label,
        badge: item.engine !== "unknown" ? item.engine : undefined,
        nsfw: item.nsfw,
        revealed: isRevealed,
      }
    })
  })

  const activeItem = createMemo(() => {
    const list = filteredItems()
    if (list.length === 0) return undefined
    const idx = Math.max(0, Math.min(list.length - 1, activeIndex()))
    return list[idx]
  })

  const inspectedItem = createMemo(() => {
    const id = inspectedId()
    if (!id) return undefined
    return items().find((item) => item.id === id)
  })

  createEffect(() => {
    if (!inspectedId()) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setInspectedId(undefined)
    }
    window.addEventListener("keydown", handleKey)
    onCleanup(() => window.removeEventListener("keydown", handleKey))
  })

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
        return next
      }
      next.add(id)
      return next
    })
  }

  const hideAllAdult = () => {
    setRevealedIds(new Set<string>())
  }

  const toggleItemNsfwTag = async (item: GeneratedAlbumItem) => {
    const nextNsfw = !item.nsfw
    setItems((prev) => prev.map((entry) => (entry.id === item.id ? { ...entry, nsfw: nextNsfw } : entry)))
    if (nextNsfw) {
      setRevealedIds((prev) => {
        const next = new Set(prev)
        next.delete(item.id)
        return next
      })
    }
    await platform.setGeneratedImageNsfw?.({ filePath: item.filePath, nsfw: nextNsfw }).catch(() => undefined)
  }

  const copyPrompt = async (prompt: string) => {
    if (platform.writeClipboardText) {
      await platform.writeClipboardText(prompt).catch(() => undefined)
    }
    if (!platform.writeClipboardText) {
      await navigator.clipboard?.writeText(prompt).catch(() => undefined)
    }
    showToast({ variant: "success", title: language.t("settings.profile.album.toast.promptCopied") })
  }

  const deleteItem = async (item: GeneratedAlbumItem) => {
    if (!platform.deleteGeneratedImage || deletingId()) return
    setDeletingId(item.id)
    const res = await platform.deleteGeneratedImage({ filePath: item.filePath }).catch(() => ({ ok: false }))
    setDeletingId(undefined)
    if (!res.ok) return
    setItems((prev) => prev.filter((entry) => entry.id !== item.id))
    if (inspectedId() === item.id) setInspectedId(undefined)
    showToast({ variant: "default", title: language.t("settings.profile.album.toast.deleted") })
  }

  const downloadImage = (item: GeneratedAlbumItem) => {
    const link = document.createElement("a")
    link.href = item.dataUrl
    link.download = item.fileName
    link.click()
  }

  return (
    <Show when={platform.listGeneratedImages}>
      <div class="settings-section" data-action="settings-profile-album">
        <div class="profile-section-header-row">
          <div class="profile-album-title-group">
            <h3 class="settings-section-title">{language.t("settings.profile.album.title")}</h3>
            <Show when={items().length > 0}>
              <Badge>{items().length}</Badge>
            </Show>
            <Show when={adultCount() > 0}>
              <Badge>18+ ({adultCount()})</Badge>
            </Show>
          </div>

          <div class="profile-album-toolbar">
            <Show when={adultCount() > 0}>
              <div class="profile-album-filter-pills" role="group">
                <For each={["all", "sfw", "nsfw"] as const}>
                  {(mode) => (
                    <button
                      type="button"
                      class="profile-album-pill"
                      data-active={filter() === mode ? "true" : "false"}
                      onClick={() => {
                        setFilter(mode)
                        setActiveIndex(0)
                      }}
                    >
                      {language.t(`settings.profile.album.filter.${mode}`)}
                    </button>
                  )}
                </For>
              </div>
            </Show>

            <Show when={anyRevealed()}>
              <Button size="small" variant="outline" icon="outline-eye-slash" onClick={hideAllAdult}>
                {language.t("settings.profile.album.hideAllAdult")}
              </Button>
            </Show>

            <IconButton
              size="small"
              variant="ghost"
              icon={orientation() === "horizontal" ? "sliders" : "expand"}
              aria-label={language.t("settings.profile.album.toggleLayout")}
              onClick={() => setOrientation((prev) => (prev === "horizontal" ? "vertical" : "horizontal"))}
            />

            <Show when={albumDir() && platform.revealPath}>
              <IconButton
                size="small"
                variant="ghost"
                icon="folder"
                aria-label={language.t("settings.profile.album.openFolder")}
                onClick={() => void platform.revealPath?.(items()[0]?.filePath ?? albumDir())}
              />
            </Show>

            <Button
              size="small"
              variant="ghost"
              icon="refresh"
              disabled={loading()}
              onClick={() => void refreshAlbum()}
            >
              {language.t("settings.profile.album.refresh")}
            </Button>
          </div>
        </div>

        <Show
          when={filteredItems().length > 0}
          fallback={
            <div class="profile-album-empty">
              <div class="profile-album-empty-icon">
                <Icon name="photo" size="large" />
              </div>
              <div class="profile-album-empty-copy">
                <span class="text-13-medium text-v2-text-text-strong">
                  {items().length > 0
                    ? language.t("settings.profile.album.emptyFiltered")
                    : language.t("settings.profile.album.emptyTitle")}
                </span>
                <span class="text-12-regular text-v2-text-text-muted">
                  {language.t("settings.profile.album.emptyDescription")}
                </span>
              </div>
              <Button
                size="small"
                variant="outline"
                icon="photo"
                onClick={() => surface.select("local-ai")}
              >
                {language.t("settings.profile.album.openLocalAi")}
              </Button>
            </div>
          }
        >
          <div class="profile-album-stage">
            <AccordionGallery
              items={galleryItems()}
              activeIndex={activeIndex()}
              onActiveChange={setActiveIndex}
              orientation={orientation()}
              height={orientation() === "vertical" ? 440 : 350}
              expandRatio={0.54}
              gap={10}
              radius={14}
              trigger="hover"
              grayscale={true}
              accentColor="var(--v2-text-text-accent, #38bdf8)"
              overlayColor="#060010"
              nsfwRevealLabel={language.t("settings.localAi.image.adult.revealPreview")}
              inspectLabel={language.t("settings.profile.album.inspect")}
              onToggleReveal={toggleReveal}
              onInspect={(item) => setInspectedId(item.id)}
            />

            <Show when={activeItem()}>
              {(item) => {
                const isRevealed = () => !item().nsfw || revealedIds().has(item().id)
                const dims = () =>
                  item().width && item().height ? `${item().width}×${item().height}` : undefined
                return (
                  <div class="profile-album-caption-bar">
                    <div class="profile-album-caption-meta">
                      <span class="profile-album-caption-prompt">
                        {isRevealed()
                          ? item().prompt || item().fileName
                          : language.t("settings.profile.album.adultMaskedPrompt")}
                      </span>
                      <div class="profile-album-badges">
                        <Show when={item().engine !== "unknown"}>
                          <Badge>{item().engine}</Badge>
                        </Show>
                        <Show when={item().model}>{(model) => <Badge>{model()}</Badge>}</Show>
                        <Show when={dims()}>{(size) => <Badge>{size()}</Badge>}</Show>
                        <Show when={item().seed !== undefined}>
                          <Badge>#{item().seed}</Badge>
                        </Show>
                        <Show when={item().nsfw}>
                          <Badge>18+</Badge>
                        </Show>
                      </div>
                    </div>

                    <div class="profile-album-caption-actions">
                      <Show when={item().nsfw}>
                        <Button
                          size="small"
                          variant="outline"
                          icon={isRevealed() ? "outline-eye-slash" : "eye"}
                          onClick={() => toggleReveal(item().id)}
                        >
                          {isRevealed()
                            ? language.t("settings.profile.album.blurAction")
                            : language.t("settings.profile.album.revealAction")}
                        </Button>
                      </Show>

                      <Button
                        size="small"
                        variant="ghost"
                        icon="lock"
                        onClick={() => void toggleItemNsfwTag(item())}
                      >
                        {item().nsfw
                          ? language.t("settings.profile.album.unmarkAdult")
                          : language.t("settings.profile.album.markAdult")}
                      </Button>

                      <Show when={item().prompt && isRevealed()}>
                        <Button
                          size="small"
                          variant="ghost"
                          icon="copy"
                          onClick={() => void copyPrompt(item().prompt!)}
                        >
                          {language.t("settings.profile.album.copyPrompt")}
                        </Button>
                      </Show>

                      <IconButton
                        size="small"
                        variant="ghost"
                        icon="download"
                        aria-label={language.t("settings.profile.album.download")}
                        onClick={() => downloadImage(item())}
                      />

                      <IconButton
                        size="small"
                        variant="ghost"
                        icon="trash"
                        disabled={deletingId() === item().id}
                        aria-label={language.t("common.delete")}
                        onClick={() => void deleteItem(item())}
                      />
                    </div>
                  </div>
                )
              }}
            </Show>
          </div>
        </Show>

        <Show when={inspectedItem()}>
          {(item) => {
            const isBlurred = () => item().nsfw && !revealedIds().has(item().id)
            return (
              <div
                class="profile-album-lightbox"
                role="dialog"
                aria-modal="true"
                onClick={() => setInspectedId(undefined)}
              >
                <div class="profile-album-lightbox-card" onClick={(event) => event.stopPropagation()}>
                  <div class="profile-album-lightbox-media">
                    <img
                      src={item().dataUrl}
                      alt={item().prompt ?? item().fileName}
                      class={`profile-album-lightbox-img ${isBlurred() ? "profile-album-lightbox-img--blurred" : ""}`}
                    />
                    <Show when={item().nsfw}>
                      <button
                        type="button"
                        class="local-ai-image-thumb-gate"
                        onClick={() => toggleReveal(item().id)}
                      >
                        <Icon name={isBlurred() ? "eye" : "outline-eye-slash"} size="small" />
                        <span>18+</span>
                      </button>
                    </Show>
                  </div>

                  <div class="profile-album-lightbox-footer">
                    <span class="text-12-regular text-v2-text-text-muted">
                      {!isBlurred() ? item().prompt || item().fileName : language.t("settings.profile.album.adultMaskedPrompt")}
                    </span>
                    <div class="profile-hero-actions">
                      <Button size="small" variant="outline" icon="download" onClick={() => downloadImage(item())}>
                        {language.t("settings.profile.album.download")}
                      </Button>
                      <Button size="small" variant="ghost" icon="close" onClick={() => setInspectedId(undefined)}>
                        {language.t("common.close")}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )
          }}
        </Show>
      </div>
    </Show>
  )
}
