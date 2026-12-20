import { afterEach, expect, test } from "bun:test"
import { Effect } from "effect"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  extractProfileRecoveryFromOpencodeConfig,
  mergeDesktopBackup,
  readDesktopBackupSync,
  writeDesktopBackup,
} from "./user-profile"

const roots: string[] = []
const originalXdg = process.env.XDG_CONFIG_HOME

afterEach(async () => {
  if (originalXdg === undefined) delete process.env.XDG_CONFIG_HOME
  if (originalXdg !== undefined) process.env.XDG_CONFIG_HOME = originalXdg
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true }).catch(() => undefined)))
})

test("recovers username and GitHub bearer token from opencode.jsonc comments and trailing commas", () => {
  const recovered = extractProfileRecoveryFromOpencodeConfig(`{
    // saved earlier
    "username": "Janklod2248",
    "mcp": {
      "servers": {
        "github": {
          "type": "remote",
          "url": "https://api.githubcopilot.com/mcp/",
          "headers": {
            "Authorization": "Bearer ghp_exampleToken1234567890",
          },
        },
      },
    },
  }`)

  expect(recovered).toEqual({
    nickname: "Janklod2248",
    githubToken: "ghp_exampleToken1234567890",
  })
})

test("preserves existing backup locale and profile when partial patch updates one section", () => {
  const existing = {
    locale: "ru",
    profile: {
      nickname: "Leon",
      prompted: true,
      githubToken: "ghp_savedToken",
    },
  }

  const next = mergeDesktopBackup(existing, { locale: "uk" }, 12345)

  expect(next).toEqual({
    version: 1,
    updatedAt: 12345,
    locale: "uk",
    profile: {
      nickname: "Leon",
      prompted: true,
      githubToken: "ghp_savedToken",
    },
  })
})

test("reads and persists durable desktop backup with opencode.json fallback recovery", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "larpcode-backup-test-"))
  roots.push(root)
  process.env.XDG_CONFIG_HOME = root

  const opencodeDir = path.join(root, "opencode")
  await mkdir(opencodeDir, { recursive: true })
  await writeFile(
    path.join(opencodeDir, "opencode.json"),
    JSON.stringify({
      username: "LeonRecovered",
      mcp: {
        servers: {
          github: {
            type: "remote",
            url: "https://api.githubcopilot.com/mcp/",
            headers: { Authorization: "Bearer ghp_recovered123456" },
          },
        },
      },
    }),
    "utf8",
  )

  const recovered = readDesktopBackupSync()
  expect(recovered.profile).toEqual({
    nickname: "LeonRecovered",
    githubToken: "ghp_recovered123456",
    prompted: true,
  })

  await Effect.runPromise(
    writeDesktopBackup({
      locale: "ru",
      profile: {
        nickname: "LeonRecovered",
        banner: "aurora",
        status: "coding",
        stack: ["TypeScript", "SolidJS", "Rust"],
        includeInPrompt: true,
        prompted: true,
        presentationSeen: true,
      },
    }),
  )

  const afterDisconnect = readDesktopBackupSync()
  expect(afterDisconnect.locale).toBe("ru")
  expect(afterDisconnect.profile?.githubToken).toBeUndefined()
  expect(afterDisconnect.profile?.prompted).toBe(true)
  expect(afterDisconnect.profile?.presentationSeen).toBe(true)
  expect(afterDisconnect.profile?.stack).toEqual(["TypeScript", "SolidJS", "Rust"])
})
