import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type { GeneratedAlbumItem } from "@/runtime/platform/platform"
import { requestLocalImageReplay } from "@/composer/local-image-intent"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { ServerConnection } from "@/runtime/server/registry"
import { AccordionGallery, type AccordionGalleryItem } from "@/settings/accordion-gallery"
import { useSettingsSurface } from "@/settings/surface"
import { showToast } from "@/shell/notifications/toast"
import { useTabs } from "@/shell/tabs/tabs"

type AlbumFilter = "all" | "sfw" | "nsfw"

/** Profile section showcasing AI-generated photos via AccordionGallery with 18+ safety blur. */
export function ProfileAlbumSection(props: { offline?: boolean }) {
  const language = useLanguage()
  const platform = usePlatform()
  const surface = useSettingsSurface()
  const tabs = useTabs()
  const serverSdk = props.offline ? undefined : useServerSDK()
  const data = props.offline ? undefined : useData()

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
    if (!res) {
      showToast({ variant: "error", title: language.t("common.requestFailed") })
      return
    }
    setItems(res.items)
    setAlbumDir(res.dir)
    setActiveIndex((prev) => Math.max(0, Math.min(prev, Math.max(0, filteredItems().length - 1))))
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
        src: item.thumbDataUrl ?? item.dataUrl,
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
    const prevNsfw = item.nsfw
    const wasRevealed = revealedIds().has(item.id)
    const nextNsfw = !prevNsfw
    setItems((prev) => prev.map((entry) => (entry.id === item.id ? { ...entry, nsfw: nextNsfw } : entry)))
    if (nextNsfw) {
      setRevealedIds((prev) => {
        const next = new Set(prev)
        next.delete(item.id)
        return next
      })
    }
    if (!platform.setGeneratedImageNsfw) return
    const res = await platform.setGeneratedImageNsfw({ filePath: item.filePath, nsfw: nextNsfw }).catch(() => ({ ok: false }))
    if (!res.ok) {
      setItems((prev) => prev.map((entry) => (entry.id === item.id ? { ...entry, nsfw: prevNsfw } : entry)))
      if (wasRevealed) {
        setRevealedIds((prev) => {
          const next = new Set(prev)
          next.add(item.id)
          return next
        })
      }
      showToast({ variant: "error", title: language.t("common.requestFailed") })
    }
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
    const res = await platform.deleteGeneratedImage({ filePath: item.filePath }).catch(() => ({ ok: false, error: undefined }))
    setDeletingId(undefined)
    if (!res.ok) {
      showToast({ variant: "error", title: language.t("common.requestFailed"), description: res.error })
      return
    }
    setItems((prev) => prev.filter((entry) => entry.id !== item.id))
    setActiveIndex((prev) => Math.max(0, Math.min(prev, Math.max(0, filteredItems().length - 1))))
    if (inspectedId() === item.id) setInspectedId(undefined)
    showToast({ variant: "default", title: language.t("settings.profile.album.toast.deleted") })
  }

  const downloadImage = (item: GeneratedAlbumItem) => {
    const link = document.createElement("a")
    link.href = item.dataUrl
    link.download = item.fileName
    link.click()
  }

  const sendToComposer = async (item: GeneratedAlbumItem, mode: "repeat" | "variation" | "img2img") => {
    requestLocalImageReplay({
      prompt: item.prompt || item.fileName,
      seed: mode === "repeat" ? item.seed : undefined,
      initImagePath: mode === "img2img" ? item.filePath : undefined,
      initImageDataUrl: mode === "img2img" ? item.dataUrl : undefined,
      initImageName: mode === "img2img" ? item.fileName : undefined,
      strength: mode === "img2img" ? 0.65 : undefined,
    })
    setInspectedId(undefined)
    surface.close()

    const pathName = typeof window !== "undefined" ? window.location.pathname : ""
    const inSession = pathName.includes("/session") || pathName.includes("/new-session")
    const dir = data?.location.default()?.directory
    if (!inSession && dir && serverSdk) {
      await tabs.newDraft({ server: ServerConnection.key(serverSdk.server), directory: dir })
    }
    if (mode === "img2img") {
      showToast({
        variant: "success",
        icon: "photo",
        title: language.t("settings.localAi.image.replay.img2imgReady"),
      })
    }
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
              icon={<Icon name={orientation() === "horizontal" ? "sliders" : "expand"} size="small" />}
              aria-label={language.t("settings.profile.album.toggleLayout")}
              onClick={() => setOrientation((prev) => (prev === "horizontal" ? "vertical" : "horizontal"))}
            />

            <Show when={albumDir() && platform.revealPath}>
              <IconButton
                size="small"
                variant="ghost"
                icon={<Icon name="folder" size="small" />}
                aria-label={language.t("settings.profile.album.openFolder")}
                onClick={() =>
                  void platform.revealPath?.(activeItem()?.filePath ?? filteredItems()[0]?.filePath ?? items()[0]?.filePath ?? albumDir())
                }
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
              duration={0.22}
              parallax={0.14}
              tilt={0}
              trigger="hover"
              grayscale={false}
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

                      <Show when={item().seed !== undefined && isRevealed()}>
                        <Button
                          size="small"
                          variant="outline"
                          icon="refresh"
                          onClick={() => void sendToComposer(item(), "repeat")}
                        >
                          {language.t("settings.profile.album.repeatSeed")}
                        </Button>
                      </Show>

                      <Show when={isRevealed()}>
                        <Button
                          size="small"
                          variant="outline"
                          icon="bolt"
                          onClick={() => void sendToComposer(item(), "variation")}
                        >
                          {language.t("settings.profile.album.variation")}
                        </Button>
                        <Button
                          size="small"
                          variant="outline"
                          icon="photo"
                          onClick={() => void sendToComposer(item(), "img2img")}
                        >
                          {language.t("settings.profile.album.remixImg2Img")}
                        </Button>
                      </Show>

                      <IconButton
                        size="small"
                        variant="ghost"
                        icon={<Icon name="download" size="small" />}
                        aria-label={language.t("settings.profile.album.download")}
                        onClick={() => downloadImage(item())}
                      />

                      <IconButton
                        size="small"
                        variant="ghost"
                        icon={<Icon name="trash" size="small" />}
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
                      <Show when={item().seed !== undefined && !isBlurred()}>
                        <Button
                          size="small"
                          variant="outline"
                          icon="refresh"
                          onClick={() => void sendToComposer(item(), "repeat")}
                        >
                          {language.t("settings.profile.album.repeatSeed")}
                        </Button>
                      </Show>
                      <Show when={!isBlurred()}>
                        <Button
                          size="small"
                          variant="outline"
                          icon="bolt"
                          onClick={() => void sendToComposer(item(), "variation")}
                        >
                          {language.t("settings.profile.album.variation")}
                        </Button>
                        <Button
                          size="small"
                          variant="outline"
                          icon="photo"
                          onClick={() => void sendToComposer(item(), "img2img")}
                        >
                          {language.t("settings.profile.album.remixImg2Img")}
                        </Button>
                      </Show>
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
