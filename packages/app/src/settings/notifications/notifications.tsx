import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { playSoundById, SOUND_PACK_PRESETS } from "@/shell/notifications/sound"
import { dispatchWebhookAlerts } from "@/shell/notifications/webhooks"
import { showToast } from "@/shell/notifications/toast"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useSettings } from "@/settings/model"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import {
  createSoundSettingsController,
  soundOptions,
  type SoundSettingsController,
} from "@/settings/general/controllers"
import "@/settings/settings.css"

const soundSettings = {
  agent: {
    action: "settings-sounds-agent",
    title: "settings.general.sounds.agent.title",
    description: "settings.general.sounds.agent.description",
  },
  permissions: {
    action: "settings-sounds-permissions",
    title: "settings.general.sounds.permissions.title",
    description: "settings.general.sounds.permissions.description",
  },
  questions: {
    action: "settings-sounds-questions",
    title: "settings.general.sounds.questions.title",
    description: "settings.general.sounds.questions.description",
  },
  errors: {
    action: "settings-sounds-errors",
    title: "settings.general.sounds.errors.title",
    description: "settings.general.sounds.errors.description",
  },
} as const

const SoundSetting: Component<{
  kind: "agent" | "permissions" | "questions" | "errors"
  channel: SoundSettingsController["agent"]
}> = (props) => {
  const language = useLanguage()
  const config = () => soundSettings[props.kind]

  return (
    <SettingsRow title={language.t(config().title)} description={language.t(config().description)}>
      <Select
        data-action={config().action}
        options={soundOptions}
        current={props.channel.current()}
        value={(option) => option.id}
        label={(option) => language.t(option.label)}
        onHighlight={props.channel.highlight}
        onSelect={props.channel.select}
        placement="bottom-end"
        gutter={6}
      />
    </SettingsRow>
  )
}

export const SettingsNotifications: Component = () => {
  const language = useLanguage()
  const settings = useSettings()
  const platform = usePlatform()
  const sounds = createSoundSettingsController()
  const [testingWebhook, setTestingWebhook] = createSignal(false)
  const webhook = createMemo(() => settings.webhooks.current())

  const testWebhook = async () => {
    if (testingWebhook()) return
    setTestingWebhook(true)
    const outcome = await dispatchWebhookAlerts(platform, webhook(), {
      kind: "test",
      title: language.t("settings.notifications.webhooks.testTitle"),
      description: language.t("settings.notifications.webhooks.testBody"),
      sessionTitle: "LarpCode",
      durationSec: 42,
    }).finally(() => setTestingWebhook(false))

    const channels = [
      outcome.discord.configured
        ? `Discord: ${outcome.discord.ok ? "OK" : (outcome.discord.error ?? "ERR")}`
        : undefined,
      outcome.telegram.configured
        ? `Telegram: ${outcome.telegram.ok ? "OK" : (outcome.telegram.error ?? "ERR")}`
        : undefined,
    ].filter((item): item is string => !!item)

    if (channels.length === 0) {
      showToast({
        variant: "error",
        title: language.t("settings.notifications.webhooks.testMissing"),
      })
      return
    }

    const failed =
      (outcome.discord.configured && !outcome.discord.ok) ||
      (outcome.telegram.configured && !outcome.telegram.ok)

    showToast({
      variant: failed ? "error" : "success",
      title: failed
        ? language.t("settings.notifications.webhooks.testFailed")
        : language.t("settings.notifications.webhooks.testSuccess"),
      description: channels.join(" · "),
    })
  }

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.tab.notifications")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">
              {language.t("settings.notifications.description")}
            </span>
          </div>
        </div>
      </div>

      <div class="settings-tab-body settings-tab-body--sectioned">
        <div class="settings-section">
          <h3 class="settings-section-title">{language.t("settings.general.section.notifications")}</h3>
          <SettingsList>
            <SettingsRow
              title={language.t("settings.general.notifications.agent.title")}
              description={language.t("settings.general.notifications.agent.description")}
            >
              <div data-action="settings-notifications-agent">
                <Switch
                  checked={settings.notifications.agent()}
                  onChange={(checked) => settings.notifications.setAgent(checked)}
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.general.notifications.permissions.title")}
              description={language.t("settings.general.notifications.permissions.description")}
            >
              <div data-action="settings-notifications-permissions">
                <Switch
                  checked={settings.notifications.permissions()}
                  onChange={(checked) => settings.notifications.setPermissions(checked)}
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.general.notifications.questions.title")}
              description={language.t("settings.general.notifications.questions.description")}
            >
              <div data-action="settings-notifications-questions">
                <Switch
                  hideLabel
                  checked={settings.notifications.questions()}
                  onChange={(checked) => settings.notifications.setQuestions(checked)}
                >
                  {language.t("settings.general.notifications.questions.title")}
                </Switch>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.general.notifications.errors.title")}
              description={language.t("settings.general.notifications.errors.description")}
            >
              <div data-action="settings-notifications-errors">
                <Switch
                  checked={settings.notifications.errors()}
                  onChange={(checked) => settings.notifications.setErrors(checked)}
                />
              </div>
            </SettingsRow>
          </SettingsList>
        </div>

        <div class="settings-section">
          <h3 class="settings-section-title">{language.t("settings.general.section.sounds")}</h3>
          <SettingsList>
            <SettingsRow
              title={language.t("settings.general.sounds.pack.title")}
              description={language.t("settings.general.sounds.pack.description")}
            >
              <div class="flex flex-wrap items-center justify-end gap-1.5" data-action="settings-sound-packs">
                <For each={SOUND_PACK_PRESETS}>
                  {(pack) => {
                    const active = () =>
                      settings.sounds.agent() === pack.agent &&
                      settings.sounds.permissions() === pack.permissions &&
                      settings.sounds.questions() === pack.questions &&
                      settings.sounds.errors() === pack.errors

                    return (
                      <Button
                        size="small"
                        variant={active() ? "neutral" : "ghost"}
                        onClick={() => {
                          settings.sounds.setAgent(pack.agent)
                          settings.sounds.setPermissions(pack.permissions)
                          settings.sounds.setQuestions(pack.questions)
                          settings.sounds.setErrors(pack.errors)
                          void playSoundById(pack.agent)
                        }}
                      >
                        {language.t(`settings.general.sounds.pack.${pack.id}`)}
                      </Button>
                    )
                  }}
                </For>
              </div>
            </SettingsRow>
            <SoundSetting kind="agent" channel={sounds.agent} />
            <SoundSetting kind="permissions" channel={sounds.permissions} />
            <SoundSetting kind="questions" channel={sounds.questions} />
            <SoundSetting kind="errors" channel={sounds.errors} />
            <SettingsRow
              title={language.t("settings.general.sounds.interface.title")}
              description={language.t("settings.general.sounds.interface.description")}
            >
              <div data-action="settings-sounds-interface">
                <Switch
                  checked={settings.sounds.interfaceEnabled()}
                  onChange={(checked) => settings.sounds.setInterfaceEnabled(checked)}
                />
              </div>
            </SettingsRow>
          </SettingsList>
        </div>

        <div class="settings-section">
          <h3 class="settings-section-title">{language.t("settings.notifications.webhooks.section")}</h3>
          <SettingsList>
            <SettingsRow
              title={language.t("settings.notifications.webhooks.enabled.title")}
              description={language.t("settings.notifications.webhooks.enabled.description")}
            >
              <div data-action="settings-webhooks-enabled">
                <Switch
                  checked={webhook().enabled}
                  onChange={(checked) => settings.webhooks.set({ enabled: checked })}
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.notifications.webhooks.discord.title")}
              description={language.t("settings.notifications.webhooks.discord.description")}
            >
              <div class="w-full sm:w-[280px]">
                <TextInput
                  data-action="settings-webhooks-discord"
                  type="url"
                  appearance="base"
                  value={webhook().discordUrl}
                  onInput={(event) => settings.webhooks.set({ discordUrl: event.currentTarget.value })}
                  placeholder="https://discord.com/api/webhooks/..."
                  spellcheck={false}
                  autocomplete="off"
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.notifications.webhooks.telegramToken.title")}
              description={language.t("settings.notifications.webhooks.telegramToken.description")}
            >
              <div class="w-full sm:w-[280px]">
                <TextInput
                  data-action="settings-webhooks-telegram-token"
                  type="password"
                  appearance="base"
                  value={webhook().telegramBotToken}
                  onInput={(event) => settings.webhooks.set({ telegramBotToken: event.currentTarget.value })}
                  placeholder="123456:ABC-DEF..."
                  spellcheck={false}
                  autocomplete="off"
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.notifications.webhooks.telegramChat.title")}
              description={language.t("settings.notifications.webhooks.telegramChat.description")}
            >
              <div class="w-full sm:w-[220px]">
                <TextInput
                  data-action="settings-webhooks-telegram-chat"
                  type="text"
                  appearance="base"
                  value={webhook().telegramChatId}
                  onInput={(event) => settings.webhooks.set({ telegramChatId: event.currentTarget.value })}
                  placeholder="-1001234567890"
                  spellcheck={false}
                  autocomplete="off"
                />
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.notifications.webhooks.minDuration.title")}
              description={language.t("settings.notifications.webhooks.minDuration.description")}
            >
              <div class="flex items-center gap-2" data-action="settings-webhooks-duration">
                <input
                  type="range"
                  min="0"
                  max="120"
                  step="5"
                  value={webhook().minDurationSec}
                  onInput={(event) => settings.webhooks.set({ minDurationSec: Number(event.currentTarget.value) })}
                  class="w-28 accent-[var(--surface-interactive-base)]"
                />
                <span class="min-w-[44px] text-end text-12-regular text-v2-text-text-muted">
                  {webhook().minDurationSec}s
                </span>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.notifications.webhooks.triggers.title")}
              description={language.t("settings.notifications.webhooks.triggers.description")}
            >
              <div class="flex flex-wrap items-center justify-end gap-1.5" data-action="settings-webhooks-triggers">
                <Button
                  size="small"
                  variant={webhook().notifyCompleted ? "neutral" : "ghost"}
                  onClick={() => settings.webhooks.set({ notifyCompleted: !webhook().notifyCompleted })}
                >
                  {language.t("settings.notifications.webhooks.trigger.completed")}
                </Button>
                <Button
                  size="small"
                  variant={webhook().notifyError ? "neutral" : "ghost"}
                  onClick={() => settings.webhooks.set({ notifyError: !webhook().notifyError })}
                >
                  {language.t("settings.notifications.webhooks.trigger.errors")}
                </Button>
                <Button
                  size="small"
                  variant={webhook().notifyAttention ? "neutral" : "ghost"}
                  onClick={() => settings.webhooks.set({ notifyAttention: !webhook().notifyAttention })}
                >
                  {language.t("settings.notifications.webhooks.trigger.attention")}
                </Button>
                <Button
                  size="small"
                  variant={webhook().onlyWhenUnfocused ? "neutral" : "ghost"}
                  onClick={() => settings.webhooks.set({ onlyWhenUnfocused: !webhook().onlyWhenUnfocused })}
                >
                  {language.t("settings.notifications.webhooks.trigger.unfocused")}
                </Button>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.notifications.webhooks.test.title")}
              description={language.t("settings.notifications.webhooks.test.description")}
            >
              <Button
                data-action="settings-webhooks-test"
                size="small"
                variant="neutral"
                disabled={testingWebhook()}
                onClick={() => void testWebhook()}
              >
                {language.t("settings.notifications.webhooks.test.button")}
              </Button>
            </SettingsRow>
          </SettingsList>
        </div>
      </div>
    </>
  )
}
