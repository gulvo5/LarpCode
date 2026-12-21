import { describe, expect, test } from "bun:test"
import { MOBILE_LOCAL_SERVER_URL, base64ToBytes, bytesToBase64, type MobileNativeBridge } from "./bridge"
import { applyTextEdit, buildFileDiffStats } from "./diff"
import { MOBILE_PROVIDERS, buildMobileProvidersAndModels } from "./providers"
import { createMobileServerHandler } from "./server"
import { executeMobileTool, mobileToolDeclarations, type MobileToolMutationBackup } from "./tools"

function createMemoryBridge(rootDir = "/var/mobile/Documents/LarpCode"): MobileNativeBridge {
  const defaultWorkspace = `${rootDir}/Workspace`
  const dirs = new Set<string>([rootDir, defaultWorkspace])
  const files = new Map<string, Uint8Array>()
  let persistedState: string | undefined
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()

  const norm = (input: string) => input.replaceAll("\\", "/").replace(/\/+$/, "") || "/"

  const parentOf = (input: string) => {
    const clean = norm(input)
    const idx = clean.lastIndexOf("/")

    return idx <= 0 ? "/" : clean.slice(0, idx)
  }

  const ensureDir = (dir: string) => {
    const clean = norm(dir)
    const parts = clean.split("/").filter(Boolean)
    let acc = ""

    for (const part of parts) {
      acc += `/${part}`
      dirs.add(acc)
    }
  }

  return {
    async getPaths() {
      return {
        home: rootDir,
        documents: "/var/mobile/Documents",
        root: rootDir,
        defaultWorkspace,
        stateFile: `${rootDir}/state.json`,
      }
    },
    async listDir(opts) {
      const target = norm(opts.path)

      if (!dirs.has(target)) throw new Error(`Directory not found: ${target}`)

      const prefix = `${target}/`

      const entries: Array<{
        readonly name: string
        readonly path: string
        readonly type: "file" | "directory"
        readonly size: number
        readonly mtimeMs: number
      }> = []

      for (const dir of dirs) {
        if (!dir.startsWith(prefix)) continue

        const rest = dir.slice(prefix.length)

        if (!rest || rest.includes("/")) continue

        entries.push({ name: rest, path: dir, type: "directory", size: 0, mtimeMs: 1000 })
      }

      for (const [filePath, data] of files) {
        if (!filePath.startsWith(prefix)) continue

        const rest = filePath.slice(prefix.length)

        if (!rest || rest.includes("/")) continue

        entries.push({ name: rest, path: filePath, type: "file", size: data.length, mtimeMs: 1000 })
      }

      return { entries }
    },
    async findFiles(opts) {
      const target = norm(opts.root)
      const prefix = `${target}/`

      const entries: Array<{ readonly path: string; readonly absolute: string; readonly type: "file" | "directory" }> = []

      for (const [filePath] of files) {
        if (!filePath.startsWith(prefix)) continue

        entries.push({ path: filePath.slice(prefix.length), absolute: filePath, type: "file" })
      }

      return { entries }
    },
    async grepFiles(opts) {
      const target = norm(opts.root)
      const prefix = `${target}/`
      const regex = new RegExp(opts.pattern)
      const matches: Array<{ readonly path: string; readonly line: number; readonly text: string }> = []

      for (const [filePath, data] of files) {
        if (!filePath.startsWith(prefix)) continue

        const lines = decoder.decode(data).split("\n")

        lines.forEach((line, index) => {
          if (regex.test(line)) matches.push({ path: filePath, line: index + 1, text: line })
        })
      }

      return { matches }
    },
    async readFile(opts) {
      const target = norm(opts.path)
      const data = files.get(target)

      if (!data) throw new Error(`File not found: ${target}`)

      if (opts.encoding === "base64") {
        return { dataBase64: bytesToBase64(data), size: data.length }
      }

      return { content: decoder.decode(data), size: data.length }
    },
    async writeFile(opts) {
      const target = norm(opts.path)
      ensureDir(parentOf(target))
      const bytes = opts.dataBase64 !== undefined ? base64ToBytes(opts.dataBase64) : encoder.encode(opts.content ?? "")
      files.set(target, bytes)

      return { path: target, size: bytes.length }
    },
    async mkdir(opts) {
      ensureDir(opts.path)

      return { path: norm(opts.path) }
    },
    async deletePath(opts) {
      const target = norm(opts.path)
      const existed = files.delete(target) || dirs.delete(target)

      return { deleted: existed }
    },
    async stat(opts) {
      const target = norm(opts.path)

      if (files.has(target)) {
        return { exists: true, path: target, type: "file", size: files.get(target)!.length, mtimeMs: 1000 }
      }

      if (dirs.has(target)) return { exists: true, path: target, type: "directory", size: 0, mtimeMs: 1000 }

      return { exists: false, path: target }
    },
    async pickDirectory() {
      return { cancelled: true }
    },
    async pickFiles() {
      return { cancelled: true }
    },
    async revealPath() {
      return { ok: true }
    },
    async httpFetch() {
      throw new Error("Unexpected httpFetch")
    },
    async httpStreamStart() {
      return { started: false }
    },
    async httpStreamAbort() {
      return { aborted: false }
    },
    async readState() {
      return persistedState ? { exists: true, json: persistedState } : { exists: false }
    },
    async writeState(opts) {
      persistedState = opts.json

      return { ok: true }
    },
    async addListener() {
      return { remove: async () => undefined }
    },
  }
}

describe("mobile diff helpers", () => {
  test("applyTextEdit preserves CRLF and handles unique vs ambiguous replacements", () => {
    const crlf = applyTextEdit("one\r\ntwo\r\nthree", "two\nthree", "TWO\nTHREE")
    expect(crlf).toEqual({ ok: true, next: "one\r\nTWO\r\nTHREE", count: 1 })

    const ambiguous = applyTextEdit("foo bar foo", "foo", "baz", false)
    expect(ambiguous.ok).toBe(false)

    const all = applyTextEdit("foo bar foo", "foo", "baz", true)
    expect(all).toEqual({ ok: true, next: "baz bar baz", count: 2 })
  })

  test("buildFileDiffStats builds unified diff stats for added, modified, and deleted files", () => {
    const added = buildFileDiffStats("new.ts", "", "a\nb")
    expect(added.status).toBe("added")
    expect(added.additions).toBe(2)

    const modified = buildFileDiffStats("app.ts", "const x = 1\nconst y = 2", "const x = 1\nconst y = 3")
    expect(modified.status).toBe("modified")
    expect(modified.additions).toBe(1)
    expect(modified.deletions).toBe(1)
    expect(modified.patch).toContain("-const y = 2")
    expect(modified.patch).toContain("+const y = 3")
  })
})

describe("mobile standalone server", () => {
  test("serves server info, workspace filesystem, provider connection, shell builtins, and SSE", async () => {
    const bridge = createMemoryBridge()
    const handle = createMobileServerHandler(bridge)

    const infoRes = await handle(new Request(`${MOBILE_LOCAL_SERVER_URL}/api/info`))
    expect(infoRes.status).toBe(200)
    const info = await infoRes.json()
    expect(info.hostname).toBe("iPhone")
    expect(info.urls).toEqual([MOBILE_LOCAL_SERVER_URL])

    const writeRes = await handle(
      new Request(`${MOBILE_LOCAL_SERVER_URL}/api/experimental/fs/write?path=src%2Fhello.txt`, {
        method: "POST",
        body: "Hello from iPhone!",
      }),
    )

    expect(writeRes.status).toBe(200)
    const writeJson = await writeRes.json()
    expect(writeJson.data.path).toBe("/var/mobile/Documents/LarpCode/Workspace/src/hello.txt")

    const readRes = await handle(new Request(`${MOBILE_LOCAL_SERVER_URL}/api/fs/read/src/hello.txt`))
    expect(readRes.status).toBe(200)
    expect(await readRes.text()).toBe("Hello from iPhone!")

    const keyRes = await handle(
      new Request(`${MOBILE_LOCAL_SERVER_URL}/api/integration/openai/connect/key`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "sk-test-1234", label: "My OpenAI" }),
      }),
    )

    expect(keyRes.status).toBe(204)

    const providerRes = await handle(new Request(`${MOBILE_LOCAL_SERVER_URL}/api/provider`))
    const providers = await providerRes.json()
    expect(providers.data.some((item: { id: string }) => item.id === "openai")).toBe(true)

    const sessionRes = await handle(
      new Request(`${MOBILE_LOCAL_SERVER_URL}/api/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "iPhone test" }),
      }),
    )

    expect(sessionRes.status).toBe(200)
    const created = (await sessionRes.json()).data

    const shellRes = await handle(
      new Request(`${MOBILE_LOCAL_SERVER_URL}/api/session/${created.id}/shell`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ command: "cat src/hello.txt" }),
      }),
    )

    expect(shellRes.status).toBe(204)

    const msgsRes = await handle(new Request(`${MOBILE_LOCAL_SERVER_URL}/api/session/${created.id}/message`))
    const msgs = (await msgsRes.json()).data
    expect(msgs.some((msg: { type: string; output?: { output: string } }) => msg.type === "shell" && msg.output?.output === "Hello from iPhone!")).toBe(true)

    const controller = new AbortController()

    const sseRes = await handle(
      new Request(`${MOBILE_LOCAL_SERVER_URL}/api/event`, { signal: controller.signal }),
    )

    expect(sseRes.headers.get("content-type")).toContain("text/event-stream")
    const reader = sseRes.body!.getReader()
    const firstChunk = new TextDecoder().decode((await reader.read()).value)
    expect(firstChunk).toContain('"type":"server.connected"')
    controller.abort()
    await reader.cancel()
  })

  test("executes mobile agent tools in Build vs Plan mode and records revert backups", async () => {
    const bridge = createMemoryBridge()
    const backups: MobileToolMutationBackup[] = []
    const root = "/var/mobile/Documents/LarpCode/Workspace"

    const buildDecls = mobileToolDeclarations("build")
    const planDecls = mobileToolDeclarations("plan")
    expect(buildDecls.some((item) => item.name === "write")).toBe(true)
    expect(planDecls.some((item) => item.name === "write")).toBe(false)

    const blockedInPlan = await executeMobileTool(
      "write",
      JSON.stringify({ path: "a.txt", content: "hi" }),
      {
        directory: root,
        agent: "plan",
        bridge,
        requestPermission: async () => true,
        recordBackup: (entry) => backups.push(entry),
      },
    )

    expect(blockedInPlan.ok).toBe(false)

    const writeResult = await executeMobileTool(
      "write",
      JSON.stringify({ path: "src/index.ts", content: "export const greeting = 'hello'\n" }),
      {
        directory: root,
        agent: "build",
        bridge,
        requestPermission: async () => true,
        recordBackup: (entry) => backups.push(entry),
      },
    )

    expect(writeResult.ok).toBe(true)
    expect(backups).toHaveLength(1)
    expect(backups[0]?.existed).toBe(false)

    const editResult = await executeMobileTool(
      "edit",
      JSON.stringify({ path: "src/index.ts", oldString: "hello", newString: "iphone" }),
      {
        directory: root,
        agent: "build",
        bridge,
        requestPermission: async () => true,
        recordBackup: (entry) => backups.push(entry),
      },
    )

    expect(editResult.ok).toBe(true)

    const grepResult = await executeMobileTool(
      "grep",
      JSON.stringify({ pattern: "iphone" }),
      {
        directory: root,
        agent: "plan",
        bridge,
        requestPermission: async () => true,
        recordBackup: () => undefined,
      },
    )

    expect(grepResult.ok).toBe(true)
    expect(grepResult.outputText).toContain("src/index.ts")

    const globResult = await executeMobileTool(
      "glob",
      JSON.stringify({ pattern: "src/*.ts" }),
      {
        directory: root,
        agent: "plan",
        bridge,
        requestPermission: async () => true,
        recordBackup: () => undefined,
      },
    )

    expect(globResult.ok).toBe(true)
    expect(globResult.outputText).toContain("src/index.ts")

    const deniedDelete = await executeMobileTool(
      "delete",
      JSON.stringify({ path: "src/index.ts" }),
      {
        directory: root,
        agent: "build",
        bridge,
        requestPermission: async () => false,
        recordBackup: () => undefined,
      },
    )

    expect(deniedDelete.ok).toBe(false)
  })

  test("serves full egress state, proxy/select/patch/reset routes, PC providers and opencode free models", async () => {
    const bridge = createMemoryBridge()
    const handle = createMobileServerHandler(bridge)

    const egressRes = await handle(new Request(`${MOBILE_LOCAL_SERVER_URL}/api/experimental/egress`))
    expect(egressRes.status).toBe(200)
    const egressState = await egressRes.json()
    expect(egressState.activeProvider).toBe("ipv6")
    expect(egressState.spoof).toBeDefined()
    expect(egressState.spoof.userAgent).toBeNull()
    expect(Array.isArray(egressState.spoof.userAgents)).toBe(true)

    const patchRes = await handle(
      new Request(`${MOBILE_LOCAL_SERVER_URL}/api/experimental/egress`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spoof: { enabled: true, userAgent: "CustomAgent/1.0" }, maxAttempts: 5 }),
      }),
    )
    expect(patchRes.status).toBe(200)
    const patched = await patchRes.json()
    expect(patched.spoof.enabled).toBe(true)
    expect(patched.spoof.userAgent).toBe("CustomAgent/1.0")
    expect(patched.maxAttempts).toBe(5)

    const selectCustomRes = await handle(
      new Request(`${MOBILE_LOCAL_SERVER_URL}/api/experimental/egress/select`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "custom", url: "socks5://127.0.0.1:9050" }),
      }),
    )
    expect(selectCustomRes.status).toBe(200)
    const selectedCustom = await selectCustomRes.json()
    expect(selectedCustom.enabled).toBe(true)
    expect(selectedCustom.activeProvider).toBe("custom")
    expect(selectedCustom.active).toBe("socks5://127.0.0.1:9050")

    const refreshRes = await handle(
      new Request(`${MOBILE_LOCAL_SERVER_URL}/api/experimental/egress/refresh`, { method: "POST" }),
    )
    expect(refreshRes.status).toBe(200)

    const resetRes = await handle(
      new Request(`${MOBILE_LOCAL_SERVER_URL}/api/experimental/egress/reset`, { method: "POST" }),
    )
    expect(resetRes.status).toBe(200)
    expect((await resetRes.json()).activeProvider).toBe("ipv6")

    const ipRes = await handle(new Request(`${MOBILE_LOCAL_SERVER_URL}/api/experimental/egress/ip`))
    expect(ipRes.status).toBe(200)
    expect((await ipRes.json()).via).toBe("iPhone Direct")

    const supportRes = await handle(new Request(`${MOBILE_LOCAL_SERVER_URL}/api/experimental/egress/support`))
    expect(supportRes.status).toBe(200)
    expect((await supportRes.json()).platform).toBe("ios")

    expect(MOBILE_PROVIDERS.length).toBeGreaterThanOrEqual(300)
    expect(MOBILE_PROVIDERS.some((item) => item.id === "opencode")).toBe(true)
    expect(MOBILE_PROVIDERS.some((item) => item.id === "opencode-go")).toBe(true)

    const keylessCatalog = buildMobileProvidersAndModels([])
    expect(keylessCatalog.providers.some((item) => item.id === "opencode")).toBe(true)
    expect(keylessCatalog.models.some((item) => item.providerID === "opencode" && item.id === "big-pickle")).toBe(true)

    const catalog = buildMobileProvidersAndModels([
      {
        id: "cred_local_ollama",
        integrationID: "ollama",
        label: "Ollama",
        active: true,
        value: {
          type: "key",
          key: "local",
          metadata: {
            baseUrl: "http://192.168.1.10:11434/v1",
            models: "qwen3.5:4b\nqwen3:8b",
            modelId: "qwen3.5:4b",
          },
        },
      },
      {
        id: "cred_local_lmstudio",
        integrationID: "lmstudio",
        label: "LM Studio",
        active: true,
        value: {
          type: "key",
          key: "local",
          metadata: {
            baseUrl: "http://192.168.1.10:1234/v1",
            models: "qwen3.5-9b-mlx",
          },
        },
      },
    ])

    expect(catalog.providers.some((item) => item.id === "ollama")).toBe(true)
    expect(catalog.providers.some((item) => item.id === "lmstudio")).toBe(true)
    expect(catalog.models.some((item) => item.providerID === "ollama" && item.id === "qwen3.5:4b")).toBe(true)
    expect(catalog.models.some((item) => item.providerID === "lmstudio" && item.id === "qwen3.5-9b-mlx")).toBe(true)
  })
})
