import { spawn } from "node:child_process"
import { mkdir, open, readdir, rename, stat, unlink } from "node:fs/promises"
import path from "node:path"
import { app, shell } from "electron"
import { Effect, Option, Schema } from "effect"
import type { Platform, UpdateTarget } from "./machine"

const LATEST_RELEASE_URL = "https://api.github.com/repos/gulvo5/LarpCode/releases/latest"
const LATEST_RELEASE_WEB_URL = "https://github.com/gulvo5/LarpCode/releases/latest"

const CHECK_TIMEOUT_MS = 15_000

const githubAssetSchema = Schema.Struct({
  name: Schema.String,
  browser_download_url: Schema.String,
  size: Schema.Number,
})

const githubReleaseSchema = Schema.Struct({
  tag_name: Schema.String,
  html_url: Schema.String,
  name: Schema.optional(Schema.String),
  body: Schema.optional(Schema.String),
  draft: Schema.optional(Schema.Boolean),
  prerelease: Schema.optional(Schema.Boolean),
  assets: Schema.Array(githubAssetSchema),
})

const decodeGithubRelease = Schema.decodeUnknownOption(Schema.fromJsonString(githubReleaseSchema))

type GithubAsset = typeof githubAssetSchema.Type

type DownloadProgress = {
  readonly percent: number
  readonly downloadedBytes: number
  readonly totalBytes?: number
}

type PendingGithubRelease = {
  readonly version: string
  readonly htmlUrl: string
  readonly notes?: string
  readonly assetName?: string
  readonly downloadUrl?: string
  readonly size?: number
}

function parseSemverParts(raw: string): readonly number[] {
  const cleaned = raw.trim().replace(/^v/i, "").split("-")[0] ?? ""
  if (!cleaned) return []

  return cleaned.split(".").map((part) => {
    const parsed = Number.parseInt(part, 10)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
  })
}

export function isNewerReleaseVersion(latestRaw: string, currentRaw: string): boolean {
  const latest = parseSemverParts(latestRaw)
  const current = parseSemverParts(currentRaw)
  if (latest.length === 0 || current.length === 0) return false

  const count = Math.max(latest.length, current.length)
  for (let i = 0; i < count; i++) {
    const a = latest[i] ?? 0
    const b = current[i] ?? 0
    if (a > b) return true
    if (a < b) return false
  }

  return false
}

function selectInstallerAsset(assets: readonly GithubAsset[]): GithubAsset | undefined {
  if (process.platform !== "win32") return undefined

  const installers = assets.filter((asset) => asset.name.toLowerCase().endsWith(".exe"))
  if (installers.length === 0) return undefined

  const archToken = process.arch === "arm64" ? "arm64" : "x64"
  return installers.find((asset) => asset.name.toLowerCase().includes(archToken)) ?? installers[0]
}

async function fetchLatestReleaseViaRedirect(): Promise<typeof githubReleaseSchema.Type> {
  const response = await fetch(LATEST_RELEASE_WEB_URL, {
    method: "HEAD",
    redirect: "follow",
    headers: { "User-Agent": "LarpCode-Desktop" },
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  })

  if (!response.ok) throw new Error(`GitHub Releases fallback failed (${response.status})`)

  const match = /\/releases\/tag\/([^/?#]+)/i.exec(response.url)
  const tagName = match?.[1] ? decodeURIComponent(match[1]) : ""
  if (!tagName) throw new Error("Unable to determine latest release tag from GitHub")

  const version = releaseVersionTag(tagName)
  const archToken = process.arch === "arm64" ? "arm64" : "x64"
  const assetName = `LarpCode-Setup-${version}-${archToken}.exe`
  const downloadUrl = `https://github.com/gulvo5/LarpCode/releases/download/${encodeURIComponent(tagName)}/${assetName}`

  const head = await fetch(downloadUrl, {
    method: "HEAD",
    redirect: "follow",
    headers: { "User-Agent": "LarpCode-Desktop" },
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  }).catch(() => undefined)

  const sizeHeader = head?.ok ? Number(head.headers.get("content-length") ?? "0") : 0
  const assets: GithubAsset[] =
    process.platform === "win32" && head?.ok
      ? [
          {
            name: assetName,
            browser_download_url: downloadUrl,
            size: Number.isFinite(sizeHeader) && sizeHeader > 0 ? sizeHeader : 0,
          },
        ]
      : []

  return {
    tag_name: tagName,
    html_url: response.url,
    draft: false,
    prerelease: false,
    assets,
  }
}

async function fetchLatestRelease() {
  const response = await fetch(LATEST_RELEASE_URL, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "LarpCode-Desktop",
    },
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  }).catch(() => undefined)

  if (response?.ok) {
    const text = await response.text()
    const decoded = decodeGithubRelease(text)
    if (Option.isSome(decoded)) return decoded.value
  }

  return fetchLatestReleaseViaRedirect()
}

async function downloadInstaller(
  url: string,
  destPath: string,
  expectedSize?: number,
  onProgress?: (progress: DownloadProgress) => void,
) {
  await mkdir(path.dirname(destPath), { recursive: true })

  const existing = await stat(destPath).catch(() => undefined)
  if (existing?.isFile() && expectedSize !== undefined && existing.size === expectedSize) {
    onProgress?.({ percent: 100, downloadedBytes: existing.size, totalBytes: expectedSize })
    return destPath
  }

  const response = await fetch(url, {
    headers: { "User-Agent": "LarpCode-Desktop" },
  })
  if (!response.ok || !response.body) {
    throw new Error(`Failed to download update installer (${response.status})`)
  }

  const headerLength = Number(response.headers.get("content-length") ?? "0")
  const totalBytes = Number.isFinite(headerLength) && headerLength > 0 ? headerLength : expectedSize
  const partPath = `${destPath}.part`
  const handle = await open(partPath, "w")
  const reader = response.body.getReader()
  let downloadedBytes = 0
  let lastPercent = -1
  let completed = false

  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      await handle.write(next.value)
      downloadedBytes += next.value.byteLength
      if (totalBytes && totalBytes > 0) {
        const percent = Math.min(99, Math.floor((downloadedBytes * 100) / totalBytes))
        if (percent !== lastPercent) {
          lastPercent = percent
          onProgress?.({ percent, downloadedBytes, totalBytes })
        }
      }
    }
    completed = true
  } finally {
    await handle.close()
    if (!completed) await unlink(partPath).catch(() => undefined)
  }

  await rename(partPath, destPath)
  onProgress?.({ percent: 100, downloadedBytes, totalBytes: totalBytes ?? downloadedBytes })
  return destPath
}

async function launchInstaller(installerPath: string): Promise<void> {
  if (process.platform === "win32") {
    const spawned = await new Promise<boolean>((resolve) => {
      const child = spawn(installerPath, ["--updated"], {
        detached: true,
        stdio: "ignore",
      })
      child.once("error", () => resolve(false))
      child.once("spawn", () => {
        child.unref()
        resolve(true)
      })
    })

    if (spawned) return
  }

  const openError = await shell.openPath(installerPath)
  if (openError) throw new Error(openError)
}

async function findCachedInstaller(updatesDir: string): Promise<string | undefined> {
  const entries = await readdir(updatesDir).catch(() => [])
  const exes = entries.filter((name) => name.toLowerCase().endsWith(".exe")).sort()
  const latest = exes.at(-1)
  return latest ? path.join(updatesDir, latest) : undefined
}

function releaseVersionTag(tagName: string): string {
  return tagName.trim().replace(/^v/i, "")
}

export const make = Effect.fn("Updater.platform")(function* (_channel: string, currentVersion?: string) {
  const activeVersion = currentVersion ?? app.getVersion()
  const updatesDir = path.join(app.getPath("temp"), "LarpCode-Updates")
  let pending: PendingGithubRelease | undefined
  let stagedPath: string | undefined

  const checkForUpdate = Effect.tryPromise({
    try: async (): Promise<UpdateTarget | undefined> => {
      const release = await fetchLatestRelease()
      if (release.draft || release.prerelease) return undefined

      const latestVersion = releaseVersionTag(release.tag_name)
      if (!isNewerReleaseVersion(latestVersion, activeVersion)) return undefined

      const notes = release.body?.trim() || undefined
      const asset = selectInstallerAsset(release.assets)
      if (!asset) {
        pending = { version: latestVersion, htmlUrl: release.html_url, notes }
        return { mode: "external", version: latestVersion, url: release.html_url, notes }
      }

      pending = {
        version: latestVersion,
        htmlUrl: release.html_url,
        notes,
        assetName: asset.name,
        downloadUrl: asset.browser_download_url,
        size: asset.size > 0 ? asset.size : undefined,
      }

      return { mode: "restart", version: latestVersion, notes, url: release.html_url }
    },
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })

  const stageUpdate = (options: {
    readonly differential: boolean
    readonly onProgress?: (progress: DownloadProgress) => void
  }) =>
    Effect.tryPromise({
      try: async () => {
        if (!pending?.downloadUrl || !pending.assetName) {
          throw new Error("No downloadable Windows installer found in latest release")
        }

        stagedPath = await downloadInstaller(
          pending.downloadUrl,
          path.join(updatesDir, pending.assetName),
          pending.size,
          options.onProgress,
        )
      },
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    })

  const installAndRestart = Effect.tryPromise({
    try: async () => {
      let installerPath = stagedPath

      if (!installerPath && pending?.assetName) {
        const candidate = path.join(updatesDir, pending.assetName)
        const info = await stat(candidate).catch(() => undefined)
        if (info?.isFile() && (pending.size === undefined || info.size === pending.size)) {
          installerPath = candidate
        }
      }

      if (!installerPath && pending?.downloadUrl && pending.assetName) {
        installerPath = await downloadInstaller(
          pending.downloadUrl,
          path.join(updatesDir, pending.assetName),
          pending.size,
        )
      }

      if (!installerPath) {
        installerPath = await findCachedInstaller(updatesDir)
      }

      if (!installerPath) {
        if (pending?.htmlUrl) {
          await shell.openExternal(pending.htmlUrl)
          return
        }
        throw new Error("Update installer file is missing")
      }

      await launchInstaller(installerPath)

      setTimeout(() => app.quit(), 150)
    },
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })

  const externalInstall = (url: string) =>
    Effect.tryPromise({
      try: () => shell.openExternal(url),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    })

  return {
    checkForUpdate,
    stageUpdate,
    installAndRestart,
    externalInstall,
  } satisfies Platform
})
