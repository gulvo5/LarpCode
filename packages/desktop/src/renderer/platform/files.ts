import type { Platform } from "@opencode/app/desktop"
import type { ElectronAPI } from "../api-types"

type DesktopOS = Extract<Platform, { platform: "desktop" }>["os"]

type DesktopFileAPI = Pick<
  ElectronAPI,
  | "openDirectoryPicker"
  | "openFilePicker"
  | "readPickedFile"
  | "releasePickedFiles"
  | "getPathForFile"
  | "saveFile"
  | "openExternal"
  | "openBrowser"
  | "resolveAppPath"
  | "openPath"
  | "revealPath"
  | "startFileDrag"
  | "readClipboardImage"
  | "writeClipboardText"
  | "syncTuiAppearance"
  | "sendWebhook"
  | "detectLocalHardware"
  | "fetchHuggingFaceModels"
  | "probeLocalRuntimes"
  | "ensureOllamaReady"
  | "pullLocalModel"
  | "importLocalGgufModel"
  | "ensureLocalModelReady"
  | "deleteLocalOllamaModel"
  | "getLocalAiTaskStatus"
  | "cancelLocalAiTask"
  | "writeLocalProviderConfig"
  | "verifyGitHubToken"
  | "fetchGitHubRepos"
  | "getLocalGitConfig"
  | "syncLocalGitConfig"
  | "writeUserProfileConfig"
  | "readDesktopBackup"
  | "writeDesktopBackup"
  | "fetchImageGenModels"
  | "probeImageGenRuntimes"
  | "deleteImageGenModel"
  | "discoverExternalImageModels"
  | "downloadImageGenModel"
  | "getImageGenDownloadStatus"
  | "cancelImageGenDownload"
  | "generateLocalImage"
  | "getImageGenStatus"
  | "recommendCheckpointsForLora"
  | "listGeneratedImages"
  | "setGeneratedImageNsfw"
  | "deleteGeneratedImage"
  | "getLocalVoiceStatus"
  | "transcribeLocalAudio"
>

export function createDesktopFiles(api: DesktopFileAPI, os: DesktopOS) {
  const attachmentPaths = new WeakMap<File, string>()

  const openDirectoryPickerDialog: Extract<Platform, { platform: "desktop" }>["openDirectoryPickerDialog"] = async (
    options,
  ) => {
    return api.openDirectoryPicker({
      multiple: options?.multiple ?? false,
      title: options?.title,
    })
  }

  const openAttachmentPickerDialog: NonNullable<Platform["openAttachmentPickerDialog"]> = async (options, onFile) => {
    const result = await api.openFilePicker({
      multiple: options?.multiple ?? false,
      title: options?.title,
      defaultPath: options?.defaultPath,
      extensions: options?.extensions,
    })

    if (!result) return

    try {
      for (const file of result.files) {
        const selected = new File([await api.readPickedFile(result.token, file.path)], file.name)
        attachmentPaths.set(selected, file.path)
        await onFile(selected)
      }
    } finally {
      await api.releasePickedFiles(result.token)
    }
  }

  // Only the paths: the token that would let this window read the files is released at once.
  const openFilePathPickerDialog: NonNullable<Platform["openFilePathPickerDialog"]> = async (options) => {
    const result = await api.openFilePicker({
      multiple: options.multiple ?? false,
      title: options.title,
      extensions: options.extensions,
    })

    if (!result) return null
    await api.releasePickedFiles(result.token)

    return result.files.map((file) => file.path)
  }

  return {
    openDirectoryPickerDialog,
    openAttachmentPickerDialog,
    openFilePathPickerDialog,
    getPathForFile: (file: File) => attachmentPaths.get(file) ?? api.getPathForFile(file),
    saveFile: (options: { title?: string; defaultPath?: string }, content: string) =>
      api.saveFile({ title: options.title, defaultPath: options.defaultPath }, content),
    openExternal: (url: string) => api.openExternal(url),
    openBrowser: (url: string) => api.openBrowser(url),
    async openPath(path: string, app?: string) {
      if (os !== "windows") {
        await api.openPath(path, app)

        return
      }

      const resolvedApp = app ? await api.resolveAppPath(app).catch(() => null) : null
      await api.openPath(path, resolvedApp ?? undefined)
    },
    async revealPath(path: string) {
      return api.revealPath(path)
    },
    // Only Windows hands a file row's drag to the system, so macOS and Linux keep the page's own drag.
    startFileDrag: os === "windows" ? (path: string) => api.startFileDrag(path) : undefined,
    async readClipboardImage() {
      const image = await api.readClipboardImage().catch(() => null)

      if (!image) return null

      return new File([new Blob([image.buffer], { type: "image/png" })], `pasted-image-${Date.now()}.png`, {
        type: "image/png",
      })
    },
    writeClipboardText(text: string) {
      return api.writeClipboardText(text)
    },
    syncTuiAppearance(input: { themeJson: string; themeMode?: "dark" | "light"; asciiWordmark?: string }) {
      return api.syncTuiAppearance(input)
    },
    sendWebhook(input: { url: string; body: string }) {
      return api.sendWebhook(input)
    },
    detectLocalHardware() {
      return api.detectLocalHardware()
    },
    fetchHuggingFaceModels(input?: { search?: string; sort?: "trending" | "downloads"; limit?: number }) {
      return api.fetchHuggingFaceModels(input)
    },
    probeLocalRuntimes(input?: { ollamaUrl?: string; lmstudioUrl?: string }) {
      return api.probeLocalRuntimes(input)
    },
    ensureOllamaReady(input?: { ollamaUrl?: string }) {
      return api.ensureOllamaReady(input)
    },
    pullLocalModel(input: { modelTag: string; ollamaUrl?: string }) {
      return api.pullLocalModel(input)
    },
    importLocalGgufModel(input: { filePath: string; modelName?: string; ollamaUrl?: string }) {
      return api.importLocalGgufModel(input)
    },
    ensureLocalModelReady(input: Parameters<DesktopFileAPI["ensureLocalModelReady"]>[0]) {
      return api.ensureLocalModelReady(input)
    },
    deleteLocalOllamaModel(input: { modelTag: string; ollamaUrl?: string }) {
      return api.deleteLocalOllamaModel(input)
    },
    getLocalAiTaskStatus() {
      return api.getLocalAiTaskStatus()
    },
    cancelLocalAiTask() {
      return api.cancelLocalAiTask()
    },
    writeLocalProviderConfig(input: { providerID: string; baseURL?: string; defaultModel?: string }) {
      return api.writeLocalProviderConfig(input)
    },
    verifyGitHubToken(input: { token: string }) {
      return api.verifyGitHubToken(input)
    },
    fetchGitHubRepos: (input: { token: string; limit?: number }) => api.fetchGitHubRepos(input),
    getLocalGitConfig: () => api.getLocalGitConfig(),
    syncLocalGitConfig: (input: Parameters<DesktopFileAPI["syncLocalGitConfig"]>[0]) => api.syncLocalGitConfig(input),
    writeUserProfileConfig(input: { nickname?: string; githubToken?: string; githubConnected: boolean }) {
      return api.writeUserProfileConfig(input)
    },
    readDesktopBackup() {
      return api.readDesktopBackup()
    },
    writeDesktopBackup(input: Parameters<DesktopFileAPI["writeDesktopBackup"]>[0]) {
      return api.writeDesktopBackup(input)
    },
    fetchImageGenModels: (input: Parameters<DesktopFileAPI["fetchImageGenModels"]>[0]) =>
      api.fetchImageGenModels(input),
    probeImageGenRuntimes: (input: Parameters<DesktopFileAPI["probeImageGenRuntimes"]>[0]) =>
      api.probeImageGenRuntimes(input),
    deleteImageGenModel: (input: Parameters<DesktopFileAPI["deleteImageGenModel"]>[0]) => api.deleteImageGenModel(input),
    discoverExternalImageModels: (input: Parameters<DesktopFileAPI["discoverExternalImageModels"]>[0]) =>
      api.discoverExternalImageModels(input),
    downloadImageGenModel: (input: Parameters<DesktopFileAPI["downloadImageGenModel"]>[0]) =>
      api.downloadImageGenModel(input),
    getImageGenDownloadStatus: () => api.getImageGenDownloadStatus(),
    cancelImageGenDownload: () => api.cancelImageGenDownload(),
    generateLocalImage: (input: Parameters<DesktopFileAPI["generateLocalImage"]>[0]) => api.generateLocalImage(input),
    getImageGenStatus: () => api.getImageGenStatus(),
    recommendCheckpointsForLora: (input: Parameters<DesktopFileAPI["recommendCheckpointsForLora"]>[0]) =>
      api.recommendCheckpointsForLora(input),
    listGeneratedImages: (input: Parameters<DesktopFileAPI["listGeneratedImages"]>[0]) => api.listGeneratedImages(input),
    setGeneratedImageNsfw: (input: Parameters<DesktopFileAPI["setGeneratedImageNsfw"]>[0]) =>
      api.setGeneratedImageNsfw(input),
    deleteGeneratedImage: (input: Parameters<DesktopFileAPI["deleteGeneratedImage"]>[0]) =>
      api.deleteGeneratedImage(input),
    getLocalVoiceStatus: () => api.getLocalVoiceStatus(),
    transcribeLocalAudio: (input: Parameters<DesktopFileAPI["transcribeLocalAudio"]>[0]) =>
      api.transcribeLocalAudio(input),
  }
}
