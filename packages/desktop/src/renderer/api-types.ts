import type {
  DesktopBackupState,
  GeneratedAlbumListResult,
  GitHubReposResult,
  GitHubVerifyResult,
  ImageBaseModelFilter,
  ImageCatalogSort,
  ImageModelKind,
  ImageModelSource,
  LocalAiTaskSnapshot,
  LocalGitConfigResult,
  LocalHardwareProfile,
  LocalHuggingFaceModel,
  LocalImageDownloadedFile,
  LocalImageDownloadSnapshot,
  LocalImageGenerateInput,
  LocalImageGenerateResult,
  LocalImageGenStatusSnapshot,
  LocalImageLoraRecommendResult,
  LocalImageModel,
  LocalImageRuntimeProbe,
  LocalModelEnsureReadyInput,
  LocalModelEnsureReadyResult,
  LocalRuntimesProbe,
  LocalVoiceStatus,
  LocalVoiceTranscribeInput,
  LocalVoiceTranscribeResult,
  SyncLocalGitConfigInput,
  SyncLocalGitConfigResult,
} from "@opencode/app/desktop"
import type { DesktopMenuAction, DesktopZoomLevel } from "@opencode/app/desktop-menu"
import type { DesktopNativeBundle } from "@opencode/app/i18n/desktop-native"
import type { StorageSnapshot } from "../shared/ipc-transport"
import type { WindowBootstrap } from "../shared/window-bootstrap"
import type {
  ClipboardImage,
  DirectoryPickerOptions,
  FatalRendererError,
  FilePickerOptions,
  PickedFiles,
  SaveFilePickerOptions,
  ServerReadyData,
  TaskbarProgressMode,
  TitlebarTheme,
} from "../shared/ipc-contract"

export type ElectronAPI = {
  awaitInitialization(): Promise<ServerReadyData>
  reconnectService(signal?: AbortSignal): Promise<ServerReadyData>
  onSidecarChanged(cb: (data: ServerReadyData) => void): () => void
  onSystemResumed(cb: () => void): () => void
  readyDeepLinks(): void
  acknowledgeDeepLinks(attempt: number): void
  isFirstLaunchOnboardingPending(): Promise<boolean>
  finishFirstLaunchOnboarding(createDefaultProject: boolean): Promise<string | null>
  checkAppExists(appName: string): Promise<boolean>
  resolveAppPath(appName: string): Promise<string | null>
  /** The namespaces the preload read before the page ran; `createDesktopStorage` serves each first read from it. */
  getStorageSnapshot(): Promise<StorageSnapshot>
  storeItems(name: string): Promise<{ items: Record<string, string>; revision: number }>
  storeUpdate(name: string, insert: Record<string, string>, remove: string[]): Promise<number>
  storeClear(name: string): Promise<void>
  onStoreChanged(
    cb: (name: string, insert: Record<string, string>, remove: string[], revision: number) => void,
  ): () => void
  draftGet(key: string): Promise<string | null>
  draftSet(key: string, value: string, strict: boolean): Promise<string[]>
  draftDelete(key: string): Promise<void>
  draftBlobPut(data: ArrayBuffer): Promise<string>
  draftBlobGet(id: string): Promise<ArrayBuffer | null>
  getWindowID(): string
  getWindowBootstrap(): WindowBootstrap
  themeReady(): Promise<void>
  onMenuCommand(cb: (id: string, accelerator: boolean) => void): () => void
  onDeepLink(cb: (delivery: { attempt: number; urls: string[] }) => void): () => void
  openDirectoryPicker(opts?: DirectoryPickerOptions): Promise<string | string[] | null>
  openFilePicker(opts?: FilePickerOptions): Promise<PickedFiles | null>
  readPickedFile(token: string, path: string): Promise<ArrayBuffer>
  releasePickedFiles(token: string): Promise<void>
  getPathForFile(file: File): string
  saveFile(opts: SaveFilePickerOptions, content: string): Promise<boolean>
  openExternal(url: string): void
  openBrowser(url: string): Promise<boolean>
  openPath(path: string, app?: string): Promise<string | undefined>
  revealPath(path: string): Promise<boolean>
  startFileDrag(path: string): Promise<boolean>
  readClipboardImage(): Promise<ClipboardImage | null>
  writeClipboardText(text: string): Promise<void>
  syncTuiAppearance(input: {
    themeJson: string
    themeMode?: "dark" | "light"
    asciiWordmark?: string
  }): Promise<{ path: string }>
  sendWebhook(input: { url: string; body: string }): Promise<{ ok: boolean; status?: number; error?: string }>
  detectLocalHardware(): Promise<LocalHardwareProfile>
  fetchHuggingFaceModels(input?: {
    search?: string
    sort?: "trending" | "downloads"
    limit?: number
  }): Promise<LocalHuggingFaceModel[]>
  probeLocalRuntimes(input?: { ollamaUrl?: string; lmstudioUrl?: string }): Promise<LocalRuntimesProbe>
  ensureOllamaReady(input?: { ollamaUrl?: string }): Promise<LocalAiTaskSnapshot>
  pullLocalModel(input: { modelTag: string; ollamaUrl?: string }): Promise<LocalAiTaskSnapshot>
  importLocalGgufModel(input: { filePath: string; modelName?: string; ollamaUrl?: string }): Promise<LocalAiTaskSnapshot>
  ensureLocalModelReady(input: LocalModelEnsureReadyInput): Promise<LocalModelEnsureReadyResult>
  deleteLocalOllamaModel(input: { modelTag: string; ollamaUrl?: string }): Promise<{ ok: boolean; error?: string }>
  getLocalAiTaskStatus(): Promise<LocalAiTaskSnapshot>
  cancelLocalAiTask(): Promise<{ cancelled: boolean }>
  writeLocalProviderConfig(input: {
    providerID: string
    baseURL?: string
    defaultModel?: string
  }): Promise<{ path: string }>
  verifyGitHubToken(input: { token: string }): Promise<GitHubVerifyResult>
  fetchGitHubRepos(input: { token: string; limit?: number }): Promise<GitHubReposResult>
  getLocalGitConfig(): Promise<LocalGitConfigResult>
  syncLocalGitConfig(input: SyncLocalGitConfigInput): Promise<SyncLocalGitConfigResult>
  writeUserProfileConfig(input: {
    nickname?: string
    githubToken?: string
    githubConnected: boolean
  }): Promise<{ path: string }>
  listGeneratedImages(input?: { limit?: number }): Promise<GeneratedAlbumListResult>
  setGeneratedImageNsfw(input: { filePath: string; nsfw: boolean }): Promise<{ ok: boolean }>
  deleteGeneratedImage(input: { filePath: string }): Promise<{ ok: boolean; error?: string }>
  readDesktopBackup(): Promise<DesktopBackupState>
  writeDesktopBackup(input: DesktopBackupState): Promise<{ path: string }>
  fetchImageGenModels(input: {
    source: "all" | ImageModelSource
    kind?: "all" | ImageModelKind
    search?: string
    allowAdult?: boolean
    sort?: ImageCatalogSort
    baseFilter?: ImageBaseModelFilter
    civitaiToken?: string
    limit?: number
  }): Promise<{ items: LocalImageModel[]; adultBlocked?: boolean; error?: string }>
  probeImageGenRuntimes(input?: {
    forgeUrl?: string
    comfyUrl?: string
    ollamaUrl?: string
    modelsDir?: string
    extraDirs?: string[]
  }): Promise<LocalImageRuntimeProbe>
  deleteImageGenModel(input: { filePath: string; modelsDir?: string }): Promise<{ ok: boolean; error?: string }>
  discoverExternalImageModels(input?: {
    extraDirs?: string[]
  }): Promise<{ dirs: string[]; files: LocalImageDownloadedFile[] }>
  downloadImageGenModel(input: {
    url: string
    fileName: string
    kind: ImageModelKind
    modelsDir?: string
    civitaiToken?: string
  }): Promise<LocalImageDownloadSnapshot>
  getImageGenDownloadStatus(): Promise<LocalImageDownloadSnapshot>
  cancelImageGenDownload(): Promise<{ cancelled: boolean }>
  cancelImageGeneration(): Promise<{ cancelled: boolean }>
  generateLocalImage(input: LocalImageGenerateInput): Promise<LocalImageGenerateResult>
  getImageGenStatus(): Promise<LocalImageGenStatusSnapshot>
  recommendCheckpointsForLora(input: {
    loraFileName: string
    baseModel?: string
    arch?: "sd15" | "sdxl" | "dit"
    modelsDir?: string
    extraModelDirs?: string[]
    allowAdult?: boolean
    civitaiToken?: string
    limit?: number
  }): Promise<LocalImageLoraRecommendResult>
  getLocalVoiceStatus(input?: { model?: string }): Promise<LocalVoiceStatus>
  transcribeLocalAudio(input: LocalVoiceTranscribeInput): Promise<LocalVoiceTranscribeResult>
  getWindowFocused(): Promise<boolean>
  requestAttention(): Promise<void>
  requestMicrophone(): Promise<boolean>
  setVoiceCallActive(active: boolean): Promise<void>
  getWindowFullscreen(): Promise<boolean>
  onWindowFullscreenChanged(cb: (fullscreen: boolean) => void): () => void
  setWindowFocus(): Promise<void>
  showWindow(): Promise<void>
  showToast(toast: { tag: string; title: string; body: string }): Promise<void>
  dismissToast(tag: string): Promise<void>
  onToastActivated(cb: (tag: string) => void): () => void
  relaunch(): void
  getZoomFactor(): Promise<number>
  setZoomFactor(factor: number): Promise<void>
  getPinchZoomEnabled(): Promise<boolean>
  setPinchZoomEnabled(enabled: boolean): Promise<void>
  onPinchZoomEnabledChanged(cb: (enabled: boolean) => void): () => void
  getZoomLevel(): Promise<DesktopZoomLevel>
  setZoomLevel(level: DesktopZoomLevel): Promise<void>
  onZoomChanged(cb: (zoom: { factor: number; level: DesktopZoomLevel }) => void): () => void
  setTitlebar(theme: TitlebarTheme): Promise<void>
  setTrafficLightsPosition(position: { x: number; y: number }): Promise<void>
  setTaskbarBadge(count: number, description: string): Promise<void>
  setTaskbarProgress(mode: TaskbarProgressMode): Promise<void>
  runDesktopMenuAction(action: DesktopMenuAction): Promise<void>
  setBackgroundColor(color: string): Promise<void>
  exportDebugLogs(): Promise<string>
  setForceFocus(enabled: boolean): Promise<void>
  getSpellcheckEnabled(): Promise<boolean>
  setSpellcheckEnabled(enabled: boolean): Promise<void>
  recordFatalRendererError(error: FatalRendererError): Promise<void>
  setNativeTranslations(bundle: DesktopNativeBundle): Promise<void>
}
