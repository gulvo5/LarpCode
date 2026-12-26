import type { ElectronAPI } from "./api-types"
import { cancellable, invoke, listen, send } from "./ipc-client"

type Mutable<Value> =
  Value extends ReadonlyArray<unknown>
    ? { -readonly [Key in keyof Value]: Mutable<Value[Key]> }
    : Value extends object
      ? { -readonly [Key in keyof Value]: Mutable<Value[Key]> }
      : Value

// SAFETY: IPC replies are fresh structured clones owned by the caller, so dropping the schema's readonly markers
// cannot alias shared state.
const mutable = <Value>(value: Value) => value as Mutable<Value>

// SAFETY: IPC bytes arrive in a structured-cloned Uint8Array over an ordinary ArrayBuffer, never a
// SharedArrayBuffer, so slicing its buffer yields an ArrayBuffer.
const toArrayBuffer = (value: Uint8Array) =>
  value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer

export const api: ElectronAPI = {
  awaitInitialization: () => invoke("AppAwaitInitialization"),
  reconnectService: (signal) => cancellable("AppReconnectService", undefined, signal),
  onSidecarChanged: (cb) => listen("SidecarChanged", (event) => cb({ url: event.url })),
  onSystemResumed: (cb) => listen("SystemResumed", () => cb()),
  readyDeepLinks: () => send("AppReadyDeepLinks"),
  acknowledgeDeepLinks: (attempt) => send("AppAcknowledgeDeepLinks", { attempt }),
  isFirstLaunchOnboardingPending: () => invoke("AppIsFirstLaunchOnboardingPending"),
  finishFirstLaunchOnboarding: (createDefaultProject) =>
    invoke("AppFinishFirstLaunchOnboarding", { createDefaultProject }),
  checkAppExists: (appName) => invoke("AppCheckAppExists", { appName }),
  resolveAppPath: (appName) => invoke("AppResolveAppPath", { appName }),
  getStorageSnapshot: () => window.electron.storageSnapshot,
  storeItems: (name) => invoke("StorageItems", { name }).then(mutable),
  storeUpdate: (name, insert, remove) => invoke("StorageUpdate", { name, insert, remove }),
  storeClear: (name) => invoke("StorageClear", { name }),
  onStoreChanged: (cb) =>
    listen("StorageChanged", (event) => cb(event.name, mutable(event.insert), mutable(event.remove), event.revision)),
  draftGet: (key) => invoke("DraftsGet", { key }),
  draftSet: (key, value, strict) => invoke("DraftsSet", { key, value, strict }).then(mutable),
  draftDelete: (key) => invoke("DraftsDelete", { key }),
  draftBlobPut: (data) => invoke("DraftsPutBlob", { data: new Uint8Array(data) }),
  draftBlobGet: (id) => invoke("DraftsGetBlob", { id }).then((data) => (data ? toArrayBuffer(data) : null)),

  getWindowID: () => window.electron.windowID,
  getWindowBootstrap: () => window.electron.bootstrap,
  themeReady: () => invoke("WindowThemeReady"),
  onMenuCommand: (cb) => listen("MenuCommandTriggered", (event) => cb(event.id, event.accelerator)),
  onDeepLink: (cb) => listen("DeepLinksOpened", (event) => cb({ attempt: event.attempt, urls: mutable(event.urls) })),

  openDirectoryPicker: (opts) => invoke("FilesOpenDirectoryPicker", { options: opts }).then(mutable),
  openFilePicker: (opts) => invoke("FilesOpenFilePicker", { options: opts }).then(mutable),
  readPickedFile: (token, path) => invoke("FilesReadPickedFile", { token, path }).then(toArrayBuffer),
  releasePickedFiles: (token) => invoke("FilesReleasePickedFiles", { token }),
  getPathForFile: (file) => window.electron.getPathForFile(file),
  saveFile: (opts, content) => invoke("FilesSaveFile", { options: opts, content }),
  openExternal: (url) => send("FilesOpenExternal", { url }),
  openBrowser: (url) => invoke("FilesOpenBrowser", { url }),
  openPath: (path, app) => invoke("FilesOpenPath", { path, application: app }).then((value) => value ?? undefined),
  revealPath: (path) => invoke("FilesRevealPath", { path }),
  startFileDrag: (path) => invoke("FilesStartDrag", { path }),
  readClipboardImage: () =>
    invoke("FilesReadClipboardImage").then((image) =>
      image ? { ...image, buffer: toArrayBuffer(image.buffer) } : null,
    ),
  writeClipboardText: (text) => invoke("FilesWriteClipboardText", { text }),
  syncTuiAppearance: (input) => invoke("FilesSyncTuiAppearance", input),
  sendWebhook: (input) => invoke("FilesSendWebhook", input).then(mutable),
  detectLocalHardware: () => invoke("FilesDetectLocalHardware").then(mutable),
  fetchHuggingFaceModels: (input) => invoke("FilesFetchHuggingFaceModels", input ?? {}).then(mutable),
  probeLocalRuntimes: (input) => invoke("FilesProbeLocalRuntimes", input ?? {}).then(mutable),
  ensureOllamaReady: (input) => invoke("FilesEnsureOllamaReady", input ?? {}).then(mutable),
  pullLocalModel: (input) => invoke("FilesPullLocalModel", input).then(mutable),
  importLocalGgufModel: (input) => invoke("FilesImportLocalGguf", input).then(mutable),
  ensureLocalModelReady: (input) => invoke("FilesEnsureLocalModelReady", input).then(mutable),
  deleteLocalOllamaModel: (input) => invoke("FilesDeleteLocalOllamaModel", input).then(mutable),
  getLocalAiTaskStatus: () => invoke("FilesGetLocalAiTaskStatus").then(mutable),
  cancelLocalAiTask: () => invoke("FilesCancelLocalAiTask").then(mutable),
  writeLocalProviderConfig: (input) => invoke("FilesWriteLocalProviderConfig", input).then(mutable),
  verifyGitHubToken: (input) => invoke("FilesVerifyGitHubToken", input).then(mutable),
  fetchGitHubRepos: (input) => invoke("FilesFetchGitHubRepos", input).then(mutable),
  getLocalGitConfig: () => invoke("FilesGetLocalGitConfig").then(mutable),
  syncLocalGitConfig: (input) => invoke("FilesSyncLocalGitConfig", input).then(mutable),
  writeUserProfileConfig: (input) => invoke("FilesWriteUserProfileConfig", input).then(mutable),
  readDesktopBackup: () => invoke("FilesReadDesktopBackup").then(mutable),
  writeDesktopBackup: (input) => invoke("FilesWriteDesktopBackup", input).then(mutable),
  fetchImageGenModels: (input) => invoke("FilesFetchImageGenModels", input).then(mutable),
  probeImageGenRuntimes: (input) => invoke("FilesProbeImageGenRuntimes", input ?? {}).then(mutable),
  deleteImageGenModel: (input) => invoke("FilesDeleteImageGenModel", input).then(mutable),
  discoverExternalImageModels: (input) => invoke("FilesDiscoverExternalImageModels", input ?? {}).then(mutable),
  downloadImageGenModel: (input) => invoke("FilesDownloadImageGenModel", input).then(mutable),
  getImageGenDownloadStatus: () => invoke("FilesGetImageGenDownloadStatus").then(mutable),
  cancelImageGenDownload: () => invoke("FilesCancelImageGenDownload").then(mutable),
  cancelImageGeneration: () => invoke("FilesCancelImageGeneration").then(mutable),
  generateLocalImage: (input) => invoke("FilesGenerateLocalImage", input).then(mutable),
  getImageGenStatus: () => invoke("FilesGetImageGenStatus").then(mutable),
  recommendCheckpointsForLora: (input) => invoke("FilesRecommendCheckpointsForLora", input).then(mutable),
  listGeneratedImages: (input) => invoke("FilesListGeneratedImages", input ?? {}).then(mutable),
  setGeneratedImageNsfw: (input) => invoke("FilesSetGeneratedImageNsfw", input).then(mutable),
  deleteGeneratedImage: (input) => invoke("FilesDeleteGeneratedImage", input).then(mutable),
  getLocalVoiceStatus: (input) => invoke("FilesGetLocalVoiceStatus", input ?? {}).then(mutable),
  transcribeLocalAudio: (input) =>
    invoke("FilesTranscribeLocalAudio", { ...input, wavBytes: new Uint8Array(input.wavBytes) }).then(mutable),
  getWindowFocused: () => invoke("WindowGetFocused"),
  requestAttention: () => invoke("WindowRequestAttention"),
  requestMicrophone: () => invoke("WindowRequestMicrophone"),
  setVoiceCallActive: (active) => invoke("WindowSetVoiceCallActive", { active }),
  getWindowFullscreen: () => invoke("WindowGetFullscreen"),
  onWindowFullscreenChanged: (cb) => listen("WindowFullscreenChanged", (event) => cb(event.fullscreen)),
  setWindowFocus: () => invoke("WindowSetFocus"),
  showWindow: () => invoke("WindowShow"),
  showToast: (toast) => invoke("WindowShowToast", toast),
  dismissToast: (tag) => invoke("WindowDismissToast", { tag }),
  onToastActivated: (cb) => listen("ToastActivated", (event) => cb(event.tag)),
  relaunch: () => send("AppRelaunch"),
  getZoomFactor: () => invoke("WindowGetZoomFactor"),
  setZoomFactor: (factor) => invoke("WindowSetZoomFactor", { factor }),
  getPinchZoomEnabled: () => invoke("WindowGetPinchZoomEnabled"),
  setPinchZoomEnabled: (enabled) => invoke("WindowSetPinchZoomEnabled", { enabled }),
  onPinchZoomEnabledChanged: (cb) => listen("WindowPinchZoomChanged", (event) => cb(event.enabled)),
  getZoomLevel: () => invoke("WindowGetZoomLevel"),
  setZoomLevel: (level) => invoke("WindowSetZoomLevel", { level }),
  onZoomChanged: (cb) => listen("WindowZoomChanged", (event) => cb({ factor: event.factor, level: event.level })),
  setTitlebar: (theme) => invoke("WindowSetTitlebar", { theme }),
  setTrafficLightsPosition: (position) => invoke("WindowSetTrafficLightsPosition", position),
  setTaskbarBadge: (count, description) => invoke("WindowSetTaskbarBadge", { count, description }),
  setTaskbarProgress: (mode) => invoke("WindowSetTaskbarProgress", { mode }),
  runDesktopMenuAction: (action) => invoke("MenuRunAction", { action }),
  setBackgroundColor: (color) => invoke("AppSetBackgroundColor", { color }),
  exportDebugLogs: () => invoke("AppExportDebugLogs"),
  setForceFocus: (enabled) => invoke("AppSetForceFocus", { enabled }),
  getSpellcheckEnabled: () => invoke("AppGetSpellcheckEnabled"),
  setSpellcheckEnabled: (enabled) => invoke("AppSetSpellcheckEnabled", { enabled }),
  recordFatalRendererError: (error) => invoke("AppRecordFatalRendererError", { error }),
  setNativeTranslations: (bundle) => invoke("AppSetNativeTranslations", { value: bundle }),
}
