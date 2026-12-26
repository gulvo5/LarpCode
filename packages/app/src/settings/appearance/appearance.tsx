import { Component, For, Show, createMemo, createSignal, onMount, useContext } from "solid-js"
import { AsciiWordmark, type AsciiWordmarkPieceId } from "@opencode/ui/ascii-wordmark"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import { showToast } from "@/shell/notifications/toast"
import {
  CustomFontUploadError,
  ensureCustomFontsLoaded,
  formatFontSizeLabel,
  removeCustomFont,
  uploadCustomFontFile,
  uploadedFonts,
} from "@/settings/custom-fonts"
import { useSettings } from "@/settings/model"
import { SettingsSurfaceContext } from "@/settings/surface"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { createAppearanceSettingsController, type AppearanceSettingsController } from "@/settings/general/controllers"
import { CustomAppearanceSection } from "@/settings/appearance/custom-section"
import { SettingsAppearanceDrawer } from "@/settings/appearance/drawer"
import { DialogAsciiEditor } from "@/settings/appearance/ascii-editor-dialog"
import { startAsciiScreenPlacement } from "@/settings/appearance/global-ascii"
import { layoutEditMode, setLayoutEditMode } from "@/shell/panel-layout-editor"
import "@/settings/settings.css"

const schemeOptions: ("system" | "light" | "dark")[] = ["system", "light", "dark"]

const reduceMotionOptions = [
  { value: "system" as const, label: "settings.appearance.row.reduceMotion.system" as const },
  { value: "on" as const, label: "settings.appearance.row.reduceMotion.on" as const },
  { value: "off" as const, label: "settings.appearance.row.reduceMotion.off" as const },
]

const uiScaleOptions = [
  { value: "compact" as const, label: "settings.appearance.row.uiScale.compact" as const },
  { value: "default" as const, label: "settings.appearance.row.uiScale.default" as const },
  { value: "comfortable" as const, label: "settings.appearance.row.uiScale.comfortable" as const },
  { value: "large" as const, label: "settings.appearance.row.uiScale.large" as const },
]

function asciiWordmarkLabel(id: AsciiWordmarkPieceId) {
  switch (id) {
    case "black-hole":
      return "settings.appearance.asciiWordmark.blackHole"
    case "earth":
      return "settings.appearance.asciiWordmark.earth"
    case "galaxy":
      return "settings.appearance.asciiWordmark.galaxy"
    case "rocket":
      return "settings.appearance.asciiWordmark.rocket"
    case "lightning":
      return "settings.appearance.asciiWordmark.lightning"
    case "rain":
      return "settings.appearance.asciiWordmark.rain"
    case "wordmark":
      return "settings.appearance.asciiWordmark.wordmark"
  }
}

const fontSettings = {
  ui: {
    action: "settings-ui-font",
    title: "settings.general.row.uiFont.title",
    description: "settings.general.row.uiFont.description",
    font: "ui",
    input: "setUI",
  },
  code: {
    action: "settings-code-font",
    title: "settings.general.row.font.title",
    description: "settings.general.row.font.description",
    font: "code",
    input: "setCode",
  },
  terminal: {
    action: "settings-terminal-font",
    title: "settings.general.row.terminalFont.title",
    description: "settings.general.row.terminalFont.description",
    font: "terminal",
    input: "setTerminal",
  },
} as const

function fontErrorKey(error: unknown) {
  if (error instanceof CustomFontUploadError) {
    if (error.code === "unsupported_format") return "settings.appearance.fonts.errorUnsupported" as const

    if (error.code === "file_too_large") return "settings.appearance.fonts.errorTooLarge" as const
  }

  return "settings.appearance.fonts.errorInvalid" as const
}

const FontSetting: Component<{
  kind: "ui" | "code" | "terminal"
  fonts: AppearanceSettingsController["fonts"]
}> = (props) => {
  const language = useLanguage()
  const config = () => fontSettings[props.kind]
  const [uploading, setUploading] = createSignal(false)
  let fileInputRef: HTMLInputElement | undefined

  const uploadFile = (file: File) => {
    setUploading(true)
    void uploadCustomFontFile(file)
      .then((record) => {
        props.fonts[config().input](record.family)
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("settings.appearance.fonts.appliedToast", { family: record.family }),
        })
      })
      .catch((error) => {
        showToast({ variant: "error", title: language.t(fontErrorKey(error)) })
      })
      .finally(() => {
        setUploading(false)
      })
  }

  return (
    <SettingsRow title={language.t(config().title)} description={language.t(config().description)}>
      <div class="settings-font-control">
        <div class="w-full sm:w-[196px]">
          <TextInput
            data-action={config().action}
            type="text"
            appearance="base"
            value={props.fonts[config().font]().value}
            onInput={(event) => props.fonts[config().input](event.currentTarget.value)}
            placeholder={props.fonts[config().font]().placeholder}
            spellcheck={false}
            autocorrect="off"
            autocomplete="off"
            autocapitalize="off"
            aria-label={language.t(config().title)}
            style={{ "font-family": props.fonts[config().font]().family }}
          />
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
          class="hidden"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ""

            if (!file) return

            uploadFile(file)
          }}
        />

        <Button
          size="small"
          variant="neutral"
          icon="cloud-upload"
          data-action={`${config().action}-upload`}
          disabled={uploading()}
          onClick={() => fileInputRef?.click()}
        >
          {language.t("settings.appearance.fonts.upload")}
        </Button>

        <Show when={props.fonts[config().font]().value.trim().length > 0}>
          <IconButton
            icon={<Icon name="close" size="small" />}
            size="small"
            variant="ghost-muted"
            aria-label={language.t("settings.appearance.fonts.reset")}
            onClick={() => props.fonts[config().input]("")}
          />
        </Show>
      </div>
    </SettingsRow>
  )
}

const UploadedFontsRow: Component<{
  fonts: AppearanceSettingsController["fonts"]
}> = (props) => {
  const language = useLanguage()

  return (
    <Show when={uploadedFonts().length > 0}>
      <div class="settings-uploaded-fonts-row" data-settings-target="settings-uploaded-fonts">
        <div class="settings-uploaded-fonts-head">
          <div data-slot="settings-row-copy">
            <div data-slot="settings-row-title">{language.t("settings.appearance.fonts.uploadedTitle")}</div>
            <div data-slot="settings-row-description">{language.t("settings.appearance.fonts.uploadedDescription")}</div>
          </div>
        </div>

        <div class="settings-uploaded-fonts-list">
          <For each={uploadedFonts()}>
            {(font) => {
              const activeUi = () => props.fonts.ui().value === font.family
              const activeCode = () => props.fonts.code().value === font.family
              const activeTerminal = () => props.fonts.terminal().value === font.family

              return (
                <div class="settings-uploaded-font-card">
                  <div class="settings-uploaded-font-meta">
                    <span
                      class="settings-uploaded-font-preview"
                      style={{ "font-family": `"${font.family}", sans-serif` }}
                    >
                      {font.family}
                    </span>
                    <span class="settings-uploaded-font-sub">
                      {`${font.fileName} · ${formatFontSizeLabel(font.sizeBytes)}`}
                    </span>
                  </div>

                  <div class="settings-uploaded-font-actions">
                    <Button
                      size="small"
                      variant={activeUi() ? "contrast" : "outline"}
                      onClick={() => props.fonts.setUI(font.family)}
                    >
                      {language.t("settings.appearance.fonts.applyUi")}
                    </Button>
                    <Button
                      size="small"
                      variant={activeCode() ? "contrast" : "outline"}
                      onClick={() => props.fonts.setCode(font.family)}
                    >
                      {language.t("settings.appearance.fonts.applyCode")}
                    </Button>
                    <Button
                      size="small"
                      variant={activeTerminal() ? "contrast" : "outline"}
                      onClick={() => props.fonts.setTerminal(font.family)}
                    >
                      {language.t("settings.appearance.fonts.applyTerminal")}
                    </Button>
                    <IconButton
                      icon={<Icon name="trash" size="small" />}
                      size="small"
                      variant="ghost-muted"
                      aria-label={language.t("settings.appearance.fonts.remove")}
                      onClick={() => {
                        if (activeUi()) props.fonts.setUI("")

                        if (activeCode()) props.fonts.setCode("")

                        if (activeTerminal()) props.fonts.setTerminal("")

                        void removeCustomFont(font.id).then(() => {
                          showToast({
                            variant: "info",
                            title: language.t("settings.appearance.fonts.removedToast", { family: font.family }),
                          })
                        })
                      }}
                    />
                  </div>
                </div>
              )
            }}
          </For>
        </div>
      </div>
    </Show>
  )
}

export const SettingsAppearance: Component = () => {
  const language = useLanguage()
  const dialog = useDialog()
  const settings = useSettings()
  const settingsSurface = useContext(SettingsSurfaceContext)
  const appearance = createAppearanceSettingsController()
  const [preview, setPreview] = createSignal<AsciiWordmarkPieceId>()
  const activeCustom = () => settings.appearance.activeCustomAscii()
  const asciiLayout = () => settings.appearance.asciiLayout()

  onMount(() => {
    void ensureCustomFontsLoaded()
  })

  const asciiWordmarkOptions = createMemo(() =>
    appearance.asciiWordmark.options.map((id) => ({
      id,
      label: language.t(asciiWordmarkLabel(id)),
    })),
  )

  const fontsDrawerSummary = createMemo(() => {
    const count = uploadedFonts().length
    const active = [appearance.fonts.ui().value.trim(), appearance.fonts.code().value.trim()].filter(Boolean)
    const label = active.join(" · ")
    if (count > 0 && label) return `${label} (+${count})`
    if (count > 0) return language.t("settings.appearance.fonts.drawerUploadedCount", { count })
    if (label) return label
    return language.t("settings.appearance.fonts.drawerSummaryDefault")
  })

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.general.section.appearance")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.appearance.description")}</span>
          </div>
        </div>
      </div>

      <div class="settings-tab-body">
        <div class="settings-section">
          <SettingsList>
            <SettingsRow
              title={language.t("settings.general.row.colorScheme.title")}
              description={language.t("settings.general.row.colorScheme.description")}
            >
              <Select
                data-action="settings-color-scheme"
                options={schemeOptions}
                current={schemeOptions.find((option) => option === appearance.scheme.current())}
                placement="bottom-end"
                gutter={6}
                label={(option) => {
                  if (option === "system") return language.t("theme.scheme.system")

                  if (option === "light") return language.t("theme.scheme.light")

                  return language.t("theme.scheme.dark")
                }}
                onSelect={(option) => option && appearance.scheme.select(option)}
              />
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.general.row.theme.title")}
              description={
                <>
                  {language.t("settings.general.row.theme.description")}{" "}
                  <ExternalLink class="settings-link" href="https://opencode.ai/docs/themes">
                    {language.t("common.learnMore")}
                  </ExternalLink>
                </>
              }
            >
              <Select
                data-action="settings-theme"
                options={appearance.theme.options()}
                current={appearance.theme.current()}
                placement="bottom-end"
                gutter={6}
                value={(option) => option.id}
                label={(option) => option.name}
                onSelect={appearance.theme.select}
              />
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.row.eyeComfort.title")}
              description={language.t("settings.appearance.row.eyeComfort.description")}
            >
              <div data-action="settings-eye-comfort">
                <Switch
                  checked={settings.appearance.eyeComfort()}
                  onChange={(checked) => settings.appearance.setEyeComfort(checked)}
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.row.uiScale.title")}
              description={language.t("settings.appearance.row.uiScale.description")}
            >
              <Select
                data-action="settings-ui-scale"
                options={uiScaleOptions}
                current={uiScaleOptions.find((option) => option.value === appearance.uiScale.current())}
                placement="bottom-end"
                gutter={6}
                value={(option) => option.value}
                label={(option) => language.t(option.label)}
                onSelect={(option) => option && appearance.uiScale.select(option.value)}
              />
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.row.compactComposer.title")}
              description={language.t("settings.appearance.row.compactComposer.description")}
            >
              <div data-action="settings-compact-composer">
                <Switch
                  checked={settings.appearance.compactComposer()}
                  onChange={(checked) => settings.appearance.setCompactComposer(checked)}
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("layout.editor.title")}
              description={language.t("command.layoutEditor")}
            >
              <Button
                size="small"
                variant={layoutEditMode() ? "contrast" : "outline"}
                data-action="settings-layout-editor"
                onClick={() => {
                  setLayoutEditMode(!layoutEditMode())
                  settingsSurface?.close()
                }}
              >
                {layoutEditMode() ? language.t("layout.editor.done") : language.t("layout.editor.title")}
              </Button>
            </SettingsRow>

            <Show when={appearance.zoom.available()}>
              <SettingsRow
                title={language.t("settings.appearance.row.zoom.title")}
                description={language.t("settings.appearance.row.zoom.description")}
              >
                <Select
                  data-action="settings-zoom"
                  options={appearance.zoom.options}
                  current={appearance.zoom.current()}
                  placement="bottom-end"
                  gutter={6}
                  value={(level) => String(level)}
                  label={appearance.zoom.label}
                  onSelect={(level) => level && appearance.zoom.select(level)}
                />
              </SettingsRow>
            </Show>

            <SettingsRow
              title={language.t("settings.appearance.row.reduceMotion.title")}
              description={language.t("settings.appearance.row.reduceMotion.description")}
            >
              <Select
                data-action="settings-reduce-motion"
                options={reduceMotionOptions}
                current={reduceMotionOptions.find((option) => option.value === appearance.reduceMotion.current())}
                placement="bottom-end"
                gutter={6}
                value={(option) => option.value}
                label={(option) => language.t(option.label)}
                onSelect={(option) => option && appearance.reduceMotion.select(option.value)}
              />
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.appearance.row.asciiWordmark.title")}
              description={language.t("settings.appearance.row.asciiWordmark.description")}
            >
              <Select
                data-action="settings-ascii-wordmark"
                options={asciiWordmarkOptions()}
                current={asciiWordmarkOptions().find((option) => option.id === appearance.asciiWordmark.current())}
                placement="bottom-end"
                gutter={6}
                value={(option) => option.id}
                label={(option) => option.label}
                onHighlight={(option) => {
                  setPreview(option?.id)

                  return () => setPreview(undefined)
                }}
                onSelect={(option) => option && appearance.asciiWordmark.select(option.id)}
              />
            </SettingsRow>

            <div class="settings-ascii-preview-row">
              <div class="settings-ascii-preview">
                <AsciiWordmark
                  piece={preview() ?? appearance.asciiWordmark.current()}
                  custom={preview() ? undefined : activeCustom()}
                  style={{
                    opacity: String(asciiLayout().opacity),
                    transform: `translate(${asciiLayout().x * 0.25}px, ${asciiLayout().y * 0.25}px) scale(${Math.min(1.3, asciiLayout().scale)}) rotate(${asciiLayout().rotate}deg)`,
                  }}
                  class="settings-ascii-preview-art"
                />
              </div>
            </div>

            <SettingsRow
              title={language.t("settings.appearance.asciiEditor.rowTitle")}
              description={language.t("settings.appearance.asciiEditor.rowDescription")}
            >
              <div class="flex flex-wrap items-center justify-end gap-1.5" data-action="settings-ascii-editor">
                <Button
                  size="small"
                  variant="contrast"
                  onClick={() => {
                    if (asciiLayout().layer === "inline") {
                      settings.appearance.setAsciiLayout({ layer: "global" })
                    }
                    startAsciiScreenPlacement()
                  }}
                >
                  {language.t("settings.appearance.asciiEditor.dragOnScreen")}
                </Button>
                <Button
                  size="small"
                  variant="neutral"
                  onClick={() => dialog.show(() => <DialogAsciiEditor initialTab="layout" />)}
                >
                  {language.t("settings.appearance.asciiEditor.openPosition")}
                </Button>
                <Button
                  size="small"
                  variant="outline"
                  data-action="settings-ascii-custom"
                  onClick={() => dialog.show(() => <DialogAsciiEditor initialTab="custom" />)}
                >
                  {language.t("settings.appearance.asciiEditor.openCustom")}
                </Button>
              </div>
            </SettingsRow>
          </SettingsList>
        </div>

        <div class="settings-section settings-appearance-extra-section">
          <SettingsAppearanceDrawer
            title={language.t("settings.appearance.fonts.drawerTitle")}
            description={language.t("settings.appearance.fonts.drawerDescription")}
            summary={fontsDrawerSummary()}
            action="settings-fonts-drawer"
          >
            <SettingsList>
              <FontSetting kind="ui" fonts={appearance.fonts} />
              <FontSetting kind="code" fonts={appearance.fonts} />
              <FontSetting kind="terminal" fonts={appearance.fonts} />
              <UploadedFontsRow fonts={appearance.fonts} />
            </SettingsList>
          </SettingsAppearanceDrawer>
        </div>

        <CustomAppearanceSection />
      </div>
    </>
  )
}
