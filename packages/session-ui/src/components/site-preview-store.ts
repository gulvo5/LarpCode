import { Option, Schema } from "effect"
import { createStore } from "solid-js/store"
import type { ExtractedWebsite } from "./site-preview-extract"

const MAX_PINNED_WIDGETS = 6
const PINNED_STORAGE_KEY = "larpcode.pinned_widgets.v1"
const decodePinnedJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

type SiteDockState = {
  dockedBySession: Record<string, ExtractedWebsite[]>
  pinnedWidgets: ExtractedWebsite[]
  activeIdBySession: Record<string, string | undefined>
  openSignal: { readonly sessionID: string; readonly siteId?: string; readonly seq: number } | undefined
}

function loadPinnedWidgets(): ExtractedWebsite[] {
  if (typeof localStorage !== "object") return []
  const raw = localStorage.getItem(PINNED_STORAGE_KEY)
  if (!raw) return []
  const parsed = Option.getOrUndefined(decodePinnedJson(raw))
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter(
      (item): item is ExtractedWebsite =>
        !!item &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        typeof item.url === "string" &&
        typeof item.html === "string",
    )
    .slice(0, MAX_PINNED_WIDGETS)
}

function savePinnedWidgets(items: readonly ExtractedWebsite[]): void {
  if (typeof localStorage !== "object") return
  localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_PINNED_WIDGETS)))
}

const [store, setStore] = createStore<SiteDockState>({
  dockedBySession: {},
  pinnedWidgets: loadPinnedWidgets(),
  activeIdBySession: {},
  openSignal: undefined,
})

const sessionAssets = new Map<string, Map<string, string>>()
let nextSeq = 1

function normalizeKeyPath(raw: string): string {
  return raw.replaceAll("\\", "/").replace(/^\.\//, "").toLowerCase()
}

/** Caches written/edited CSS & JS workspace files in this session so HTML previews inline them cleanly. */
export function registerSessionSiteAsset(sessionID: string | undefined, filePath: string, content: string): void {
  if (!sessionID || !filePath || !content) return
  if (!/\.(css|js|mjs|html?)$/i.test(filePath)) return
  let map = sessionAssets.get(sessionID)
  if (!map) {
    map = new Map<string, string>()
    sessionAssets.set(sessionID, map)
  }
  const normalized = normalizeKeyPath(filePath)
  map.set(normalized, content)
  const baseName = normalized.split("/").pop()
  if (baseName) map.set(baseName, content)
}

/** Looks up a sibling CSS/JS file asset for HTML preview rendering. */
export function lookupSessionSiteAsset(sessionID: string | undefined, refPath: string): string | undefined {
  if (!sessionID || !refPath) return undefined
  const map = sessionAssets.get(sessionID)
  if (!map) return undefined
  const clean = normalizeKeyPath(refPath.split("?")[0] ?? refPath)
  if (map.has(clean)) return map.get(clean)
  const base = clean.split("/").pop()
  if (base && map.has(base)) return map.get(base)
  for (const [key, value] of map.entries()) {
    if (key.endsWith(`/${clean}`) || key.endsWith(clean)) return value
  }
  return undefined
}

/** Reactive list of AI-generated websites currently docked in the session's right side panel. */
export function dockedSitesForSession(sessionID: string | undefined): readonly ExtractedWebsite[] {
  if (!sessionID) return []
  return store.dockedBySession[sessionID] ?? []
}

/** Active docked website ID for the session's side panel. */
export function activeDockedSiteId(sessionID: string | undefined): string | undefined {
  if (!sessionID) return undefined
  const list = store.dockedBySession[sessionID] ?? []
  const selected = store.activeIdBySession[sessionID]
  if (selected && list.some((item) => item.id === selected)) return selected
  return list[0]?.id
}

/** Active docked website entry for the session's side panel. */
export function activeDockedSite(sessionID: string | undefined): ExtractedWebsite | undefined {
  if (!sessionID) return undefined
  const list = dockedSitesForSession(sessionID)
  const id = activeDockedSiteId(sessionID)
  return list.find((item) => item.id === id) ?? list[0]
}

/** Whether a specific website card is currently hidden into the right side panel. */
export function isSiteDocked(sessionID: string | undefined, siteId: string): boolean {
  if (!sessionID) return false
  const list = store.dockedBySession[sessionID]
  return Boolean(list?.some((item) => item.id === siteId))
}

/** Updates a docked site's HTML/title in place if it's already docked (e.g. during streaming or follow-up edits). */
export function syncDockedSiteIfPresent(sessionID: string | undefined, site: ExtractedWebsite): void {
  if (!sessionID) return
  const current = store.dockedBySession[sessionID]
  if (!current) return
  const idx = current.findIndex((item) => item.id === site.id)
  if (idx === -1) return
  const existing = current[idx]
  if (existing && existing.html === site.html && existing.title === site.title && existing.url === site.url) return
  setStore("dockedBySession", sessionID, idx, site)
}

/** Docks a generated website from the chat timeline into the right side panel and triggers sidebar reveal. */
export function dockSiteToSidebar(sessionID: string | undefined, site: ExtractedWebsite): void {
  if (!sessionID) return
  const existing = store.dockedBySession[sessionID] ?? []
  const withoutSame = existing.filter((item) => item.id !== site.id)
  setStore("dockedBySession", sessionID, [...withoutSame, site])
  setStore("activeIdBySession", sessionID, site.id)
  nextSeq += 1
  setStore("openSignal", { sessionID, siteId: site.id, seq: nextSeq })
}

/** Restores a docked website from the right side panel back inline into the chat message. */
export function undockSiteFromSidebar(sessionID: string | undefined, siteId: string): void {
  if (!sessionID) return
  const existing = store.dockedBySession[sessionID]
  if (!existing) return
  const next = existing.filter((item) => item.id !== siteId)
  setStore("dockedBySession", sessionID, next)
  if (store.activeIdBySession[sessionID] === siteId) {
    setStore("activeIdBySession", sessionID, next[0]?.id)
  }
}

/** Selects a specific docked tab inside the session's side panel. */
export function selectDockedSite(sessionID: string | undefined, siteId: string): void {
  if (!sessionID) return
  setStore("activeIdBySession", sessionID, siteId)
}

/** Pulses the sidebar to open and select an already-docked website. */
export function focusDockedSiteInSidebar(sessionID: string | undefined, siteId?: string): void {
  if (!sessionID) return
  if (siteId) setStore("activeIdBySession", sessionID, siteId)
  nextSeq += 1
  setStore("openSignal", { sessionID, siteId, seq: nextSeq })
}

/** Reactive trigger consumed by the built-in site-preview side panel plugin. */
export function sitePreviewOpenSignal() {
  return store.openSignal
}

/** Globally pinned widgets/pages persisted in the sidebar across sessions (max 6). */
export function pinnedWidgets(): readonly ExtractedWebsite[] {
  return store.pinnedWidgets
}

export function isWidgetPinned(siteId: string): boolean {
  return store.pinnedWidgets.some((item) => item.id === siteId)
}

export function pinWidgetToSidebar(site: ExtractedWebsite, sessionID?: string): void {
  const next = [site, ...store.pinnedWidgets.filter((item) => item.id !== site.id)].slice(0, MAX_PINNED_WIDGETS)
  setStore("pinnedWidgets", next)
  savePinnedWidgets(next)
  if (sessionID) dockSiteToSidebar(sessionID, site)
}

export function unpinWidgetFromSidebar(siteId: string): void {
  const next = store.pinnedWidgets.filter((item) => item.id !== siteId)
  setStore("pinnedWidgets", next)
  savePinnedWidgets(next)
}
