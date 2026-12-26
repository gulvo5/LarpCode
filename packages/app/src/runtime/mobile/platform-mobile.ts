import { Predicate } from "effect"
import type { JsonValue } from "@opencode/client/promise"
import type {
  GitHubRepoItem,
  GitHubReposResult,
  GitHubVerifyResult,
  LocalHardwareProfile,
  LocalVoiceStatus,
  LocalVoiceTranscribeInput,
  LocalVoiceTranscribeResult,
} from "@/runtime/platform/platform"
import {
  bytesToBase64,
  getMobileNativeBridge,
  isJsonObject,
  mobileNativeHttpFetch,
  parseJson,
  readJsonNumber,
  readJsonString,
} from "./bridge"
import {
  cancelMobileImageGenDownload,
  cancelMobileLocalAiTask,
  deleteMobileGeneratedImage,
  deleteMobileImageGenModel,
  deleteMobileLocalOllamaModel,
  discoverMobileExternalImageModels,
  downloadMobileImageGenModel,
  ensureMobileOllamaReady,
  fetchMobileHuggingFaceModels,
  fetchMobileImageGenModels,
  generateMobileLocalImage,
  getMobileImageGenDownloadStatus,
  getMobileImageGenStatus,
  getMobileLocalAiTaskStatus,
  getMobileLocalGitConfig,
  importMobileGgufModel,
  listMobileGeneratedImages,
  probeMobileImageGenRuntimes,
  probeMobileLocalRuntimes,
  pullMobileLocalModel,
  readMobileBackup,
  recommendMobileCheckpointsForLora,
  setMobileGeneratedImageNsfw,
  syncMobileLocalGitConfig,
  writeMobileBackup,
  writeMobileLocalProviderConfig,
} from "./local-ai"
import { readMobileVoiceCredential } from "./server"

function emptyReposResult(error: string): GitHubReposResult {
  return { ok: false, repos: [], error }
}

function asOptionalString(value: JsonValue | undefined) {
  return Predicate.isString(value) ? value : undefined
}

function guessMimeFromName(path: string) {
  const dot = path.lastIndexOf(".")

  if (dot === -1) return "application/octet-stream"

  const ext = path.slice(dot + 1).toLowerCase()

  if (ext === "png") return "image/png"

  if (ext === "jpg" || ext === "jpeg") return "image/jpeg"

  if (ext === "gif") return "image/gif"

  if (ext === "webp") return "image/webp"

  if (ext === "svg") return "image/svg+xml"

  if (ext === "pdf") return "application/pdf"

  if (ext === "json") return "application/json"

  return "text/plain"
}

function fileNameFromPath(path: string) {
  const idx = path.lastIndexOf("/")

  return idx === -1 ? path : path.slice(idx + 1)
}

/** Platform capability overrides backed by native Swift UI & URLSession for Capacitor iPhone builds. */
export function createMobilePlatformCapabilities() {
  return {
    async openDirectoryPickerDialog() {
      const bridge = getMobileNativeBridge()

      if (!bridge) return null

      const picked = await bridge.pickDirectory()

      if (picked.cancelled || !picked.paths || picked.paths.length === 0) return null

      return picked.paths.length === 1 ? picked.paths[0]! : [...picked.paths]
    },

    async openAttachmentPickerDialog<Value>(
      opts: { multiple?: boolean },
      onFile: (file: File) => Promise<Value>,
    ) {
      const bridge = getMobileNativeBridge()

      if (!bridge) return

      const picked = await bridge.pickFiles({ multiple: opts.multiple })

      if (picked.cancelled || !picked.paths) return

      for (const filePath of picked.paths) {
        const read = await bridge.readFile({ path: filePath, encoding: "base64" }).catch(() => undefined)

        if (!read?.dataBase64) continue

        const binary = atob(read.dataBase64)
        const bytes = new Uint8Array(binary.length)

        for (let idx = 0; idx < binary.length; idx++) {
          bytes[idx] = binary.charCodeAt(idx)
        }

        const file = new File([bytes], fileNameFromPath(filePath), { type: guessMimeFromName(filePath) })
        await onFile(file)
      }
    },

    async openFilePathPickerDialog(opts: { multiple?: boolean }) {
      const bridge = getMobileNativeBridge()

      if (!bridge) return null

      const picked = await bridge.pickFiles({ multiple: opts.multiple })

      if (picked.cancelled || !picked.paths || picked.paths.length === 0) return null

      return [...picked.paths]
    },

    async saveFile(opts: { defaultPath?: string }, content: string) {
      const bridge = getMobileNativeBridge()

      if (!bridge) return false

      const paths = await bridge.getPaths()
      const fileName = opts.defaultPath ? fileNameFromPath(opts.defaultPath) : `larpcode-export-${Date.now()}.txt`
      const destination = `${paths.defaultWorkspace}/${fileName}`
      await bridge.writeFile({ path: destination, content })
      await bridge.revealPath({ path: destination }).catch(() => undefined)

      return true
    },

    async revealPath(path: string) {
      const bridge = getMobileNativeBridge()

      if (!bridge) return false

      const res = await bridge.revealPath({ path }).catch(() => ({ ok: false }))

      return res.ok
    },

    async openPath(path: string) {
      const bridge = getMobileNativeBridge()

      if (!bridge) return

      await bridge.revealPath({ path }).catch(() => undefined)
    },

    async sendWebhook(input: { url: string; body: string }) {
      try {
        const res = await mobileNativeHttpFetch(input.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: input.body,
        })

        return { ok: res.ok, status: res.status }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },

    async verifyGitHubToken(input: { token: string }): Promise<GitHubVerifyResult> {
      try {
        const response = await mobileNativeHttpFetch("https://api.github.com/user", {
          headers: {
            authorization: `Bearer ${input.token}`,
            accept: "application/vnd.github+json",
            "user-agent": "LarpCode-iOS",
          },
        })

        if (!response.ok) {
          return { ok: false, error: `GitHub returned HTTP ${response.status}` }
        }

        const parsed = parseJson(await response.text())

        if (!isJsonObject(parsed)) {
          return { ok: false, error: "Invalid GitHub user payload" }
        }

        const login = readJsonString(parsed, "login")

        if (!login) {
          return { ok: false, error: "Invalid GitHub user payload" }
        }

        const scopesHeader = response.headers.get("x-oauth-scopes") ?? ""

        const scopes = scopesHeader
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)

        return {
          ok: true,
          user: {
            login,
            name: asOptionalString(parsed.name),
            avatarUrl: asOptionalString(parsed.avatar_url) ?? "",
            htmlUrl: asOptionalString(parsed.html_url) ?? "",
            bio: asOptionalString(parsed.bio),
            scopes,
          },
        }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },

    async fetchGitHubRepos(input: { token: string; limit?: number }): Promise<GitHubReposResult> {
      try {
        const limit = input.limit ?? 30

        const response = await mobileNativeHttpFetch(
          `https://api.github.com/user/repos?sort=updated&per_page=${limit}`,
          {
            headers: {
              authorization: `Bearer ${input.token}`,
              accept: "application/vnd.github+json",
              "user-agent": "LarpCode-iOS",
            },
          },
        )

        if (!response.ok) {
          return emptyReposResult(`GitHub returned HTTP ${response.status}`)
        }

        const parsed = parseJson(await response.text())

        if (!Array.isArray(parsed)) return emptyReposResult("Invalid response")

        const repos: GitHubRepoItem[] = parsed.flatMap((entry) => {
          if (!isJsonObject(entry)) return []

          const id = readJsonNumber(entry, "id")
          const name = readJsonString(entry, "name")

          if (id === undefined || !name) return []

          return [
            {
              id,
              name,
              fullName: readJsonString(entry, "full_name") ?? name,
              private: Boolean(entry.private),
              htmlUrl: readJsonString(entry, "html_url") ?? "",
              cloneUrl: readJsonString(entry, "clone_url") ?? "",
              description: readJsonString(entry, "description"),
              language: readJsonString(entry, "language"),
              stargazersCount: readJsonNumber(entry, "stargazers_count") ?? 0,
              forksCount: readJsonNumber(entry, "forks_count") ?? 0,
              openIssuesCount: readJsonNumber(entry, "open_issues_count") ?? 0,
              defaultBranch: readJsonString(entry, "default_branch") ?? "main",
              updatedAt: readJsonString(entry, "updated_at") ?? "",
            },
          ]
        })

        return { ok: true, repos }
      } catch (error) {
        return emptyReposResult(error instanceof Error ? error.message : String(error))
      }
    },

    async detectLocalHardware(): Promise<LocalHardwareProfile> {
      const bridge = getMobileNativeBridge()
      const paths = bridge ? await bridge.getPaths().catch(() => undefined) : undefined
      const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 6 : 6

      return {
        platform: "ios",
        arch: "arm64",
        cpuName: "Apple Silicon (iPhone)",
        cpuCores: cores,
        ramTotalBytes: 6 * 1024 * 1024 * 1024,
        ramFreeBytes: 3 * 1024 * 1024 * 1024,
        diskFreeBytes: 16 * 1024 * 1024 * 1024,
        diskPath: paths?.defaultWorkspace ?? "/Documents/LarpCode/Workspace",
        unifiedMemory: true,
        effectiveVramBytes: 4 * 1024 * 1024 * 1024,
        gpus: [{ name: "Apple GPU", vramBytes: 4 * 1024 * 1024 * 1024, vendor: "apple", dedicated: false }],
        backend: "metal",
      }
    },

    async getLocalVoiceStatus(): Promise<LocalVoiceStatus> {
      const openaiKey = await readMobileVoiceCredential("openai")
      const googleKey = await readMobileVoiceCredential("google")

      if (openaiKey?.key || googleKey?.key) {
        return {
          phase: "ready",
          runtimeReady: true,
          modelReady: true,
          activeModel: openaiKey?.key ? "whisper-1 (OpenAI)" : "gemini-flash-latest",
          detail: "Cloud speech transcription via connected provider key",
        }
      }

      return {
        phase: "error",
        runtimeReady: false,
        modelReady: false,
        detail: "Connect an OpenAI or Google Gemini API key for voice transcription on iPhone.",
      }
    },

    async transcribeLocalAudio(input: LocalVoiceTranscribeInput): Promise<LocalVoiceTranscribeResult> {
      const started = Date.now()
      const google = await readMobileVoiceCredential("google")

      if (google?.key) {
        const res = await mobileNativeHttpFetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(google.key)}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    {
                      text: "Transcribe the spoken audio accurately in its original language. Return only the transcribed text with no quotes or commentary.",
                    },
                    {
                      inlineData: {
                        mimeType: "audio/wav",
                        data: bytesToBase64(input.wavBytes),
                      },
                    },
                  ],
                },
              ],
            }),
          },
        )

        if (res.ok) {
          const parsed = parseJson(await res.text())

          if (isJsonObject(parsed) && Array.isArray(parsed.candidates)) {
            const first = parsed.candidates[0]

            if (isJsonObject(first) && isJsonObject(first.content) && Array.isArray(first.content.parts)) {
              const text = first.content.parts
                .map((part) => (isJsonObject(part) ? (readJsonString(part, "text") ?? "") : ""))
                .join("")
                .trim()

              if (text) return { ok: true, text, durationMs: Date.now() - started }
            }
          }
        }
      }

      const openai = await readMobileVoiceCredential("openai")

      if (openai?.key) {
        const boundary = `----larpcodevoice${Date.now()}`
        const encoder = new TextEncoder()

        const head = encoder.encode(
          [
            `--${boundary}`,
            'Content-Disposition: form-data; name="model"',
            "",
            "gpt-4o-mini-transcribe",
            ...(input.language && input.language !== "auto"
              ? [`--${boundary}`, 'Content-Disposition: form-data; name="language"', "", input.language]
              : []),
            `--${boundary}`,
            'Content-Disposition: form-data; name="file"; filename="voice.wav"',
            "Content-Type: audio/wav",
            "",
            "",
          ].join("\r\n"),
        )

        const tail = encoder.encode(`\r\n--${boundary}--\r\n`)
        const payload = new Uint8Array(head.length + input.wavBytes.length + tail.length)
        payload.set(head, 0)
        payload.set(input.wavBytes, head.length)
        payload.set(tail, head.length + input.wavBytes.length)

        const response = await mobileNativeHttpFetch("https://api.openai.com/v1/audio/transcriptions", {
          method: "POST",
          headers: {
            authorization: `Bearer ${openai.key}`,
            "content-type": `multipart/form-data; boundary=${boundary}`,
          },
          body: payload,
        })

        if (response.ok) {
          const parsed = parseJson(await response.text())
          const text = isJsonObject(parsed) ? readJsonString(parsed, "text") : undefined

          if (text) {
            return { ok: true, text: text.trim(), durationMs: Date.now() - started }
          }
        }
      }

      return {
        ok: false,
        error: "Для голосового ввода на iPhone подключите API-ключ Google Gemini или OpenAI.",
      }
    },

    fetchHuggingFaceModels: fetchMobileHuggingFaceModels,
    probeLocalRuntimes: probeMobileLocalRuntimes,
    ensureOllamaReady: ensureMobileOllamaReady,
    pullLocalModel: pullMobileLocalModel,
    importLocalGgufModel: importMobileGgufModel,
    deleteLocalOllamaModel: deleteMobileLocalOllamaModel,
    getLocalAiTaskStatus: getMobileLocalAiTaskStatus,
    cancelLocalAiTask: cancelMobileLocalAiTask,
    writeLocalProviderConfig: writeMobileLocalProviderConfig,
    getLocalGitConfig: getMobileLocalGitConfig,
    syncLocalGitConfig: syncMobileLocalGitConfig,
    async writeUserProfileConfig() {
      const bridge = getMobileNativeBridge()
      const paths = bridge ? await bridge.getPaths().catch(() => undefined) : undefined

      return { path: paths ? `${paths.root}/opencode.json` : "opencode.json" }
    },
    readDesktopBackup: readMobileBackup,
    writeDesktopBackup: writeMobileBackup,
    listGeneratedImages: listMobileGeneratedImages,
    setGeneratedImageNsfw: setMobileGeneratedImageNsfw,
    deleteGeneratedImage: deleteMobileGeneratedImage,
    fetchImageGenModels: fetchMobileImageGenModels,
    probeImageGenRuntimes: probeMobileImageGenRuntimes,
    downloadImageGenModel: downloadMobileImageGenModel,
    getImageGenDownloadStatus: getMobileImageGenDownloadStatus,
    cancelImageGenDownload: cancelMobileImageGenDownload,
    deleteImageGenModel: deleteMobileImageGenModel,
    discoverExternalImageModels: discoverMobileExternalImageModels,
    generateLocalImage: generateMobileLocalImage,
    getImageGenStatus: getMobileImageGenStatus,
    recommendCheckpointsForLora: recommendMobileCheckpointsForLora,
  }
}
