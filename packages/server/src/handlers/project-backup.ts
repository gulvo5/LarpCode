import { copyFile, mkdir, readdir, stat } from "node:fs/promises"
import path from "node:path"
import { Global } from "@opencode/util/global"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import type { HttpServerRequest } from "effect/http"
import { requestRef } from "../location"

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  ".turbo",
  ".next",
  ".nuxt",
  ".svelte-kit",
  "target",
  ".cache",
  ".venv",
  "venv",
  "__pycache__",
  ".parcel-cache",
  ".opencode-backups",
])

const MAX_FILES = 12_000
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024

function sanitizeSlug(name: string): string {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return clean || "project"
}

function formatBackupStamp(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

async function copyTree(
  srcDir: string,
  destDir: string,
  state: { files: number; bytes: number },
): Promise<void> {
  if (state.files >= MAX_FILES) return
  await mkdir(destDir, { recursive: true })
  const entries = await readdir(srcDir, { withFileTypes: true })
  for (const entry of entries) {
    if (state.files >= MAX_FILES) break
    if (entry.isSymbolicLink()) continue
    const srcPath = path.join(srcDir, entry.name)
    const destPath = path.join(destDir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await copyTree(srcPath, destPath, state)
      continue
    }
    if (!entry.isFile()) continue
    const info = await stat(srcPath).catch(() => undefined)
    if (!info || info.size > MAX_SINGLE_FILE_BYTES) continue
    await copyFile(srcPath, destPath)
    state.files += 1
    state.bytes += info.size
  }
}

/** Creates an isolated automatic project backup snapshot under `$OPENCODE_DATA/backups/projects`. */
export async function createProjectBackupSnapshot(input: {
  readonly dataRoot: string
  readonly projectDir: string
  readonly label?: string
}) {
  const resolved = path.resolve(input.projectDir)
  const info = await stat(resolved).catch(() => undefined)
  if (!info?.isDirectory()) {
    throw new Error(`Project directory does not exist: ${resolved}`)
  }

  const now = Date.now()
  const rawName = input.label?.trim() || path.basename(resolved) || "project"
  const folderName = `${sanitizeSlug(rawName)}-${formatBackupStamp(now)}`
  const backupRoot = path.join(input.dataRoot, "backups", "projects")
  const backupDir = path.join(backupRoot, folderName)

  const state = { files: 0, bytes: 0 }
  await copyTree(resolved, backupDir, state)

  await Bun.write(
    path.join(backupDir, ".opencode-backup-manifest.json"),
    JSON.stringify(
      {
        projectDir: resolved,
        projectName: rawName,
        createdAt: now,
        fileCount: state.files,
        totalBytes: state.bytes,
      },
      null,
      2,
    ),
  )

  return {
    backupDir,
    projectDir: resolved,
    projectName: rawName,
    fileCount: state.files,
    totalBytes: state.bytes,
    createdAt: now,
  }
}

/** `project.backup` endpoint handler in `server.experimental`. */
export const makeProjectBackup = Effect.gen(function* () {
  const locations = yield* LocationServiceMap.Service
  const global = yield* Global.Service

  return {
    backup: Effect.fn("ProjectBackupHandler.backup")(function* (
      query: { readonly location?: { readonly directory?: string } },
      payload: { readonly directory?: string; readonly label?: string },
      request: HttpServerRequest.HttpServerRequest,
    ) {
      const explicit = payload.directory?.trim() || query.location?.directory?.trim()
      const targetDir = explicit
        ? explicit
        : yield* Location.Service.use((loc) => Effect.succeed(loc.directory)).pipe(
            Effect.provide(locations.get(requestRef(request))),
            Effect.catch(() => Effect.succeed(requestRef(request).directory)),
          )

      if (!targetDir) {
        return yield* new InvalidRequestError({ message: "Project directory is required", field: "directory" })
      }

      const result = yield* Effect.tryPromise({
        try: () =>
          createProjectBackupSnapshot({
            dataRoot: global.data,
            projectDir: targetDir,
            label: payload.label,
          }),
        catch: (error) =>
          new InvalidRequestError({
            message: error instanceof Error ? error.message : String(error),
          }),
      })

      return { data: result }
    }),
  }
})
