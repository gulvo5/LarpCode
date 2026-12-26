import type { SkillCatalogEntry, SkillInfo } from "@opencode/client/promise"
import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { formatServerError } from "@/runtime/server/errors"
import { SettingsSearchEmpty } from "@/settings/search-empty"
import { SettingsSearchField } from "@/settings/search-field"
import { showToast } from "@/shell/notifications/toast"
import "./plugin-store.css"
import "./skills-catalog.css"

type RegistryFilter = "all" | "skills.sh" | "anthropic" | "vercel" | "community"
type InstallScope = "global" | "project"

const REGISTRIES: readonly { readonly id: RegistryFilter; readonly labelKey: string }[] = [
  { id: "all", labelKey: "settings.skills.catalog.filter.all" },
  { id: "skills.sh", labelKey: "settings.skills.catalog.filter.skillsSh" },
  { id: "anthropic", labelKey: "settings.skills.catalog.filter.anthropic" },
  { id: "vercel", labelKey: "settings.skills.catalog.filter.vercel" },
  { id: "community", labelKey: "settings.skills.catalog.filter.community" },
]

function formatInstalls(count: number | undefined): string | undefined {
  if (!count || count <= 0) return undefined
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(count >= 10_000 ? 0 : 1)}K`
  return `${count}`
}

export function SkillsCatalogSection(props: {
  readonly directory?: string
  readonly defaultScope?: InstallScope
  readonly installedSkills?: ReadonlyArray<Pick<SkillInfo, "id" | "name" | "path">>
  readonly onChanged?: () => void
}) {
  const language = useLanguage()
  const serverSdk = useServerSDK()
  const data = useData()

  const [query, setQuery] = createSignal("")
  const [debouncedQuery, setDebouncedQuery] = createSignal("")
  const [registry, setRegistry] = createSignal<RegistryFilter>("all")
  const [scope, setScope] = createSignal<InstallScope>(props.defaultScope ?? (props.directory ? "project" : "global"))
  const [entries, setEntries] = createSignal<readonly SkillCatalogEntry[]>([])
  const [loading, setLoading] = createSignal(false)
  const [busyId, setBusyId] = createSignal<string | undefined>(undefined)

  let searchTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => {
    if (searchTimer) clearTimeout(searchTimer)
  })

  createEffect(
    on(
      query,
      (value) => {
        if (searchTimer) clearTimeout(searchTimer)
        searchTimer = setTimeout(() => setDebouncedQuery(value.trim()), 260)
      },
      { defer: true },
    ),
  )

  const installedByKey = createMemo(() => {
    const map = new Map<string, Pick<SkillInfo, "id" | "name" | "path">>()
    for (const item of props.installedSkills ?? []) {
      map.set(item.name.toLowerCase(), item)
      map.set(item.id.toLowerCase(), item)
    }
    return map
  })

  const loadCatalog = async () => {
    if (serverSdk.connection.status() !== "connected") return
    setLoading(true)
    try {
      const result = await serverSdk.api.experimental.skill.catalog({
        ...(debouncedQuery() ? { q: debouncedQuery() } : {}),
        ...(registry() !== "all" ? { registry: registry() } : {}),
        ...(props.directory ? { location: { directory: props.directory } } : {}),
      })
      setEntries(result.data)
    } catch {
      // Keep cached entries visible on transient offline search failures.
    } finally {
      setLoading(false)
    }
  }

  createEffect(() => {
    void serverSdk.scope
    void props.directory
    void debouncedQuery()
    void registry()
    void loadCatalog()
  })

  const syncAllSkills = async () => {
    const tasks: Promise<unknown>[] = [data.location.skill.sync()]
    if (props.directory) tasks.push(data.location.skill.sync({ directory: props.directory }))
    await Promise.all(tasks).catch(() => undefined)
    props.onChanged?.()
  }

  const installSkill = async (entry: SkillCatalogEntry) => {
    setBusyId(entry.id)
    try {
      await serverSdk.api.experimental.skill.install({
        id: entry.id,
        source: entry.source,
        skillId: entry.skillId,
        name: entry.name,
        scope: props.directory ? scope() : "global",
        ...(entry.rawUrl ? { rawUrl: entry.rawUrl } : {}),
        ...(props.directory ? { location: { directory: props.directory } } : {}),
      })
      await syncAllSkills()
      await loadCatalog()
      showToast({
        title: language.t("settings.skills.catalog.installedToast", { name: entry.name }),
        description: entry.source,
      })
    } catch (error) {
      showToast({
        title: language.t("common.requestFailed"),
        description: formatServerError(error, language.t),
      })
    } finally {
      setBusyId(undefined)
    }
  }

  const removeSkill = async (entry: SkillCatalogEntry, localPath: string, localID: string) => {
    setBusyId(entry.id)
    try {
      await serverSdk.api.experimental.skill.remove({
        id: localID,
        path: localPath,
        ...(props.directory ? { location: { directory: props.directory } } : {}),
      })
      await syncAllSkills()
      await loadCatalog()
      showToast({
        title: language.t("settings.skills.catalog.removedToast", { name: entry.name }),
      })
    } catch (error) {
      showToast({
        title: language.t("common.requestFailed"),
        description: formatServerError(error, language.t),
      })
    } finally {
      setBusyId(undefined)
    }
  }

  return (
    <div class="plugin-store skills-catalog">
      <div class="plugin-store-header">
        <div class="plugin-store-header-copy">
          <div class="flex flex-wrap items-center gap-2">
            <span class="settings-extension-heading text-13-medium">
              {language.t("settings.skills.catalog.title")}
            </span>
            <Badge variant="neutral">skills.sh</Badge>
          </div>
          <span class="plugin-store-subtitle">{language.t("settings.skills.catalog.subtitle")}</span>
        </div>
        <div class="flex items-center gap-2">
          <Show when={props.directory}>
            <div class="skills-catalog-scope">
              <button
                type="button"
                class="plugin-store-category"
                data-active={scope() === "project" ? "true" : undefined}
                onClick={() => setScope("project")}
              >
                {language.t("settings.skills.catalog.scope.project")}
              </button>
              <button
                type="button"
                class="plugin-store-category"
                data-active={scope() === "global" ? "true" : undefined}
                onClick={() => setScope("global")}
              >
                {language.t("settings.skills.catalog.scope.global")}
              </button>
            </div>
          </Show>
          <ExternalLink class="settings-extension-link text-13-regular" href="https://www.skills.sh/">
            skills.sh
          </ExternalLink>
        </div>
      </div>

      <div class="plugin-store-controls">
        <SettingsSearchField
          value={query()}
          onInput={setQuery}
          active={query().trim().length > 0}
          placeholder={language.t("settings.skills.catalog.searchPlaceholder")}
        />
        <div class="plugin-store-categories">
          <For each={REGISTRIES}>
            {(item) => (
              <button
                type="button"
                class="plugin-store-category"
                data-active={registry() === item.id ? "true" : undefined}
                onClick={() => setRegistry(item.id)}
              >
                {language.t(item.labelKey)}
              </button>
            )}
          </For>
        </div>
      </div>

      <Show
        when={!loading() || entries().length > 0}
        fallback={<p class="project-settings-extension-empty-description">{language.t("common.loading")}</p>}
      >
        <Show
          when={entries().length > 0}
          fallback={<SettingsSearchEmpty query={query()} />}
        >
          <div class="plugin-store-grid">
            <For each={entries()}>
              {(entry) => {
                const match = () =>
                  installedByKey().get(entry.name.toLowerCase()) ??
                  installedByKey().get(entry.skillId.toLowerCase())
                const installedPath = () => entry.installedPath || match()?.path
                const isInstalled = () => Boolean(entry.installed || match())
                const isBusy = () => busyId() === entry.id
                const installs = () => formatInstalls(entry.installs)

                return (
                  <div class="plugin-store-card skills-catalog-card">
                    <div class="flex flex-col gap-2">
                      <div class="flex items-start justify-between gap-2">
                        <div class="flex items-center gap-2 min-w-0">
                          <span class="skills-catalog-icon">
                            <Icon name="post-skill" size="small" />
                          </span>
                          <div class="flex flex-col min-w-0">
                            <span class="text-13-medium text-v2-text-text-strong truncate">{entry.name}</span>
                            <span class="text-11-regular text-v2-text-text-faint truncate">{entry.source}</span>
                          </div>
                        </div>
                        <Badge variant="neutral">{entry.registry}</Badge>
                      </div>
                      <Show when={entry.description}>
                        {(desc) => (
                          <p class="text-12-regular text-v2-text-text-muted line-clamp-2">{desc()}</p>
                        )}
                      </Show>
                    </div>

                    <div class="flex items-center justify-between gap-2 pt-1">
                      <div class="flex items-center gap-1.5 min-w-0">
                        <Show when={installs()}>
                          {(cnt) => (
                            <span class="skills-catalog-installs">
                              ↓ {cnt()}
                            </span>
                          )}
                        </Show>
                        <Show when={entry.url}>
                          {(href) => (
                            <ExternalLink class="text-11-regular text-v2-text-text-faint hover:underline" href={href()}>
                              {language.t("settings.skills.catalog.docs")}
                            </ExternalLink>
                          )}
                        </Show>
                      </div>

                      <div class="flex items-center gap-1.5 shrink-0">
                        <Show
                          when={isInstalled()}
                          fallback={
                            <Button
                              size="small"
                              variant="contrast"
                              disabled={isBusy()}
                              aria-busy={isBusy()}
                              onClick={() => void installSkill(entry)}
                            >
                              {isBusy()
                                ? language.t("settings.skills.catalog.installing")
                                : language.t("settings.skills.catalog.install")}
                            </Button>
                          }
                        >
                          <Badge variant="accent">{language.t("settings.skills.catalog.installed")}</Badge>
                          <Show when={installedPath()}>
                            {(localPath) => (
                              <Button
                                size="small"
                                variant="ghost-muted"
                                disabled={isBusy()}
                                aria-label={language.t("settings.skills.catalog.remove")}
                                onClick={() => void removeSkill(entry, localPath(), match()?.id ?? entry.name)}
                              >
                                <Icon name="trash" size="small" />
                              </Button>
                            )}
                          </Show>
                        </Show>
                      </div>
                    </div>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  )
}
