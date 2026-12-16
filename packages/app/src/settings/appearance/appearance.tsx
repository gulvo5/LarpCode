import { Component, Show, createMemo, createSignal } from "solid-js"
import { AsciiWordmark, type AsciiWordmarkPieceId } from "@opencode/ui/ascii-wordmark"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Select } from "@opencode/ui/select"
import { TextInput } from "@opencode/ui/text-input"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import { useSettings } from "@/settings/model"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { createAppearanceSettingsController, type AppearanceSettingsController } from "@/settings/general/controllers"
import { CustomAppearanceSection } from "@/settings/appearance/custom-section"
import { DialogAsciiEditor } from "@/settings/appearance/ascii-editor-dialog"
import "@/settings/settings.css"

const schemeOptions: ("system" | "light" | "dark")[] = ["system", "light", "dark"]

const reduceMotionOptions = [
  { value: "system" as const, label: "settings.appearance.row.reduceMotion.system" as const },
  { value: "on" as const, label: "settings.appearance.row.reduceMotion.on" as const },
  { value: "off" as const, label: "settings.appearance.row.reduceMotion.off" as const },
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

const FontSetting: Component<{
  kind: "ui" | "code" | "terminal"
  fonts: AppearanceSettingsController["fonts"]
}> = (props) => {
  const language = useLanguage()
  const config = () => fontSettings[props.kind]

  return (
    <SettingsRow title={language.t(config().title)} description={language.t(config().description)}>
      <div class="w-full sm:w-[220px]">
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
    </SettingsRow>
  )
}

export const SettingsAppearance: Component = () => {
  const language = useLanguage()
  const dialog = useDialog()
  const settings = useSettings()
  const appearance = createAppearanceSettingsController()
  const [preview, setPreview] = createSignal<AsciiWordmarkPieceId>()
  const activeCustom = () => settings.appearance.activeCustomAscii()
  const asciiLayout = () => settings.appearance.asciiLayout()

  const asciiWordmarkOptions = createMemo(() =>
    appearance.asciiWordmark.options.map((id) => ({
      id,
      label: language.t(asciiWordmarkLabel(id)),
    })),
  )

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

            <FontSetting kind="ui" fonts={appearance.fonts} />
            <FontSetting kind="code" fonts={appearance.fonts} />
            <FontSetting kind="terminal" fonts={appearance.fonts} />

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

        <CustomAppearanceSection />
      </div>
    </>
  )
}
