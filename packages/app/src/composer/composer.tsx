import { For, Show, batch, createEffect, createMemo, createSignal, on, onCleanup, untrack, useContext } from "solid-js"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createMediaQuery } from "@solid-primitives/media"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Keybind } from "@opencode/ui/keybind"
import { Menu } from "@opencode/ui/menu"
import { Slash } from "@opencode/ui/slash"
import { TextInput } from "@opencode/ui/text-input"
import { Tooltip } from "@opencode/ui/tooltip"
import { ComposerEditor } from "./editor/editor"
import { LocalContext } from "@/providers/models/selection"
import { DialogSelectModel, ModelSelectorDrawer } from "@/providers/models/select-dialog"
import {
  cachedLocalRuntimeProbe,
  filterUnstartedLocalModels,
  localSourceBadgeLabel,
  pendingLocalModel,
  refreshLocalRuntimeProbe,
} from "@/providers/models/local-launch"
import { DialogSelectModelUnpaid } from "@/providers/models/unpaid"
import { DialogConnectProvider, useProviderConnectController } from "@/providers/connect/dialog"
import { useIntegrations } from "@/providers/catalog/integrations"
import { activeProviderAccount, providerAccounts, type ProviderAccount } from "@/settings/providers/accounts"
import { useProviderAccountActions } from "@/settings/providers/account-actions"
import { usePlatform } from "@/runtime/platform/platform"
import { WorkspaceLocationContext } from "@/workspaces/location"
import { formatKeybind, useCommand } from "@/shell/commands/command"
import { permissionModes, useSettings, type PermissionMode } from "@/settings/model"
import { DialogBotTeam } from "@/settings/bots-view"
import { SettingsSurfaceContext } from "@/settings/surface"
import { resolveMatchingVariant, type WorkflowProfile } from "@/settings/workflow-profiles"
import { clearNotchLiveTask, setNotchLiveTask } from "@/shell/notifications/notch-store"
import { showToast } from "@/shell/notifications/toast"
import { useLanguage } from "@/runtime/i18n/language"
import type { ComposerModel } from "./model"
import type { ComposerModelLabel } from "./model-label"
import {
  createVoiceInputState,
  transitionVoiceInput,
  voiceInputView,
  type VoiceInputEffect,
  type VoiceInputEvent,
} from "./voice-machine"
import { startVoiceCapture, type ActiveVoiceCapture } from "./voice-recorder"
import { formatVoiceTranscript } from "./voice-wav"
import {
  formatVoiceLanguageBadge,
  resolveWhisperLanguage,
  VOICE_LANGUAGE_CODES,
  VOICE_MODEL_PRESETS,
  whisperModelFile,
  type VoiceLanguagePreference,
  type VoiceModelPreset,
} from "./voice-language"
import {
  createModelChipState,
  selectModelChipPending,
  transitionModelChip,
  type ModelChipEvent,
} from "./model-chip-machine"

const permissionIcons = {
  supervised: "outline-eye",
  edits: "pencil-line",
  auto: "bolt",
  full: "shield",
} as const

export function Composer(props: {
  class?: string
  model: ComposerModel
  borderUnderlay?: boolean
  readOnly?: boolean
  suggestionBoundary?: () => HTMLElement | undefined
  onAddBotToGroup?: (botID: string) => void
}) {
  const dialog = useDialog()
  const command = useCommand()
  const language = useLanguage()
  const settings = useSettings()
  const settingsSurface = useContext(SettingsSurfaceContext)
  const platform = usePlatform()
  const local = useContext(LocalContext)
  const workspace = useContext(WorkspaceLocationContext)
  const directory = () => workspace?.()?.directory
  const integrations = useIntegrations(directory)
  const accountActions = useProviderAccountActions(directory)

  const openBotTeamDialog = () => {
    void dialog.show(
      () => (
        <DialogBotTeam
          onMentionBot={(handle) => {
            props.model.actions.addText(`@${handle} `)
            props.model.restoreFocus()
          }}
          onSelectBot={(botID) => {
            local?.agent.set(botID)
            props.model.restoreFocus()
          }}
          onAddToGroup={props.onAddBotToGroup}
          onRunSetup={() => {
            props.model.actions.addText("/setup ")
            props.model.restoreFocus()
          }}
          onOpenSettings={() => {
            settingsSurface?.open("bots")
          }}
        />
      ),
      props.model.restoreFocus,
    )
  }

  const activeProvider = createMemo(() => props.model.model.selection.current()?.provider)
  const activeIntegration = createMemo(() => {
    const provider = activeProvider()
    if (!provider) return undefined
    const targetID = provider.integrationID ?? provider.id
    return integrations.list().find((item) => item.id === targetID)
  })
  const providerAccountList = createMemo(() => providerAccounts(activeIntegration()))
  const activeAccount = createMemo(() => activeProviderAccount(activeIntegration()))

  const openConnectAccount = () => {
    const integrationID = activeIntegration()?.id
    if (!integrationID) return
    void dialog.show(() => {
      const controller = useProviderConnectController()
      controller.select(integrationID)
      return (
        <DialogConnectProvider
          directory={directory()}
          standalone
          controller={controller}
          selection={props.model.model.selection}
          onDone={() => dialog.close()}
        />
      )
    }, props.model.restoreFocus)
  }

  const [voiceState, setVoiceState] = createSignal(createVoiceInputState())
  const voiceView = createMemo(() => voiceInputView(voiceState()))
  const voiceSupported = () =>
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    platform.transcribeLocalAudio !== undefined

  const voiceLangPref = () => settings.general.voiceLanguage()
  const voiceModelPreset = () => settings.general.voiceModel()
  const resolvedVoiceLanguage = () => resolveWhisperLanguage(voiceLangPref(), language.locale())
  const resolvedVoiceModelFile = () => whisperModelFile(voiceModelPreset())
  const voiceLangBadge = () => formatVoiceLanguageBadge(voiceLangPref(), language.locale())
  const compactToolsCount = () =>
    (settings.rules.enabled() ? 1 : 0) +
    (props.model.localImage?.enabled() ? 1 : 0) +
    (settings.workflowProfiles.active() ? 1 : 0)

  if (platform.probeLocalRuntimes) {
    void refreshLocalRuntimeProbe(platform)
  }

  const hasAvailableLocalModels = createMemo(() => {
    if (pendingLocalModel()) return true
    return filterUnstartedLocalModels(cachedLocalRuntimeProbe(), []).length > 0
  })

  let activeCapture: ActiveVoiceCapture | undefined
  const [voiceNotchStatus, setVoiceNotchStatus] = createSignal<
    { readonly phase: string; readonly percent?: number; readonly detail?: string } | undefined
  >(undefined)

  createEffect(() => {
    const view = voiceView()
    if (view.recording) {
      setNotchLiveTask({
        id: "voice:input",
        label: language.t("notch.voice.recording"),
        detail: voiceLangBadge(),
        variant: "loading",
      })
      return
    }
    if (view.requesting) {
      setNotchLiveTask({
        id: "voice:input",
        label: language.t("composer.voice.requesting"),
        variant: "loading",
      })
      return
    }
    if (view.transcribing) {
      const live = voiceNotchStatus()
      const downloading = live?.phase === "downloading-runtime" || live?.phase === "downloading-model"
      setNotchLiveTask({
        id: "voice:input",
        label: downloading ? language.t("notch.voice.downloading") : language.t("notch.voice.transcribing"),
        detail: live?.detail || resolvedVoiceModelFile(),
        percent: typeof live?.percent === "number" ? live.percent : undefined,
        variant: "loading",
      })
      return
    }
    clearNotchLiveTask("voice:input")
  })

  const performVoiceEffect = (effect: VoiceInputEffect) => {
    if (effect.type === "notify.error") {
      showToast({
        variant: "error",
        icon: "circle-exclamation",
        title: language.t("composer.voice.failed"),
        description: effect.message === "unsupported" ? language.t("composer.voice.unsupported") : effect.message,
      })
      return
    }

    if (effect.type === "text.insert") {
      const existing = props.model.value()
      const cursor = props.model.actions.state.cursor
      const formatted = formatVoiceTranscript(existing, cursor, effect.text)
      if (!formatted) return
      props.model.actions.addText(formatted)
      props.model.restoreFocus()
      return
    }

    if (effect.type === "recorder.start") {
      void (async () => {
        const permitted = platform.requestMicrophone ? await platform.requestMicrophone().catch(() => false) : true
        if (!permitted) {
          dispatchVoice({
            type: "permission.denied",
            attempt: effect.attempt,
            message: language.t("composer.voice.permissionDenied"),
          })
          return
        }
        const capture = await startVoiceCapture()
        const current = untrack(voiceState)
        if (current.status !== "requesting" || current.attempt !== effect.attempt) {
          capture.discard()
          return
        }
        activeCapture = capture
        dispatchVoice({ type: "permission.granted", attempt: effect.attempt, startedAt: Date.now() })
      })().catch((cause) => {
        dispatchVoice({
          type: "permission.denied",
          attempt: effect.attempt,
          message: cause instanceof Error ? cause.message : language.t("composer.voice.permissionDenied"),
        })
      })
      return
    }

    if (effect.type === "recorder.stop") {
      const capture = activeCapture
      activeCapture = undefined
      if (!capture) return
      if (effect.discard) {
        capture.discard()
        return
      }
      dispatchVoice({ type: "transcribe.started", attempt: effect.attempt })
      void (async () => {
        const wavBytes = await capture.stop()
        if (wavBytes === "too-short") {
          dispatchVoice({
            type: "transcribe.failed",
            attempt: effect.attempt,
            message: language.t("composer.voice.tooShort"),
          })
          return
        }
        if (wavBytes === "no-speech") {
          showToast({
            variant: "default",
            icon: "microphone",
            title: language.t("composer.voice.empty"),
          })
          dispatchVoice({ type: "transcribe.succeeded", attempt: effect.attempt, text: "" })
          return
        }
        const targetModel = resolvedVoiceModelFile()
        const status = await platform.getLocalVoiceStatus?.({ model: targetModel }).catch(() => undefined)
        if (status && (!status.runtimeReady || !status.modelReady || status.activeModel !== targetModel)) {
          showToast({
            variant: "default",
            icon: "microphone",
            title: language.t("composer.voice.downloading"),
          })
        }
        const transcribe = platform.transcribeLocalAudio
        if (!transcribe) {
          dispatchVoice({
            type: "transcribe.failed",
            attempt: effect.attempt,
            message: language.t("composer.voice.unsupported"),
          })
          return
        }
        const voicePoll = platform.getLocalVoiceStatus
          ? window.setInterval(() => {
              void platform
                .getLocalVoiceStatus?.({ model: targetModel })
                .then((snap) => {
                  if (snap) setVoiceNotchStatus({ phase: snap.phase, percent: snap.percent, detail: snap.detail })
                })
                .catch(() => undefined)
            }, 350)
          : undefined
        const result = await transcribe({
          wavBytes,
          language: resolvedVoiceLanguage(),
          model: targetModel,
        }).finally(() => {
          if (voicePoll !== undefined) window.clearInterval(voicePoll)
          setVoiceNotchStatus(undefined)
        })
        if (!result.ok) {
          dispatchVoice({
            type: "transcribe.failed",
            attempt: effect.attempt,
            message: result.error || language.t("composer.voice.failed"),
          })
          return
        }
        const text = result.text?.trim() ?? ""
        if (!text) {
          showToast({
            variant: "default",
            icon: "microphone",
            title: language.t("composer.voice.empty"),
          })
        }
        dispatchVoice({ type: "transcribe.succeeded", attempt: effect.attempt, text })
      })().catch((cause) => {
        dispatchVoice({
          type: "transcribe.failed",
          attempt: effect.attempt,
          message: cause instanceof Error ? cause.message : language.t("composer.voice.failed"),
        })
      })
    }
  }

  function dispatchVoice(event: VoiceInputEvent) {
    const next = transitionVoiceInput(untrack(voiceState), event)
    setVoiceState(next.state)
    next.effects.forEach(performVoiceEffect)
  }

  const toggleVoiceInput = () => {
    dispatchVoice({ type: "toggle.requested", supported: voiceSupported() })
  }

  command.register("composer-voice", () => [
    {
      id: "prompt.voice.toggle",
      title: language.t("command.prompt.voice.toggle"),
      category: language.t("command.category.session"),
      keybind: "mod+shift+m",
      disabled: !voiceSupported(),
      onSelect: toggleVoiceInput,
    },
  ])

  onCleanup(() => {
    clearNotchLiveTask("voice:input")
    dispatchVoice({ type: "disposed" })
  })

  createEffect(
    on(
      () => settings.memory.lastAutoCapture(),
      (captured) => {
        if (!captured) return
        showToast({
          variant: "success",
          title: language.t("memory.toast.autoCaptured", { count: captured.count }),
          description: captured.content,
        })
      },
      { defer: true },
    ),
  )

  createEffect(
    on(
      () => settings.memory.lastDisabledCaptureHint(),
      (hint) => {
        if (!hint) return
        showToast({
          variant: "default",
          icon: "brain",
          title: language.t("memory.toast.disabledHint", { count: hint.count }),
          description: hint.preview,
          actions: [
            {
              label: language.t("memory.toast.enableAction"),
              onClick: () => {
                settings.memory.enableFromHint()
              },
            },
          ],
        })
      },
      { defer: true },
    ),
  )

  const profileLabel = (profile: WorkflowProfile) =>
    profile.builtin ? language.t(profile.name) : profile.name

  const profileDescription = (profile: WorkflowProfile) =>
    profile.builtin ? language.t(profile.description) : profile.description

  const applyWorkflowProfile = (profile: WorkflowProfile) => {
    const selection = props.model.model.selection
    const currentKey = selection.key()
    const targetModel =
      profile.providerID && profile.modelID
        ? { providerID: profile.providerID, modelID: profile.modelID }
        : currentKey

    batch(() => {
      if (profile.agent && local?.agent.list().some((item) => item.name === profile.agent)) {
        local.agent.set(profile.agent)
      }
      if (targetModel) {
        selection.set(targetModel)
      }
      const matched = resolveMatchingVariant(selection.variant.list(), profile.variantPreference)
      if (matched) {
        selection.variant.set(matched)
      }
      if (profile.permissionMode) {
        settings.permissions.setMode(profile.permissionMode)
      }
      if (profile.rulesEnabled !== undefined) {
        settings.rules.setEnabled(profile.rulesEnabled)
      }
      if (profile.rulesContent !== undefined) {
        settings.rules.setContent(profile.rulesContent)
      }
      settings.workflowProfiles.setActiveId(profile.id)
    })
  }

  const openSaveProfileDialog = () => {
    const selection = props.model.model.selection
    const key = selection.key()
    dialog.show(() => (
      <DialogSaveWorkflowProfile
        onSave={(name, description) => {
          settings.workflowProfiles.saveCustom({
            name,
            description,
            agent: local?.agent.current()?.name,
            providerID: key?.providerID,
            modelID: key?.modelID,
            variantPreference: selection.variant.current(),
            permissionMode: settings.permissions.mode(),
            rulesEnabled: settings.rules.enabled(),
            rulesContent: settings.rules.enabled() ? settings.rules.content() : undefined,
          })
        }}
      />
    ))
  }

  const modelName = () => {
    const pending = pendingLocalModel()
    if (pending) return pending.label

    const preview = props.model.model.preview

    if (preview) return preview.model
    const selection = props.model.model.selection
    // The speed shows beside the name, so the name is the model's own.
    const model = selection.standard?.() ?? selection.current()

    if (model) return model.name
    const key = selection.key()

    if (key) return language.t("dialog.model.unavailable", { model: key.modelID })

    return language.t("dialog.model.select.title")
  }

  const modelLabel = () => {
    const pending = pendingLocalModel()
    if (pending) {
      return {
        provider: localSourceBadgeLabel(pending.source, pending.providerName),
        model: pending.label,
      }
    }

    const preview = props.model.model.preview
    const label = preview ? preview.label : props.model.model.label

    if (label) return label

    return { provider: preview ? preview.provider : props.model.model.providerName, model: modelName() }
  }

  const permissionMenuItems = () => (
    <Menu.RadioGroup
      value={settings.permissions.mode()}
      onChange={(value) => settings.permissions.setMode(value as PermissionMode)}
    >
      <For each={[...permissionModes]}>
        {(mode) => (
          <Menu.RadioItem value={mode} class="!gap-6" closeOnSelect>
            <span class="flex items-center gap-2">
              <Icon name={permissionIcons[mode]} size="small" />
              {language.t(`composer.permissions.${mode}`)}
            </span>
          </Menu.RadioItem>
        )}
      </For>
    </Menu.RadioGroup>
  )

  const voiceMenuItems = () => (
    <>
      <Menu.Group>
        <Menu.GroupLabel>{language.t("composer.voice.languageSection")}</Menu.GroupLabel>
        <Menu.RadioGroup
          value={voiceLangPref()}
          onChange={(value) => settings.general.setVoiceLanguage(value as VoiceLanguagePreference)}
        >
          <For each={[...VOICE_LANGUAGE_CODES]}>
            {(code) => (
              <Menu.RadioItem value={code} closeOnSelect>
                {code === "app"
                  ? language.t("settings.general.row.voiceLanguage.app", {
                      language: language.label(language.locale()),
                    })
                  : language.t(`settings.general.row.voiceLanguage.${code}`)}
              </Menu.RadioItem>
            )}
          </For>
        </Menu.RadioGroup>
      </Menu.Group>
      <Menu.Separator />
      <Menu.Group>
        <Menu.GroupLabel>{language.t("composer.voice.modelSection")}</Menu.GroupLabel>
        <Menu.RadioGroup
          value={voiceModelPreset()}
          onChange={(value) => settings.general.setVoiceModel(value as VoiceModelPreset)}
        >
          <For each={[...VOICE_MODEL_PRESETS]}>
            {(preset) => (
              <Menu.RadioItem value={preset} closeOnSelect>
                {language.t(`settings.general.row.voiceModel.${preset}`)}
              </Menu.RadioItem>
            )}
          </For>
        </Menu.RadioGroup>
      </Menu.Group>
    </>
  )

  const workflowMenuItems = (detailed: boolean) => (
    <>
      <For each={settings.workflowProfiles.list()}>
        {(profile) => (
          <Menu.Item
            onSelect={() => applyWorkflowProfile(profile)}
            class={detailed ? "!h-auto !items-start justify-between gap-2.5 py-1.5 px-2.5" : undefined}
          >
            <Show
              when={detailed}
              fallback={
                <span class="truncate">
                  {profileLabel(profile)}
                  {settings.workflowProfiles.activeId() === profile.id ? " · ✓" : ""}
                </span>
              }
            >
              <div class="flex min-w-0 flex-1 flex-col gap-0.5 text-start whitespace-normal">
                <span class="text-12-medium leading-4 text-v2-text-text-strong">
                  {profileLabel(profile)}
                  {settings.workflowProfiles.activeId() === profile.id ? " · ✓" : ""}
                </span>
                <Show when={profileDescription(profile)}>
                  {(desc) => <span class="text-11-regular leading-4 text-v2-text-text-muted">{desc()}</span>}
                </Show>
              </div>
              <Show when={!profile.builtin}>
                <button
                  type="button"
                  class="shrink-0 px-1 text-11-regular text-v2-text-text-muted hover:text-v2-text-text-base"
                  onClick={(event) => {
                    event.stopPropagation()
                    settings.workflowProfiles.removeCustom(profile.id)
                  }}
                  aria-label={language.t("composer.snippets.delete")}
                >
                  ×
                </button>
              </Show>
            </Show>
          </Menu.Item>
        )}
      </For>
      <Menu.Separator />
      <Menu.Item onSelect={openSaveProfileDialog} class={detailed ? "!h-auto py-1.5 px-2.5" : undefined}>
        <span class="text-12-medium text-v2-text-text-accent">{language.t("composer.workflows.saveCurrent")}</span>
      </Menu.Item>
    </>
  )

  return (
    <div class="flex flex-col gap-3">
      <ComposerEditor
        controller={props.model}
        borderUnderlay={props.borderUnderlay}
        readOnly={props.readOnly}
        class={props.class}
        modelControlsVisible={!props.model.model.loading || !!props.model.model.preview}
        attachKeybind={command.keybindParts("file.attach")}
        attachShortcut={command.keybind("file.attach")}
        alternateKeybind={[formatKeybind("mod", language.t), "↵"]}
        queueFirstKeybind={[formatKeybind("alt", language.t), "↵"]}
        queueFirstLabel={language.t("session.queue.first")}
        exitShellKeybind={[formatKeybind("esc", language.t)]}
        suggestionBoundary={props.suggestionBoundary}
        extraActiveCount={compactToolsCount()}
        extraMenu={() => (
          <>
            <Menu.Sub>
              <Menu.SubTrigger>
                <span class="flex items-center gap-2">
                  <Icon name={permissionIcons[settings.permissions.mode()]} size="small" />
                  <span>{language.t(`composer.permissions.${settings.permissions.mode()}`)}</span>
                </span>
              </Menu.SubTrigger>
              <Menu.SubContent class="!min-w-0">{permissionMenuItems()}</Menu.SubContent>
            </Menu.Sub>
            <Menu.CheckboxItem
              checked={settings.rules.enabled()}
              onChange={(checked) => settings.rules.setEnabled(checked)}
              closeOnSelect={false}
            >
              <span class="flex items-center gap-2">
                <Icon name="sliders" size="small" />
                {language.t("settings.rules.title")}
              </span>
            </Menu.CheckboxItem>
            <Show when={props.model.localImage}>
              <Menu.CheckboxItem
                checked={props.model.localImage?.enabled() ?? false}
                onChange={() => props.model.localImage?.toggle()}
                closeOnSelect={false}
              >
                <span class="flex items-center gap-2">
                  <Icon name="photo" size="small" />
                  <span class="truncate">
                    {props.model.localImage?.enabled() && props.model.localImage?.activeModel()
                      ? `${language.t("composer.localImage.label")}: ${props.model.localImage?.activeModel()}`
                      : language.t("composer.localImage.label")}
                  </span>
                </span>
              </Menu.CheckboxItem>
            </Show>
            <Menu.Sub>
              <Menu.SubTrigger>
                <span class="flex items-center gap-2">
                  <Icon name="bolt" size="small" />
                  <span class="truncate">
                    {(() => {
                      const active = settings.workflowProfiles.active()
                      return active ? profileLabel(active) : language.t("composer.workflows.label")
                    })()}
                  </span>
                </span>
              </Menu.SubTrigger>
              <Menu.SubContent class="min-w-[240px] max-w-[300px]">{workflowMenuItems(false)}</Menu.SubContent>
            </Menu.Sub>
            <Menu.Item onSelect={openBotTeamDialog}>
              <span class="flex items-center gap-2">
                <Icon name="brain" size="small" />
                {language.t("composer.bots.label")}
              </span>
            </Menu.Item>
            <Show when={voiceSupported()}>
              <Menu.Separator />
              <Menu.Sub>
                <Menu.SubTrigger>
                  <span class="flex items-center gap-2">
                    <Icon name="microphone" size="small" />
                    <span>
                      {language.t("composer.voice.languageSection")} ({voiceLangBadge()})
                    </span>
                  </span>
                </Menu.SubTrigger>
                <Menu.SubContent class="min-w-[220px]">{voiceMenuItems()}</Menu.SubContent>
              </Menu.Sub>
            </Show>
          </>
        )}
        modelControl={
          <div class="flex min-w-0 shrink-0 flex-nowrap items-center gap-0.5">
            <Show when={!settings.appearance.compactComposer()}>
              <Tooltip
                placement="top"
                value={`${language.t("composer.permissions.label")}: ${language.t(`composer.permissions.${settings.permissions.mode()}`)}`}
              >
                <Menu gutter={6} modal={false} placement="top-start">
                  <Menu.Trigger
                    as={IconButton}
                    type="button"
                    icon={<Icon name={permissionIcons[settings.permissions.mode()]} />}
                    variant="ghost-muted"
                    size="large"
                    aria-label={`${language.t("composer.permissions.label")}: ${language.t(`composer.permissions.${settings.permissions.mode()}`)}`}
                  />
                  <Menu.Portal>
                    <Menu.Content class="!min-w-0">{permissionMenuItems()}</Menu.Content>
                  </Menu.Portal>
                </Menu>
              </Tooltip>
            </Show>
            <ComposerModelControl
              loading={props.model.model.loading}
              preview={!!props.model.model.preview}
              paid={props.model.model.paid || hasAvailableLocalModels()}
              title={language.t("command.model.choose")}
              keybind={command.keybindParts("model.choose")}
              model={props.model.model.selection}
              label={modelLabel()}
              onClose={props.model.restoreFocus}
              onUnpaidClick={() => dialog.show(() => <DialogSelectModelUnpaid model={props.model.model.selection} />)}
            />
            <Show when={providerAccountList().length > 1 || Boolean(activeAccount()?.status)}>
              <ComposerAccountControl
                providerName={activeProvider()?.name ?? modelLabel().provider ?? ""}
                integrationID={activeIntegration()?.id}
                accounts={providerAccountList()}
                active={activeAccount()}
                onActivate={(account) => {
                  const id = activeIntegration()?.id
                  const name = activeProvider()?.name ?? id ?? ""
                  if (!id) return
                  void accountActions.activate({ integrationID: id, provider: name, account })
                }}
                onAddAccount={openConnectAccount}
              />
            </Show>
            <Show when={voiceSupported()}>
              <Tooltip
                placement="top"
                value={
                  <>
                    {voiceView().recording
                      ? language.t("composer.voice.recording")
                      : voiceView().transcribing
                        ? language.t("composer.voice.transcribing")
                        : language.t("composer.voice.tooltip")}
                    <Keybind keys={command.keybindParts("prompt.voice.toggle")} variant="neutral" />
                  </>
                }
              >
                <Button
                  type="button"
                  data-slot="composer-voice-toggle"
                  variant="ghost-muted"
                  size="normal"
                  aria-pressed={voiceView().active}
                  aria-busy={voiceView().busy || undefined}
                  aria-label={language.t("command.prompt.voice.toggle")}
                  class="justify-start ![font-weight:var(--font-weight-regular)]"
                  classList={{
                    "!bg-v2-background-bg-layer-02 !text-[var(--v2-state-fg-danger)]": voiceView().recording,
                    "!bg-v2-background-bg-layer-02 !text-v2-text-text-base": voiceView().busy,
                  }}
                  disabled={props.readOnly || voiceView().requesting || voiceView().transcribing}
                  onClick={toggleVoiceInput}
                >
                  <Icon name={voiceView().recording ? "stop" : "microphone"} size="small" class="shrink-0" />
                  <Show when={voiceView().recording || voiceView().requesting || voiceView().transcribing}>
                    <span class="max-w-[110px] truncate leading-5">
                      {voiceView().recording
                        ? language.t("composer.voice.recording")
                        : voiceView().requesting
                          ? language.t("composer.voice.requesting")
                          : language.t("composer.voice.transcribing")}
                    </span>
                  </Show>
                </Button>
              </Tooltip>
            </Show>
            <Show when={!settings.appearance.compactComposer()}>
              <Show when={voiceSupported()}>
              <Tooltip
                placement="top"
                value={language.t("composer.voice.languageTooltip", { language: voiceLangBadge() })}
              >
                <Menu appearance="standard" gutter={6} modal={false} placement="top-start">
                  <Menu.Trigger
                    as={Button}
                    type="button"
                    data-slot="composer-voice-language"
                    variant="ghost-muted"
                    size="normal"
                    aria-label={language.t("composer.voice.languageTooltip", { language: voiceLangBadge() })}
                    class="!px-1.5 font-mono text-[11px] leading-5 tracking-wide"
                    disabled={props.readOnly || voiceView().requesting || voiceView().transcribing}
                  >
                    {voiceLangBadge()}
                  </Menu.Trigger>
                  <Menu.Portal>
                    <Menu.Content class="min-w-[220px]">{voiceMenuItems()}</Menu.Content>
                  </Menu.Portal>
                </Menu>
              </Tooltip>
            </Show>
            <Tooltip placement="top" value={language.t("settings.rules.description")}>
              <Button
                type="button"
                data-slot="composer-rules-toggle"
                variant="ghost-muted"
                size="normal"
                aria-pressed={settings.rules.enabled()}
                class="justify-start ![font-weight:var(--font-weight-regular)]"
                classList={{
                  "!bg-v2-background-bg-layer-02 !text-v2-text-text-base": settings.rules.enabled(),
                }}
                onClick={() => settings.rules.setEnabled(!settings.rules.enabled())}
              >
                <Icon name="sliders" size="small" class="shrink-0" />
                <span class="leading-5">{language.t("settings.rules.title")}</span>
              </Button>
            </Tooltip>
            <Show when={props.model.localImage}>
              <Tooltip placement="top" value={language.t("composer.localImage.tooltip")}>
                <Button
                  type="button"
                  data-slot="composer-local-image-toggle"
                  variant="ghost-muted"
                  size="normal"
                  aria-pressed={props.model.localImage?.enabled() ?? false}
                  class="justify-start ![font-weight:var(--font-weight-regular)]"
                  classList={{
                    "!bg-v2-background-bg-layer-02 !text-v2-text-text-base": props.model.localImage?.enabled() ?? false,
                  }}
                  onClick={() => props.model.localImage?.toggle()}
                >
                  <Icon name="photo" size="small" class="shrink-0" />
                  <span class="max-w-[130px] truncate leading-5">
                    {props.model.localImage?.enabled() && props.model.localImage?.activeModel()
                      ? `${language.t("composer.localImage.label")}: ${props.model.localImage?.activeModel()}`
                      : language.t("composer.localImage.label")}
                  </span>
                </Button>
              </Tooltip>
            </Show>
            <Tooltip placement="top" value={language.t("composer.workflows.tooltip")}>
              <Menu appearance="standard" gutter={6} modal={false} placement="top-start">
                <Menu.Trigger
                  as={Button}
                  type="button"
                  data-slot="composer-workflow-trigger"
                  variant="ghost-muted"
                  size="normal"
                  class="justify-start ![font-weight:var(--font-weight-regular)]"
                  classList={{
                    "!bg-v2-background-bg-layer-02 !text-v2-text-text-base": !!settings.workflowProfiles.active(),
                  }}
                >
                  <Icon name="bolt" size="small" class="shrink-0" />
                  <span class="max-w-[120px] truncate leading-5">
                    {(() => {
                      const active = settings.workflowProfiles.active()
                      return active ? profileLabel(active) : language.t("composer.workflows.label")
                    })()}
                  </span>
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Content class="min-w-[260px] max-w-[320px]">{workflowMenuItems(true)}</Menu.Content>
                </Menu.Portal>
              </Menu>
            </Tooltip>
            </Show>
          </div>
        }
      />
    </div>
  )
}

function ComposerAccountControl(props: {
  providerName: string
  integrationID?: string
  accounts: readonly ProviderAccount[]
  active?: ProviderAccount
  onActivate: (account: ProviderAccount) => void
  onAddAccount: () => void
}) {
  const language = useLanguage()

  return (
    <Show when={props.active} keyed>
      {(active) => (
        <Tooltip
          placement="top"
          value={language.t("composer.account.tooltip", { provider: props.providerName, account: active.label })}
        >
          <Menu appearance="standard" gutter={6} modal={false} placement="top-start">
            <Menu.Trigger
              as={Button}
              type="button"
              data-slot="composer-account-trigger"
              variant="ghost-muted"
              size="normal"
              class="min-w-0 max-w-[140px] justify-start ![font-weight:var(--font-weight-regular)]"
              classList={{
                "!text-[var(--v2-state-fg-warning)]": Boolean(active.status),
              }}
              aria-label={language.t("composer.account.switch")}
            >
              <Icon name="user" size="small" class="shrink-0" />
              <span class="min-w-0 truncate leading-5">{active.label}</span>
              <span class="-ml-0.5 -mr-1 flex shrink-0">
                <Icon name="chevron-down" />
              </span>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content class="min-w-[210px] max-w-[280px]">
                <Menu.RadioGroup
                  value={active.id}
                  onChange={(value) => {
                    if (value === active.id) return
                    const target = props.accounts.find((account) => account.id === value)
                    if (target) props.onActivate(target)
                  }}
                >
                  <For each={[...props.accounts]}>
                    {(account) => (
                      <Menu.RadioItem value={account.id} class="!gap-4 justify-between" closeOnSelect>
                        <span class="min-w-0 flex-1 truncate">{account.label}</span>
                        <Show when={account.status}>
                          <span class="shrink-0 text-11-regular text-[var(--v2-state-fg-warning)]">
                            {language.t("composer.account.needsAuth")}
                          </span>
                        </Show>
                      </Menu.RadioItem>
                    )}
                  </For>
                </Menu.RadioGroup>
                <Show when={Boolean(props.integrationID)}>
                  <Menu.Separator />
                  <Menu.Item onSelect={props.onAddAccount}>
                    <span class="flex items-center gap-2 text-12-medium text-v2-text-text-accent">
                      <Icon name="plus" size="small" />
                      {language.t("composer.account.add")}
                    </span>
                  </Menu.Item>
                </Show>
              </Menu.Content>
            </Menu.Portal>
          </Menu>
        </Tooltip>
      )}
    </Show>
  )
}

function ComposerModelControl(props: {
  loading: boolean
  preview: boolean
  paid: boolean
  title: string
  keybind: string[]
  model: ComposerModel["model"]["selection"]
  label: ComposerModelLabel
  onClose: () => void
  onUnpaidClick: () => void
}) {
  // A preview paints the chip in its resting state, and the loaded names replace it in place.
  const shouldAnimate = createMemo<boolean>((previous) => previous ?? (props.loading && !props.preview))
  const mobile = createMediaQuery("(max-width: 767px)")
  const dialog = useDialog()

  const open = (detail: number) => {
    if (!props.paid) return props.onUnpaidClick()
    // A pointer open keeps focus in the composer, so the dialog returns it to the caret. A keyboard open
    // (a click with no pointer presses) returns focus to this trigger instead of moving it to the editor.
    void dialog.show(() => <DialogSelectModel model={props.model} />, detail === 0 ? undefined : props.onClose)
  }

  // A previewed chip is visible before the catalog loads, so a click on it opens the dialog once loading finishes,
  // unless the user moved on first.
  const [chip, setChip] = createSignal(createModelChipState())
  const pending = createMemo(() => selectModelChipPending(chip()))
  let timer: ReturnType<typeof setTimeout> | undefined
  let trigger: HTMLButtonElement | undefined

  const dispatch = (event: ModelChipEvent) => {
    const next = transitionModelChip(chip(), event)
    setChip(next.state)
    next.effects.forEach((effect) => {
      if (effect.type === "open") return open(effect.detail)
      clearTimeout(timer)

      if (effect.type === "timer.start")
        timer = setTimeout(() => dispatch({ type: "timed-out", attempt: effect.attempt }), effect.delayMs)
    })
  }

  createEffect(() => {
    if (!props.loading) untrack(() => dispatch({ type: "loaded", mobile: mobile(), dialogOpen: !!dialog.active }))
  })

  createEffect(() => {
    if (mobile() || dialog.active) untrack(() => dispatch({ type: "cancelled" }))
  })

  // Any other press, key or window switch means the user moved on, so the late catalog must not pop the dialog.
  createEffect(() => {
    if (!pending()) return
    const cancel = () => dispatch({ type: "cancelled" })
    makeEventListener(
      document,
      "pointerdown",
      (event) => {
        if (!(event.target instanceof Node && trigger?.contains(event.target))) cancel()
      },
      { capture: true },
    )
    makeEventListener(document, "keydown", cancel, { capture: true })
    makeEventListener(window, "blur", cancel)
  })

  onCleanup(() => dispatch({ type: "disposed" }))

  const content = () => (
    <>
      <span class="flex min-w-0 whitespace-nowrap leading-4">
        <Show when={props.label.provider}>
          {(name) => (
            <>
              <bdi class="min-w-0 shrink-[2] truncate text-v2-text-text-faint">{name()}</bdi>
              <Slash />
              <span class="sr-only">{" / "}</span>
            </>
          )}
        </Show>
        <bdi class="min-w-0 truncate">{props.label.model}</bdi>
      </span>
      <span class="-ml-0.5 -mr-1 flex shrink-0">
        <Icon name="chevron-down" />
      </span>
    </>
  )

  return (
    <Show when={!props.loading || props.preview}>
      <Tooltip
        inactive={mobile()}
        placement="top"
        value={
          <>
            {props.title}
            <Keybind keys={props.keybind} variant="neutral" />
          </>
        }
      >
        {/* While loading, the drawer would open on a catalog that isn't there yet, so the inert chip stands in. */}
        <Show
          when={mobile() && !props.loading}
          fallback={
            <Button
              ref={trigger}
              data-action="composer-model"
              data-control-type="dialog"
              variant="ghost-muted"
              size="normal"
              class="min-w-0 max-w-[60cqw] justify-start ![font-weight:440]"
              classList={{ "animate-in fade-in": shouldAnimate() }}
              style={{ height: "28px" }}
              aria-busy={pending() || undefined}
              onMouseDown={(event: MouseEvent) => event.preventDefault()}
              onClick={(event: MouseEvent) =>
                dispatch({
                  type: "clicked",
                  detail: event.detail,
                  loading: props.loading,
                  mobile: mobile(),
                  dialogOpen: !!dialog.active,
                })
              }
            >
              {content()}
            </Button>
          }
        >
          <ModelSelectorDrawer
            model={props.model}
            trigger={(triggerProps) => (
              <Button
                {...triggerProps}
                variant="ghost-muted"
                size="normal"
                style={{ height: "28px" }}
                class="min-w-0 max-w-[60cqw] justify-start ![font-weight:440]"
                classList={{ "animate-in fade-in": shouldAnimate() }}
                data-action="composer-model"
                data-control-type="drawer"
              >
                {content()}
              </Button>
            )}
            onClose={props.onClose}
          />
        </Show>
      </Tooltip>
    </Show>
  )
}

function DialogSaveWorkflowProfile(props: { readonly onSave: (name: string, description: string) => void }) {
  const dialog = useDialog()
  const language = useLanguage()
  const [name, setName] = createSignal("")
  const [description, setDescription] = createSignal("")

  const submit = () => {
    const clean = name().trim()
    if (!clean) return
    props.onSave(clean, description().trim())
    dialog.close()
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("composer.workflows.saveTitle")}
          description={language.t("composer.workflows.saveDescription")}
        />
      </DialogHeader>
      <DialogBody class="flex flex-col gap-3 px-4 pb-2">
        <TextInput
          type="text"
          appearance="base"
          value={name()}
          onInput={(event) => setName(event.currentTarget.value)}
          placeholder={language.t("composer.workflows.namePlaceholder")}
        />
        <TextInput
          type="text"
          appearance="base"
          value={description()}
          onInput={(event) => setDescription(event.currentTarget.value)}
          placeholder={language.t("composer.workflows.descPlaceholder")}
        />
      </DialogBody>
      <DialogFooter>
        <div class="flex justify-end gap-2">
          <Button size="small" variant="ghost" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </Button>
          <Button size="small" variant="contrast" onClick={submit}>
            {language.t("composer.snippets.save")}
          </Button>
        </div>
      </DialogFooter>
    </Dialog>
  )
}
