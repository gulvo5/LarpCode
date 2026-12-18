import { createEffect } from "solid-js"
import type { PluginStoreDataSync, PluginStoreServerApi } from "@/settings/providers/plugin-store"
import { installStoreEntry, uninstallStoreEntry } from "@/settings/providers/plugin-store"
import { buildGitHubMcpConfig, GITHUB_MCP_SERVER_ID } from "@/settings/profile"

/** Reactively registers or removes the global GitHub MCP server on a target location when profile auth changes. */
export function useProfileGitHubMcpSync(input: {
  readonly ready: () => boolean
  readonly location: () => { readonly directory: string } | undefined
  readonly api: () => PluginStoreServerApi
  readonly data: () => PluginStoreDataSync
  readonly connected: () => boolean
  readonly token: () => string | undefined
}) {
  let syncedConnected = false
  let lastSyncedKey = ""

  createEffect(() => {
    if (!input.ready()) {
      lastSyncedKey = ""
      return
    }

    const loc = input.location()

    if (!loc?.directory) return

    const connected = input.connected()
    const token = input.token()
    const key = `${loc.directory}::${connected ? (token ?? "") : ""}`

    if (connected && token) {
      if (key === lastSyncedKey) return
      const config = buildGitHubMcpConfig(token)

      if (!config) return
      lastSyncedKey = key
      syncedConnected = true
      void installStoreEntry({
        api: input.api(),
        data: input.data(),
        location: loc,
        serverId: GITHUB_MCP_SERVER_ID,
        config,
      }).catch(() => undefined)
      return
    }

    if (!syncedConnected) return
    syncedConnected = false
    lastSyncedKey = key
    void uninstallStoreEntry({
      api: input.api(),
      data: input.data(),
      location: loc,
      serverId: GITHUB_MCP_SERVER_ID,
    }).catch(() => undefined)
  })
}
