import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { Transferable } from "effect/workers"

const OptionalString = Schema.optional(Schema.String)

const PickerOptions = Schema.Struct({
  multiple: Schema.optional(Schema.Boolean),
  title: OptionalString,
  defaultPath: OptionalString,
})

const FilePickerOptions = Schema.Struct({
  multiple: Schema.optional(Schema.Boolean),
  title: OptionalString,
  defaultPath: OptionalString,
  extensions: Schema.optional(Schema.Array(Schema.String)),
})

const SavePickerOptions = Schema.Struct({ title: OptionalString, defaultPath: OptionalString })

const PickedFiles = Schema.Struct({
  token: Schema.String,
  files: Schema.Array(Schema.Struct({ path: Schema.String, name: Schema.String, size: Schema.Number })),
})

const ClipboardImage = Schema.Struct({ buffer: Transferable.Uint8Array, width: Schema.Number, height: Schema.Number })

export const FilesOpenDirectoryPicker = Rpc.make("FilesOpenDirectoryPicker", {
  payload: { options: Schema.optional(PickerOptions) },
  success: Schema.NullOr(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
})

export const FilesOpenFilePicker = Rpc.make("FilesOpenFilePicker", {
  payload: { options: Schema.optional(FilePickerOptions) },
  success: Schema.NullOr(PickedFiles),
})

export const FilesReadPickedFile = Rpc.make("FilesReadPickedFile", {
  payload: { token: Schema.String, path: Schema.String },
  success: Transferable.Uint8Array,
})

export const FilesReleasePickedFiles = Rpc.make("FilesReleasePickedFiles", {
  payload: { token: Schema.String },
})

export const FilesSaveFile = Rpc.make("FilesSaveFile", {
  payload: { options: SavePickerOptions, content: Schema.String },
  success: Schema.Boolean,
})

export const FilesOpenExternal = Rpc.make("FilesOpenExternal", {
  payload: { url: Schema.String },
})

export const FilesOpenBrowser = Rpc.make("FilesOpenBrowser", {
  payload: { url: Schema.String },
  success: Schema.Boolean,
})

export const FilesOpenPath = Rpc.make("FilesOpenPath", {
  payload: { path: Schema.String, application: Schema.optional(Schema.String) },
  success: Schema.NullOr(Schema.String),
})

export const FilesRevealPath = Rpc.make("FilesRevealPath", {
  payload: { path: Schema.String },
  success: Schema.Boolean,
})

// Starts a Windows system drag of a local file for a renderer that cancelled its own `dragstart`. Answers once the drag
// ends; false when none started.
export const FilesStartDrag = Rpc.make("FilesStartDrag", {
  payload: { path: Schema.String },
  success: Schema.Boolean,
})

export const FilesReadClipboardImage = Rpc.make("FilesReadClipboardImage", {
  success: Schema.NullOr(ClipboardImage),
})

export const FilesWriteClipboardText = Rpc.make("FilesWriteClipboardText", {
  payload: { text: Schema.String },
})

export const FilesSyncTuiAppearance = Rpc.make("FilesSyncTuiAppearance", {
  payload: {
    themeJson: Schema.String,
    themeMode: Schema.optional(Schema.Literals(["dark", "light"])),
    asciiWordmark: Schema.optional(Schema.String),
  },
  success: Schema.Struct({ path: Schema.String }),
})

export const FilesSendWebhook = Rpc.make("FilesSendWebhook", {
  payload: {
    url: Schema.String,
    body: Schema.String,
  },
  success: Schema.Struct({
    ok: Schema.Boolean,
    status: Schema.optional(Schema.Number),
    error: Schema.optional(Schema.String),
  }),
})

const LocalGpuSchema = Schema.Struct({
  name: Schema.String,
  vramBytes: Schema.Number,
  vendor: Schema.Literals(["nvidia", "amd", "intel", "apple", "other"]),
  dedicated: Schema.Boolean,
})

const LocalHardwareSchema = Schema.Struct({
  platform: Schema.String,
  arch: Schema.String,
  cpuName: Schema.String,
  cpuCores: Schema.Number,
  ramTotalBytes: Schema.Number,
  ramFreeBytes: Schema.Number,
  diskFreeBytes: Schema.Number,
  diskPath: Schema.String,
  unifiedMemory: Schema.Boolean,
  effectiveVramBytes: Schema.Number,
  gpus: Schema.Array(LocalGpuSchema),
  backend: Schema.optional(Schema.Literals(["cuda", "metal", "rocm", "vulkan", "sycl", "cpu"])),
  gpuBandwidthGbps: Schema.optional(Schema.Number),
  totalVramBytes: Schema.optional(Schema.Number),
  sharedGpuPoolBytes: Schema.optional(Schema.Number),
})

const LocalOllamaModelSchema = Schema.Struct({
  name: Schema.String,
  model: Schema.String,
  sizeBytes: Schema.Number,
  parameterSize: Schema.optional(Schema.String),
  quantization: Schema.optional(Schema.String),
  family: Schema.optional(Schema.String),
  modifiedAt: Schema.optional(Schema.String),
})

const LocalLmStudioModelSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  architecture: Schema.optional(Schema.String),
  contextLength: Schema.optional(Schema.Number),
  loaded: Schema.optional(Schema.Boolean),
})

const LocalGgufFileSchema = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  sizeBytes: Schema.Number,
})

const LocalRuntimesProbeSchema = Schema.Struct({
  ollama: Schema.Struct({
    status: Schema.Literals(["running", "stopped", "not_installed"]),
    url: Schema.String,
    version: Schema.optional(Schema.String),
    binaryPath: Schema.optional(Schema.String),
    models: Schema.Array(LocalOllamaModelSchema),
    runningModels: Schema.Array(Schema.String),
    error: Schema.optional(Schema.String),
  }),
  lmstudio: Schema.Struct({
    status: Schema.Literals(["running", "stopped", "not_installed"]),
    url: Schema.String,
    binaryPath: Schema.optional(Schema.String),
    models: Schema.Array(LocalLmStudioModelSchema),
    error: Schema.optional(Schema.String),
  }),
  ggufFiles: Schema.optional(Schema.Array(LocalGgufFileSchema)),
})

const LocalAiTaskSchema = Schema.Struct({
  taskId: Schema.String,
  phase: Schema.Literals([
    "idle",
    "checking",
    "downloading_runtime",
    "installing_runtime",
    "starting_runtime",
    "pulling_model",
    "configuring",
    "completed",
    "cancelled",
    "error",
  ]),
  modelTag: Schema.optional(Schema.String),
  percent: Schema.optional(Schema.Number),
  downloadedBytes: Schema.optional(Schema.Number),
  totalBytes: Schema.optional(Schema.Number),
  detail: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  updatedAt: Schema.Number,
})

const LocalHuggingFaceModelSchema = Schema.Struct({
  id: Schema.String,
  author: Schema.String,
  name: Schema.String,
  downloads: Schema.Number,
  likes: Schema.Number,
  paramsTotal: Schema.Number,
  activeParamsTotal: Schema.optional(Schema.Number),
  architecture: Schema.optional(Schema.String),
  contextLength: Schema.optional(Schema.Number),
  tags: Schema.Array(Schema.String),
  quants: Schema.Array(Schema.String),
})

export const FilesDetectLocalHardware = Rpc.make("FilesDetectLocalHardware", {
  success: LocalHardwareSchema,
})

export const FilesFetchHuggingFaceModels = Rpc.make("FilesFetchHuggingFaceModels", {
  payload: {
    search: Schema.optional(Schema.String),
    sort: Schema.optional(Schema.Literals(["trending", "downloads"])),
    limit: Schema.optional(Schema.Number),
  },
  success: Schema.Array(LocalHuggingFaceModelSchema),
})

export const FilesProbeLocalRuntimes = Rpc.make("FilesProbeLocalRuntimes", {
  payload: {
    ollamaUrl: Schema.optional(Schema.String),
    lmstudioUrl: Schema.optional(Schema.String),
  },
  success: LocalRuntimesProbeSchema,
})

export const FilesEnsureOllamaReady = Rpc.make("FilesEnsureOllamaReady", {
  payload: { ollamaUrl: Schema.optional(Schema.String) },
  success: LocalAiTaskSchema,
})

export const FilesPullLocalModel = Rpc.make("FilesPullLocalModel", {
  payload: {
    modelTag: Schema.String,
    ollamaUrl: Schema.optional(Schema.String),
  },
  success: LocalAiTaskSchema,
})

export const FilesImportLocalGguf = Rpc.make("FilesImportLocalGguf", {
  payload: {
    filePath: Schema.String,
    modelName: Schema.optional(Schema.String),
    ollamaUrl: Schema.optional(Schema.String),
  },
  success: LocalAiTaskSchema,
})

export const FilesEnsureLocalModelReady = Rpc.make("FilesEnsureLocalModelReady", {
  payload: {
    source: Schema.Literals(["ollama", "lmstudio", "gguf", "provider"]),
    modelID: Schema.optional(Schema.String),
    filePath: Schema.optional(Schema.String),
    ollamaUrl: Schema.optional(Schema.String),
    lmstudioUrl: Schema.optional(Schema.String),
  },
  success: Schema.Struct({
    ok: Schema.Boolean,
    providerID: Schema.optional(Schema.String),
    modelID: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
  }),
})

export const FilesDeleteLocalOllamaModel = Rpc.make("FilesDeleteLocalOllamaModel", {
  payload: {
    modelTag: Schema.String,
    ollamaUrl: Schema.optional(Schema.String),
  },
  success: Schema.Struct({
    ok: Schema.Boolean,
    error: Schema.optional(Schema.String),
  }),
})

export const FilesGetLocalAiTaskStatus = Rpc.make("FilesGetLocalAiTaskStatus", {
  success: LocalAiTaskSchema,
})

export const FilesCancelLocalAiTask = Rpc.make("FilesCancelLocalAiTask", {
  success: Schema.Struct({ cancelled: Schema.Boolean }),
})

export const FilesWriteLocalProviderConfig = Rpc.make("FilesWriteLocalProviderConfig", {
  payload: {
    providerID: Schema.String,
    baseURL: Schema.optional(Schema.String),
    defaultModel: Schema.optional(Schema.String),
  },
  success: Schema.Struct({ path: Schema.String }),
})

const GitHubProfileUserSchema = Schema.Struct({
  login: Schema.String,
  name: Schema.optional(Schema.String),
  avatarUrl: Schema.String,
  htmlUrl: Schema.String,
  bio: Schema.optional(Schema.String),
  scopes: Schema.Array(Schema.String),
})

export const FilesVerifyGitHubToken = Rpc.make("FilesVerifyGitHubToken", {
  payload: { token: Schema.String },
  success: Schema.Struct({
    ok: Schema.Boolean,
    user: Schema.optional(GitHubProfileUserSchema),
    error: Schema.optional(Schema.String),
  }),
})

const GitHubRepoItemSchema = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  fullName: Schema.String,
  private: Schema.Boolean,
  htmlUrl: Schema.String,
  cloneUrl: Schema.String,
  description: Schema.optional(Schema.String),
  language: Schema.optional(Schema.String),
  stargazersCount: Schema.Number,
  forksCount: Schema.Number,
  openIssuesCount: Schema.Number,
  defaultBranch: Schema.String,
  updatedAt: Schema.String,
})

export const FilesFetchGitHubRepos = Rpc.make("FilesFetchGitHubRepos", {
  payload: {
    token: Schema.String,
    limit: Schema.optional(Schema.Number),
  },
  success: Schema.Struct({
    ok: Schema.Boolean,
    repos: Schema.Array(GitHubRepoItemSchema),
    error: Schema.optional(Schema.String),
  }),
})

export const FilesGetLocalGitConfig = Rpc.make("FilesGetLocalGitConfig", {
  success: Schema.Struct({
    ok: Schema.Boolean,
    name: Schema.optional(Schema.String),
    email: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
  }),
})

export const FilesSyncLocalGitConfig = Rpc.make("FilesSyncLocalGitConfig", {
  payload: {
    token: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
    email: Schema.optional(Schema.String),
  },
  success: Schema.Struct({
    ok: Schema.Boolean,
    name: Schema.optional(Schema.String),
    email: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
  }),
})

export const FilesWriteUserProfileConfig = Rpc.make("FilesWriteUserProfileConfig", {
  payload: {
    nickname: Schema.optional(Schema.String),
    githubToken: Schema.optional(Schema.String),
    githubConnected: Schema.Boolean,
  },
  success: Schema.Struct({ path: Schema.String }),
})

const ImageModelSourceSchema = Schema.Literals(["huggingface", "civitai", "civitai_red"])
const ImageModelKindSchema = Schema.Literals(["checkpoint", "lora", "diffusion"])

const LocalImageModelSchema = Schema.Struct({
  id: Schema.String,
  source: ImageModelSourceSchema,
  kind: ImageModelKindSchema,
  name: Schema.String,
  author: Schema.String,
  baseModel: Schema.optional(Schema.String),
  downloads: Schema.Number,
  likes: Schema.Number,
  nsfw: Schema.Boolean,
  nsfwLevel: Schema.optional(Schema.Number),
  previewUrl: Schema.optional(Schema.String),
  pageUrl: Schema.String,
  downloadUrl: Schema.optional(Schema.String),
  fileName: Schema.optional(Schema.String),
  sizeBytes: Schema.optional(Schema.Number),
  ollamaTag: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
  tags: Schema.Array(Schema.String),
})

const LocalImageDownloadedFileSchema = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  sizeBytes: Schema.Number,
  kind: ImageModelKindSchema,
  arch: Schema.optional(Schema.Literals(["sd15", "sdxl", "dit"])),
  external: Schema.optional(Schema.Boolean),
  sourceLabel: Schema.optional(Schema.String),
})

const LocalImageRuntimeProbeSchema = Schema.Struct({
  activeEngine: Schema.Literals(["forge", "comfyui", "ollama", "sdcpp", "none"]),
  forgeUrl: Schema.String,
  forgeRunning: Schema.Boolean,
  forgeModels: Schema.Array(Schema.String),
  comfyUrl: Schema.String,
  comfyRunning: Schema.Boolean,
  comfyModels: Schema.Array(Schema.String),
  ollamaUrl: Schema.String,
  ollamaRunning: Schema.Boolean,
  ollamaImageModels: Schema.Array(Schema.String),
  sdcppReady: Schema.Boolean,
  sdcppModels: Schema.Array(Schema.String),
  modelsDir: Schema.String,
  downloadedFiles: Schema.Array(LocalImageDownloadedFileSchema),
})

const LocalImageDownloadSnapshotSchema = Schema.Struct({
  taskId: Schema.String,
  phase: Schema.Literals(["idle", "downloading", "completed", "cancelled", "error"]),
  fileName: Schema.optional(Schema.String),
  percent: Schema.optional(Schema.Number),
  downloadedBytes: Schema.optional(Schema.Number),
  totalBytes: Schema.optional(Schema.Number),
  savedPath: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  updatedAt: Schema.Number,
})

export const FilesFetchImageGenModels = Rpc.make("FilesFetchImageGenModels", {
  payload: {
    source: Schema.Literals(["all", "huggingface", "civitai", "civitai_red"]),
    kind: Schema.optional(Schema.Literals(["all", "checkpoint", "lora", "diffusion"])),
    search: Schema.optional(Schema.String),
    allowAdult: Schema.optional(Schema.Boolean),
    sort: Schema.optional(Schema.Literals(["popular", "downloads", "rating"])),
    baseFilter: Schema.optional(Schema.Literals(["all", "sdxl", "illustrious", "pony", "sd15", "dit"])),
    civitaiToken: Schema.optional(Schema.String),
    limit: Schema.optional(Schema.Number),
  },
  success: Schema.Struct({
    items: Schema.Array(LocalImageModelSchema),
    adultBlocked: Schema.optional(Schema.Boolean),
    error: Schema.optional(Schema.String),
  }),
})

export const FilesProbeImageGenRuntimes = Rpc.make("FilesProbeImageGenRuntimes", {
  payload: {
    forgeUrl: Schema.optional(Schema.String),
    comfyUrl: Schema.optional(Schema.String),
    ollamaUrl: Schema.optional(Schema.String),
    modelsDir: Schema.optional(Schema.String),
    extraDirs: Schema.optional(Schema.Array(Schema.String)),
  },
  success: LocalImageRuntimeProbeSchema,
})

export const FilesDeleteImageGenModel = Rpc.make("FilesDeleteImageGenModel", {
  payload: {
    filePath: Schema.String,
    modelsDir: Schema.optional(Schema.String),
  },
  success: Schema.Struct({
    ok: Schema.Boolean,
    error: Schema.optional(Schema.String),
  }),
})

export const FilesDiscoverExternalImageModels = Rpc.make("FilesDiscoverExternalImageModels", {
  payload: {
    extraDirs: Schema.optional(Schema.Array(Schema.String)),
  },
  success: Schema.Struct({
    dirs: Schema.Array(Schema.String),
    files: Schema.Array(LocalImageDownloadedFileSchema),
  }),
})

export const FilesDownloadImageGenModel = Rpc.make("FilesDownloadImageGenModel", {
  payload: {
    url: Schema.String,
    fileName: Schema.String,
    kind: ImageModelKindSchema,
    modelsDir: Schema.optional(Schema.String),
    civitaiToken: Schema.optional(Schema.String),
  },
  success: LocalImageDownloadSnapshotSchema,
})

export const FilesGetImageGenDownloadStatus = Rpc.make("FilesGetImageGenDownloadStatus", {
  success: LocalImageDownloadSnapshotSchema,
})

export const FilesCancelImageGenDownload = Rpc.make("FilesCancelImageGenDownload", {
  success: Schema.Struct({ cancelled: Schema.Boolean }),
})

export const FilesCancelImageGeneration = Rpc.make("FilesCancelImageGeneration", {
  success: Schema.Struct({ cancelled: Schema.Boolean }),
})

const LocalImageGenStatusSchema = Schema.Struct({
  phase: Schema.Literals(["idle", "preparing", "downloading", "generating", "done", "error"]),
  percent: Schema.Number,
  step: Schema.optional(Schema.Number),
  totalSteps: Schema.optional(Schema.Number),
  engine: Schema.optional(Schema.Literals(["sdcpp", "forge", "comfyui", "ollama"])),
  prompt: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  updatedAt: Schema.Number,
})

export const FilesGetImageGenStatus = Rpc.make("FilesGetImageGenStatus", {
  success: LocalImageGenStatusSchema,
})

export const FilesGenerateLocalImage = Rpc.make("FilesGenerateLocalImage", {
  payload: {
    prompt: Schema.String,
    negativePrompt: Schema.optional(Schema.String),
    engine: Schema.optional(Schema.Literals(["auto", "sdcpp", "forge", "comfyui", "ollama"])),
    model: Schema.optional(Schema.String),
    modelsDir: Schema.optional(Schema.String),
    width: Schema.optional(Schema.Number),
    height: Schema.optional(Schema.Number),
    steps: Schema.optional(Schema.Number),
    cfgScale: Schema.optional(Schema.Number),
    seed: Schema.optional(Schema.Number),
    initImagePath: Schema.optional(Schema.String),
    initImageDataUrl: Schema.optional(Schema.String),
    strength: Schema.optional(Schema.Number),
    forgeUrl: Schema.optional(Schema.String),
    comfyUrl: Schema.optional(Schema.String),
    ollamaUrl: Schema.optional(Schema.String),
    autoUnloadVram: Schema.optional(Schema.Boolean),
    extraModelDirs: Schema.optional(Schema.Array(Schema.String)),
  },
  success: Schema.Struct({
    ok: Schema.Boolean,
    engine: Schema.optional(Schema.Literals(["sdcpp", "forge", "comfyui", "ollama"])),
    dataUrl: Schema.optional(Schema.String),
    prompt: Schema.optional(Schema.String),
    seed: Schema.optional(Schema.Number),
    savedPath: Schema.optional(Schema.String),
    model: Schema.optional(Schema.String),
    skippedLoras: Schema.optional(Schema.Array(Schema.String)),
    error: Schema.optional(Schema.String),
  }),
})

export const FilesRecommendCheckpointsForLora = Rpc.make("FilesRecommendCheckpointsForLora", {
  payload: {
    loraFileName: Schema.String,
    baseModel: Schema.optional(Schema.String),
    arch: Schema.optional(Schema.Literals(["sd15", "sdxl", "dit"])),
    modelsDir: Schema.optional(Schema.String),
    extraModelDirs: Schema.optional(Schema.Array(Schema.String)),
    allowAdult: Schema.optional(Schema.Boolean),
    civitaiToken: Schema.optional(Schema.String),
    limit: Schema.optional(Schema.Number),
  },
  success: Schema.Struct({
    loraName: Schema.String,
    baseModel: Schema.optional(Schema.String),
    arch: Schema.optional(Schema.Literals(["sd15", "sdxl", "dit"])),
    nsfw: Schema.Boolean,
    localCheckpoint: Schema.optional(Schema.String),
    items: Schema.Array(LocalImageModelSchema),
    error: Schema.optional(Schema.String),
  }),
})

const LocalVoiceStatusSchema = Schema.Struct({
  phase: Schema.Literals(["idle", "downloading-runtime", "downloading-model", "transcribing", "ready", "error"]),
  runtimeReady: Schema.Boolean,
  modelReady: Schema.Boolean,
  activeModel: Schema.optional(Schema.String),
  percent: Schema.optional(Schema.Number),
  detail: Schema.optional(Schema.String),
})

export const FilesGetLocalVoiceStatus = Rpc.make("FilesGetLocalVoiceStatus", {
  payload: {
    model: Schema.optional(Schema.String),
  },
  success: LocalVoiceStatusSchema,
})

export const FilesTranscribeLocalAudio = Rpc.make("FilesTranscribeLocalAudio", {
  payload: {
    wavBytes: Transferable.Uint8Array,
    language: Schema.optional(Schema.String),
    model: Schema.optional(Schema.String),
  },
  success: Schema.Struct({
    ok: Schema.Boolean,
    text: Schema.optional(Schema.String),
    durationMs: Schema.optional(Schema.Number),
    error: Schema.optional(Schema.String),
  }),
})

const DesktopBackupGitHubAccountSchema = Schema.Struct({
  login: Schema.String,
  name: Schema.optional(Schema.String),
  avatarUrl: Schema.String,
  htmlUrl: Schema.String,
  bio: Schema.optional(Schema.String),
  scopes: Schema.Array(Schema.String),
  verifiedAt: Schema.optional(Schema.Number),
})

const GeneratedAlbumItemSchema = Schema.Struct({
  id: Schema.String,
  fileName: Schema.String,
  filePath: Schema.String,
  dataUrl: Schema.String,
  thumbDataUrl: Schema.optional(Schema.String),
  prompt: Schema.optional(Schema.String),
  engine: Schema.Literals(["sdcpp", "forge", "comfyui", "ollama", "unknown"]),
  model: Schema.optional(Schema.String),
  seed: Schema.optional(Schema.Number),
  width: Schema.optional(Schema.Number),
  height: Schema.optional(Schema.Number),
  nsfw: Schema.Boolean,
  createdAt: Schema.Number,
})

export const FilesListGeneratedImages = Rpc.make("FilesListGeneratedImages", {
  payload: { limit: Schema.optional(Schema.Number) },
  success: Schema.Struct({
    items: Schema.Array(GeneratedAlbumItemSchema),
    dir: Schema.String,
  }),
})

export const FilesSetGeneratedImageNsfw = Rpc.make("FilesSetGeneratedImageNsfw", {
  payload: {
    filePath: Schema.String,
    nsfw: Schema.Boolean,
  },
  success: Schema.Struct({ ok: Schema.Boolean }),
})

export const FilesDeleteGeneratedImage = Rpc.make("FilesDeleteGeneratedImage", {
  payload: { filePath: Schema.String },
  success: Schema.Struct({
    ok: Schema.Boolean,
    error: Schema.optional(Schema.String),
  }),
})

const DesktopBackupProfileSchema = Schema.Struct({
  nickname: Schema.optional(Schema.String),
  avatar: Schema.optional(Schema.String),
  banner: Schema.optional(Schema.Literals(["none", "aurora", "obsidian", "cyber", "sunset", "emerald"])),
  bannerImage: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Literals(["none", "coding", "review", "focus", "afk"])),
  statusText: Schema.optional(Schema.String),
  bio: Schema.optional(Schema.String),
  stack: Schema.optional(Schema.Array(Schema.String)),
  includeInPrompt: Schema.optional(Schema.Boolean),
  prompted: Schema.optional(Schema.Boolean),
  githubToken: Schema.optional(Schema.String),
  githubAccount: Schema.optional(DesktopBackupGitHubAccountSchema),
})

const DesktopBackupMemoryItemSchema = Schema.Struct({
  id: Schema.String,
  content: Schema.String,
  category: Schema.Literals(["preference", "fact", "rule", "decision"]),
  scope: Schema.Literals(["global", "project"]),
  projectKey: Schema.optional(Schema.String),
  projectDirectory: Schema.optional(Schema.String),
  projectName: Schema.optional(Schema.String),
  enabled: Schema.Boolean,
  pinned: Schema.optional(Schema.Boolean),
  source: Schema.Literals(["auto", "manual", "assistant", "digest"]),
  sourceModel: Schema.optional(Schema.String),
  sourceSessionId: Schema.optional(Schema.String),
  hits: Schema.Number,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
})

const DesktopBackupMemorySchema = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  autoCapture: Schema.optional(Schema.Boolean),
  maxInjectedChars: Schema.optional(Schema.Number),
  prompted: Schema.optional(Schema.Boolean),
  items: Schema.optional(Schema.Array(DesktopBackupMemoryItemSchema)),
})

const DesktopBackupStateFields = {
  locale: Schema.optional(Schema.String),
  profile: Schema.optional(DesktopBackupProfileSchema),
  memory: Schema.optional(DesktopBackupMemorySchema),
}

export const FilesReadDesktopBackup = Rpc.make("FilesReadDesktopBackup", {
  success: Schema.Struct(DesktopBackupStateFields),
})

export const FilesWriteDesktopBackup = Rpc.make("FilesWriteDesktopBackup", {
  payload: DesktopBackupStateFields,
  success: Schema.Struct({ path: Schema.String }),
})

export const FileRpcs = RpcGroup.make(
  FilesOpenDirectoryPicker,
  FilesOpenFilePicker,
  FilesReadPickedFile,
  FilesReleasePickedFiles,
  FilesSaveFile,
  FilesOpenExternal,
  FilesOpenBrowser,
  FilesOpenPath,
  FilesRevealPath,
  FilesStartDrag,
  FilesReadClipboardImage,
  FilesWriteClipboardText,
  FilesSyncTuiAppearance,
  FilesSendWebhook,
  FilesDetectLocalHardware,
  FilesFetchHuggingFaceModels,
  FilesProbeLocalRuntimes,
  FilesEnsureOllamaReady,
  FilesPullLocalModel,
  FilesImportLocalGguf,
  FilesEnsureLocalModelReady,
  FilesDeleteLocalOllamaModel,
  FilesGetLocalAiTaskStatus,
  FilesCancelLocalAiTask,
  FilesWriteLocalProviderConfig,
  FilesVerifyGitHubToken,
  FilesFetchGitHubRepos,
  FilesGetLocalGitConfig,
  FilesSyncLocalGitConfig,
  FilesWriteUserProfileConfig,
  FilesReadDesktopBackup,
  FilesWriteDesktopBackup,
  FilesFetchImageGenModels,
  FilesProbeImageGenRuntimes,
  FilesDeleteImageGenModel,
  FilesDiscoverExternalImageModels,
  FilesDownloadImageGenModel,
  FilesGetImageGenDownloadStatus,
  FilesCancelImageGenDownload,
  FilesCancelImageGeneration,
  FilesGenerateLocalImage,
  FilesRecommendCheckpointsForLora,
  FilesGetImageGenStatus,
  FilesListGeneratedImages,
  FilesSetGeneratedImageNsfw,
  FilesDeleteGeneratedImage,
  FilesGetLocalVoiceStatus,
  FilesTranscribeLocalAudio,
)
