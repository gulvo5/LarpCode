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
    providerID: Schema.Literals(["ollama", "lmstudio"]),
    baseURL: Schema.String,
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

export const FilesWriteUserProfileConfig = Rpc.make("FilesWriteUserProfileConfig", {
  payload: {
    nickname: Schema.optional(Schema.String),
    githubToken: Schema.optional(Schema.String),
    githubConnected: Schema.Boolean,
  },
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
  FilesDeleteLocalOllamaModel,
  FilesGetLocalAiTaskStatus,
  FilesCancelLocalAiTask,
  FilesWriteLocalProviderConfig,
  FilesVerifyGitHubToken,
  FilesWriteUserProfileConfig,
)
