import { createSimpleContext } from "@opencode/ui/context"
import type { AsyncStorage, SyncStorage } from "@solid-primitives/storage"
import type { Accessor } from "solid-js"
import type { DesktopMenuAction, DesktopZoomLevel } from "@/shell/commands/desktop-menu"
import type { DraftStore } from "@/runtime/persistence/drafts"
import type { Bridge } from "@opencode/plugin/gui/host"

type PickerPaths = string | string[] | null

type OpenDirectoryPickerOptions = { title?: string; multiple?: boolean }

type OpenAttachmentPickerOptions = {
  title?: string
  multiple?: boolean
  accept?: string[]
  extensions?: string[]
  defaultPath?: string
}

type OpenFilePathPickerOptions = { title?: string; multiple?: boolean; extensions?: string[] }

type SaveFilePickerOptions = { title?: string; defaultPath?: string }

type PlatformName = "web" | "desktop"

type DesktopOS = "macos" | "windows" | "linux"

export type FatalRendererErrorLog = {
  error: string
  url: string
  version?: string
  platform: PlatformName
  os?: DesktopOS
}

export type LocalGpuInfo = {
  name: string
  vramBytes: number
  vendor: "nvidia" | "amd" | "intel" | "apple" | "other"
  dedicated: boolean
}

export type LocalHardwareProfile = {
  platform: string
  arch: string
  cpuName: string
  cpuCores: number
  ramTotalBytes: number
  ramFreeBytes: number
  diskFreeBytes: number
  diskPath: string
  unifiedMemory: boolean
  effectiveVramBytes: number
  gpus: LocalGpuInfo[]
  backend?: "cuda" | "metal" | "rocm" | "vulkan" | "sycl" | "cpu"
  gpuBandwidthGbps?: number
  totalVramBytes?: number
  sharedGpuPoolBytes?: number
}

export type LocalOllamaModelInfo = {
  name: string
  model: string
  sizeBytes: number
  parameterSize?: string
  quantization?: string
  family?: string
  modifiedAt?: string
}

export type LocalLmStudioModelInfo = {
  id: string
  name: string
  architecture?: string
  contextLength?: number
  loaded?: boolean
}

export type LocalGgufFileInfo = {
  name: string
  path: string
  sizeBytes: number
}

export type LocalModelEnsureReadyInput = {
  source: "ollama" | "lmstudio" | "gguf" | "provider"
  modelID?: string
  filePath?: string
  ollamaUrl?: string
  lmstudioUrl?: string
}

export type LocalModelEnsureReadyResult = {
  ok: boolean
  providerID?: string
  modelID?: string
  error?: string
}

export type LocalRuntimesProbe = {
  ollama: {
    status: "running" | "stopped" | "not_installed"
    url: string
    version?: string
    binaryPath?: string
    models: LocalOllamaModelInfo[]
    runningModels: string[]
    error?: string
  }
  lmstudio: {
    status: "running" | "stopped" | "not_installed"
    url: string
    binaryPath?: string
    models: LocalLmStudioModelInfo[]
    error?: string
  }
  ggufFiles?: LocalGgufFileInfo[]
}

export type LocalHuggingFaceModel = {
  id: string
  author: string
  name: string
  downloads: number
  likes: number
  paramsTotal: number
  activeParamsTotal?: number
  architecture?: string
  contextLength?: number
  tags: string[]
  quants: string[]
}

export type LocalAiTaskPhase =
  | "idle"
  | "checking"
  | "downloading_runtime"
  | "installing_runtime"
  | "starting_runtime"
  | "pulling_model"
  | "configuring"
  | "completed"
  | "cancelled"
  | "error"

export type LocalAiTaskSnapshot = {
  taskId: string
  phase: LocalAiTaskPhase
  modelTag?: string
  percent?: number
  downloadedBytes?: number
  totalBytes?: number
  detail?: string
  error?: string
  updatedAt: number
}

export type ImageModelSource = "huggingface" | "civitai" | "civitai_red"

export type ImageModelKind = "checkpoint" | "lora" | "diffusion"

export type ImageCatalogSort = "popular" | "downloads" | "rating"

export type ImageBaseModelFilter = "all" | "sdxl" | "illustrious" | "pony" | "sd15" | "dit"

export type LocalImageModel = {
  id: string
  source: ImageModelSource
  kind: ImageModelKind
  name: string
  author: string
  baseModel?: string
  downloads: number
  likes: number
  nsfw: boolean
  nsfwLevel?: number
  previewUrl?: string
  pageUrl: string
  downloadUrl?: string
  fileName?: string
  sizeBytes?: number
  ollamaTag?: string
  summary?: string
  tags: string[]
}

export type ImageWeightArch = "sd15" | "sdxl" | "dit"

export type LocalImageDownloadedFile = {
  name: string
  path: string
  sizeBytes: number
  kind: ImageModelKind
  arch?: ImageWeightArch
  external?: boolean
  sourceLabel?: string
}

export type LocalImageLoraRecommendResult = {
  loraName: string
  baseModel?: string
  arch?: ImageWeightArch
  nsfw: boolean
  localCheckpoint?: string
  items: LocalImageModel[]
  error?: string
}

export type LocalImageRuntimeProbe = {
  activeEngine: "forge" | "comfyui" | "ollama" | "sdcpp" | "none"
  forgeUrl: string
  forgeRunning: boolean
  forgeModels: string[]
  comfyUrl: string
  comfyRunning: boolean
  comfyModels: string[]
  ollamaUrl: string
  ollamaRunning: boolean
  ollamaImageModels: string[]
  sdcppReady: boolean
  sdcppModels: string[]
  modelsDir: string
  downloadedFiles: LocalImageDownloadedFile[]
}

export type LocalImageDownloadSnapshot = {
  taskId: string
  phase: "idle" | "downloading" | "completed" | "cancelled" | "error"
  fileName?: string
  percent?: number
  downloadedBytes?: number
  totalBytes?: number
  savedPath?: string
  error?: string
  updatedAt: number
}

export type LocalImageGenStatusSnapshot = {
  phase: "idle" | "preparing" | "downloading" | "generating" | "done" | "error"
  percent: number
  step?: number
  totalSteps?: number
  engine?: "sdcpp" | "forge" | "comfyui" | "ollama"
  prompt?: string
  error?: string
  updatedAt: number
}

export type LocalImageGenerateInput = {
  prompt: string
  negativePrompt?: string
  engine?: "auto" | "sdcpp" | "forge" | "comfyui" | "ollama"
  model?: string
  modelsDir?: string
  width?: number
  height?: number
  steps?: number
  cfgScale?: number
  seed?: number
  initImagePath?: string
  initImageDataUrl?: string
  strength?: number
  forgeUrl?: string
  comfyUrl?: string
  ollamaUrl?: string
  autoUnloadVram?: boolean
  extraModelDirs?: readonly string[]
}

export type LocalVoicePhase =
  | "idle"
  | "downloading-runtime"
  | "downloading-model"
  | "transcribing"
  | "ready"
  | "error"

export type LocalVoiceStatus = {
  phase: LocalVoicePhase
  runtimeReady: boolean
  modelReady: boolean
  activeModel?: string
  percent?: number
  detail?: string
}

export type LocalVoiceTranscribeInput = {
  wavBytes: Uint8Array
  language?: string
  model?: string
}

export type LocalVoiceTranscribeResult = {
  ok: boolean
  text?: string
  durationMs?: number
  error?: string
}

export type LocalImageGenerateResult = {
  ok: boolean
  engine?: "sdcpp" | "forge" | "comfyui" | "ollama"
  dataUrl?: string
  prompt?: string
  seed?: number
  savedPath?: string
  model?: string
  skippedLoras?: string[]
  error?: string
}

export type GitHubProfileUser = {
  login: string
  name?: string
  avatarUrl: string
  htmlUrl: string
  bio?: string
  scopes: string[]
}

export type GitHubVerifyResult = {
  ok: boolean
  user?: GitHubProfileUser
  error?: string
}

export type GitHubRepoItem = {
  id: number
  name: string
  fullName: string
  private: boolean
  htmlUrl: string
  cloneUrl: string
  description?: string
  language?: string
  stargazersCount: number
  forksCount: number
  openIssuesCount: number
  defaultBranch: string
  updatedAt: string
}

export type GitHubReposResult = {
  ok: boolean
  repos: GitHubRepoItem[]
  error?: string
}

export type LocalGitConfigResult = {
  ok: boolean
  name?: string
  email?: string
  error?: string
}

export type SyncLocalGitConfigInput = {
  token?: string
  name?: string
  email?: string
}

export type SyncLocalGitConfigResult = {
  ok: boolean
  name?: string
  email?: string
  error?: string
}

export type GeneratedAlbumEngine = "sdcpp" | "forge" | "comfyui" | "ollama" | "unknown"

export type GeneratedAlbumItem = {
  id: string
  fileName: string
  filePath: string
  dataUrl: string
  thumbDataUrl?: string
  prompt?: string
  engine: GeneratedAlbumEngine
  model?: string
  seed?: number
  width?: number
  height?: number
  nsfw: boolean
  createdAt: number
}

export type GeneratedAlbumListResult = {
  items: GeneratedAlbumItem[]
  dir: string
}

export type DesktopBackupGitHubAccount = {
  readonly login: string
  readonly name?: string
  readonly avatarUrl: string
  readonly htmlUrl: string
  readonly bio?: string
  readonly scopes: readonly string[]
  readonly verifiedAt?: number
}

export type DesktopBackupProfile = {
  nickname?: string
  avatar?: string
  banner?: "none" | "aurora" | "obsidian" | "cyber" | "sunset" | "emerald"
  bannerImage?: string
  status?: "none" | "coding" | "review" | "focus" | "afk"
  statusText?: string
  bio?: string
  stack?: readonly string[]
  includeInPrompt?: boolean
  prompted?: boolean
  presentationSeen?: boolean
  githubToken?: string
  githubAccount?: DesktopBackupGitHubAccount
}

export type DesktopBackupMemoryItem = {
  id: string
  content: string
  category: "preference" | "fact" | "rule" | "decision"
  scope: "global" | "project"
  projectKey?: string
  projectDirectory?: string
  projectName?: string
  enabled: boolean
  pinned?: boolean
  source: "auto" | "manual" | "assistant" | "digest"
  sourceModel?: string
  sourceSessionId?: string
  hits: number
  createdAt: number
  updatedAt: number
}

export type DesktopBackupMemory = {
  readonly enabled?: boolean
  readonly autoCapture?: boolean
  readonly maxInjectedChars?: number
  readonly prompted?: boolean
  readonly items?: readonly DesktopBackupMemoryItem[]
}

export type DesktopBackupState = {
  locale?: string
  profile?: DesktopBackupProfile
  memory?: DesktopBackupMemory
}

type PlatformBase = {
  requestMicrophone?(): Promise<boolean>
  setVoiceCallActive?(active: boolean): Promise<void>
  readonly isMobileNative?: boolean
  /** App version */
  version?: string

  /** Open a web or mail URL in the default system application */
  openExternal(url: string): void

  /** Open an authentication page, reporting whether the browser could be launched. */
  openBrowser?(url: string): Promise<boolean>

  /** Open a local path in a local app (desktop only) */
  openPath?(path: string, app?: string): Promise<void>

  /** Reveal a local path in the system file manager; false when the path does not exist (desktop only) */
  revealPath?(path: string): Promise<boolean>

  /** Restart the app  */
  restart(): Promise<void>

  /**
   * Send a system notification. `options.tag` names it so a later one with the same tag replaces it and
   * `dismissNotification` can take it back; `options.detail` is a second line saying what it is about.
   */
  notify(
    title: string,
    description?: string,
    onClick?: () => void,
    options?: { tag?: string; detail?: string },
  ): Promise<void>

  /** Take back the system notification sent with this tag, when it is still shown (desktop only) */
  dismissNotification?(tag: string): void

  /** Draw the user to a window in the background, as a flashing taskbar button on Windows (desktop only) */
  requestAttention?(): Promise<void>

  /** Open a native attachment picker and read selected files sequentially (desktop only) */
  openAttachmentPickerDialog?<Value>(
    opts: OpenAttachmentPickerOptions,
    onFile: (file: File) => Promise<Value>,
  ): Promise<void>

  /** Open a native file picker and return the selected paths without reading the files (desktop only) */
  openFilePathPickerDialog?(opts: OpenFilePathPickerOptions): Promise<string[] | null>

  /** Resolve the native source path for a desktop File. */
  getPathForFile?(file: File): string

  /**
   * Start a system drag of a local file, so it drops into other apps as the file itself (Windows desktop only).
   * Resolves once the drag ends; false when none started.
   */
  startFileDrag?(path: string): Promise<boolean>

  /**
   * Observe `opencode://` links opened with the app (desktop only). Links that arrived before the first listener
   * are delivered to it at once.
   */
  onDeepLinks?(listener: (urls: string[]) => void): () => void

  /** Observe native drag cancellation that does not reach the renderer event loop. */
  onDragCancel?(callback: () => void): () => void

  /** Observe the machine waking from sleep, when server event streams may be dead without knowing it (desktop only) */
  onSystemResume?(callback: () => void): () => void

  /** Open a native save file dialog and write content to the selected path (desktop only) */
  saveFile?(opts: SaveFilePickerOptions, content: string): Promise<boolean>

  /** Storage mechanism, defaults to localStorage */
  storage?: (name?: string) => SyncStorage | AsyncStorage

  /** Prompt drafts, history, and their blobs. */
  draftStore?: DraftStore

  /** Fetch override */
  fetch?: typeof fetch

  /** Webview zoom level (desktop only) */
  webviewZoom?: Accessor<number>

  /** Saved interface zoom level; a pinch can move `webviewZoom` off it (desktop only) */
  zoomLevel?: Accessor<DesktopZoomLevel>

  /** Save an interface zoom level and apply it to every window (desktop only) */
  setZoomLevel?(level: DesktopZoomLevel): Promise<void>

  /** Whether the native desktop window is fullscreen */
  windowFullscreen?: Accessor<boolean>

  /** Move the native macOS traffic lights' top-left corner, in window points (desktop only) */
  setTrafficLightsPosition?(position: { x: number; y: number }): Promise<void>

  /** Get whether native pinch/Ctrl-scroll zoom gestures are enabled (desktop only) */
  getPinchZoomEnabled?(): Promise<boolean> | boolean

  /** Allow native pinch/Ctrl-scroll zoom gestures (desktop only) */
  setPinchZoomEnabled?(enabled: boolean): Promise<void> | void

  /** Get whether the native spellchecker underlines misspelled words (desktop only) */
  getSpellcheckEnabled?(): Promise<boolean>

  /** Turn the native spellchecker on or off (desktop only) */
  setSpellcheckEnabled?(enabled: boolean): Promise<void>

  /** Run a desktop-only menu action from the app chrome */
  runDesktopMenuAction?(action: DesktopMenuAction): Promise<void> | void

  /** Check if an editor app exists (desktop only) */
  checkAppExists?(appName: string): Promise<boolean>

  /** Read image from clipboard (desktop only) */
  readClipboardImage?(): Promise<File | null>

  /** Write text to the native clipboard (desktop only) */
  writeClipboardText?(text: string): Promise<void>

  /** Sync custom theme JSON and ASCII wordmark choice to TUI config (desktop only) */
  syncTuiAppearance?(input: {
    themeJson: string
    themeMode?: "dark" | "light"
    asciiWordmark?: string
  }): Promise<{ path: string }>

  /** Send a JSON webhook payload without CORS limits via desktop main process */
  sendWebhook?(input: { url: string; body: string }): Promise<{ ok: boolean; status?: number; error?: string }>

  /** Detect local CPU, RAM, GPU/VRAM and disk hardware profile (desktop only) */
  detectLocalHardware?(): Promise<LocalHardwareProfile>

  /** Fetch popular or searched GGUF models directly from HuggingFace Hub (desktop only) */
  fetchHuggingFaceModels?(input?: { search?: string; sort?: "trending" | "downloads"; limit?: number }): Promise<
    LocalHuggingFaceModel[]
  >

  /** Probe local Ollama and LM Studio runtimes + installed models (desktop only) */
  probeLocalRuntimes?(input?: { ollamaUrl?: string; lmstudioUrl?: string }): Promise<LocalRuntimesProbe>

  /** Ensure Ollama is installed and running, installing silently on supported OS if needed (desktop only) */
  ensureOllamaReady?(input?: { ollamaUrl?: string }): Promise<LocalAiTaskSnapshot>

  /** Auto-install/start Ollama if needed and pull the specified model tag (desktop only) */
  pullLocalModel?(input: { modelTag: string; ollamaUrl?: string }): Promise<LocalAiTaskSnapshot>

  /** Register a locally downloaded .gguf model file in Ollama (desktop only) */
  importLocalGgufModel?(input: {
    filePath: string
    modelName?: string
    ollamaUrl?: string
  }): Promise<LocalAiTaskSnapshot>

  /** Ensure runtime & model weights are started/imported/loaded for any downloaded local model (desktop only) */
  ensureLocalModelReady?(input: LocalModelEnsureReadyInput): Promise<LocalModelEnsureReadyResult>

  /** Delete a locally pulled Ollama model (desktop only) */
  deleteLocalOllamaModel?(input: { modelTag: string; ollamaUrl?: string }): Promise<{ ok: boolean; error?: string }>

  /** Read current background Local AI install/pull progress snapshot (desktop only) */
  getLocalAiTaskStatus?(): Promise<LocalAiTaskSnapshot>

  /** Cancel active Local AI runtime install or model download (desktop only) */
  cancelLocalAiTask?(): Promise<{ cancelled: boolean }>

  /** Persist local provider endpoint / optional default model in global config and trigger immediate rescan */
  writeLocalProviderConfig?(input: {
    providerID: string
    baseURL?: string
    defaultModel?: string
  }): Promise<{ path: string }>

  /** Verify a GitHub Personal Access Token via Desktop main process without CORS limits */
  verifyGitHubToken?(input: { token: string }): Promise<GitHubVerifyResult>

  /** Fetch authenticated user's recent GitHub repositories (desktop only) */
  fetchGitHubRepos?(input: { token: string; limit?: number }): Promise<GitHubReposResult>

  /** Read global local Git user.name and user.email identity (desktop only) */
  getLocalGitConfig?(): Promise<LocalGitConfigResult>

  /** Apply GitHub name and email to global local Git config (desktop only) */
  syncLocalGitConfig?(input: SyncLocalGitConfigInput): Promise<SyncLocalGitConfigResult>

  /** Sync user profile nickname & global GitHub MCP server configuration to global opencode config */
  writeUserProfileConfig?(input: {
    nickname?: string
    githubToken?: string
    githubConnected: boolean
  }): Promise<{ path: string }>

  /** List locally generated AI photos with prompt & 18+ NSFW metadata (desktop only) */
  listGeneratedImages?(input?: { limit?: number }): Promise<GeneratedAlbumListResult>

  /** Toggle 18+ NSFW blur tag on a generated AI album image (desktop only) */
  setGeneratedImageNsfw?(input: { filePath: string; nsfw: boolean }): Promise<{ ok: boolean }>

  /** Delete a locally generated AI album image and its metadata sidecar (desktop only) */
  deleteGeneratedImage?(input: { filePath: string }): Promise<{ ok: boolean; error?: string }>

  /** Read durable backup state (locale, profile, GitHub account, memory) from user home directory (desktop only) */
  readDesktopBackup?(): Promise<DesktopBackupState>

  /** Atomically persist durable backup state (locale, profile, GitHub account, memory) to user home directory (desktop only) */
  writeDesktopBackup?(input: DesktopBackupState): Promise<{ path: string }>

  /** Browse HuggingFace, Civitai, and 18+-gated Civitai Red image generation models (desktop only) */
  fetchImageGenModels?(input: {
    source: "all" | ImageModelSource
    kind?: "all" | ImageModelKind
    search?: string
    allowAdult?: boolean
    sort?: ImageCatalogSort
    baseFilter?: ImageBaseModelFilter
    civitaiToken?: string
    limit?: number
  }): Promise<{ items: LocalImageModel[]; adultBlocked?: boolean; error?: string }>

  /** Probe local Forge / Automatic1111, ComfyUI, and Ollama image-gen backends + downloaded weights (desktop only) */
  probeImageGenRuntimes?(input?: {
    forgeUrl?: string
    comfyUrl?: string
    ollamaUrl?: string
    modelsDir?: string
    extraDirs?: string[]
  }): Promise<LocalImageRuntimeProbe>

  /** Download an image generation model file (.safetensors / .gguf) into the local models directory (desktop only) */
  downloadImageGenModel?(input: {
    url: string
    fileName: string
    kind: ImageModelKind
    modelsDir?: string
    civitaiToken?: string
  }): Promise<LocalImageDownloadSnapshot>

  /** Read active background image model download snapshot (desktop only) */
  getImageGenDownloadStatus?(): Promise<LocalImageDownloadSnapshot>

  /** Cancel active image model file download (desktop only) */
  cancelImageGenDownload?(): Promise<{ cancelled: boolean }>

  /** Cancel active local image generation (desktop only) */
  cancelImageGeneration?(): Promise<{ cancelled: boolean }>

  /** Delete a downloaded local image weight inside the managed image-models folder (desktop only) */
  deleteImageGenModel?(input: { filePath: string; modelsDir?: string }): Promise<{ ok: boolean; error?: string }>

  /** Scan standard Forge / A1111 / ComfyUI / InvokeAI directories on PC for existing checkpoints & LoRAs (desktop only) */
  discoverExternalImageModels?(input?: {
    extraDirs?: string[]
  }): Promise<{ dirs: string[]; files: LocalImageDownloadedFile[] }>

  /** Generate an image locally using Forge WebUI, ComfyUI, or an Ollama native image model (desktop only) */
  generateLocalImage?(input: LocalImageGenerateInput): Promise<LocalImageGenerateResult>

  /** Poll live image generation denoising / download step progress (desktop only) */
  getImageGenStatus?(): Promise<LocalImageGenStatusSnapshot>

  /** Automatically finds compatible local or downloadable checkpoints for a downloaded LoRA (desktop only) */
  recommendCheckpointsForLora?(input: {
    loraFileName: string
    baseModel?: string
    arch?: ImageWeightArch
    modelsDir?: string
    extraModelDirs?: string[]
    allowAdult?: boolean
    civitaiToken?: string
    limit?: number
  }): Promise<LocalImageLoraRecommendResult>

  /** Inspect offline whisper.cpp runtime & GGML speech model readiness (desktop only) */
  getLocalVoiceStatus?(input?: { model?: string }): Promise<LocalVoiceStatus>

  /** Auto-provision whisper.cpp + GGML model if missing and transcribe 16kHz WAV audio locally (desktop only) */
  transcribeLocalAudio?(input: LocalVoiceTranscribeInput): Promise<LocalVoiceTranscribeResult>

  /** Export collected diagnostic logs (desktop only) */
  exportDebugLogs?(): Promise<string>

  /** Force focus styles on interactive elements through desktop devtools (desktop only) */
  setForceFocus?(enabled: boolean): Promise<void>

  /** Record a fatal renderer error in platform logs (desktop only) */
  recordFatalRendererError?(error: FatalRendererErrorLog): Promise<void>

  /** GUI plugin bridge to the main-process plugin host (desktop only). */
  plugins?: Bridge
}

export type Platform = PlatformBase &
  (
    | {
        platform: "web"
        os?: never
        windowID?: never
        openDirectoryPickerDialog?(opts?: OpenDirectoryPickerOptions): Promise<PickerPaths>
      }
    | {
        platform: "desktop"
        os?: DesktopOS
        /** Stable platform window identity for window-scoped persistence */
        windowID: string
        openDirectoryPickerDialog(opts?: OpenDirectoryPickerOptions): Promise<PickerPaths>
      }
  )

export const { use: usePlatform, provider: PlatformProvider } = createSimpleContext({
  name: "Platform",
  init: (props: { value: Platform }) => {
    return props.value
  },
})
