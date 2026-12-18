import { AsciiBackground, isActiveAsciiBackgroundPieceId } from "@opencode/ui/ascii-background"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { Textarea } from "@opencode/ui/textarea"
import { useTheme } from "@opencode/ui/theme/context"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { CUSTOM_THEME_PRESETS, parseHexColor } from "@/settings/custom-appearance"
import { getLiquidGlassPresetValues, isLiquidGlassEnabled, LIQUID_GLASS_PRESETS } from "@/settings/liquid-glass"
import { parseThemeBundle, serializeThemeBundle } from "@/settings/custom-theme-bundle"
import { buildTuiCustomThemeJson } from "@/settings/custom-theme-tui"
import {
  BACKGROUND_KINDS,
  DEFAULT_APPEARANCE_BACKGROUND,
  useSettings,
  type AppearanceBackgroundKind,
  type AutoThemeMode,
  type ChatBubbleStyle,
  type CustomThemeSetting,
  type LiquidGlassPreset,
} from "@/settings/model"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { formatCssUrl, isProceduralBackground, sanitizeBackgroundImageUrl } from "@/shell/background"
import { showToast } from "@/shell/notifications/toast"
import "./custom-section.css"

type BackgroundOption = {
  kind: AppearanceBackgroundKind
  label: string
}

type ColorFieldKey = "surface" | "text" | "accent" | "secondary" | "border"

type ColorFieldSpec = {
  key: ColorFieldKey
  action: string
  fallbackDark: string
  fallbackLight: string
  title: string
  description: string
}

function getBackgroundLabelKey(kind: AppearanceBackgroundKind) {
  if (kind === "black-prism") return "settings.appearance.background.blackPrism"
  if (kind === "earthrise") return "settings.appearance.background.earthrise"
  if (kind === "planet-scale") return "settings.appearance.background.planetScale"
  if (kind === "salt-flat") return "settings.appearance.background.saltFlat"
  if (kind === "aurora") return "settings.appearance.background.aurora"
  if (kind === "mesh") return "settings.appearance.background.mesh"
  if (kind === "grain") return "settings.appearance.background.grain"
  if (kind === "solid") return "settings.appearance.background.solid"
  if (kind === "image") return "settings.appearance.background.image"
  return "settings.appearance.background.none"
}

function getPresetLabelKey(id: string) {
  if (id === "obsidian-prism") return "settings.appearance.customTheme.preset.obsidianPrism"
  if (id === "midnight-indigo") return "settings.appearance.customTheme.preset.midnightIndigo"
  if (id === "emerald-noir") return "settings.appearance.customTheme.preset.emeraldNoir"
  if (id === "rose-slate") return "settings.appearance.customTheme.preset.roseSlate"
  if (id === "amber-dune") return "settings.appearance.customTheme.preset.amberDune"
  return "settings.appearance.customTheme.preset.paperFrost"
}

function resizeBackgroundImageFile(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file)
    const img = new Image()

    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      const maxEdge = 1920
      const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
      const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale))
      const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale))
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        resolve(undefined)
        return
      }

      ctx.drawImage(img, 0, 0, width, height)
      const webp = canvas.toDataURL("image/webp", 0.86)
      resolve(webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.86))
    }

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(undefined)
    }

    img.src = objectUrl
  })
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

type ColorControlProps = {
  action: string
  value?: string
  fallback: string
  clearLabel: string
  onChange: (value: string | undefined) => void
}

function ColorControl(props: ColorControlProps) {
  const [draft, setDraft] = createSignal(props.value ?? "")
  const parsed = createMemo(() => parseHexColor(props.value))

  createEffect(() => {
    setDraft(props.value ?? "")
  })

  return (
    <div class="settings-color-control" data-action={props.action}>
      <label class="settings-color-swatch" style={{ background: parsed() ?? props.fallback }}>
        <input
          type="color"
          class="settings-color-picker-native"
          value={parsed() ?? props.fallback}
          onInput={(event) => {
            const next = parseHexColor(event.currentTarget.value)
            if (next) {
              setDraft(next)
              props.onChange(next)
            }
          }}
        />
      </label>

      <div class="settings-color-hex-wrap">
        <TextInput
          appearance="small"
          surface="base"
          value={draft()}
          placeholder={props.fallback}
          showClearButton={Boolean(props.value)}
          clearLabel={props.clearLabel}
          onClearClick={() => {
            setDraft("")
            props.onChange(undefined)
          }}
          onInput={(event) => {
            const nextText = event.currentTarget.value
            setDraft(nextText)
            if (!nextText.trim()) {
              props.onChange(undefined)
              return
            }

            const valid = parseHexColor(nextText)
            if (valid) props.onChange(valid)
          }}
          onBlur={() => setDraft(props.value ?? "")}
        />
      </div>
    </div>
  )
}

function readColorValue(theme: CustomThemeSetting, key: ColorFieldKey): string | undefined {
  if (key === "surface") return theme.surface
  if (key === "text") return theme.text
  if (key === "accent") return theme.accent
  if (key === "secondary") return theme.secondary
  return theme.border
}

const SEND_BUTTON_IMAGE_MAX_EDGE = 192
const SEND_BUTTON_GIF_MAX_BYTES = 768 * 1024
const CHAT_BUBBLE_STYLES: readonly ChatBubbleStyle[] = ["default", "bubbles", "cards", "minimal"]

function getLiquidGlassPresetLabelKey(preset: LiquidGlassPreset) {
  if (preset === "frosted") return "settings.appearance.liquidGlass.preset.frosted" as const

  if (preset === "clear") return "settings.appearance.liquidGlass.preset.clear" as const

  if (preset === "crystal") return "settings.appearance.liquidGlass.preset.crystal" as const

  if (preset === "chromatic") return "settings.appearance.liquidGlass.preset.chromatic" as const

  return "settings.appearance.liquidGlass.preset.off" as const
}

function getChatStyleLabelKey(style: ChatBubbleStyle) {
  if (style === "bubbles") return "settings.appearance.chatStyle.style.bubbles" as const

  if (style === "cards") return "settings.appearance.chatStyle.style.cards" as const

  if (style === "minimal") return "settings.appearance.chatStyle.style.minimal" as const

  return "settings.appearance.chatStyle.style.default" as const
}

function readSendButtonFileAsDataUrl(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader()

    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : undefined)
    }

    reader.onerror = () => {
      resolve(undefined)
    }

    reader.readAsDataURL(file)
  })
}

function resizeSendButtonImageFile(file: File): Promise<string | undefined> {
  if (file.size <= 0) return Promise.resolve(undefined)

  if (file.type && !file.type.startsWith("image/")) return Promise.resolve(undefined)

  if (file.type === "image/gif" && file.size <= SEND_BUTTON_GIF_MAX_BYTES) {
    return readSendButtonFileAsDataUrl(file)
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file)
    const image = new Image()

    image.onload = () => {
      URL.revokeObjectURL(objectUrl)

      const width = image.naturalWidth
      const height = image.naturalHeight

      if (!width || !height) {
        resolve(undefined)
        return
      }

      const scale = Math.min(1, SEND_BUTTON_IMAGE_MAX_EDGE / Math.max(width, height))
      const targetWidth = Math.max(1, Math.round(width * scale))
      const targetHeight = Math.max(1, Math.round(height * scale))
      const canvas = document.createElement("canvas")

      canvas.width = targetWidth
      canvas.height = targetHeight

      const ctx = canvas.getContext("2d")

      if (!ctx) {
        resolve(undefined)
        return
      }

      ctx.clearRect(0, 0, targetWidth, targetHeight)
      ctx.drawImage(image, 0, 0, targetWidth, targetHeight)
      resolve(canvas.toDataURL("image/png"))
    }

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(undefined)
    }

    image.src = objectUrl
  })
}

export function CustomAppearanceSection() {
  const language = useLanguage()
  const settings = useSettings()
  const theme = useTheme()
  const platform = usePlatform()

  let fileInputRef: HTMLInputElement | undefined
  let bundleFileInputRef: HTMLInputElement | undefined
  let sendButtonFileInputRef: HTMLInputElement | undefined
  const [previewKind, setPreviewKind] = createSignal<AppearanceBackgroundKind | undefined>(undefined)
  const [importOpen, setImportOpen] = createSignal(false)
  const [importDraft, setImportDraft] = createSignal("")

  const sendButtonImage = createMemo(() => settings.appearance.sendButtonImage())
  const liquidGlass = createMemo(() => settings.appearance.liquidGlass())
  const chatStyle = createMemo(() => settings.appearance.chatStyle())
  const background = createMemo(() => settings.appearance.background())
  const customTheme = createMemo(() => settings.appearance.customTheme())
  const isDark = createMemo(() => {
    const surface = parseHexColor(customTheme().surface)
    if (surface) {
      const r = parseInt(surface.slice(1, 3), 16)
      const g = parseInt(surface.slice(3, 5), 16)
      const b = parseInt(surface.slice(5, 7), 16)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b < 132
    }
    return theme.mode() === "dark"
  })

  const backgroundOptions = createMemo<BackgroundOption[]>(() =>
    BACKGROUND_KINDS.map((kind) => ({
      kind,
      label: language.t(getBackgroundLabelKey(kind)),
    })),
  )

  const autoThemeOptions = createMemo<Array<{ value: AutoThemeMode; label: string }>>(() => [
    { value: "off", label: language.t("settings.appearance.autoTheme.off") },
    { value: "schedule", label: language.t("settings.appearance.autoTheme.schedule") },
  ])

  const displayedKind = createMemo(() => previewKind() ?? background().kind)
  const displayedAsciiPiece = createMemo(() => {
    const kind = displayedKind()
    if (isActiveAsciiBackgroundPieceId(kind)) return kind
    return undefined
  })
  const displayedProcedural = createMemo(() => {
    const kind = displayedKind()
    if (isProceduralBackground(kind)) return kind
    return undefined
  })
  const displayedImageUrl = createMemo(() => {
    if (displayedKind() !== "image") return undefined
    return sanitizeBackgroundImageUrl(background().image)
  })
  const solidHex = createMemo(() => parseHexColor(background().color) ?? DEFAULT_APPEARANCE_BACKGROUND.color)

  const previewShaderVars = createMemo(() => ({
    "--bg-shader-base": solidHex(),
    "--bg-shader-accent": parseHexColor(customTheme().accent) ?? "var(--v2-background-bg-accent)",
    "--bg-shader-secondary": parseHexColor(customTheme().secondary) ?? "var(--v2-text-text-accent)",
  }))

  const hasCustomBackground = createMemo(() => {
    const current = background()
    return (
      current.kind !== "none" ||
      current.dim !== DEFAULT_APPEARANCE_BACKGROUND.dim ||
      current.blur !== DEFAULT_APPEARANCE_BACKGROUND.blur ||
      current.panelOpacity !== DEFAULT_APPEARANCE_BACKGROUND.panelOpacity ||
      current.image.trim().length > 0
    )
  })

  const hasCustomColors = createMemo(() => {
    const current = customTheme()
    return Boolean(
      current.surface ||
        current.text ||
        current.accent ||
        current.secondary ||
        current.border ||
        current.radius !== undefined,
    )
  })

  const colorFields = createMemo<readonly ColorFieldSpec[]>(() => [
    {
      key: "surface",
      action: "settings-custom-surface",
      fallbackDark: "#141417",
      fallbackLight: "#f6f5f1",
      title: language.t("settings.appearance.customTheme.surface.title"),
      description: language.t("settings.appearance.customTheme.surface.description"),
    },
    {
      key: "text",
      action: "settings-custom-text",
      fallbackDark: "#f1ece8",
      fallbackLight: "#18181b",
      title: language.t("settings.appearance.customTheme.text.title"),
      description: language.t("settings.appearance.customTheme.text.description"),
    },
    {
      key: "accent",
      action: "settings-custom-accent",
      fallbackDark: "#38bdf8",
      fallbackLight: "#2563eb",
      title: language.t("settings.appearance.customTheme.accent.title"),
      description: language.t("settings.appearance.customTheme.accent.description"),
    },
    {
      key: "secondary",
      action: "settings-custom-secondary",
      fallbackDark: "#fab283",
      fallbackLight: "#0f766e",
      title: language.t("settings.appearance.customTheme.secondary.title"),
      description: language.t("settings.appearance.customTheme.secondary.description"),
    },
    {
      key: "border",
      action: "settings-custom-border",
      fallbackDark: "#2a2a32",
      fallbackLight: "#d4d4d8",
      title: language.t("settings.appearance.customTheme.border.title"),
      description: language.t("settings.appearance.customTheme.border.description"),
    },
  ])

  const updateColor = (key: ColorFieldKey, value: string | undefined) => {
    if (key === "surface") settings.appearance.setCustomTheme({ surface: value })
    if (key === "text") settings.appearance.setCustomTheme({ text: value })
    if (key === "accent") settings.appearance.setCustomTheme({ accent: value })
    if (key === "secondary") settings.appearance.setCustomTheme({ secondary: value })
    if (key === "border") settings.appearance.setCustomTheme({ border: value })
  }

  const presetMatches = (presetTheme: CustomThemeSetting) => {
    const current = customTheme()
    return (
      current.surface === presetTheme.surface &&
      current.text === presetTheme.text &&
      current.accent === presetTheme.accent &&
      current.secondary === presetTheme.secondary &&
      current.border === presetTheme.border
    )
  }

  const exportBundleJson = () =>
    serializeThemeBundle({
      name: "LarpCode Custom",
      customTheme: customTheme(),
      background: background(),
    })

  const copyThemeBundle = async () => {
    const json = exportBundleJson()
    if (platform.writeClipboardText) {
      await platform.writeClipboardText(json)
      showToast({ variant: "success", title: language.t("settings.appearance.bundle.copied") })
      return
    }

    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(json)
    }
    showToast({ variant: "success", title: language.t("settings.appearance.bundle.copied") })
  }

  const saveThemeBundleFile = async () => {
    const json = exportBundleJson()
    if (platform.saveFile) {
      const saved = await platform.saveFile(
        {
          title: language.t("settings.appearance.bundle.export"),
          defaultPath: "larpcode-theme.json",
        },
        json,
      )
      if (saved) showToast({ variant: "success", title: language.t("settings.appearance.bundle.exported") })
      return
    }
    downloadTextFile("larpcode-theme.json", json)
    showToast({ variant: "success", title: language.t("settings.appearance.bundle.exported") })
  }

  const applyImportedBundle = (raw: string) => {
    const bundle = parseThemeBundle(raw)
    if (!bundle) {
      showToast({ variant: "error", title: language.t("settings.appearance.bundle.invalid") })
      return
    }

    settings.appearance.resetCustomTheme()
    if (bundle.customTheme) settings.appearance.setCustomTheme(bundle.customTheme)
    if (bundle.background) settings.appearance.setBackground(bundle.background)
    setImportOpen(false)
    setImportDraft("")
    showToast({ variant: "success", title: language.t("settings.appearance.bundle.imported") })
  }

  const syncToTui = async () => {
    const currentTheme = theme.themes()[theme.themeId()]
    if (!currentTheme) return

    const themeJson = buildTuiCustomThemeJson({
      darkBase: currentTheme.dark,
      lightBase: currentTheme.light,
      customTheme: customTheme(),
    })

    if (platform.syncTuiAppearance) {
      const result = await platform.syncTuiAppearance({
        themeJson,
        themeMode: isDark() ? "dark" : "light",
        asciiWordmark: settings.appearance.asciiWordmark(),
      })
      showToast({
        variant: "success",
        title: language.t("settings.appearance.tuiSync.done"),
        description: result.path,
      })
      return
    }

    downloadTextFile("larpcode-custom.json", themeJson)
    showToast({ variant: "success", title: language.t("settings.appearance.tuiSync.downloaded") })
  }

  const needsColorBase = () => {
    const k = background().kind
    return k === "solid" || k === "image" || isProceduralBackground(k)
  }

  const uploadCustomImage = async (
    file: File,
    apply: (dataUrl: string) => void,
    readCurrent: () => string | undefined,
    successKey: "settings.appearance.sendButton.updated" | "settings.appearance.chatStyle.avatarUpdated",
  ) => {
    const dataUrl = await resizeSendButtonImageFile(file)

    if (!dataUrl) {
      showToast({ variant: "error", title: language.t("settings.appearance.sendButton.invalid") })
      return
    }

    apply(dataUrl)

    if (!readCurrent()) {
      showToast({ variant: "error", title: language.t("settings.appearance.sendButton.invalid") })
      return
    }

    showToast({ variant: "success", title: language.t(successKey) })
  }

  const handleSendButtonUpload = (file: File) =>
    uploadCustomImage(
      file,
      (next) => settings.appearance.setSendButtonImage(next),
      () => settings.appearance.sendButtonImage(),
      "settings.appearance.sendButton.updated",
    )

  const liquidGlassActive = createMemo(() => isLiquidGlassEnabled(liquidGlass()))

  const hasCustomChatStyle = createMemo(() => {
    const current = chatStyle()

    return Boolean(
      current.bubbleStyle !== "default" ||
        current.userAvatar ||
        current.assistantAvatar ||
        current.userBubbleColor ||
        current.assistantBubbleColor,
    )
  })

  const avatarRows = createMemo(() => [
    {
      target: "settings-chat-user-avatar",
      title: language.t("settings.appearance.chatStyle.userAvatar.title"),
      description: language.t("settings.appearance.chatStyle.userAvatar.description"),
      value: () => chatStyle().userAvatar,
      set: (value: string | undefined) => settings.appearance.setChatStyle({ userAvatar: value }),
    },
    {
      target: "settings-chat-assistant-avatar",
      title: language.t("settings.appearance.chatStyle.assistantAvatar.title"),
      description: language.t("settings.appearance.chatStyle.assistantAvatar.description"),
      value: () => chatStyle().assistantAvatar,
      set: (value: string | undefined) => settings.appearance.setChatStyle({ assistantAvatar: value }),
    },
  ])

  return (
    <>
      <div class="settings-section settings-appearance-extra-section">
        <h3 class="settings-section-title">{language.t("settings.appearance.sendButton.section")}</h3>
        <SettingsList>
          <SettingsRow
            title={language.t("settings.appearance.sendButton.title")}
            description={language.t("settings.appearance.sendButton.description")}
          >
            <div class="settings-send-button-control" data-action="settings-send-button">
              <button
                type="button"
                class="settings-send-button-preview"
                classList={{ "is-custom": Boolean(sendButtonImage()) }}
                title={language.t("settings.appearance.sendButton.previewLabel")}
                aria-label={language.t("settings.appearance.sendButton.previewLabel")}
                onClick={() => sendButtonFileInputRef?.click()}
              >
                <Show
                  when={sendButtonImage()}
                  fallback={
                    <svg
                      viewBox="0 0 20 20"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.6"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      class="size-4"
                      aria-hidden="true"
                    >
                      <path d="M10 15V5" />
                      <path d="M5.5 9.5L10 5L14.5 9.5" />
                    </svg>
                  }
                >
                  {(imageUrl) => <img class="settings-send-button-preview-img" src={imageUrl()} alt="" draggable={false} />}
                </Show>
              </button>

              <input
                ref={sendButtonFileInputRef}
                type="file"
                accept="image/*"
                class="hidden"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0]
                  event.currentTarget.value = ""

                  if (!file) return

                  void handleSendButtonUpload(file)
                }}
              />

              <Button size="small" variant="neutral" onClick={() => sendButtonFileInputRef?.click()}>
                {sendButtonImage()
                  ? language.t("settings.appearance.sendButton.replace")
                  : language.t("settings.appearance.sendButton.upload")}
              </Button>

              <Show when={Boolean(sendButtonImage())}>
                <Button
                  size="small"
                  variant="ghost-muted"
                  onClick={() => {
                    settings.appearance.resetSendButtonImage()
                    showToast({ variant: "info", title: language.t("settings.appearance.sendButton.cleared") })
                  }}
                >
                  {language.t("settings.appearance.sendButton.reset")}
                </Button>
              </Show>
            </div>
          </SettingsRow>
        </SettingsList>
      </div>

      <div class="settings-section settings-appearance-extra-section">
        <h3 class="settings-section-title">{language.t("settings.appearance.background.section")}</h3>
        <SettingsList>
          <SettingsRow
            title={language.t("settings.appearance.background.label")}
            description={language.t("settings.appearance.background.description")}
          >
            <Select
              data-action="settings-background-kind"
              options={backgroundOptions()}
              current={backgroundOptions().find((option) => option.kind === background().kind)}
              placement="bottom-end"
              gutter={6}
              value={(option) => option.kind}
              label={(option) => option.label}
              onHighlight={(option) => {
                setPreviewKind(option?.kind)
                return () => setPreviewKind(undefined)
              }}
              onSelect={(option) => {
                setPreviewKind(undefined)
                if (option) settings.appearance.setBackground({ kind: option.kind })
              }}
            />
          </SettingsRow>

          <div class="settings-bg-preview-row">
            <div class="settings-bg-preview-card">
              <div
                class="settings-bg-preview-stage"
                style={{
                  filter: background().blur > 0 ? `blur(${Math.min(8, background().blur * 0.6)}px)` : undefined,
                  transform: background().blur > 0 ? `scale(${1 + background().blur * 0.008})` : undefined,
                }}
              >
                <Show when={displayedAsciiPiece()}>
                  {(piece) => <AsciiBackground piece={piece()} class="settings-bg-preview-canvas" />}
                </Show>
                <Show when={displayedProcedural()}>
                  {(shader) => (
                    <div
                      class="settings-bg-preview-solid app-background-shader"
                      data-shader={shader()}
                      style={previewShaderVars()}
                    />
                  )}
                </Show>
                <Show when={displayedKind() === "solid"}>
                  <div class="settings-bg-preview-solid" style={{ background: solidHex() }} />
                </Show>
                <Show when={displayedImageUrl()}>
                  {(url) => (
                    <div
                      class="settings-bg-preview-solid settings-bg-preview-img"
                      style={{
                        "background-image": formatCssUrl(url()),
                        "background-color": solidHex(),
                      }}
                    />
                  )}
                </Show>
                <Show when={displayedKind() === "none"}>
                  <div class="settings-bg-preview-empty" />
                </Show>
              </div>
              <Show when={displayedKind() !== "none"}>
                <div class="settings-bg-preview-scrim" style={{ opacity: String(background().dim) }} />
              </Show>
              <div class="settings-bg-preview-chrome">
                <div class="settings-bg-preview-sidebar" />
                <div class="settings-bg-preview-pane">
                  <div class="settings-bg-preview-line settings-bg-preview-line-title" />
                  <div class="settings-bg-preview-line settings-bg-preview-line-body" />
                  <div class="settings-bg-preview-badge">LarpCode</div>
                </div>
              </div>
            </div>
          </div>

          <Show when={needsColorBase()}>
            <SettingsRow
              title={language.t("settings.appearance.background.color.title")}
              description={language.t("settings.appearance.background.color.description")}
            >
              <ColorControl
                action="settings-background-color"
                value={background().color}
                fallback={DEFAULT_APPEARANCE_BACKGROUND.color}
                clearLabel={language.t("settings.appearance.customTheme.clear")}
                onChange={(next) =>
                  settings.appearance.setBackground({ color: next ?? DEFAULT_APPEARANCE_BACKGROUND.color })
                }
              />
            </SettingsRow>
          </Show>

          <Show when={background().kind === "image"}>
            <SettingsRow
              title={language.t("settings.appearance.background.image.title")}
              description={language.t("settings.appearance.background.image.description")}
            >
              <div class="settings-bg-image-control" data-action="settings-background-image">
                <div class="settings-bg-image-input">
                  <TextInput
                    appearance="small"
                    surface="base"
                    value={background().image.startsWith("data:") ? "" : background().image}
                    placeholder={language.t("settings.appearance.background.image.placeholder")}
                    showClearButton={background().image.length > 0}
                    clearLabel={language.t("settings.appearance.customTheme.clear")}
                    onClearClick={() => settings.appearance.setBackground({ image: "" })}
                    onInput={(event) => settings.appearance.setBackground({ image: event.currentTarget.value })}
                  />
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  class="hidden"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ""
                    if (!file) return
                    void resizeBackgroundImageFile(file).then((dataUrl) => {
                      if (dataUrl) settings.appearance.setBackground({ kind: "image", image: dataUrl })
                    })
                  }}
                />
                <Button size="small" variant="neutral" onClick={() => fileInputRef?.click()}>
                  {language.t("settings.appearance.background.image.upload")}
                </Button>
              </div>
            </SettingsRow>
          </Show>

          <Show when={background().kind !== "none"}>
            <SettingsRow
              title={language.t("settings.appearance.background.panelOpacity.title")}
              description={language.t("settings.appearance.background.panelOpacity.description")}
            >
              <div class="settings-slider-control" data-action="settings-background-panel-opacity">
                <input
                  type="range"
                  class="settings-range-input"
                  min="0.25"
                  max="1"
                  step="0.02"
                  value={background().panelOpacity}
                  onInput={(event) =>
                    settings.appearance.setBackground({ panelOpacity: Number(event.currentTarget.value) })
                  }
                />
                <span class="settings-slider-value">{Math.round(background().panelOpacity * 100)}%</span>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.background.dim.title")}
              description={language.t("settings.appearance.background.dim.description")}
            >
              <div class="settings-slider-control" data-action="settings-background-dim">
                <input
                  type="range"
                  class="settings-range-input"
                  min="0"
                  max="0.9"
                  step="0.02"
                  value={background().dim}
                  onInput={(event) => settings.appearance.setBackground({ dim: Number(event.currentTarget.value) })}
                />
                <span class="settings-slider-value">{Math.round(background().dim * 100)}%</span>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.background.blur.title")}
              description={language.t("settings.appearance.background.blur.description")}
            >
              <div class="settings-slider-control" data-action="settings-background-blur">
                <input
                  type="range"
                  class="settings-range-input"
                  min="0"
                  max="20"
                  step="1"
                  value={background().blur}
                  onInput={(event) => settings.appearance.setBackground({ blur: Number(event.currentTarget.value) })}
                />
                <span class="settings-slider-value">{Math.round(background().blur)}px</span>
              </div>
            </SettingsRow>
          </Show>

          <Show when={hasCustomBackground()}>
            <SettingsRow
              title={language.t("settings.appearance.background.reset.title")}
              description={language.t("settings.appearance.background.reset.description")}
            >
              <Button size="small" variant="neutral" onClick={() => settings.appearance.resetBackground()}>
                {language.t("settings.appearance.background.reset.action")}
              </Button>
            </SettingsRow>
          </Show>
        </SettingsList>
      </div>

      <div class="settings-section settings-appearance-extra-section">
        <h3 class="settings-section-title">{language.t("settings.appearance.liquidGlass.section")}</h3>
        <SettingsList>
          <SettingsRow
            title={language.t("settings.appearance.liquidGlass.preset.title")}
            description={language.t("settings.appearance.liquidGlass.preset.description")}
            align="start"
          >
            <div class="settings-preset-grid" data-action="settings-liquid-glass">
              <For each={LIQUID_GLASS_PRESETS}>
                {(preset) => (
                  <button
                    type="button"
                    class="settings-preset-chip"
                    data-active={liquidGlass().preset === preset.id ? "" : undefined}
                    onClick={() => settings.appearance.setLiquidGlass(getLiquidGlassPresetValues(preset.id))}
                  >
                    <span>{language.t(getLiquidGlassPresetLabelKey(preset.id))}</span>
                  </button>
                )}
              </For>
            </div>
          </SettingsRow>

          <Show when={liquidGlassActive()}>
            <SettingsRow
              title={language.t("settings.appearance.liquidGlass.blur.title")}
              description={language.t("settings.appearance.liquidGlass.blur.description")}
            >
              <div class="settings-slider-control" data-action="settings-liquid-glass-blur">
                <input
                  type="range"
                  class="settings-range-input"
                  min="0"
                  max="48"
                  step="1"
                  value={liquidGlass().blur}
                  onInput={(event) => settings.appearance.setLiquidGlass({ blur: Number(event.currentTarget.value) })}
                />
                <span class="settings-slider-value">{Math.round(liquidGlass().blur)}px</span>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.liquidGlass.vibrancy.title")}
              description={language.t("settings.appearance.liquidGlass.vibrancy.description")}
            >
              <div class="settings-slider-control" data-action="settings-liquid-glass-vibrancy">
                <input
                  type="range"
                  class="settings-range-input"
                  min="1"
                  max="2.4"
                  step="0.05"
                  value={liquidGlass().vibrancy}
                  onInput={(event) => settings.appearance.setLiquidGlass({ vibrancy: Number(event.currentTarget.value) })}
                />
                <span class="settings-slider-value">{Math.round(liquidGlass().vibrancy * 100)}%</span>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.liquidGlass.highlight.title")}
              description={language.t("settings.appearance.liquidGlass.highlight.description")}
            >
              <div class="settings-slider-control" data-action="settings-liquid-glass-highlight">
                <input
                  type="range"
                  class="settings-range-input"
                  min="0"
                  max="1"
                  step="0.02"
                  value={liquidGlass().highlight}
                  onInput={(event) =>
                    settings.appearance.setLiquidGlass({ highlight: Number(event.currentTarget.value) })
                  }
                />
                <span class="settings-slider-value">{Math.round(liquidGlass().highlight * 100)}%</span>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.liquidGlass.dispersion.title")}
              description={language.t("settings.appearance.liquidGlass.dispersion.description")}
            >
              <div class="settings-slider-control" data-action="settings-liquid-glass-dispersion">
                <input
                  type="range"
                  class="settings-range-input"
                  min="0"
                  max="1"
                  step="0.02"
                  value={liquidGlass().dispersion}
                  onInput={(event) =>
                    settings.appearance.setLiquidGlass({ dispersion: Number(event.currentTarget.value) })
                  }
                />
                <span class="settings-slider-value">{Math.round(liquidGlass().dispersion * 100)}%</span>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.liquidGlass.tintOpacity.title")}
              description={language.t("settings.appearance.liquidGlass.tintOpacity.description")}
            >
              <div class="settings-slider-control" data-action="settings-liquid-glass-opacity">
                <input
                  type="range"
                  class="settings-range-input"
                  min="0.12"
                  max="0.92"
                  step="0.02"
                  value={liquidGlass().tintOpacity}
                  onInput={(event) =>
                    settings.appearance.setLiquidGlass({ tintOpacity: Number(event.currentTarget.value) })
                  }
                />
                <span class="settings-slider-value">{Math.round(liquidGlass().tintOpacity * 100)}%</span>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.liquidGlass.reset.title")}
              description={language.t("settings.appearance.liquidGlass.reset.description")}
            >
              <Button size="small" variant="neutral" onClick={() => settings.appearance.resetLiquidGlass()}>
                {language.t("settings.appearance.liquidGlass.reset.action")}
              </Button>
            </SettingsRow>
          </Show>
        </SettingsList>
      </div>

      <div class="settings-section settings-appearance-extra-section">
        <h3 class="settings-section-title">{language.t("settings.appearance.chatStyle.section")}</h3>
        <SettingsList>
          <SettingsRow
            title={language.t("settings.appearance.chatStyle.style.title")}
            description={language.t("settings.appearance.chatStyle.style.description")}
            align="start"
          >
            <div class="settings-preset-grid" data-action="settings-chat-style">
              <For each={CHAT_BUBBLE_STYLES}>
                {(style) => (
                  <button
                    type="button"
                    class="settings-preset-chip"
                    data-active={chatStyle().bubbleStyle === style ? "" : undefined}
                    onClick={() => settings.appearance.setChatStyle({ bubbleStyle: style })}
                  >
                    <span>{language.t(getChatStyleLabelKey(style))}</span>
                  </button>
                )}
              </For>
            </div>
          </SettingsRow>

          <For each={avatarRows()}>
            {(row) => {
              let avatarInputRef: HTMLInputElement | undefined

              return (
                <SettingsRow title={row.title} description={row.description}>
                  <div class="settings-send-button-control" data-action={row.target}>
                    <button
                      type="button"
                      class="settings-avatar-preview"
                      aria-label={row.title}
                      onClick={() => avatarInputRef?.click()}
                    >
                      <Show
                        when={row.value()}
                        fallback={<span class="settings-avatar-fallback">+</span>}
                      >
                        {(avatarUrl) => (
                          <img class="settings-send-button-preview-img" src={avatarUrl()} alt="" draggable={false} />
                        )}
                      </Show>
                    </button>

                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/*"
                      class="hidden"
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0]
                        event.currentTarget.value = ""

                        if (!file) return

                        void uploadCustomImage(file, row.set, row.value, "settings.appearance.chatStyle.avatarUpdated")
                      }}
                    />

                    <Button size="small" variant="neutral" onClick={() => avatarInputRef?.click()}>
                      {row.value()
                        ? language.t("settings.appearance.sendButton.replace")
                        : language.t("settings.appearance.sendButton.upload")}
                    </Button>

                    <Show when={Boolean(row.value())}>
                      <Button
                        size="small"
                        variant="ghost-muted"
                        onClick={() => {
                          row.set(undefined)
                          showToast({ variant: "info", title: language.t("settings.appearance.chatStyle.avatarCleared") })
                        }}
                      >
                        {language.t("settings.appearance.sendButton.reset")}
                      </Button>
                    </Show>
                  </div>
                </SettingsRow>
              )
            }}
          </For>

          <SettingsRow
            title={language.t("settings.appearance.chatStyle.userColor.title")}
            description={language.t("settings.appearance.chatStyle.userColor.description")}
          >
            <ColorControl
              action="settings-chat-user-color"
              value={chatStyle().userBubbleColor}
              fallback={isDark() ? "#1b2434" : "#e8f0fe"}
              clearLabel={language.t("settings.appearance.customTheme.clear")}
              onChange={(value) => settings.appearance.setChatStyle({ userBubbleColor: value })}
            />
          </SettingsRow>

          <SettingsRow
            title={language.t("settings.appearance.chatStyle.assistantColor.title")}
            description={language.t("settings.appearance.chatStyle.assistantColor.description")}
          >
            <ColorControl
              action="settings-chat-assistant-color"
              value={chatStyle().assistantBubbleColor}
              fallback={isDark() ? "#141821" : "#f4f5f7"}
              clearLabel={language.t("settings.appearance.customTheme.clear")}
              onChange={(value) => settings.appearance.setChatStyle({ assistantBubbleColor: value })}
            />
          </SettingsRow>

          <Show when={hasCustomChatStyle()}>
            <SettingsRow
              title={language.t("settings.appearance.chatStyle.reset.title")}
              description={language.t("settings.appearance.chatStyle.reset.description")}
            >
              <Button size="small" variant="neutral" onClick={() => settings.appearance.resetChatStyle()}>
                {language.t("settings.appearance.chatStyle.reset.action")}
              </Button>
            </SettingsRow>
          </Show>
        </SettingsList>
      </div>

      <div class="settings-section settings-appearance-extra-section">
        <h3 class="settings-section-title">{language.t("settings.appearance.customTheme.section")}</h3>
        <SettingsList>
          <SettingsRow
            title={language.t("settings.appearance.customTheme.presets.title")}
            description={language.t("settings.appearance.customTheme.presets.description")}
            align="start"
          >
            <div class="settings-preset-grid" data-action="settings-custom-presets">
              <For each={CUSTOM_THEME_PRESETS}>
                {(preset) => (
                  <button
                    type="button"
                    class="settings-preset-chip"
                    data-active={presetMatches(preset.theme) ? "" : undefined}
                    onClick={() => {
                      settings.appearance.resetCustomTheme()
                      settings.appearance.setCustomTheme(preset.theme)
                    }}
                  >
                    <span class="settings-preset-swatches" aria-hidden="true">
                      <span class="settings-preset-dot" style={{ background: preset.theme.surface }} />
                      <span class="settings-preset-dot" style={{ background: preset.theme.accent }} />
                      <span class="settings-preset-dot" style={{ background: preset.theme.text }} />
                    </span>
                    <span class="settings-preset-name">{language.t(getPresetLabelKey(preset.id))}</span>
                  </button>
                )}
              </For>
            </div>
          </SettingsRow>

          <For each={colorFields()}>
            {(field) => (
              <SettingsRow title={field.title} description={field.description}>
                <ColorControl
                  action={field.action}
                  value={readColorValue(customTheme(), field.key)}
                  fallback={isDark() ? field.fallbackDark : field.fallbackLight}
                  clearLabel={language.t("settings.appearance.customTheme.clear")}
                  onChange={(value) => updateColor(field.key, value)}
                />
              </SettingsRow>
            )}
          </For>

          <SettingsRow
            title={language.t("settings.appearance.customTheme.radius.title")}
            description={language.t("settings.appearance.customTheme.radius.description")}
          >
            <div class="settings-slider-control" data-action="settings-custom-radius">
              <input
                type="range"
                class="settings-range-input"
                min="0"
                max="16"
                step="1"
                value={customTheme().radius ?? 6}
                onInput={(event) =>
                  settings.appearance.setCustomTheme({ radius: Number(event.currentTarget.value) })
                }
              />
              <span class="settings-slider-value">
                {customTheme().radius === undefined
                  ? language.t("settings.appearance.customTheme.radius.default")
                  : `${customTheme().radius}px`}
              </span>
              <Show when={customTheme().radius !== undefined}>
                <Button
                  size="small"
                  variant="ghost-muted"
                  onClick={() => settings.appearance.setCustomTheme({ radius: undefined })}
                >
                  {language.t("settings.appearance.customTheme.clear")}
                </Button>
              </Show>
            </div>
          </SettingsRow>

          <SettingsRow
            title={language.t("settings.appearance.autoTheme.title")}
            description={language.t("settings.appearance.autoTheme.description")}
          >
            <div class="settings-inline-controls" data-action="settings-auto-theme">
              <Select
                options={autoThemeOptions()}
                current={autoThemeOptions().find((option) => option.value === settings.appearance.autoTheme())}
                placement="bottom-end"
                gutter={6}
                value={(option) => option.value}
                label={(option) => option.label}
                onSelect={(option) => {
                  if (option) settings.appearance.setAutoTheme(option.value)
                }}
              />
            </div>
          </SettingsRow>

          <Show when={settings.appearance.autoTheme() === "schedule"}>
            <SettingsRow
              title={language.t("settings.appearance.autoTheme.hours.title")}
              description={language.t("settings.appearance.autoTheme.hours.description")}
            >
              <div class="settings-hours-control">
                <label class="settings-hour-field">
                  <span>{language.t("settings.appearance.autoTheme.hours.light")}</span>
                  <input
                    type="number"
                    min="0"
                    max="23"
                    class="settings-hour-input"
                    value={settings.appearance.autoThemeLightHour()}
                    onInput={(event) =>
                      settings.appearance.setAutoThemeLightHour(Number(event.currentTarget.value))
                    }
                  />
                </label>
                <label class="settings-hour-field">
                  <span>{language.t("settings.appearance.autoTheme.hours.dark")}</span>
                  <input
                    type="number"
                    min="0"
                    max="23"
                    class="settings-hour-input"
                    value={settings.appearance.autoThemeDarkHour()}
                    onInput={(event) =>
                      settings.appearance.setAutoThemeDarkHour(Number(event.currentTarget.value))
                    }
                  />
                </label>
              </div>
            </SettingsRow>
          </Show>

          <SettingsRow
            title={language.t("settings.appearance.statusAccent.title")}
            description={language.t("settings.appearance.statusAccent.description")}
          >
            <div data-action="settings-status-accent">
              <Switch
                checked={settings.appearance.statusAccent()}
                onChange={(checked) => settings.appearance.setStatusAccent(checked)}
              />
            </div>
          </SettingsRow>

          <SettingsRow
            title={language.t("settings.appearance.sessionHud.title")}
            description={language.t("settings.appearance.sessionHud.description")}
          >
            <div data-action="settings-session-hud">
              <Switch
                checked={settings.appearance.sessionHud()}
                onChange={(checked) => settings.appearance.setSessionHud(checked)}
              />
            </div>
          </SettingsRow>

          <SettingsRow
            title={language.t("settings.appearance.zenMode.title")}
            description={language.t("settings.appearance.zenMode.description")}
          >
            <div data-action="settings-zen-mode">
              <Switch
                checked={settings.appearance.zenMode()}
                onChange={(checked) => settings.appearance.setZenMode(checked)}
              />
            </div>
          </SettingsRow>

          <SettingsRow
            title={language.t("settings.appearance.bundle.title")}
            description={language.t("settings.appearance.bundle.description")}
          >
            <div class="settings-inline-controls" data-action="settings-theme-bundle">
              <Button size="small" variant="ghost" onClick={() => void copyThemeBundle()}>
                {language.t("settings.appearance.bundle.copy")}
              </Button>
              <Button size="small" variant="ghost" onClick={() => void saveThemeBundleFile()}>
                {language.t("settings.appearance.bundle.export")}
              </Button>
              <Button size="small" variant="neutral" onClick={() => setImportOpen((value) => !value)}>
                {language.t("settings.appearance.bundle.import")}
              </Button>
            </div>
          </SettingsRow>

          <Show when={importOpen()}>
            <div class="settings-bundle-import-box">
              <Textarea
                rows={4}
                value={importDraft()}
                onChange={(value) => setImportDraft(value)}
                onInput={(event) => setImportDraft(event.currentTarget.value)}
                placeholder={language.t("settings.appearance.bundle.importPlaceholder")}
              />
              <div class="settings-bundle-import-actions">
                <input
                  ref={bundleFileInputRef}
                  type="file"
                  accept="application/json,.json"
                  class="hidden"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ""
                    if (!file) return
                    void file.text().then((raw) => applyImportedBundle(raw))
                  }}
                />
                <Button size="small" variant="ghost" onClick={() => bundleFileInputRef?.click()}>
                  {language.t("settings.appearance.bundle.pickFile")}
                </Button>
                <Button
                  size="small"
                  variant="contrast"
                  disabled={!importDraft().trim()}
                  onClick={() => applyImportedBundle(importDraft())}
                >
                  {language.t("settings.appearance.bundle.apply")}
                </Button>
              </div>
            </div>
          </Show>

          <SettingsRow
            title={language.t("settings.appearance.tuiSync.title")}
            description={language.t("settings.appearance.tuiSync.description")}
          >
            <div data-action="settings-tui-sync">
              <Button size="small" variant="neutral" onClick={() => void syncToTui()}>
                {language.t("settings.appearance.tuiSync.action")}
              </Button>
            </div>
          </SettingsRow>

          <Show when={hasCustomColors()}>
            <SettingsRow
              title={language.t("settings.appearance.customTheme.reset.title")}
              description={language.t("settings.appearance.customTheme.reset.description")}
            >
              <Button size="small" variant="neutral" onClick={() => settings.appearance.resetCustomTheme()}>
                {language.t("settings.appearance.customTheme.reset.action")}
              </Button>
            </SettingsRow>
          </Show>
        </SettingsList>
      </div>
    </>
  )
}
