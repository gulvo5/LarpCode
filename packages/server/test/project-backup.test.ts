import { mkdtemp, mkdir, rm, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { expect, test } from "bun:test"
import { createProjectBackupSnapshot } from "../src/handlers/project-backup"

test("createProjectBackupSnapshot copies source files while skipping build and git directories", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "oc-backup-test-"))
  const projectDir = path.join(tempRoot, "my-app")
  const dataRoot = path.join(tempRoot, "data")

  try {
    await mkdir(path.join(projectDir, "src"), { recursive: true })
    await mkdir(path.join(projectDir, "node_modules", "pkg"), { recursive: true })
    await mkdir(path.join(projectDir, ".git", "objects"), { recursive: true })
    await Bun.write(path.join(projectDir, "package.json"), '{"name":"my-app"}')
    await Bun.write(path.join(projectDir, "src", "index.ts"), "export const ok = true\n")
    await Bun.write(path.join(projectDir, "node_modules", "pkg", "index.js"), "ignored")
    await Bun.write(path.join(projectDir, ".git", "HEAD"), "ref: refs/heads/main\n")

    const result = await createProjectBackupSnapshot({ dataRoot, projectDir, label: "My App" })

    expect(result.fileCount).toBe(2)
    expect(result.projectName).toBe("My App")
    expect(await Bun.file(path.join(result.backupDir, "package.json")).text()).toBe('{"name":"my-app"}')
    expect(await Bun.file(path.join(result.backupDir, "src", "index.ts")).text()).toBe("export const ok = true\n")
    expect(await stat(path.join(result.backupDir, ".opencode-backup-manifest.json")).then((s) => s.isFile())).toBe(true)
    expect(await stat(path.join(result.backupDir, "node_modules")).catch(() => undefined)).toBeUndefined()
    expect(await stat(path.join(result.backupDir, ".git")).catch(() => undefined)).toBeUndefined()
  } finally {
    await rm(tempRoot, { recursive: true, force: true })
  }
})
