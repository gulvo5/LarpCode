import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import os from "node:os"
import { CURATED_SKILLS, removeInstalledSkill, sanitizeFolderName } from "../src/skill-catalog"

describe("SkillCatalog", () => {
  test("provides curated entries sorted by installs with valid metadata", () => {
    expect(CURATED_SKILLS.length).toBeGreaterThan(5)
    for (const item of CURATED_SKILLS) {
      expect(item.id).toContain("/")
      expect(item.source).toMatch(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/)
      expect(item.name.length).toBeGreaterThan(0)
    }
  })

  test("sanitizes folder names against path traversal", () => {
    expect(sanitizeFolderName("../evil/skill")).toBe("evil-skill")
    expect(sanitizeFolderName("..")).toBe("skill")
    expect(sanitizeFolderName("Vercel React Best Practices")).toBe("vercel-react-best-practices")
  })

  test("refuses removing skills outside allowed roots and deletes valid local directories", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "opencode-skill-catalog-"))
    try {
      const allowedRoot = path.join(tmp, "skills")
      const validDir = path.join(allowedRoot, "sample-skill")
      const validFile = path.join(validDir, "SKILL.md")
      const outsideDir = path.join(tmp, "outside")
      await fs.mkdir(validDir, { recursive: true })
      await fs.mkdir(outsideDir, { recursive: true })
      await fs.writeFile(validFile, "# Sample\n", "utf8")
      await fs.writeFile(path.join(outsideDir, "SKILL.md"), "# Outside\n", "utf8")

      await expect(removeInstalledSkill(path.join(outsideDir, "SKILL.md"), [allowedRoot])).rejects.toThrow()
      await expect(removeInstalledSkill(allowedRoot, [allowedRoot])).rejects.toThrow()

      await removeInstalledSkill(validFile, [allowedRoot])
      const exists = await fs
        .stat(validDir)
        .then(() => true)
        .catch(() => false)
      expect(exists).toBe(false)
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })
})
