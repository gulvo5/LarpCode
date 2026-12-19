import type { ExperimentalMcpAddInput, McpServer } from "@opencode/client/promise"
import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { TextInput } from "@opencode/ui/text-input"
import { createMemo, createSignal, For, Show } from "solid-js"
import type { McpController } from "@/providers/connect/mcp"
import { DialogMcp } from "@/providers/connect/mcp-dialog"
import { mcpRowView } from "@/providers/connect/mcp-machine"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { useData } from "@/runtime/server/current"
import { SettingsSearchEmpty } from "@/settings/search-empty"
import { SettingsSearchField } from "@/settings/search-field"
import { showToast } from "@/shell/notifications/toast"
import {
  buildStoreServerConfig,
  createPluginStorePersistence,
  extractFormDefaults,
  filterStoreCatalog,
  installStoreEntry,
  PLUGIN_STORE_CATALOG,
  PLUGIN_STORE_CATEGORIES,
  removeSavedStoreServer,
  toSavedStoreServer,
  uninstallStoreEntry,
  upsertSavedStoreServer,
  validateStoreInstallInput,
  type PluginStoreEntry,
  type SavedStoreServer,
  type StoreCategoryFilter,
  type StoreKeyValuePair,
} from "./plugin-store"
import { PluginStoreIcon } from "./plugin-store-icons"
import "./plugin-store.css"

const statusLabelKeys = {
  connected: "mcp.status.connected",
  failed: "mcp.status.failed",
  needs_auth: "mcp.status.needs_auth",
  disabled: "mcp.status.disabled",
  pending: "settings.plugins.status.loading",
} as const

export function PluginStoreSection(props: {
  directory?: string
  active: boolean
  mcpServers: ReadonlyArray<McpServer>
  mcp: Pick<McpController, "state" | "dispatch">
}) {
  const language = useLanguage()
  const serverSdk = useServerSDK()
  const data = useData()
  const dialog = useDialog()

  const [store, setStore] = createPluginStorePersistence(serverSdk.scope)
  const [query, setQuery] = createSignal("")
  const [category, setCategory] = createSignal<StoreCategoryFilter>("all")
  const [pendingIds, setPendingIds] = createSignal<ReadonlyArray<string>>([])

  const location = () => (props.directory ? { directory: props.directory } : data.location.default())

  const serverLookup = createMemo(
    () => new Map(props.mcpServers.map((item): readonly [string, McpServer] => [item.name, item])),
  )
  const savedLookup = createMemo(
    () => new Map(store.servers.map((item): readonly [string, SavedStoreServer] => [item.id, item])),
  )

  const installedCount = createMemo(
    () =>
      PLUGIN_STORE_CATALOG.filter((entry) => {
        const live = serverLookup().get(entry.id)
        const saved = savedLookup().get(entry.id)

        return !!live || !!saved
      }).length,
  )

  const filtered = createMemo(() =>
    filterStoreCatalog(PLUGIN_STORE_CATALOG, {
      query: query(),
      category: category(),
      searchTextOf: (entry) => `${language.t(entry.descriptionKey)} ${language.t(entry.badgeKey)}`,
    }),
  )

  const setPending = (id: string, busy: boolean) => {
    setPendingIds((prev) => (busy ? [...prev.filter((item) => item !== id), id] : prev.filter((item) => item !== id)))
  }

  const installWithConfig = async (entry: PluginStoreEntry, config: ExperimentalMcpAddInput["config"]) => {
    setPending(entry.id, true)
    const target = location()

    try {
      const server = await installStoreEntry({
        api: serverSdk.api,
        data,
        location: target,
        serverId: entry.id,
        config,
      })

      setStore("servers", upsertSavedStoreServer(store.servers, toSavedStoreServer(entry.id, config)))

      if (server?.status.status === "needs_auth" && server.integrationID) {
        showToast({
          variant: "default",
          title: language.t("settings.pluginStore.toast.signInPrompt", { name: entry.name }),
        })
        props.mcp.dispatch({ type: "toggle.requested", name: entry.id, enabled: true, status: "needs_auth" })
        return true
      }

      if (server?.status.status === "failed") {
        showToast({
          variant: "error",
          title: language.t("settings.pluginStore.toast.installFailed", { name: entry.name }),
          description: server.status.error,
        })
        return false
      }

      showToast({
        variant: "success",
        title: language.t("settings.pluginStore.toast.installed", { name: entry.name }),
      })
      return true
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("settings.pluginStore.toast.installFailed", { name: entry.name }),
        description: formatServerError(error, language.t),
      })
      return false
    } finally {
      setPending(entry.id, false)
    }
  }

  const uninstall = async (entry: PluginStoreEntry) => {
    setPending(entry.id, true)
    const target = location()

    try {
      if (serverLookup().has(entry.id)) {
        await uninstallStoreEntry({
          api: serverSdk.api,
          data,
          location: target,
          serverId: entry.id,
        })
      }

      setStore("servers", removeSavedStoreServer(store.servers, entry.id))
      showToast({
        variant: "default",
        title: language.t("settings.pluginStore.toast.removed", { name: entry.name }),
      })
    } catch (error) {
      showToast({
        variant: "error",
        title: language.t("settings.pluginStore.toast.removeFailed", { name: entry.name }),
        description: formatServerError(error, language.t),
      })
    } finally {
      setPending(entry.id, false)
    }
  }

  const openSetup = (entry: PluginStoreEntry) => {
    const saved = savedLookup().get(entry.id)
    const isInstalled = !!serverLookup().get(entry.id) || !!saved

    dialog.show(() => (
      <PluginStoreSetupDialog
        entry={entry}
        saved={saved}
        installed={isInstalled}
        onSubmit={(config) => installWithConfig(entry, config)}
      />
    ))
  }

  const quickInstall = (entry: PluginStoreEntry) => {
    if (entry.requiresSetupOnInstall) return openSetup(entry)

    const config = buildStoreServerConfig(entry, { values: new Map() })
    void installWithConfig(entry, config)
  }

  return (
    <div class="plugin-store" data-action="settings-plugin-store">
      <div class="plugin-store-header">
        <div class="plugin-store-header-copy">
          <div class="flex items-center gap-2">
            <span class="settings-extension-heading text-13-medium">{language.t("settings.pluginStore.title")}</span>
            <Show when={installedCount() > 0}>
              <Badge appearance="compact" variant="accent">
                {language.t("settings.pluginStore.installedCount", { count: installedCount() })}
              </Badge>
            </Show>
          </div>
          <span class="plugin-store-subtitle">{language.t("settings.pluginStore.subtitle")}</span>
        </div>
      </div>

      <div class="plugin-store-controls">
        <SettingsSearchField
          value={query()}
          placeholder={language.t("settings.pluginStore.searchPlaceholder")}
          active={props.active}
          onInput={setQuery}
        />

        <div class="plugin-store-categories" role="tablist" aria-label={language.t("settings.pluginStore.categoriesLabel")}>
          <For each={PLUGIN_STORE_CATEGORIES}>
            {(item) => (
              <button
                type="button"
                class="plugin-store-category"
                data-active={category() === item.id ? "true" : undefined}
                aria-pressed={category() === item.id}
                onClick={() => setCategory(item.id)}
              >
                {language.t(item.labelKey)}
              </button>
            )}
          </For>
        </div>
      </div>

      <Show
        when={filtered().length > 0}
        fallback={<SettingsSearchEmpty query={query().trim() || language.t("settings.pluginStore.title")} />}
      >
        <div class="plugin-store-grid">
          <For each={filtered()}>
            {(entry) => {
              const live = () => serverLookup().get(entry.id)
              const saved = () => savedLookup().get(entry.id)
              const isInstalled = () => !!live() || !!saved()
              const liveStatus = () => live()?.status.status
              const row = () => {
                const status = liveStatus()
                return status ? mcpRowView(props.mcp.state(), entry.id, status) : undefined
              }
              const busy = () => pendingIds().includes(entry.id) || row()?.busy === true || row()?.pending === true

              return (
                <div
                  class="plugin-store-card"
                  data-store-id={entry.id}
                  data-installed={isInstalled() ? "true" : undefined}
                >
                  <div class="plugin-store-card-body">
                    <div class="plugin-store-card-top">
                      <div class="plugin-store-card-identity">
                        <div class="plugin-store-icon-tile">
                          <PluginStoreIcon id={entry.id} fallback={entry.icon} class="plugin-store-brand-svg" />
                        </div>
                        <div class="plugin-store-title-wrap">
                          <div class="plugin-store-title-row">
                            <span class="plugin-store-name truncate">{entry.name}</span>
                            <Badge appearance="compact" variant={isInstalled() ? "accent" : "subtle"}>
                              {language.t(entry.badgeKey)}
                            </Badge>
                          </div>
                        </div>
                      </div>

                      <Show when={live()}>
                        {(server) => (
                          <span class="plugin-store-status-pill">
                            <span
                              class="mcp-status-dot"
                              data-status={server().status.status}
                              aria-hidden="true"
                            />
                            <span>{language.t(statusLabelKeys[server().status.status])}</span>
                          </span>
                        )}
                      </Show>
                    </div>

                    <p class="plugin-store-description">{language.t(entry.descriptionKey)}</p>
                  </div>

                  <div class="plugin-store-card-footer">
                    <ExternalLink class="text-11-regular text-v2-text-text-muted hover:underline" href={entry.docsUrl}>
                      {language.t("settings.pluginStore.docsLink")}
                    </ExternalLink>

                    <div class="plugin-store-actions">
                      <Show
                        when={isInstalled()}
                        fallback={
                          <>
                            <Button
                              size="small"
                              variant="ghost-muted"
                              disabled={busy()}
                              onClick={() => openSetup(entry)}
                            >
                              {language.t("settings.pluginStore.action.configure")}
                            </Button>
                            <Button
                              size="small"
                              variant={busy() ? "loading" : "contrast"}
                              disabled={busy()}
                              onClick={() => quickInstall(entry)}
                            >
                              {language.t(
                                busy()
                                  ? "settings.pluginStore.action.installing"
                                  : "settings.pluginStore.action.install",
                              )}
                            </Button>
                          </>
                        }
                      >
                        <Show when={liveStatus() === "needs_auth" && live()?.integrationID}>
                          <Button
                            size="small"
                            variant="submit"
                            disabled={busy()}
                            onClick={() =>
                              props.mcp.dispatch({
                                type: "toggle.requested",
                                name: entry.id,
                                enabled: true,
                                status: "needs_auth",
                              })
                            }
                          >
                            {language.t("dialog.mcp.signIn")}
                          </Button>
                        </Show>
                        <Show when={liveStatus() === "failed"}>
                          <Button
                            size="small"
                            variant="ghost-muted"
                            onClick={() =>
                              dialog.show(() => <DialogMcp directory={location().directory} server={entry.id} />)
                            }
                          >
                            {language.t("dialog.mcp.error.view")}
                          </Button>
                        </Show>
                        <Button size="small" variant="outline" disabled={busy()} onClick={() => openSetup(entry)}>
                          {language.t("settings.pluginStore.action.configure")}
                        </Button>
                        <Button
                          size="small"
                          variant="ghost-danger"
                          disabled={busy()}
                          onClick={() => void uninstall(entry)}
                        >
                          {language.t("settings.pluginStore.action.remove")}
                        </Button>
                      </Show>
                    </div>
                  </div>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
    </div>
  )
}

function PluginStoreSetupDialog(props: {
  entry: PluginStoreEntry
  saved: SavedStoreServer | undefined
  installed: boolean
  onSubmit: (config: ExperimentalMcpAddInput["config"]) => Promise<boolean>
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const defaults = extractFormDefaults(props.entry, props.saved)

  const [target, setTarget] = createSignal(defaults.target)
  const [pairs, setPairs] = createSignal<ReadonlyArray<StoreKeyValuePair>>(
    Array.from(defaults.values, ([key, value]) => ({ key, value })),
  )
  const [submitting, setSubmitting] = createSignal(false)
  const [errorMessage, setErrorMessage] = createSignal<string | undefined>(undefined)

  const valueOf = (key: string) => pairs().find((pair) => pair.key === key)?.value ?? ""

  const setValueOf = (key: string, value: string) => {
    setErrorMessage(undefined)
    setPairs((prev) => [...prev.filter((pair) => pair.key !== key), { key, value }])
  }

  const submitForm = async () => {
    if (submitting()) return

    const values = new Map(pairs().map((pair): readonly [string, string] => [pair.key, pair.value]))
    const validation = validateStoreInstallInput(props.entry, { values, customTarget: target() })

    if (!validation.ok) {
      setErrorMessage(
        validation.missingTarget
          ? language.t("settings.pluginStore.modal.invalidTarget")
          : language.t("settings.pluginStore.modal.missingRequired"),
      )
      return
    }

    const config = buildStoreServerConfig(props.entry, { values, customTarget: target() })
    setSubmitting(true)

    try {
      const ok = await props.onSubmit(config)

      if (ok) dialog.close()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <div class="plugin-store-dialog-identity">
          <div class="plugin-store-icon-tile">
            <PluginStoreIcon id={props.entry.id} fallback={props.entry.icon} class="plugin-store-brand-svg" />
          </div>
          <DialogTitleGroup
            title={language.t(
              props.installed ? "settings.pluginStore.modal.editTitle" : "settings.pluginStore.modal.installTitle",
              { name: props.entry.name },
            )}
            description={language.t(props.entry.descriptionKey)}
          />
        </div>
      </DialogHeader>

      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submitForm()
        }}
      >
        <DialogBody>
          <div class="plugin-store-dialog-form px-4 pb-2">
            <div class="plugin-store-hint-box">
              <div>{language.t(props.entry.hintKey)}</div>
              <div class="mt-1">
                <ExternalLink class="settings-extension-link text-12-regular" href={props.entry.docsUrl}>
                  {language.t("settings.pluginStore.modal.openDocs")}
                </ExternalLink>
              </div>
            </div>

            <div class="plugin-store-field">
              <label class="plugin-store-field-label" for="plugin-store-target">
                <span>
                  {language.t(
                    props.entry.transport === "remote"
                      ? "settings.pluginStore.modal.endpointUrl"
                      : "settings.pluginStore.modal.command",
                  )}
                </span>
                <span class="plugin-store-field-required">*</span>
              </label>
              <TextInput
                id="plugin-store-target"
                appearance="base"
                surface="layer-1"
                value={target()}
                onInput={(event) => {
                  setErrorMessage(undefined)
                  setTarget(event.currentTarget.value)
                }}
              />
            </div>

            <For each={props.entry.fields}>
              {(field) => (
                <div class="plugin-store-field">
                  <label class="plugin-store-field-label" for={`plugin-store-field-${field.key}`}>
                    <span>{language.t(field.labelKey)}</span>
                    <Show when={field.required}>
                      <span class="plugin-store-field-required">*</span>
                    </Show>
                  </label>
                  <TextInput
                    id={`plugin-store-field-${field.key}`}
                    type={field.secret ? "password" : "text"}
                    appearance="base"
                    surface="layer-1"
                    placeholder={field.placeholder}
                    value={valueOf(field.key)}
                    onInput={(event) => setValueOf(field.key, event.currentTarget.value)}
                  />
                </div>
              )}
            </For>

            <Show when={errorMessage()}>
              {(message) => (
                <div role="alert" class="plugin-store-dialog-error">
                  {message()}
                </div>
              )}
            </Show>
          </div>
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost-muted" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </Button>
          <Button type="submit" variant={submitting() ? "loading" : "submit"} disabled={submitting()}>
            {language.t(
              submitting()
                ? "settings.pluginStore.action.installing"
                : props.installed
                  ? "settings.pluginStore.modal.saveAndReconnect"
                  : "settings.pluginStore.modal.connectAndInstall",
            )}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
