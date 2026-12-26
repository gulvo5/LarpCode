export * as SkillCatalog from "./skill-catalog.js"

import type { Skill } from "@opencode/schema/skill"
import path from "path"
import fs from "node:fs/promises"

const CACHE_TTL_MS = 10 * 60 * 1000
const MAX_INSTALL_FILES = 24
const MAX_FILE_BYTES = 1024 * 1024

type CachedLeaderboard = {
  fetchedAt: number
  entries: Skill.CatalogEntry[]
}

let leaderboardCache: CachedLeaderboard | undefined

export const CURATED_SKILLS: readonly Skill.CatalogEntry[] = [
  {
    id: "vercel-labs/skills/find-skills",
    source: "vercel-labs/skills",
    skillId: "find-skills",
    name: "find-skills",
    description: "Discover and search open agent skills directly from skills.sh.",
    author: "vercel-labs",
    installs: 4919509,
    registry: "skills.sh",
    tags: ["discovery", "skills.sh"],
    url: "https://skills.sh/vercel-labs/skills/find-skills",
  },
  {
    id: "vercel-labs/agent-skills/vercel-react-best-practices",
    source: "vercel-labs/agent-skills",
    skillId: "vercel-react-best-practices",
    name: "vercel-react-best-practices",
    description: "70+ prioritized React and Next.js performance, bundle, and architecture rules.",
    author: "vercel-labs",
    installs: 1017968,
    registry: "vercel",
    tags: ["react", "nextjs", "frontend"],
    url: "https://skills.sh/vercel-labs/agent-skills/vercel-react-best-practices",
  },
  {
    id: "vercel-labs/agent-skills/vercel-composition-patterns",
    source: "vercel-labs/agent-skills",
    skillId: "vercel-composition-patterns",
    name: "vercel-composition-patterns",
    description: "Scalable compound component patterns and clean React API composition.",
    author: "vercel-labs",
    installs: 412000,
    registry: "vercel",
    tags: ["react", "architecture"],
    url: "https://skills.sh/vercel-labs/agent-skills/vercel-composition-patterns",
  },
  {
    id: "vercel-labs/agent-skills/web-design-guidelines",
    source: "vercel-labs/agent-skills",
    skillId: "web-design-guidelines",
    name: "web-design-guidelines",
    description: "Accessible, crisp web UI layout, typography, contrast, and interaction checks.",
    author: "vercel-labs",
    installs: 685000,
    registry: "vercel",
    tags: ["design", "ui", "a11y"],
    url: "https://skills.sh/vercel-labs/agent-skills/web-design-guidelines",
  },
  {
    id: "anthropics/skills/frontend-design",
    source: "anthropics/skills",
    skillId: "frontend-design",
    name: "frontend-design",
    description: "Anthropic frontend-design skill for cohesive, high-craft interfaces.",
    author: "anthropics",
    installs: 1296199,
    registry: "anthropic",
    tags: ["frontend", "design", "ui"],
    url: "https://skills.sh/anthropics/skills/frontend-design",
  },
  {
    id: "anthropics/skills/webapp-testing",
    source: "anthropics/skills",
    skillId: "webapp-testing",
    name: "webapp-testing",
    description: "End-to-end Playwright and browser lifecycle verification workflows.",
    author: "anthropics",
    installs: 540000,
    registry: "anthropic",
    tags: ["testing", "playwright"],
    url: "https://skills.sh/anthropics/skills/webapp-testing",
  },
  {
    id: "anthropics/skills/mcp-builder",
    source: "anthropics/skills",
    skillId: "mcp-builder",
    name: "mcp-builder",
    description: "Design, schema validation, and testing workflow for MCP servers.",
    author: "anthropics",
    installs: 390000,
    registry: "anthropic",
    tags: ["mcp", "protocol"],
    url: "https://skills.sh/anthropics/skills/mcp-builder",
  },
  {
    id: "mattpocock/skills/grill-me",
    source: "mattpocock/skills",
    skillId: "grill-me",
    name: "grill-me",
    description: "Structured technical interview to resolve design decisions before coding.",
    author: "mattpocock",
    installs: 1765772,
    registry: "community",
    tags: ["planning", "architecture"],
    url: "https://skills.sh/mattpocock/skills/grill-me",
  },
  {
    id: "mattpocock/skills/tdd",
    source: "mattpocock/skills",
    skillId: "tdd",
    name: "tdd",
    description: "Strict red-green-refactor test-driven development discipline.",
    author: "mattpocock",
    installs: 1394873,
    registry: "community",
    tags: ["testing", "tdd"],
    url: "https://skills.sh/mattpocock/skills/tdd",
  },
  {
    id: "mattpocock/skills/improve-codebase-architecture",
    source: "mattpocock/skills",
    skillId: "improve-codebase-architecture",
    name: "improve-codebase-architecture",
    description: "Identify coupling, tighten module boundaries, and refactor safely.",
    author: "mattpocock",
    installs: 1416105,
    registry: "community",
    tags: ["architecture", "refactor"],
    url: "https://skills.sh/mattpocock/skills/improve-codebase-architecture",
  },
  {
    id: "obra/superpowers/brainstorming",
    source: "obra/superpowers",
    skillId: "brainstorming",
    name: "brainstorming",
    description: "Explore requirements, edge cases, and design alternatives before implementation.",
    author: "obra",
    installs: 510000,
    registry: "community",
    tags: ["planning", "workflow"],
    url: "https://skills.sh/obra/superpowers/brainstorming",
  },
  {
    id: "cloudflare/security-audit-skill/security-audit",
    source: "cloudflare/security-audit-skill",
    skillId: "security-audit",
    name: "security-audit",
    description: "Multi-pass security and vulnerability audit checklist.",
    author: "cloudflare",
    installs: 215000,
    registry: "community",
    tags: ["security", "audit"],
    url: "https://skills.sh/cloudflare/security-audit-skill/security-audit",
  },
]

function inferRegistry(source: string): Skill.CatalogRegistry {
  const lower = source.toLowerCase()
  if (lower.startsWith("anthropics/")) return "anthropic"
  if (lower.startsWith("vercel-labs/") || lower.startsWith("vercel/")) return "vercel"
  return "skills.sh"
}

function unescapeJsonFragment(raw: string): string {
  return raw.replace(/\\"/g, '"').replace(/\\\\/g, "\\")
}

async function fetchLeaderboardFromSkillsSh(): Promise<Skill.CatalogEntry[]> {
  if (leaderboardCache && Date.now() - leaderboardCache.fetchedAt < CACHE_TTL_MS) {
    return leaderboardCache.entries
  }
  const response = await fetch("https://skills.sh/", {
    headers: { "User-Agent": "LarpCode/1.0" },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => undefined)
  if (!response?.ok) return [...CURATED_SKILLS]

  const html = await response.text().catch(() => "")
  const seen = new Set<string>()
  const parsed: Skill.CatalogEntry[] = []

  // Parse Next.js RSC embedded catalog payload objects {"source":"...","skillId":"...","name":"...","installs":N}
  const regex = /\\"source\\":\\"([^"]+)\\",\\"skillId\\":\\"([^"]+)\\",\\"name\\":\\"([^"]+)\\",\\"installs\\":(\d+)/g
  for (const match of html.matchAll(regex)) {
    const source = unescapeJsonFragment(match[1] ?? "")
    const skillId = unescapeJsonFragment(match[2] ?? "")
    const name = unescapeJsonFragment(match[3] ?? "")
    const installs = Number(match[4] ?? 0)
    if (!source || !skillId || !name) continue
    const id = `${source}/${skillId}`
    if (seen.has(id)) continue
    seen.add(id)
    const owner = source.split("/")[0] || undefined
    parsed.push({
      id,
      source,
      skillId,
      name,
      ...(owner ? { author: owner } : {}),
      ...(Number.isFinite(installs) && installs > 0 ? { installs } : {}),
      registry: inferRegistry(source),
      url: `https://skills.sh/${source}/${skillId}`,
    })
    if (parsed.length >= 160) break
  }

  const merged = mergeCatalogEntries(parsed, CURATED_SKILLS)
  leaderboardCache = { fetchedAt: Date.now(), entries: merged }
  return merged
}

async function searchSkillsShApi(query: string): Promise<Skill.CatalogEntry[]> {
  const clean = query.trim()
  if (clean.length < 2) return []
  const url = `https://skills.sh/api/search?q=${encodeURIComponent(clean)}`
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "LarpCode/1.0" },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => undefined)
  if (!response?.ok) return []

  const json = (await response.json().catch(() => undefined)) as
    | { readonly skills?: ReadonlyArray<{ id?: string; source?: string; skillId?: string; name?: string; installs?: number }> }
    | undefined
  const rows = json?.skills
  if (!Array.isArray(rows)) return []

  const out: Skill.CatalogEntry[] = []
  for (const item of rows) {
    if (!item?.source || !item?.skillId || !item?.name) continue
    const owner = item.source.split("/")[0] || undefined
    out.push({
      id: item.id || `${item.source}/${item.skillId}`,
      source: item.source,
      skillId: item.skillId,
      name: item.name,
      ...(owner ? { author: owner } : {}),
      ...(typeof item.installs === "number" ? { installs: item.installs } : {}),
      registry: inferRegistry(item.source),
      url: `https://skills.sh/${item.source}/${item.skillId}`,
    })
  }
  return out
}

function mergeCatalogEntries(
  primary: readonly Skill.CatalogEntry[],
  fallback: readonly Skill.CatalogEntry[],
): Skill.CatalogEntry[] {
  const byId = new Map<string, Skill.CatalogEntry>()
  for (const item of fallback) byId.set(item.id, item)
  for (const item of primary) {
    const prev = byId.get(item.id)
    byId.set(item.id, {
      ...prev,
      ...item,
      description: item.description ?? prev?.description,
      tags: item.tags ?? prev?.tags,
      installs: item.installs ?? prev?.installs,
    })
  }
  return [...byId.values()].sort((a, b) => (b.installs ?? 0) - (a.installs ?? 0))
}

export async function listCatalog(input?: {
  readonly q?: string
  readonly registry?: "all" | Skill.CatalogRegistry
}): Promise<{ readonly data: Skill.CatalogEntry[]; readonly registries: string[] }> {
  const query = input?.q?.trim() ?? ""
  const base = await fetchLeaderboardFromSkillsSh()
  const liveHits = query.length >= 2 ? await searchSkillsShApi(query) : []
  let combined = query.length >= 2 ? mergeCatalogEntries(liveHits, base) : base

  if (query) {
    const needle = query.toLowerCase()
    combined = combined.filter(
      (item) =>
        item.name.toLowerCase().includes(needle) ||
        item.source.toLowerCase().includes(needle) ||
        item.skillId.toLowerCase().includes(needle) ||
        (item.description?.toLowerCase().includes(needle) ?? false),
    )
  }

  if (input?.registry && input.registry !== "all") {
    combined = combined.filter((item) => item.registry === input.registry)
  }

  return {
    data: combined.slice(0, 120),
    registries: ["skills.sh", "anthropic", "vercel", "community"],
  }
}

export function sanitizeFolderName(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/\.\.+/g, "-")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
  if (!clean || clean === "." || clean === "..") return "skill"
  return clean.slice(0, 64)
}

function isValidRepoSlug(source: string): boolean {
  return /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(source.trim())
}

function isSafePathSegment(segment: string): boolean {
  return segment.length > 0 && segment !== "." && segment !== ".." && !segment.includes("/") && !segment.includes("\\")
}

async function fetchTextFile(url: string): Promise<string | undefined> {
  const res = await fetch(url, {
    headers: { "User-Agent": "LarpCode/1.0" },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined)
  if (!res?.ok) return undefined
  const text = await res.text().catch(() => undefined)
  if (!text || Buffer.byteLength(text, "utf8") > MAX_FILE_BYTES) return undefined
  return text
}

type GitHubContentItem = {
  readonly name: string
  readonly path: string
  readonly type: "file" | "dir"
  readonly size?: number
  readonly download_url?: string | null
}

async function fetchGitHubDirectoryTree(
  repo: string,
  subpath: string,
  depth = 0,
): Promise<Array<{ relPath: string; content: string }>> {
  if (depth > 2) return []
  const apiUrl = `https://api.github.com/repos/${repo}/contents/${subpath}`
  const res = await fetch(apiUrl, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "LarpCode/1.0" },
    signal: AbortSignal.timeout(8_000),
  }).catch(() => undefined)
  if (!res?.ok) return []

  const items = (await res.json().catch(() => undefined)) as GitHubContentItem[] | undefined
  if (!Array.isArray(items)) return []

  const collected: Array<{ relPath: string; content: string }> = []
  for (const item of items) {
    if (collected.length >= MAX_INSTALL_FILES) break
    if (!isSafePathSegment(item.name)) continue
    if (item.type === "file" && item.download_url) {
      if (typeof item.size === "number" && item.size > MAX_FILE_BYTES) continue
      const content = await fetchTextFile(item.download_url)
      if (content !== undefined) {
        collected.push({ relPath: item.name, content })
      }
      continue
    }
    if (item.type === "dir" && (item.name === "scripts" || item.name === "references" || item.name === "assets")) {
      const nested = await fetchGitHubDirectoryTree(repo, item.path, depth + 1)
      for (const child of nested) {
        if (collected.length >= MAX_INSTALL_FILES) break
        collected.push({ relPath: path.posix.join(item.name, child.relPath), content: child.content })
      }
    }
  }
  return collected
}

export async function installFromCatalog(input: {
  readonly source: string
  readonly skillId: string
  readonly name: string
  readonly targetRootDir: string
  readonly rawUrl?: string
}): Promise<{ readonly folderPath: string; readonly skillMdPath: string; readonly filesWritten: number }> {
  const repo = input.source.trim()
  const skillSegment = input.skillId.trim().replace(/^\/+|\/+$/g, "")
  if (!isValidRepoSlug(repo)) {
    throw new Error(`Invalid repository source "${input.source}"`)
  }
  if (skillSegment.includes("..") || skillSegment.includes("\\")) {
    throw new Error(`Unsafe skill path "${input.skillId}"`)
  }

  let files: Array<{ relPath: string; content: string }> = []

  // Try direct rawUrl first if provided cleanly.
  if (input.rawUrl && input.rawUrl.startsWith("https://raw.githubusercontent.com/")) {
    const content = await fetchTextFile(input.rawUrl)
    if (content) files = [{ relPath: "SKILL.md", content }]
  }

  const candidateSubdirs = [
    `skills/${skillSegment}`,
    `.agents/skills/${skillSegment}`,
    `.claude/skills/${skillSegment}`,
    `.opencode/skills/${skillSegment}`,
    skillSegment,
  ].filter(Boolean)

  // Try GitHub directory API first so companion scripts/references are also downloaded cleanly.
  if (files.length === 0) {
    for (const dir of candidateSubdirs) {
      const tree = await fetchGitHubDirectoryTree(repo, dir)
      if (tree.some((item) => item.relPath === "SKILL.md")) {
        files = tree
        break
      }
    }
  }

  // Fallback directly to raw.githubusercontent.com (avoids GitHub API rate limits!)
  if (files.length === 0) {
    const branches = ["main", "master"]
    const rawPaths = [
      `skills/${skillSegment}/SKILL.md`,
      `.agents/skills/${skillSegment}/SKILL.md`,
      `.claude/skills/${skillSegment}/SKILL.md`,
      `.opencode/skills/${skillSegment}/SKILL.md`,
      `${skillSegment}/SKILL.md`,
      "SKILL.md",
    ]
    outer: for (const branch of branches) {
      for (const rel of rawPaths) {
        const content = await fetchTextFile(`https://raw.githubusercontent.com/${repo}/${branch}/${rel}`)
        if (content) {
          files = [{ relPath: "SKILL.md", content }]
          break outer
        }
      }
    }
  }

  if (files.length === 0) {
    throw new Error(`Could not locate SKILL.md for "${repo}/${skillSegment}"`)
  }

  const folderName = sanitizeFolderName(input.name || skillSegment.split("/").pop() || "skill")
  const folderPath = path.join(input.targetRootDir, folderName)
  await fs.mkdir(folderPath, { recursive: true })

  let written = 0
  for (const file of files) {
    const segments = file.relPath.split("/").filter(Boolean)
    if (!segments.every(isSafePathSegment)) continue
    const dest = path.join(folderPath, ...segments)
    await fs.mkdir(path.dirname(dest), { recursive: true })
    await fs.writeFile(dest, file.content, "utf8")
    written += 1
  }

  const skillMdPath = path.join(folderPath, "SKILL.md")
  return { folderPath, skillMdPath, filesWritten: written }
}

export async function removeInstalledSkill(skillPath: string, allowedRoots: readonly string[]): Promise<void> {
  const resolved = path.resolve(skillPath)
  const dir = path.basename(resolved) === "SKILL.md" ? path.dirname(resolved) : resolved

  const isAllowed = allowedRoots.some((root) => {
    const resolvedRoot = path.resolve(root)
    return dir !== resolvedRoot && dir.startsWith(resolvedRoot + path.sep)
  })
  if (!isAllowed) {
    throw new Error("Only locally installed filesystem skills can be removed here.")
  }

  if (path.basename(resolved) !== "SKILL.md" && resolved.endsWith(".md")) {
    await fs.rm(resolved, { force: true })
    return
  }

  await fs.rm(dir, { recursive: true, force: true })
}
