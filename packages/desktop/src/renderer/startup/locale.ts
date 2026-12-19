import { loadLocaleDict, normalizeLocale, type Locale, type Platform } from "@opencode/app/desktop"
import { storedLocaleValue } from "./locale-value"

// The stored language lives in the main process's SQLite store, behind the IPC port, with a home-dir
// durable backup beside it so updates/reinstalls never lose the chosen language. A copy of the last
// valid answer in localStorage lets the shell mount fast when non-empty; SQLite & backup are still
// checked every launch so an empty or stale cache never locks the UI in English.
const cacheKey = "opencode.desktop.language"
const legacyCacheKey = "opencode.global.dat:language"

function cacheLocale(locale: Locale) {
  try {
    localStorage.setItem(cacheKey, JSON.stringify({ locale }))
  } catch {}
}

function readCachedLocale(): Locale | undefined {
  try {
    return storedLocale(localStorage.getItem(cacheKey)) ?? storedLocale(localStorage.getItem(legacyCacheKey))
  } catch {
    return undefined
  }
}

export async function preloadStoredLocale(platform: Platform) {
  const resolveFresh = async (): Promise<Locale | undefined> => {
    const raw = await Promise.resolve(platform.storage?.("opencode.global.dat").getItem("language")).catch(() => null)
    const fromStore = storedLocale(raw)

    if (fromStore) {
      cacheLocale(fromStore)

      return fromStore
    }

    const backup = await platform.readDesktopBackup?.().catch(() => undefined)
    const backupRaw = backup?.locale?.trim()

    if (!backupRaw) return undefined
    const normalized = normalizeLocale(backupRaw)
    cacheLocale(normalized)

    return normalized
  }

  const cached = readCachedLocale()

  if (cached) {
    void resolveFresh()

    if (cached !== "en") await loadLocaleDict(cached)

    return cached
  }

  const fresh = await resolveFresh()

  if (!fresh) return undefined

  if (fresh !== "en") await loadLocaleDict(fresh)

  return fresh
}

export function storedLocale(raw: string | null | undefined): Locale | undefined {
  const locale = storedLocaleValue(raw)

  if (!locale) return

  return normalizeLocale(locale)
}
