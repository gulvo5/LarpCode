import { writeClipboard } from "@opencode/session-ui/copy"
import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { MenuScroll } from "@opencode/ui/menu-scroll"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import { useSettings } from "@/settings/model"
import { showToast } from "@/shell/notifications/toast"
import {
  buildCrossSessionMemorySystem,
  extractAssistantMemoryDigest,
  formatMemoryExportMarkdown,
  MEMORY_CATEGORIES,
  MEMORY_MAX_ITEM_CHARS,
  MEMORY_SCOPES,
  memoryMatchesProject,
  type MemoryCandidate,
  type MemoryCategory,
  type MemoryItem,
  type MemoryScope,
} from "./memory"
import "./memory.css"

type MemoryFilterTab = "all" | "global" | "project" | "pinned"

const FILTER_TABS: readonly { readonly id: MemoryFilterTab; readonly labelKey: string }[] = [
  { id: "all", labelKey: "memory.filter.all" },
  { id: "global", labelKey: "memory.filter.global" },
  { id: "project", labelKey: "memory.filter.project" },
  { id: "pinned", labelKey: "memory.filter.pinned" },
]

const BUDGET_OPTIONS: { readonly value: number; readonly label: string }[] = [
  { value: 2000, label: "2 000" },
  { value: 4000, label: "4 000" },
  { value: 6000, label: "6 000" },
  { value: 10000, label: "10 000" },
  { value: 16000, label: "16 000" },
]

export type DialogMemoryProps = {
  readonly projectKey?: string
  readonly projectDirectory?: string
  readonly projectName?: string
  readonly sessionID?: string
  readonly modelName?: string
  readonly latestAssistantText?: () => string | undefined
  readonly onAiDistill?: () => Promise<readonly MemoryCandidate[]>
}

export function DialogMemory(props: DialogMemoryProps) {
  const language = useLanguage()
  const settings = useSettings()

  const hasProjectContext = () => !!(props.projectKey || props.projectDirectory)
  const resolvedProjectName = () =>
    props.projectName ??
    (props.projectDirectory ? props.projectDirectory.split(/[\\/]/).filter(Boolean).at(-1) : undefined) ??
    props.projectKey

  const [tab, setTab] = createSignal<MemoryFilterTab>("all")
  const [query, setQuery] = createSignal("")
  const [composing, setComposing] = createSignal(false)
  const [draftText, setDraftText] = createSignal("")
  const [draftScope, setDraftScope] = createSignal<MemoryScope>(hasProjectContext() ? "project" : "global")
  const [draftCategory, setDraftCategory] = createSignal<MemoryCategory>("fact")
  const [draftPinned, setDraftPinned] = createSignal(false)
  const [editingId, setEditingId] = createSignal<string | undefined>(undefined)
  const [editDraft, setEditDraft] = createSignal("")
  const [extracting, setExtracting] = createSignal(false)
  const [confirmClear, setConfirmClear] = createSignal(false)

  const contextItems = createMemo(() => {
    const items = settings.memory.items()

    if (!hasProjectContext()) return items

    return items.filter((item) =>
      memoryMatchesProject(item, {
        projectKey: props.projectKey,
        projectDirectory: props.projectDirectory,
      }),
    )
  })

  const filtered = createMemo(() => {
    const activeTab = tab()
    const cleanQuery = query().trim().toLowerCase()

    return contextItems().filter((item) => {
      if (activeTab === "global" && item.scope !== "global") return false

      if (activeTab === "project" && item.scope !== "project") return false

      if (activeTab === "pinned" && !item.pinned) return false

      if (!cleanQuery) return true

      return (
        item.content.toLowerCase().includes(cleanQuery) ||
        (item.projectName?.toLowerCase().includes(cleanQuery) ?? false) ||
        (item.sourceModel?.toLowerCase().includes(cleanQuery) ?? false)
      )
    })
  })

  const injectionPreview = createMemo(() =>
    buildCrossSessionMemorySystem(settings.memory.items(), {
      enabled: settings.memory.enabled(),
      projectKey: props.projectKey,
      projectDirectory: props.projectDirectory,
      projectName: resolvedProjectName(),
      maxChars: settings.memory.maxInjectedChars(),
    }),
  )

  const saveNew = () => {
    const clean = draftText().trim()

    if (!clean) return

    const scope = draftScope()
    const saved = settings.memory.add({
      content: clean,
      category: draftCategory(),
      scope,
      projectKey: scope === "project" ? props.projectKey : undefined,
      projectDirectory: scope === "project" ? props.projectDirectory : undefined,
      projectName: scope === "project" ? resolvedProjectName() : undefined,
      pinned: draftPinned(),
      source: "manual",
      sourceModel: props.modelName,
      sourceSessionId: props.sessionID,
    })

    setDraftText("")
    setDraftPinned(false)
    setComposing(false)

    if (saved) {
      showToast({
        variant: "success",
        title: language.t(saved.created ? "memory.toast.saved" : "memory.toast.updated"),
      })
    }
  }

  const distillSession = async () => {
    if (extracting()) return

    setExtracting(true)

    try {
      const fallbackScope: MemoryScope = hasProjectContext() ? "project" : "global"
      const buildOffline = () =>
        extractAssistantMemoryDigest(props.latestAssistantText?.() ?? "").map((entry) => ({
          content: entry.content,
          category: entry.category,
          scope: fallbackScope,
        }))

      const candidates = props.onAiDistill ? await props.onAiDistill().catch(() => []) : buildOffline()

      const fallbackCandidates = candidates.length > 0 ? candidates : buildOffline()

      let createdCount = 0

      for (const candidate of fallbackCandidates) {
        const useProjectScope = candidate.scope === "project" && hasProjectContext()
        const result = settings.memory.add({
          content: candidate.content,
          category: candidate.category,
          scope: useProjectScope ? "project" : "global",
          projectKey: useProjectScope ? props.projectKey : undefined,
          projectDirectory: useProjectScope ? props.projectDirectory : undefined,
          projectName: useProjectScope ? resolvedProjectName() : undefined,
          source: "digest",
          sourceModel: props.modelName,
          sourceSessionId: props.sessionID,
        })

        if (result?.created) createdCount += 1
      }

      if (createdCount > 0) {
        showToast({
          variant: "success",
          title: language.t("memory.toast.distilled", { count: createdCount }),
        })
        return
      }

      showToast({
        variant: "default",
        title: language.t("memory.toast.distillEmpty"),
      })
    } finally {
      setExtracting(false)
    }
  }

  const startEdit = (item: MemoryItem) => {
    setEditingId(item.id)
    setEditDraft(item.content)
  }

  const commitEdit = (id: string) => {
    const clean = editDraft().trim()

    if (clean) settings.memory.update(id, { content: clean })
    setEditingId(undefined)
    setEditDraft("")
  }

  const copyMarkdown = () => {
    const markdown = formatMemoryExportMarkdown(contextItems())

    void writeClipboard(markdown).then(() =>
      showToast({ variant: "success", title: language.t("memory.toast.exported") }),
    )
  }

  const clearMemories = () => {
    if (!confirmClear()) {
      setConfirmClear(true)
      return
    }

    setConfirmClear(false)
    settings.memory.clear(hasProjectContext() ? "project" : "all", {
      projectKey: props.projectKey,
      projectDirectory: props.projectDirectory,
    })
    showToast({ variant: "default", title: language.t("memory.toast.cleared") })
  }

  const canDistill = () => !!(props.onAiDistill || props.latestAssistantText?.()?.trim())

  return (
    <Dialog size="large" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("memory.dialog.title")}
          description={language.t("memory.dialog.description")}
        />
        <div class="flex shrink-0 items-center gap-2">
          <Show when={canDistill()}>
            <Button
              size="small"
              variant={extracting() ? "loading" : "outline"}
              disabled={extracting()}
              onClick={() => void distillSession()}
            >
              {language.t(extracting() ? "memory.action.distilling" : "memory.action.distill")}
            </Button>
          </Show>
          <Button size="small" variant="contrast" onClick={() => setComposing((prev) => !prev)}>
            {composing() ? language.t("common.cancel") : language.t("memory.action.add")}
          </Button>
        </div>
      </DialogHeader>

      <DialogBody class="memory-dialog-body">
        <div class="memory-toolbar">
          <div class="memory-toggles">
            <label class="memory-toggle-item">
              <Switch checked={settings.memory.enabled()} onChange={(value) => settings.memory.setEnabled(value)} />
              <span>{language.t("memory.setting.enabled.short")}</span>
            </label>
            <label class="memory-toggle-item">
              <Switch
                checked={settings.memory.autoCapture()}
                disabled={!settings.memory.enabled()}
                onChange={(value) => settings.memory.setAutoCapture(value)}
              />
              <span>{language.t("memory.setting.autoCapture.short")}</span>
            </label>
          </div>
          <span class="text-11-regular text-v2-text-text-faint">
            {language.t("memory.hint.autoTrigger")}
          </span>
        </div>

        <Show when={composing()}>
          <div class="memory-compose-card">
            <textarea
              class="memory-textarea"
              maxLength={MEMORY_MAX_ITEM_CHARS}
              value={draftText()}
              placeholder={language.t("memory.compose.placeholder")}
              onInput={(event) => setDraftText(event.currentTarget.value)}
            />
            <div class="memory-compose-row">
              <div class="flex flex-wrap items-center gap-2">
                <Select
                  appearance="small"
                  options={hasProjectContext() ? [...MEMORY_SCOPES] : (["global"] satisfies readonly MemoryScope[])}
                  current={draftScope()}
                  label={(scope) =>
                    scope === "global"
                      ? language.t("memory.scope.global")
                      : language.t("memory.scope.projectName", {
                          project: resolvedProjectName() ?? language.t("memory.scope.project"),
                        })
                  }
                  onSelect={(value) => value && setDraftScope(value)}
                />
                <Select
                  appearance="small"
                  options={[...MEMORY_CATEGORIES]}
                  current={draftCategory()}
                  label={(category) => language.t(`memory.category.${category}`)}
                  onSelect={(value) => value && setDraftCategory(value)}
                />
                <Button
                  size="small"
                  variant={draftPinned() ? "contrast" : "ghost-muted"}
                  icon="pin"
                  onClick={() => setDraftPinned((prev) => !prev)}
                >
                  {language.t("memory.action.pin")}
                </Button>
              </div>
              <Button size="small" variant="submit" disabled={!draftText().trim()} onClick={saveNew}>
                {language.t("common.save")}
              </Button>
            </div>
          </div>
        </Show>

        <div class="memory-filters">
          <div class="memory-scope-tabs" role="tablist">
            <For each={FILTER_TABS}>
              {(item) => (
                <Show when={item.id !== "project" || hasProjectContext()}>
                  <button
                    type="button"
                    class="memory-scope-tab"
                    data-active={tab() === item.id ? "true" : undefined}
                    onClick={() => setTab(item.id)}
                  >
                    {language.t(item.labelKey)}
                  </button>
                </Show>
              )}
            </For>
          </div>
          <div class="w-full max-w-[260px]">
            <TextInput
              appearance="small"
              surface="layer-1"
              leadingIcon={<Icon name="magnifying-glass" size="small" />}
              showClearButton={query().length > 0}
              onClearClick={() => setQuery("")}
              placeholder={language.t("memory.searchPlaceholder")}
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
          </div>
        </div>

        <MenuScroll class="memory-list">
          <Show
            when={filtered().length > 0}
            fallback={
              <div class="memory-empty">
                <Icon name="brain" class="text-v2-icon-icon-muted" />
                <div class="text-13-medium text-v2-text-text-base">{language.t("memory.empty.title")}</div>
                <div class="max-w-[420px] text-12-regular text-v2-text-text-muted">
                  {language.t("memory.empty.description")}
                </div>
              </div>
            }
          >
            <For each={filtered()}>
              {(item) => (
                <div
                  class="memory-card"
                  data-disabled={!item.enabled ? "true" : undefined}
                  data-pinned={item.pinned ? "true" : undefined}
                >
                  <div class="memory-card-top">
                    <div class="memory-card-meta">
                      <Badge appearance="compact" variant={item.scope === "project" ? "accent" : "subtle"}>
                        {item.scope === "global"
                          ? language.t("memory.scope.global")
                          : (item.projectName ?? language.t("memory.scope.project"))}
                      </Badge>
                      <Badge appearance="compact" variant="neutral">
                        {language.t(`memory.category.${item.category}`)}
                      </Badge>
                      <Badge appearance="compact" variant="subtle">
                        {language.t(`memory.source.${item.source}`)}
                      </Badge>
                      <Show when={item.sourceModel}>
                        {(model) => (
                          <span class="text-11-regular text-v2-text-text-faint">{model()}</span>
                        )}
                      </Show>
                    </div>

                    <div class="memory-card-controls">
                      <IconButton
                        variant={item.pinned ? "contrast" : "ghost-muted"}
                        state={item.pinned ? "pressed" : undefined}
                        size="small"
                        icon={<Icon name="pin" size="small" />}
                        aria-label={language.t("memory.action.pin")}
                        title={language.t("memory.action.pin")}
                        onClick={() => settings.memory.togglePin(item.id)}
                      />
                      <IconButton
                        variant="ghost"
                        size="small"
                        icon={<Icon name="edit" size="small" />}
                        aria-label={language.t("memory.action.edit")}
                        title={language.t("memory.action.edit")}
                        onClick={() => (editingId() === item.id ? setEditingId(undefined) : startEdit(item))}
                      />
                      <IconButton
                        variant="ghost"
                        size="small"
                        icon={<Icon name="copy" size="small" />}
                        aria-label={language.t("memory.action.copy")}
                        title={language.t("memory.action.copy")}
                        onClick={() =>
                          void writeClipboard(item.content).then(() =>
                            showToast({ variant: "default", title: language.t("memory.toast.copied") }),
                          )
                        }
                      />
                      <IconButton
                        variant="ghost"
                        size="small"
                        icon={<Icon name="trash" size="small" />}
                        aria-label={language.t("common.delete")}
                        title={language.t("common.delete")}
                        onClick={() => settings.memory.remove(item.id)}
                      />
                      <Switch
                        checked={item.enabled}
                        onChange={(value) => settings.memory.toggle(item.id, value)}
                      >
                        <span class="sr-only">{item.content}</span>
                      </Switch>
                    </div>
                  </div>

                  <Show
                    when={editingId() === item.id}
                    fallback={<div class="memory-card-content">{item.content}</div>}
                  >
                    <div class="flex flex-col gap-2">
                      <textarea
                        class="memory-textarea"
                        maxLength={MEMORY_MAX_ITEM_CHARS}
                        value={editDraft()}
                        onInput={(event) => setEditDraft(event.currentTarget.value)}
                      />
                      <div class="flex justify-end gap-2">
                        <Button size="small" variant="ghost-muted" onClick={() => setEditingId(undefined)}>
                          {language.t("common.cancel")}
                        </Button>
                        <Button size="small" variant="submit" onClick={() => commitEdit(item.id)}>
                          {language.t("common.save")}
                        </Button>
                      </div>
                    </div>
                  </Show>

                  <div class="memory-card-sub">
                    <span>{language.t("memory.meta.hits", { count: item.hits })}</span>
                    <span>{new Date(item.updatedAt).toLocaleDateString(language.intl())}</span>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </MenuScroll>
      </DialogBody>

      <DialogFooter>
        <span class="memory-footer-meta">
          {language.t("memory.footer.budget", {
            active: injectionPreview().usedIds.length,
            total: contextItems().length,
            chars: injectionPreview().text?.length ?? 0,
            max: settings.memory.maxInjectedChars(),
          })}
        </span>
        <Show when={contextItems().length > 0}>
          <Button size="small" variant="ghost-muted" onClick={copyMarkdown}>
            {language.t("memory.action.export")}
          </Button>
          <Button size="small" variant={confirmClear() ? "danger" : "ghost-danger"} onClick={clearMemories}>
            {language.t(confirmClear() ? "memory.action.clearConfirm" : "memory.action.clear")}
          </Button>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}

/** Preferences settings section for configuring cross-session model memory. */
export function MemorySettingsSection() {
  const language = useLanguage()
  const settings = useSettings()
  const dialog = useDialog()

  const counts = createMemo(() => {
    const items = settings.memory.items()
    const globalCount = items.filter((item) => item.scope === "global").length
    const projectCount = items.filter((item) => item.scope === "project").length

    return { total: items.length, global: globalCount, project: projectCount }
  })

  return (
    <section class="settings-section" aria-label={language.t("settings.memory.title")}>
      <h3 class="settings-section-title">{language.t("settings.memory.title")}</h3>
      <SettingsList>
        <SettingsRow
          title={language.t("settings.memory.enabled.title")}
          description={language.t("settings.memory.enabled.description")}
        >
          <div data-action="settings-memory-enabled">
            <Switch checked={settings.memory.enabled()} onChange={(value) => settings.memory.setEnabled(value)} />
          </div>
        </SettingsRow>

        <SettingsRow
          title={language.t("settings.memory.autoCapture.title")}
          description={language.t("settings.memory.autoCapture.description")}
        >
          <div data-action="settings-memory-autocapture">
            <Switch
              checked={settings.memory.autoCapture()}
              disabled={!settings.memory.enabled()}
              onChange={(value) => settings.memory.setAutoCapture(value)}
            />
          </div>
        </SettingsRow>

        <SettingsRow
          title={language.t("settings.memory.budget.title")}
          description={language.t("settings.memory.budget.description")}
        >
          <div data-action="settings-memory-budget">
            <Select
              appearance="small"
              options={BUDGET_OPTIONS}
              current={
                BUDGET_OPTIONS.find((option) => option.value === settings.memory.maxInjectedChars()) ??
                BUDGET_OPTIONS[2]
              }
              value={(option) => String(option.value)}
              label={(option) => `${option.label} ${language.t("settings.memory.budget.unit")}`}
              placement="bottom-end"
              gutter={6}
              onSelect={(option) => option && settings.memory.setMaxInjectedChars(option.value)}
            />
          </div>
        </SettingsRow>

        <SettingsRow
          title={language.t("settings.memory.manage.title")}
          description={language.t("settings.memory.manage.description", {
            global: counts().global,
            project: counts().project,
          })}
        >
          <div data-action="settings-memory-manage">
            <Button size="small" variant="neutral" onClick={() => dialog.show(() => <DialogMemory />)}>
              {language.t("settings.memory.manage.action", { count: counts().total })}
            </Button>
          </div>
        </SettingsRow>
      </SettingsList>
    </section>
  )
}

/** First-launch dialog asking whether to enable cross-session memory across models. */
export function DialogMemoryOnboarding() {
  const language = useLanguage()
  const settings = useSettings()
  const dialog = useDialog()

  const answer = (enable: boolean) => {
    settings.memory.answerOnboarding(enable)
    dialog.close()
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("memory.onboarding.title")}
          description={language.t("memory.onboarding.description")}
        />
      </DialogHeader>
      <DialogBody class="px-4 pb-2">
        <div class="memory-toolbar">
          <div class="flex items-start gap-2.5 text-12-regular leading-5 text-v2-text-text-muted">
            <Icon name="brain" size="small" class="mt-0.5 shrink-0 text-v2-text-text-accent" />
            <span>{language.t("memory.onboarding.note")}</span>
          </div>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost-muted" onClick={() => answer(false)}>
          {language.t("memory.onboarding.no")}
        </Button>
        <Button variant="submit" onClick={() => answer(true)}>
          {language.t("memory.onboarding.yes")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

/** Shows the cross-session memory onboarding prompt once on first app launch. */
export function MemoryOnboardingEffect() {
  const settings = useSettings()
  const dialog = useDialog()
  let timer: ReturnType<typeof setTimeout> | undefined
  let opened = false

  onCleanup(() => clearTimeout(timer))

  createEffect(() => {
    if (typeof window === "undefined") return

    if (!settings.ready() || !(settings.backupReady?.() ?? true) || !settings.profile.prompted() || settings.memory.prompted() || opened) return

    if (settings.memory.items().length > 0) {
      untrack(() => settings.memory.markPrompted())
      return
    }

    if (dialog.active) return

    clearTimeout(timer)
    timer = setTimeout(() => {
      if (untrack(settings.memory.prompted) || opened || dialog.active) return
      opened = true
      dialog.show(
        () => <DialogMemoryOnboarding />,
        () => {
          if (!untrack(settings.memory.prompted)) settings.memory.answerOnboarding(false)
        },
      )
    }, 650)
  })

  return null
}
