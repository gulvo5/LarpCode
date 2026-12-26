import { Badge } from "@opencode/ui/badge"
import {
  BOT_AVATAR_MOODS,
  BOT_AVATAR_SHAPES,
  BotAvatar,
  type BotAvatarMood,
  type BotAvatarShape,
  type BotAvatarState,
} from "@opencode/ui/bot-avatar"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import type { BotInfo, BotPreset, BotVoiceEngine } from "@opencode/client/promise"
import { createEffect, createMemo, createSignal, For, type JSX, on, onCleanup, Show, useContext } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { formatServerError } from "@/runtime/server/errors"
import { useModels } from "@/providers/models/models"
import { LocalContext } from "@/providers/models/selection"
import { useSettingsSurface } from "@/settings/surface"
import { showToast } from "@/shell/notifications/toast"
import { speakBotText } from "@/bots/voice-player"
import { setCachedBots } from "@/bots/store"
import "@/settings/settings.css"
import "./bots.css"

const BOT_COLORS = [
  "#7c3aed",
  "#22c55e",
  "#06b6d4",
  "#f97316",
  "#ec4899",
  "#14b8a6",
  "#eab308",
  "#8b5cf6",
  "#3b82f6",
  "#f43f5e",
] as const

const PREVIEW_STATES: readonly BotAvatarState[] = ["idle", "thinking", "working", "done"]

const SHAPE_LABEL_KEYS = {
  controller: "settings.bots.shape.controller",
  barbell: "settings.bots.shape.barbell",
  mug: "settings.bots.shape.mug",
  lightbulb: "settings.bots.shape.lightbulb",
  chat: "settings.bots.shape.chat",
  sprout: "settings.bots.shape.sprout",
  "watering-can": "settings.bots.shape.watering-can",
  antenna: "settings.bots.shape.antenna",
  cat: "settings.bots.shape.cat",
  owl: "settings.bots.shape.owl",
  rocket: "settings.bots.shape.rocket",
  crown: "settings.bots.shape.crown",
  ghost: "settings.bots.shape.ghost",
  fox: "settings.bots.shape.fox",
  alien: "settings.bots.shape.alien",
  knight: "settings.bots.shape.knight",
} as const satisfies Record<BotAvatarShape, Parameters<ReturnType<typeof useLanguage>["t"]>[0]>

const MOOD_LABEL_KEYS = {
  neutral: "settings.bots.mood.neutral",
  happy: "settings.bots.mood.happy",
  curious: "settings.bots.mood.curious",
  cool: "settings.bots.mood.cool",
  hyped: "settings.bots.mood.hyped",
  love: "settings.bots.mood.love",
  sleepy: "settings.bots.mood.sleepy",
} as const satisfies Record<BotAvatarMood, Parameters<ReturnType<typeof useLanguage>["t"]>[0]>

const VOICE_ENGINES = [
  "system",
  "local",
  "elevenlabs",
  "openai",
  "fish",
  "grok",
  "chatterbox",
] as const satisfies readonly BotVoiceEngine[]

const VOICE_ENGINE_LABEL_KEYS = {
  system: "settings.bots.voiceEngine.system",
  local: "settings.bots.voiceEngine.local",
  elevenlabs: "settings.bots.voiceEngine.elevenlabs",
  openai: "settings.bots.voiceEngine.openai",
  fish: "settings.bots.voiceEngine.fish",
  grok: "settings.bots.voiceEngine.grok",
  chatterbox: "settings.bots.voiceEngine.chatterbox",
} as const satisfies Record<BotVoiceEngine, Parameters<ReturnType<typeof useLanguage>["t"]>[0]>

const PERMISSION_PRESETS = ["full", "auto", "edits", "supervised"] as const

const PERMISSION_LABEL_KEYS = {
  full: "settings.bots.permission.full",
  auto: "settings.bots.permission.auto",
  edits: "settings.bots.permission.edits",
  supervised: "settings.bots.permission.supervised",
} as const satisfies Record<(typeof PERMISSION_PRESETS)[number], Parameters<ReturnType<typeof useLanguage>["t"]>[0]>

const PRESET_TEXT_KEYS = {
  chief: {
    role: "settings.bots.preset.chief.role",
    description: "settings.bots.preset.chief.description",
    sample: "settings.bots.preset.chief.sample",
  },
  assistant: {
    role: "settings.bots.preset.assistant.role",
    description: "settings.bots.preset.assistant.description",
    sample: "settings.bots.preset.assistant.sample",
  },
  scout: {
    role: "settings.bots.preset.scout.role",
    description: "settings.bots.preset.scout.description",
    sample: "settings.bots.preset.scout.sample",
  },
  coder: {
    role: "settings.bots.preset.coder.role",
    description: "settings.bots.preset.coder.description",
    sample: "settings.bots.preset.coder.sample",
  },
  checker: {
    role: "settings.bots.preset.checker.role",
    description: "settings.bots.preset.checker.description",
    sample: "settings.bots.preset.checker.sample",
  },
  writer: {
    role: "settings.bots.preset.writer.role",
    description: "settings.bots.preset.writer.description",
    sample: "settings.bots.preset.writer.sample",
  },
  analyst: {
    role: "settings.bots.preset.analyst.role",
    description: "settings.bots.preset.analyst.description",
    sample: "settings.bots.preset.analyst.sample",
  },
  ops: {
    role: "settings.bots.preset.ops.role",
    description: "settings.bots.preset.ops.description",
    sample: "settings.bots.preset.ops.sample",
  },
  study: {
    role: "settings.bots.preset.study.role",
    description: "settings.bots.preset.study.description",
    sample: "settings.bots.preset.study.sample",
  },
} as const satisfies Record<
  string,
  {
    readonly role: Parameters<ReturnType<typeof useLanguage>["t"]>[0]
    readonly description: Parameters<ReturnType<typeof useLanguage>["t"]>[0]
    readonly sample: Parameters<ReturnType<typeof useLanguage>["t"]>[0]
  }
>

const BOT_CATEGORIES = ["all", "work", "everyday", "writing", "personal"] as const

export function SettingsBots(props: {
  directory?: string
  headerAction?: JSX.Element
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSDK = useServerSDK()
  const data = useData()
  const surface = useSettingsSurface()
  const local = useContext(LocalContext)

  const [bots, setBots] = createSignal<readonly BotInfo[]>([])
  const [presets, setPresets] = createSignal<readonly BotPreset[]>([])
  const [teamMemory, setTeamMemory] = createSignal("")
  const [savingMemory, setSavingMemory] = createSignal(false)
  const [loading, setLoading] = createSignal(true)
  const [busyID, setBusyID] = createSignal<string | undefined>(undefined)
  const [installingTeam, setInstallingTeam] = createSignal(false)
  const [category, setCategory] = createSignal<(typeof BOT_CATEGORIES)[number]>("all")

  const syncAgents = () => {
    const dir = props.directory ?? data.location.default()?.directory
    void data.location.agent.sync(dir ? { directory: dir } : undefined).catch(() => undefined)
  }

  const notifyError = (error: unknown) => {
    showToast({
      variant: "error",
      icon: "circle-exclamation",
      title: language.t("common.error"),
      description: formatServerError(error, language.t),
    })
  }

  const refresh = async () => {
    setLoading(true)

    const [listResult, presetResult, teamMemResult] = await Promise.all([
      serverSDK.api.experimental.bot.list().catch(() => undefined),
      serverSDK.api.experimental.bot.presets().catch(() => undefined),
      serverSDK.api.experimental.bot.teamMemoryGet().catch(() => undefined),
    ])

    if (listResult) {
      setBots(listResult)
      setCachedBots(listResult)
    }

    if (presetResult) setPresets(presetResult)

    if (teamMemResult) setTeamMemory(teamMemResult.content)
    setLoading(false)
  }

  createEffect(() => {
    void refresh()

    const stopBot = serverSDK.event.on("bot.updated", () => {
      void refresh()
      syncAgents()
    })

    const stopMem = serverSDK.event.on("bot.teamMemoryUpdated", () => {
      void serverSDK.api.experimental.bot
        .teamMemoryGet()
        .then((res) => setTeamMemory(res.content))
        .catch(() => undefined)
    })

    onCleanup(() => {
      stopBot()
      stopMem()
    })
  })

  const installedPresetIds = createMemo(() => {
    const set = new Set<string>()

    for (const bot of bots()) {
      if (bot.presetID) set.add(bot.presetID)
      set.add(bot.id)
    }

    return set
  })

  const filteredPresets = createMemo(() => {
    const cat = category()

    if (cat === "all") return presets()

    return presets().filter((preset) => preset.category === cat)
  })

  const handleInstallTeam = async () => {
    setInstallingTeam(true)

    const installed = await serverSDK.api.experimental.bot.installTeam().catch((error: unknown) => {
      notifyError(error)

      return undefined
    })

    if (installed) {
      await refresh()
      syncAgents()
      showToast({
        variant: "success",
        title: language.t("settings.bots.toast.teamInstalled"),
      })
    }

    setInstallingTeam(false)
  }

  const handleInstallPreset = async (preset: BotPreset) => {
    setBusyID(`preset:${preset.id}`)

    const installed = await serverSDK.api.experimental.bot
      .installPreset({ presetID: preset.id })
      .catch((error: unknown) => {
        notifyError(error)

        return undefined
      })

    if (installed) {
      await refresh()
      syncAgents()
      showToast({
        variant: "success",
        title: language.t("settings.bots.toast.installed", { name: preset.name }),
      })
    }

    setBusyID(undefined)
  }

  const handleDelete = async (bot: BotInfo) => {
    setBusyID(`delete:${bot.id}`)

    const removed = await serverSDK.api.experimental.bot
      .remove({ botID: bot.id })
      .then(() => true)
      .catch((error: unknown) => {
        notifyError(error)

        return false
      })

    if (removed) {
      await refresh()
      syncAgents()
      showToast({
        variant: "default",
        title: language.t("settings.bots.toast.removed", { name: bot.name }),
      })
    }

    setBusyID(undefined)
  }

  const handleSaveTeamMemory = async () => {
    setSavingMemory(true)

    const saved = await serverSDK.api.experimental.bot
      .teamMemorySet({ content: teamMemory() })
      .catch((error: unknown) => {
        notifyError(error)

        return undefined
      })

    if (saved) {
      setTeamMemory(saved.content)
      showToast({ variant: "success", title: language.t("settings.bots.teamMemory.saved") })
    }

    setSavingMemory(false)
  }

  const openEditor = (bot?: BotInfo) => {
    void dialog.show(() => (
      <DialogBotEditor
        bot={bot}
        onSaved={() => {
          void refresh()
          syncAgents()
        }}
      />
    ))
  }

  const openYamlDialog = () => {
    void dialog.show(() => (
      <DialogTeamYaml
        onImported={() => {
          void refresh()
          syncAgents()
        }}
      />
    ))
  }

  const startDirectChat = (bot: BotInfo) => {
    syncAgents()

    if (local) local.agent.set(bot.id)
    surface.close()
  }

  return (
    <>
      <div class="settings-tab-header">
        <div class="flex min-w-0 flex-col gap-1">
          <h2 class="settings-tab-title">{language.t("settings.bots.title")}</h2>
          <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.bots.description")}</span>
        </div>
        <div class="settings-tab-header-actions">
          <Button size="normal" variant="ghost" icon="download" onClick={openYamlDialog}>
            {language.t("settings.bots.yaml.export")}
          </Button>
          <Button
            size="normal"
            variant="neutral"
            icon="brain"
            disabled={installingTeam()}
            onClick={() => void handleInstallTeam()}
          >
            {language.t("settings.bots.action.installTeam")}
          </Button>
          <Button size="normal" variant="contrast" icon="plus" onClick={() => openEditor(undefined)}>
            {language.t("settings.bots.action.create")}
          </Button>
          {props.headerAction}
        </div>
      </div>

      <div class="settings-tab-body flex flex-col gap-6">
        <section class="bots-section">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-13-medium text-v2-text-text-strong">
              {language.t("settings.bots.roster.title")} ({bots().length})
            </h3>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.bots.roster.hint")}</span>
          </div>

          <Show
            when={!loading() && bots().length > 0}
            fallback={
              <div class="rounded-lg border border-dashed border-v2-border-border-muted bg-v2-background-bg-layer-01 p-5 text-center">
                <p class="text-13-medium text-v2-text-text-base">{language.t("settings.bots.empty.title")}</p>
                <p class="mt-1 text-12-regular text-v2-text-text-muted">{language.t("settings.bots.empty.description")}</p>
                <div class="mt-4 flex flex-wrap justify-center gap-2">
                  <Button
                    size="small"
                    variant="contrast"
                    icon="brain"
                    disabled={installingTeam()}
                    onClick={() => void handleInstallTeam()}
                  >
                    {language.t("settings.bots.action.installTeam")}
                  </Button>
                  <Button size="small" variant="neutral" icon="plus" onClick={() => openEditor(undefined)}>
                    {language.t("settings.bots.action.create")}
                  </Button>
                </div>
              </div>
            }
          >
            <div class="bots-grid">
              <For each={bots()}>
                {(bot) => (
                  <div class="bot-card">
                    <div class="flex flex-col gap-2">
                      <div class="bot-card-top">
                        <BotAvatar
                          name={bot.name}
                          shape={bot.avatar as BotAvatarShape | undefined}
                          mood={bot.mood as BotAvatarMood | undefined}
                          color={bot.color}
                          chief={bot.chiefOfStaff}
                          interactive
                          size={52}
                        />
                        <div class="flex min-w-0 flex-1 flex-col">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span class="text-13-medium text-v2-text-text-strong">{bot.name}</span>
                            <Badge variant="neutral">@{bot.handle}</Badge>
                            <Show when={bot.chiefOfStaff}>
                              <Badge variant="accent">{language.t("settings.bots.badge.chief")}</Badge>
                            </Show>
                          </div>
                          <span class="text-11-regular text-v2-text-text-muted">{bot.role}</span>
                        </div>
                      </div>
                      <p class="line-clamp-2 text-12-regular leading-4 text-v2-text-text-base">{bot.description}</p>
                      <div class="flex flex-wrap items-center gap-1.5 text-11-regular text-v2-text-text-muted">
                        <span>
                          {bot.model ? `${bot.model.providerID}/${bot.model.id}` : language.t("settings.bots.modelInherit")}
                        </span>
                        <span>·</span>
                        <span>{bot.permissionMode}</span>
                        <Show when={bot.voice?.engine}>
                          <span>· {bot.voice?.engine}</span>
                        </Show>
                        <Show when={bot.memory?.trim()}>
                          <span>· {language.t("settings.bots.badge.hasMemory")}</span>
                        </Show>
                      </div>
                    </div>
                    <div class="flex flex-wrap items-center justify-between gap-2 border-t border-v2-border-border-muted pt-2.5">
                      <div class="flex items-center gap-1.5">
                        <Button size="small" variant="neutral" icon="pencil-line" onClick={() => openEditor(bot)}>
                          {language.t("settings.bots.action.edit")}
                        </Button>
                        <Button
                          size="small"
                          variant="ghost"
                          icon="trash"
                          disabled={busyID() === `delete:${bot.id}`}
                          onClick={() => void handleDelete(bot)}
                        >
                          {language.t("common.delete")}
                        </Button>
                      </div>
                      <Show when={local}>
                        <Button size="small" variant="contrast" onClick={() => startDirectChat(bot)}>
                          {language.t("settings.bots.action.chat")}
                        </Button>
                      </Show>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </section>

        <section class="bots-section rounded-xl border border-v2-border-border-base bg-v2-background-bg-layer-01 p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-col gap-0.5">
              <h3 class="text-13-medium text-v2-text-text-strong">{language.t("settings.bots.teamMemory.title")}</h3>
              <span class="text-11-regular text-v2-text-text-muted">
                {language.t("settings.bots.teamMemory.description")}
              </span>
            </div>
            <Button
              size="small"
              variant="neutral"
              icon="check"
              disabled={savingMemory()}
              onClick={() => void handleSaveTeamMemory()}
            >
              {language.t("settings.bots.teamMemory.save")}
            </Button>
          </div>
          <textarea
            class="bot-textarea !min-h-[78px]"
            value={teamMemory()}
            placeholder={language.t("settings.bots.teamMemory.placeholder")}
            onInput={(event) => setTeamMemory(event.currentTarget.value)}
          />
        </section>

        <section class="bots-section">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-col">
              <h3 class="text-13-medium text-v2-text-text-strong">{language.t("settings.bots.presets.title")}</h3>
              <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.bots.presets.description")}</span>
            </div>
            <div class="flex flex-wrap gap-1">
              <For each={BOT_CATEGORIES}>
                {(cat) => (
                  <Button
                    size="small"
                    variant={category() === cat ? "contrast" : "ghost-muted"}
                    onClick={() => setCategory(cat)}
                  >
                    {language.t(`settings.bots.category.${cat}`)}
                  </Button>
                )}
              </For>
            </div>
          </div>

          <div class="bots-grid">
            <For each={filteredPresets()}>
              {(preset) => {
                const installed = () => installedPresetIds().has(preset.id)

                const localized = () =>
                  preset.id in PRESET_TEXT_KEYS
                    ? PRESET_TEXT_KEYS[preset.id as keyof typeof PRESET_TEXT_KEYS]
                    : undefined

                const presetRole = () => (localized() ? language.t(localized()!.role) : preset.role)

                const presetDescription = () =>
                  localized() ? language.t(localized()!.description) : preset.description

                const presetSample = () => {
                  const raw = preset.tryAsking[0]

                  if (!raw) return undefined

                  return localized() ? language.t(localized()!.sample) : raw
                }

                return (
                  <div class="bot-card">
                    <div class="flex flex-col gap-2">
                      <div class="bot-card-top">
                        <BotAvatar
                          name={preset.name}
                          shape={preset.avatar as BotAvatarShape | undefined}
                          mood={preset.mood as BotAvatarMood | undefined}
                          color={preset.color}
                          chief={preset.chiefOfStaff}
                          interactive
                          size={48}
                        />
                        <div class="flex min-w-0 flex-1 flex-col">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span class="text-13-medium text-v2-text-text-strong">{preset.name}</span>
                            <Badge variant="neutral">@{preset.handle}</Badge>
                          </div>
                          <span class="text-11-regular text-v2-text-text-muted">{presetRole()}</span>
                        </div>
                      </div>
                      <p class="line-clamp-2 text-12-regular leading-4 text-v2-text-text-base">{presetDescription()}</p>
                      <Show when={presetSample()}>
                        {(sample) => (
                          <span class="truncate text-11-regular text-v2-text-text-muted">“{sample()}”</span>
                        )}
                      </Show>
                    </div>
                    <div class="flex items-center justify-end border-t border-v2-border-border-muted pt-2.5">
                      <Button
                        size="small"
                        variant={installed() ? "ghost-muted" : "neutral"}
                        disabled={installed() || busyID() === `preset:${preset.id}`}
                        icon={installed() ? "check" : "plus"}
                        onClick={() => void handleInstallPreset(preset)}
                      >
                        {language.t(installed() ? "settings.bots.action.installed" : "settings.bots.action.install")}
                      </Button>
                    </div>
                  </div>
                )
              }}
            </For>
          </div>
        </section>
      </div>
    </>
  )
}

export function DialogTeamYaml(props: { readonly onImported?: () => void }) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSDK = useServerSDK()

  const [yaml, setYaml] = createSignal("")
  const [replaceMode, setReplaceMode] = createSignal(false)
  const [busy, setBusy] = createSignal(false)

  createEffect(() => {
    void serverSDK.api.experimental.bot
      .exportYaml()
      .then((res) => setYaml(res.yaml))
      .catch(() => undefined)
  })

  const copyYaml = () => {
    void navigator.clipboard?.writeText(yaml())
    showToast({ variant: "success", title: language.t("settings.bots.yaml.copied") })
  }

  const downloadYaml = () => {
    const blob = new Blob([yaml()], { type: "text/yaml;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = "team.yaml"
    link.click()
    URL.revokeObjectURL(url)
  }

  const importNow = async () => {
    const content = yaml().trim()

    if (!content) return
    setBusy(true)

    const imported = await serverSDK.api.experimental.bot
      .importYaml({ yaml: content, mode: replaceMode() ? "replace" : "merge" })
      .catch((error: unknown) => {
        showToast({
          variant: "error",
          icon: "circle-exclamation",
          title: language.t("common.error"),
          description: formatServerError(error, language.t),
        })

        return undefined
      })

    setBusy(false)

    if (!imported) return
    showToast({
      variant: "success",
      title: language.t("settings.bots.yaml.imported", { count: imported.length }),
    })
    props.onImported?.()
    dialog.close()
  }

  return (
    <Dialog size="large" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("settings.bots.yaml.title")}
          description={language.t("settings.bots.yaml.description")}
        />
      </DialogHeader>
      <DialogBody class="flex flex-col gap-3 px-5 py-2">
        <textarea
          class="bot-textarea !min-h-[260px] font-mono text-12-regular"
          value={yaml()}
          onInput={(event) => setYaml(event.currentTarget.value)}
        />
        <label class="flex items-center gap-2 text-12-regular text-v2-text-text-base">
          <Switch checked={replaceMode()} onChange={setReplaceMode} />
          {language.t("settings.bots.yaml.replaceMode")}
        </label>
      </DialogBody>
      <DialogFooter>
        <div class="flex w-full flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <Button size="small" variant="ghost" icon="copy" onClick={copyYaml}>
              {language.t("settings.bots.yaml.copy")}
            </Button>
            <Button size="small" variant="ghost" icon="download" onClick={downloadYaml}>
              {language.t("settings.bots.yaml.download")}
            </Button>
          </div>
          <div class="flex items-center gap-2">
            <Button size="small" variant="ghost" onClick={() => dialog.close()}>
              {language.t("common.cancel")}
            </Button>
            <Button
              size="small"
              variant="contrast"
              icon="check"
              disabled={busy() || !yaml().trim()}
              onClick={() => void importNow()}
            >
              {language.t("settings.bots.yaml.importBtn")}
            </Button>
          </div>
        </div>
      </DialogFooter>
    </Dialog>
  )
}

export function DialogBotEditor(props: {
  readonly bot?: BotInfo
  readonly onSaved?: (bot: BotInfo) => void
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSDK = useServerSDK()
  const models = useModels()

  const editing = Boolean(props.bot)
  const [name, setName] = createSignal(props.bot?.name ?? "")
  const [handle, setHandle] = createSignal(props.bot?.handle ?? "")
  const [role, setRole] = createSignal(props.bot?.role ?? "")
  const [description, setDescription] = createSignal(props.bot?.description ?? "")
  const [instructions, setInstructions] = createSignal(props.bot?.instructions ?? "")
  const [memory, setMemory] = createSignal(props.bot?.memory ?? "")
  const [color, setColor] = createSignal(props.bot?.color ?? BOT_COLORS[0])
  const [avatar, setAvatar] = createSignal<BotAvatarShape>((props.bot?.avatar as BotAvatarShape | undefined) ?? "antenna")

  const [mood, setMood] = createSignal<BotAvatarMood>(
    (props.bot?.mood as BotAvatarMood | undefined) ?? (editing ? "neutral" : "happy"),
  )

  const [previewState, setPreviewState] = createSignal<BotAvatarState>("idle")

  const randomizeAvatar = () => {
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)] ?? items[0]
    setAvatar(pick(BOT_AVATAR_SHAPES))
    setMood(pick(BOT_AVATAR_MOODS))
    setColor(pick(BOT_COLORS))
  }

  const [permissionMode, setPermissionMode] = createSignal<(typeof PERMISSION_PRESETS)[number]>(
    props.bot?.permissionMode ?? "full",
  )

  const [chiefOfStaff, setChiefOfStaff] = createSignal(props.bot?.chiefOfStaff ?? false)
  const [mode, setMode] = createSignal<"all" | "subagent">(props.bot?.mode === "subagent" ? "subagent" : "all")

  const [modelKey, setModelKey] = createSignal(
    props.bot?.model ? `${props.bot.model.providerID}/${props.bot.model.id}` : "",
  )

  const [voiceEngine, setVoiceEngine] = createSignal<BotVoiceEngine>(props.bot?.voice?.engine ?? "system")
  const [voiceName, setVoiceName] = createSignal(props.bot?.voice?.voice ?? "")
  const [voiceModel, setVoiceModel] = createSignal(props.bot?.voice?.model ?? "")
  const [voiceRate, setVoiceRate] = createSignal(props.bot?.voice?.rate ? String(props.bot.voice.rate) : "1.0")
  const [voiceEndpoint, setVoiceEndpoint] = createSignal(props.bot?.voice?.endpoint ?? "")
  const [voiceApiKey, setVoiceApiKey] = createSignal(props.bot?.voice?.apiKey ?? "")
  const [voiceResetKey, setVoiceResetKey] = createSignal(false)
  const [voiceAutoSpeak, setVoiceAutoSpeak] = createSignal(props.bot?.voice?.autoSpeak ?? false)
  const [voiceOptions, setVoiceOptions] = createSignal<readonly { id: string; name: string; hint?: string }[]>([])
  const [voiceModelsList, setVoiceModelsList] = createSignal<readonly string[]>([])
  const [detectedLocalEndpoint, setDetectedLocalEndpoint] = createSignal<string | undefined>(undefined)
  const [loadingVoices, setLoadingVoices] = createSignal(false)
  const [applyingKeyAll, setApplyingKeyAll] = createSignal(false)
  const [saving, setSaving] = createSignal(false)

  const loadVoices = async (engine = voiceEngine()) => {
    setLoadingVoices(true)

    const res = await serverSDK.api.experimental.bot
      .ttsVoices({
        engine,
        ...(props.bot?.id ? { botID: props.bot.id } : {}),
        ...(voiceEndpoint().trim() ? { endpoint: voiceEndpoint().trim() } : {}),
        ...(voiceApiKey().trim() ? { apiKey: voiceApiKey().trim() } : {}),
      })
      .catch(() => undefined)

    setLoadingVoices(false)

    if (!res) return
    setVoiceOptions(res.voices)
    setVoiceModelsList(res.models ?? [])
    setDetectedLocalEndpoint(res.detectedEndpoint)
  }

  createEffect(
    on(voiceEngine, (engine) => {
      void loadVoices(engine)
    }),
  )

  const modelChoices = createMemo(() => {
    const list = models
      .list()
      .filter((item) => item.capabilities.output.text)
      .map((item) => ({
        key: `${item.provider.id}/${item.id}`,
        label: `${item.provider.name} / ${item.name}`,
      }))

    const currentKey = modelKey()

    if (currentKey && !list.some((item) => item.key === currentKey)) {
      return [{ key: currentKey, label: currentKey }, ...list]
    }

    return list
  })

  const builtVoice = () => {
    const parsedRate = Number.parseFloat(voiceRate())
    const keyTrimmed = voiceApiKey().trim()
    const keepConfigured = Boolean(props.bot?.voice?.apiKeyConfigured) && !voiceResetKey()

    return {
      engine: voiceEngine(),
      ...(voiceName().trim() ? { voice: voiceName().trim() } : {}),
      ...(voiceModel().trim() ? { model: voiceModel().trim() } : {}),
      ...(Number.isFinite(parsedRate) && parsedRate >= 0.5 && parsedRate <= 2.5 ? { rate: parsedRate } : {}),
      autoSpeak: voiceAutoSpeak(),
      ...(voiceEndpoint().trim() ? { endpoint: voiceEndpoint().trim() } : {}),
      ...(keyTrimmed ? { apiKey: keyTrimmed } : {}),
      apiKeyConfigured: keyTrimmed.length > 0 || keepConfigured,
    }
  }

  const applyKeyToAllBots = async () => {
    const key = voiceApiKey().trim()

    if (!key) return
    setApplyingKeyAll(true)
    const roster = await serverSDK.api.experimental.bot.list().catch(() => [])
    let updatedCount = 0
    const engine = voiceEngine()
    const endpoint = voiceEndpoint().trim() || undefined

    for (const member of roster) {
      const nextVoice = {
        engine,
        ...(member.voice?.voice ? { voice: member.voice.voice } : {}),
        ...(voiceModel().trim() ? { model: voiceModel().trim() } : member.voice?.model ? { model: member.voice.model } : {}),
        ...(member.voice?.rate ? { rate: member.voice.rate } : {}),
        autoSpeak: member.voice?.autoSpeak ?? false,
        ...(endpoint ? { endpoint } : member.voice?.endpoint ? { endpoint: member.voice.endpoint } : {}),
        apiKey: key,
        apiKeyConfigured: true,
      }

      const saved = await serverSDK.api.experimental.bot
        .update({ botID: member.id, voice: nextVoice })
        .catch(() => undefined)

      if (saved) updatedCount += 1
    }

    setApplyingKeyAll(false)
    showToast({
      variant: "success",
      title: language.t("settings.bots.field.voiceKeyAppliedAll", { count: updatedCount }),
    })
  }

  const testVoice = () => {
    const isRu = language.locale().startsWith("ru")

    const sample = isRu
      ? `${name().trim() || "Бот"} на связи. ${role().trim() || "Готов к работе и голосовому общению."}`
      : `${name().trim() || "Bot"} ready. ${role().trim() || "Let's get to work."}`

    void speakBotText({
      sdk: serverSDK,
      messageID: "voice-preview",
      agentID: props.bot?.id,
      text: sample,
      voiceConfig: builtVoice(),
      notifyOnError: true,
    })
  }

  const save = async (event: SubmitEvent) => {
    event.preventDefault()
    const cleanName = name().trim()

    if (!cleanName) return
    setSaving(true)

    const rawModel = modelKey().trim()
    const slash = rawModel.indexOf("/")
    const parsedProvider = slash > 0 ? rawModel.slice(0, slash) : ""
    const parsedModel = slash > 0 ? rawModel.slice(slash + 1) : ""

    const keepVariant =
      props.bot?.model?.providerID === parsedProvider &&
      props.bot?.model?.id === parsedModel &&
      props.bot?.model?.variant
        ? props.bot.model.variant
        : undefined

    const selectedModel =
      slash > 0
        ? {
            providerID: parsedProvider,
            id: parsedModel,
            ...(keepVariant ? { variant: keepVariant } : {}),
          }
        : undefined

    const voicePayload = builtVoice()

    const operation =
      editing && props.bot
        ? serverSDK.api.experimental.bot.update({
            botID: props.bot.id,
            name: cleanName,
            handle: handle().trim() || undefined,
            role: role().trim() || undefined,
            description: description().trim(),
            instructions: instructions().trim(),
            color: color(),
            avatar: avatar(),
            mood: mood(),
            voice: voicePayload,
            permissionMode: permissionMode(),
            mode: mode(),
            chiefOfStaff: chiefOfStaff(),
            memory: memory(),
            ...(selectedModel ? { model: selectedModel } : { clearModel: true }),
          })
        : serverSDK.api.experimental.bot.create({
            name: cleanName,
            handle: handle().trim() || undefined,
            role: role().trim() || undefined,
            description: description().trim() || undefined,
            instructions: instructions().trim() || undefined,
            color: color(),
            avatar: avatar(),
            mood: mood(),
            voice: voicePayload,
            permissionMode: permissionMode(),
            mode: mode(),
            chiefOfStaff: chiefOfStaff(),
            memory: memory().trim() || undefined,
            ...(selectedModel ? { model: selectedModel } : {}),
          })

    const saved = await operation.catch((error: unknown) => {
      showToast({
        variant: "error",
        icon: "circle-exclamation",
        title: language.t("common.error"),
        description: formatServerError(error, language.t),
      })

      return undefined
    })

    setSaving(false)

    if (!saved) return
    props.onSaved?.(saved)
    dialog.close()
  }

  return (
    <Dialog size="large" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t(editing ? "settings.bots.editor.editTitle" : "settings.bots.editor.createTitle")}
          description={language.t("settings.bots.editor.description")}
        />
      </DialogHeader>
      <form onSubmit={(event) => void save(event)}>
        <DialogBody class="flex max-h-[70vh] flex-col gap-3 overflow-y-auto px-5 py-2">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
              {language.t("settings.bots.field.name")}
              <TextInput
                appearance="base"
                value={name()}
                placeholder="Scout"
                onInput={(event) => setName(event.currentTarget.value)}
                required
              />
            </label>
            <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
              {language.t("settings.bots.field.handle")}
              <TextInput
                appearance="base"
                value={handle()}
                placeholder="scout"
                onInput={(event) => setHandle(event.currentTarget.value)}
              />
            </label>
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
              {language.t("settings.bots.field.role")}
              <TextInput
                appearance="base"
                value={role()}
                placeholder="Researcher / Coding partner"
                onInput={(event) => setRole(event.currentTarget.value)}
              />
            </label>
            <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
              {language.t("settings.bots.field.model")}
              <select
                class="bot-select"
                value={modelKey()}
                onChange={(event) => setModelKey(event.currentTarget.value)}
              >
                <option value="">{language.t("settings.bots.modelInherit")}</option>
                <For each={modelChoices()}>
                  {(opt) => <option value={opt.key}>{opt.label}</option>}
                </For>
              </select>
            </label>
          </div>

          <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
            {language.t("settings.bots.field.description")}
            <TextInput
              appearance="base"
              value={description()}
              placeholder={language.t("settings.bots.field.descriptionPlaceholder")}
              onInput={(event) => setDescription(event.currentTarget.value)}
            />
          </label>

          <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
            {language.t("settings.bots.field.instructions")}
            <textarea
              class="bot-textarea"
              value={instructions()}
              placeholder={language.t("settings.bots.field.instructionsPlaceholder")}
              onInput={(event) => setInstructions(event.currentTarget.value)}
            />
          </label>

          <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
            {language.t("settings.bots.field.memory")}
            <textarea
              class="bot-textarea !min-h-[64px]"
              value={memory()}
              placeholder={language.t("settings.bots.field.memoryPlaceholder")}
              onInput={(event) => setMemory(event.currentTarget.value)}
            />
          </label>

          <div class="flex flex-col gap-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-12-medium text-v2-text-text-strong">{language.t("settings.bots.field.avatar")}</span>
              <Button type="button" size="small" variant="neutral" icon="sparkles" onClick={randomizeAvatar}>
                {language.t("settings.bots.field.avatarRandom")}
              </Button>
            </div>
            <div class="bot-avatar-studio">
              <div class="bot-studio-stage" style={{ "--bot-stage-color": color() }}>
                <button
                  type="button"
                  class="flex cursor-pointer items-center justify-center rounded-full p-1 transition-transform hover:scale-105"
                  onClick={() => {
                    const idx = PREVIEW_STATES.indexOf(previewState())
                    setPreviewState(PREVIEW_STATES[(idx + 1) % PREVIEW_STATES.length] ?? "idle")
                  }}
                  aria-label={language.t("settings.bots.field.avatarPreviewState")}
                >
                  <BotAvatar
                    name={name() || avatar()}
                    shape={avatar()}
                    mood={mood()}
                    state={previewState()}
                    color={color()}
                    chief={chiefOfStaff()}
                    interactive
                    size={96}
                  />
                </button>
                <div class="flex flex-col items-center gap-1.5">
                  <span class="text-11-medium text-v2-text-text-strong">
                    {language.t(SHAPE_LABEL_KEYS[avatar()])} · {language.t(MOOD_LABEL_KEYS[mood()])}
                  </span>
                  <div class="flex flex-wrap justify-center gap-1">
                    <For each={PREVIEW_STATES}>
                      {(st) => (
                        <button
                          type="button"
                          class="bot-mood-pill"
                          data-selected={previewState() === st}
                          onClick={() => setPreviewState(st)}
                        >
                          {st}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </div>

              <div class="flex min-w-0 flex-col gap-3">
                <div class="bot-avatar-grid">
                  <For each={BOT_AVATAR_SHAPES}>
                    {(shape) => (
                      <button
                        type="button"
                        class="bot-avatar-choice"
                        data-selected={avatar() === shape}
                        onClick={() => setAvatar(shape)}
                        aria-label={language.t(SHAPE_LABEL_KEYS[shape])}
                      >
                        <BotAvatar
                          name={name() || shape}
                          shape={shape}
                          mood={mood()}
                          color={color()}
                          size={38}
                        />
                        <span class="max-w-full truncate text-[10px] leading-tight text-v2-text-text-muted">
                          {language.t(SHAPE_LABEL_KEYS[shape])}
                        </span>
                      </button>
                    )}
                  </For>
                </div>

                <div class="flex flex-col gap-1.5">
                  <span class="text-11-medium text-v2-text-text-muted">
                    {language.t("settings.bots.field.avatarMood")}
                  </span>
                  <div class="flex flex-wrap gap-1.5">
                    <For each={BOT_AVATAR_MOODS}>
                      {(item) => (
                        <button
                          type="button"
                          class="bot-mood-pill"
                          data-selected={mood() === item}
                          onClick={() => setMood(item)}
                        >
                          <BotAvatar shape={avatar()} mood={item} name={item} color={color()} size={22} />
                          <span>{language.t(MOOD_LABEL_KEYS[item])}</span>
                        </button>
                      )}
                    </For>
                  </div>
                </div>

                <div class="flex flex-col gap-1.5">
                  <span class="text-11-medium text-v2-text-text-muted">
                    {language.t("settings.bots.field.color")}
                  </span>
                  <div class="flex flex-wrap items-center gap-2 py-0.5">
                    <For each={BOT_COLORS}>
                      {(swatch) => (
                        <button
                          type="button"
                          class="bot-color-swatch"
                          data-selected={color().toLowerCase() === swatch.toLowerCase()}
                          style={{ background: swatch }}
                          onClick={() => setColor(swatch)}
                          aria-label={swatch}
                        />
                      )}
                    </For>
                    <label class="bot-color-custom" title={color()}>
                      <input
                        type="color"
                        value={color()}
                        onInput={(event) => setColor(event.currentTarget.value)}
                      />
                    </label>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-2 rounded-lg border border-v2-border-border-muted p-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-12-medium text-v2-text-text-strong">
                {language.t("settings.bots.field.voiceSection")}
              </span>
              <div class="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  disabled={loadingVoices()}
                  onClick={() => void loadVoices()}
                >
                  {loadingVoices()
                    ? language.t("settings.bots.field.voiceLoading")
                    : voiceEngine() === "local" || voiceEngine() === "chatterbox"
                      ? language.t("settings.bots.field.localProbe")
                      : language.t("settings.bots.field.voiceRefresh")}
                </Button>
                <Button type="button" size="small" variant="neutral" icon="waveform" onClick={testVoice}>
                  {language.t("settings.bots.field.voiceTest")}
                </Button>
              </div>
            </div>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label class="flex flex-col gap-1 text-11-medium text-v2-text-text-base">
                {language.t("settings.bots.field.voiceEngine")}
                <select
                  class="bot-select"
                  value={voiceEngine()}
                  onChange={(event) => setVoiceEngine(event.currentTarget.value as BotVoiceEngine)}
                >
                  <For each={VOICE_ENGINES}>
                    {(engine) => <option value={engine}>{language.t(VOICE_ENGINE_LABEL_KEYS[engine])}</option>}
                  </For>
                </select>
              </label>
              <label class="flex flex-col gap-1 text-11-medium text-v2-text-text-base">
                {language.t("settings.bots.field.voiceName")}
                <TextInput
                  appearance="base"
                  value={voiceName()}
                  placeholder={
                    voiceEngine() === "elevenlabs"
                      ? "21m00Tcm4TlvDq8ikWAM (Rachel)"
                      : voiceEngine() === "local"
                        ? "af_heart / am_adam / Microsoft Irina"
                        : "Microsoft Irina / alloy / eve"
                  }
                  onInput={(event) => setVoiceName(event.currentTarget.value)}
                />
              </label>
              <label class="flex flex-col gap-1 text-11-medium text-v2-text-text-base">
                {language.t("settings.bots.field.voiceRate")}
                <TextInput
                  appearance="base"
                  value={voiceRate()}
                  placeholder="1.0"
                  onInput={(event) => setVoiceRate(event.currentTarget.value)}
                />
              </label>
            </div>
            <Show when={voiceOptions().length > 0 || voiceModelsList().length > 0}>
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Show when={voiceOptions().length > 0}>
                  <label class="flex flex-col gap-1 text-11-medium text-v2-text-text-base">
                    {language.t("settings.bots.field.voicePresetSelect")}
                    <select
                      class="bot-select"
                      value={voiceName()}
                      onChange={(event) => {
                        const val = event.currentTarget.value

                        if (val) setVoiceName(val)
                      }}
                    >
                      <option value="">{language.t("settings.bots.field.voicePresetSelect")}</option>
                      <For each={voiceOptions()}>
                        {(opt) => (
                          <option value={opt.id}>
                            {opt.name}
                            {opt.hint ? ` (${opt.hint})` : ""}
                          </option>
                        )}
                      </For>
                    </select>
                  </label>
                </Show>
                <Show when={voiceModelsList().length > 0 && voiceEngine() !== "system"}>
                  <label class="flex flex-col gap-1 text-11-medium text-v2-text-text-base">
                    {language.t("settings.bots.field.voiceModel")}
                    <select
                      class="bot-select"
                      value={voiceModel() || voiceModelsList()[0] || ""}
                      onChange={(event) => setVoiceModel(event.currentTarget.value)}
                    >
                      <For each={voiceModelsList()}>
                        {(mod) => <option value={mod}>{mod}</option>}
                      </For>
                    </select>
                  </label>
                </Show>
              </div>
            </Show>
            <Show when={voiceEngine() === "local" || voiceEngine() === "chatterbox"}>
              <div class="flex flex-col gap-1.5 rounded-md border border-v2-border-border-muted px-2.5 py-2">
                <div class="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    class="rounded border border-v2-border-border-muted px-2 py-0.5 text-[11px] hover:bg-v2-background-bg-layer-02"
                    onClick={() => {
                      setVoiceEndpoint("http://127.0.0.1:8880/v1")

                      if (!voiceName().trim()) setVoiceName("af_heart")
                      void loadVoices("local")
                    }}
                  >
                    Kokoro (:8880)
                  </button>
                  <button
                    type="button"
                    class="rounded border border-v2-border-border-muted px-2 py-0.5 text-[11px] hover:bg-v2-background-bg-layer-02"
                    onClick={() => {
                      setVoiceEndpoint("http://127.0.0.1:8004/v1")
                      void loadVoices(voiceEngine())
                    }}
                  >
                    Chatterbox (:8004)
                  </button>
                  <button
                    type="button"
                    class="rounded border border-v2-border-border-muted px-2 py-0.5 text-[11px] hover:bg-v2-background-bg-layer-02"
                    onClick={() => {
                      setVoiceEndpoint("http://127.0.0.1:8000/v1")
                      void loadVoices(voiceEngine())
                    }}
                  >
                    OpenedAI / XTTS (:8000)
                  </button>
                  <button
                    type="button"
                    class="rounded border border-v2-border-border-muted px-2 py-0.5 text-[11px] hover:bg-v2-background-bg-layer-02"
                    onClick={() => {
                      setVoiceEndpoint("http://127.0.0.1:5000")
                      void loadVoices(voiceEngine())
                    }}
                  >
                    Piper (:5000)
                  </button>
                </div>
                <p
                  class="text-[11px]"
                  classList={{
                    "text-emerald-400": Boolean(detectedLocalEndpoint()),
                    "text-v2-text-text-muted": !detectedLocalEndpoint(),
                  }}
                >
                  {detectedLocalEndpoint()
                    ? language.t("settings.bots.field.localDetected", { endpoint: detectedLocalEndpoint()! })
                    : language.t("settings.bots.field.localFallback")}
                </p>
              </div>
            </Show>
            <Show when={voiceEngine() !== "system"}>
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label class="flex flex-col gap-1 text-11-medium text-v2-text-text-base">
                  {language.t("settings.bots.field.voiceEndpoint")}
                  <TextInput
                    appearance="base"
                    value={voiceEndpoint()}
                    placeholder={
                      voiceEngine() === "elevenlabs"
                        ? "https://api.elevenlabs.io"
                        : voiceEngine() === "local"
                          ? "http://127.0.0.1:8880/v1"
                          : "https://..."
                    }
                    onInput={(event) => setVoiceEndpoint(event.currentTarget.value)}
                  />
                </label>
                <label class="flex flex-col gap-1 text-11-medium text-v2-text-text-base">
                  <span class="flex items-center justify-between gap-2">
                    <span>{language.t("settings.bots.field.voiceApiKey")}</span>
                    <Show when={props.bot?.voice?.apiKeyConfigured && !voiceResetKey() && !voiceApiKey().trim()}>
                      <button
                        type="button"
                        class="text-[10px] text-v2-text-text-muted underline hover:text-v2-text-text-strong"
                        onClick={() => setVoiceResetKey(true)}
                      >
                        {language.t("settings.bots.field.voiceKeyConfigured")}
                      </button>
                    </Show>
                  </span>
                  <TextInput
                    appearance="base"
                    type="password"
                    value={voiceApiKey()}
                    placeholder={
                      props.bot?.voice?.apiKeyConfigured && !voiceResetKey()
                        ? "•••••••• (saved)"
                        : voiceEngine() === "elevenlabs"
                          ? "sk_..."
                          : "sk-..."
                    }
                    onInput={(event) => {
                      setVoiceResetKey(false)
                      setVoiceApiKey(event.currentTarget.value)
                    }}
                  />
                </label>
              </div>
              <Show when={voiceEngine() === "elevenlabs" && voiceApiKey().trim().length > 0}>
                <div class="flex justify-end">
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    disabled={applyingKeyAll()}
                    onClick={() => void applyKeyToAllBots()}
                  >
                    {language.t("settings.bots.field.voiceApplyKeyAll")}
                  </Button>
                </div>
              </Show>
            </Show>
            <label class="flex items-center gap-2 text-12-regular text-v2-text-text-base">
              <Switch checked={voiceAutoSpeak()} onChange={setVoiceAutoSpeak} />
              {language.t("settings.bots.field.voiceAutoSpeak")}
            </label>
          </div>

          <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
            {language.t("settings.bots.field.permissions")}
            <select
              class="bot-select"
              value={permissionMode()}
              onChange={(event) =>
                setPermissionMode(event.currentTarget.value as (typeof PERMISSION_PRESETS)[number])
              }
            >
              <For each={PERMISSION_PRESETS}>
                {(preset) => <option value={preset}>{language.t(PERMISSION_LABEL_KEYS[preset])}</option>}
              </For>
            </select>
          </label>

          <div class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-v2-border-border-muted px-3 py-2">
            <div class="flex items-center gap-3">
              <Switch checked={chiefOfStaff()} onChange={setChiefOfStaff} />
              <div class="flex flex-col">
                <span class="text-12-medium text-v2-text-text-strong">{language.t("settings.bots.field.chief")}</span>
                <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.bots.field.chiefHint")}</span>
              </div>
            </div>
            <label class="flex items-center gap-2 text-12-regular text-v2-text-text-base">
              <input
                type="checkbox"
                checked={mode() === "subagent"}
                onChange={(event) => setMode(event.currentTarget.checked ? "subagent" : "all")}
              />
              {language.t("settings.bots.field.subagentOnly")}
            </label>
          </div>
        </DialogBody>
        <DialogFooter>
          <div class="flex justify-end gap-2">
            <Button type="button" size="small" variant="ghost" onClick={() => dialog.close()}>
              {language.t("common.cancel")}
            </Button>
            <Button type="submit" size="small" variant="contrast" disabled={saving() || !name().trim()}>
              {language.t("common.save")}
            </Button>
          </div>
        </DialogFooter>
      </form>
    </Dialog>
  )
}

export function DialogBotTeam(props: {
  readonly sessionID?: string
  readonly onMentionBot: (handle: string) => void
  readonly onSelectBot: (botID: string) => void
  readonly onAddToGroup?: (botID: string) => void
  readonly onRunSetup?: () => void
  readonly onOpenSettings: () => void
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSDK = useServerSDK()

  const [bots, setBots] = createSignal<readonly BotInfo[]>([])
  const [loading, setLoading] = createSignal(true)
  const [installing, setInstalling] = createSignal(false)

  const refresh = async () => {
    setLoading(true)
    const list = await serverSDK.api.experimental.bot.list().catch(() => [] as BotInfo[])
    setBots(list)
    setCachedBots(list)
    setLoading(false)
  }

  createEffect(() => {
    void refresh()
  })

  const installStarterTeam = async () => {
    setInstalling(true)
    await serverSDK.api.experimental.bot.installTeam().catch(() => undefined)
    await refresh()
    setInstalling(false)
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("composer.bots.dialogTitle")}
          description={language.t("composer.bots.dialogDescription")}
        />
      </DialogHeader>
      <DialogBody class="flex max-h-[60vh] flex-col gap-2.5 overflow-y-auto px-4 pb-2">
        <Show
          when={!loading() && bots().length > 0}
          fallback={
            <div class="rounded-lg border border-dashed border-v2-border-border-muted p-4 text-center">
              <p class="text-12-regular text-v2-text-text-muted">{language.t("settings.bots.empty.description")}</p>
              <div class="mt-3 flex justify-center gap-2">
                <Button
                  size="small"
                  variant="contrast"
                  icon="brain"
                  disabled={installing()}
                  onClick={() => void installStarterTeam()}
                >
                  {language.t("settings.bots.action.installTeam")}
                </Button>
                <Button
                  size="small"
                  variant="neutral"
                  onClick={() => {
                    dialog.close()
                    props.onOpenSettings()
                  }}
                >
                  {language.t("composer.bots.openStudio")}
                </Button>
              </div>
            </div>
          }
        >
          <For each={bots()}>
            {(bot) => (
              <div class="flex items-center justify-between gap-2 rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 px-3 py-2">
                <div class="flex min-w-0 items-center gap-2.5">
                  <BotAvatar
                    name={bot.name}
                    shape={bot.avatar as BotAvatarShape | undefined}
                    mood={bot.mood as BotAvatarMood | undefined}
                    color={bot.color}
                    interactive
                    size={34}
                  />
                  <div class="flex min-w-0 flex-col">
                    <div class="flex items-center gap-1.5">
                      <span class="truncate text-13-medium text-v2-text-text-strong">{bot.name}</span>
                      <span class="text-11-regular text-v2-text-text-muted">@{bot.handle}</span>
                    </div>
                    <span class="truncate text-11-regular text-v2-text-text-muted">{bot.role}</span>
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <Button
                    size="small"
                    variant="ghost"
                    onClick={() => {
                      props.onMentionBot(bot.handle)
                      dialog.close()
                    }}
                  >
                    @{bot.handle}
                  </Button>
                  <Show when={props.onAddToGroup}>
                    <Button
                      size="small"
                      variant="ghost-muted"
                      onClick={() => {
                        props.onAddToGroup?.(bot.id)
                        dialog.close()
                      }}
                    >
                      {language.t("composer.bots.addGroup")}
                    </Button>
                  </Show>
                  <Button
                    size="small"
                    variant="neutral"
                    onClick={() => {
                      props.onSelectBot(bot.id)
                      dialog.close()
                    }}
                  >
                    {language.t("settings.bots.action.chat")}
                  </Button>
                </div>
              </div>
            )}
          </For>
        </Show>
      </DialogBody>
      <DialogFooter>
        <div class="flex w-full items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <Button
              size="small"
              variant="ghost"
              icon="sliders"
              onClick={() => {
                dialog.close()
                props.onOpenSettings()
              }}
            >
              {language.t("composer.bots.openStudio")}
            </Button>
            <Show when={props.onRunSetup}>
              <Button
                size="small"
                variant="ghost"
                icon="pencil-line"
                onClick={() => {
                  dialog.close()
                  props.onRunSetup?.()
                }}
              >
                {language.t("composer.bots.setup")}
              </Button>
            </Show>
          </div>
          <Button
            size="small"
            variant="neutral"
            icon="plus"
            onClick={() =>
              void dialog.show(() => (
                <DialogBotEditor
                  onSaved={() => {
                    void refresh()
                  }}
                />
              ))
            }
          >
            {language.t("settings.bots.action.create")}
          </Button>
        </div>
      </DialogFooter>
    </Dialog>
  )
}
