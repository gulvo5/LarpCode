import { createBrowserDraftStore } from "@/runtime/persistence/drafts"
import { basePath } from "./base-path"
import type { Platform } from "./platform"

export function createWebPlatform(version: string) {
  const platform: Platform = {
    platform: "web",
    draftStore: createBrowserDraftStore(),
    version,
    openExternal(value) {
      if (!URL.canParse(value)) return
      const url = new URL(value)

      if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:") return
      window.open(url.href, "_blank", "noopener,noreferrer")
    },
    restart: async () => window.location.reload(),
    async notify(title, description, onClick) {
      if (!("Notification" in window)) return

      const permission =
        Notification.permission === "default"
          ? await Notification.requestPermission().catch(() => "denied")
          : Notification.permission

      if (permission !== "granted") return

      if (document.visibilityState === "visible" && document.hasFocus()) return

      const notification = new Notification(title, {
        body: description ?? "",
        icon: "https://opencode.ai/favicon-96x96-v3.png",
      })

      notification.onclick = () => {
        window.focus()
        onClick?.()
        notification.close()
      }
    },
  }

  return {
    platform,
    currentServerUrl: getCurrentServerUrl(),
  }
}

export function resolveWebServerUrl(input: {
  mode?: string
  dev: boolean
  protocol: string
  origin: string
  basePath: string
  hostname: string
  envHost?: string
  envPort?: string
}) {
  if (input.mode === "none") return undefined

  if (input.dev) {
    const loopback =
      input.hostname === "localhost" || input.hostname === "[::1]" || input.hostname.startsWith("127.")

    const host = input.envHost ?? (loopback ? input.hostname : "localhost")

    return `http://${host}:${input.envPort ?? "4096"}`
  }

  // Native WebView shells (Capacitor/Ionic/file) bundle the client locally rather than being served by a backend.
  if (input.protocol !== "http:" && input.protocol !== "https:") return undefined

  // A build under a base path reaches the server through the same prefix.
  return input.origin + input.basePath
}

function getCurrentServerUrl() {
  return resolveWebServerUrl({
    mode: import.meta.env.VITE_OPENCODE_SERVER_MODE,
    dev: import.meta.env.DEV,
    protocol: location.protocol,
    origin: location.origin,
    basePath,
    hostname: location.hostname,
    envHost: import.meta.env.VITE_OPENCODE_SERVER_HOST,
    envPort: import.meta.env.VITE_OPENCODE_SERVER_PORT,
  })
}
