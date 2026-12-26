import { Effect } from "effect"
import { FileRpcs } from "../../shared/ipc-rpc"
import { DesktopFiles, openExternalURL } from "../files"
import {
  cancelLocalAiTask,
  deleteLocalOllamaModel,
  detectLocalHardware,
  ensureLocalModelReady,
  ensureOllamaReady,
  fetchHuggingFaceModels,
  getLocalAiTaskStatus,
  importLocalGgufModel,
  probeLocalRuntimes,
  pullLocalModel,
  writeLocalProviderConfig,
} from "../local-ai"
import {
  cancelImageGenDownload,
  cancelImageGeneration,
  deleteGeneratedImage,
  deleteImageGenModel,
  discoverExternalImageModels,
  downloadImageGenModel,
  fetchImageGenModels,
  generateLocalImage,
  getImageGenDownloadStatus,
  getImageGenStatus,
  listGeneratedImages,
  probeImageGenRuntimes,
  recommendCheckpointsForLora,
  setGeneratedImageNsfw,
} from "../local-image"
import { getLocalVoiceStatus, transcribeLocalAudio } from "../local-voice"
import { syncTuiAppearance } from "../tui-sync"
import {
  fetchGitHubRepos,
  getLocalGitConfig,
  readDesktopBackup,
  syncLocalGitConfig,
  verifyGitHubToken,
  writeDesktopBackup,
  writeUserProfileConfig,
} from "../user-profile"
import { sendWebhookPayload } from "../webhooks"
import { IpcPortHandoff } from "../ipc-transport"
import { sender } from "./context"

export const fileHandlers = FileRpcs.toLayer(
  Effect.gen(function* () {
    const files = yield* DesktopFiles.Service
    const handoff = yield* IpcPortHandoff

    return FileRpcs.of({
      FilesOpenDirectoryPicker: ({ options }) => files.openDirectoryPicker(options),
      FilesOpenFilePicker: ({ options }, context) =>
        files
          .openFilePicker(
            sender(handoff, context).id,
            options ? { ...options, extensions: options.extensions && [...options.extensions] } : undefined,
          )
          .pipe(Effect.orDie),
      FilesReadPickedFile: ({ token, path }, context) =>
        files
          .readPickedFile(sender(handoff, context).id, token, path)
          .pipe(Effect.map((buffer) => new Uint8Array(buffer)), Effect.orDie),
      FilesReleasePickedFiles: ({ token }, context) =>
        Effect.sync(() => files.releasePickedFiles(sender(handoff, context).id, token)),
      FilesSaveFile: ({ options, content }) => files.saveFile(options, content).pipe(Effect.orDie),
      FilesOpenExternal: ({ url }) => openExternalURL(url).pipe(Effect.asVoid),
      FilesOpenBrowser: ({ url }) => (/^https?:/i.test(url) ? openExternalURL(url) : Effect.succeed(false)),
      FilesOpenPath: ({ path, application }) =>
        files.openPath(path, application).pipe(
          Effect.map((result) => result ?? null),
          Effect.orDie,
        ),
      FilesRevealPath: ({ path }) => files.revealPath(path),
      FilesStartDrag: ({ path }, context) => files.startDrag(sender(handoff, context), path),
      FilesReadClipboardImage: () => files.readClipboardImage(),
      FilesWriteClipboardText: ({ text }) => files.writeClipboardText(text),
      FilesSyncTuiAppearance: ({ themeJson, themeMode, asciiWordmark }) =>
        syncTuiAppearance({ themeJson, themeMode, asciiWordmark }).pipe(Effect.orDie),
      FilesSendWebhook: ({ url, body }) => sendWebhookPayload({ url, body }),
      FilesDetectLocalHardware: () => detectLocalHardware(),
      FilesFetchHuggingFaceModels: (input) => fetchHuggingFaceModels(input),
      FilesProbeLocalRuntimes: (input) => probeLocalRuntimes(input),
      FilesEnsureOllamaReady: (input) => ensureOllamaReady(input),
      FilesPullLocalModel: (input) => pullLocalModel(input),
      FilesImportLocalGguf: (input) => importLocalGgufModel(input),
      FilesEnsureLocalModelReady: (input) => ensureLocalModelReady(input),
      FilesDeleteLocalOllamaModel: (input) => deleteLocalOllamaModel(input),
      FilesGetLocalAiTaskStatus: () => getLocalAiTaskStatus(),
      FilesCancelLocalAiTask: () => cancelLocalAiTask(),
      FilesWriteLocalProviderConfig: (input) => writeLocalProviderConfig(input).pipe(Effect.orDie),
      FilesVerifyGitHubToken: (input) => verifyGitHubToken(input),
      FilesFetchGitHubRepos: (input) => fetchGitHubRepos(input),
      FilesGetLocalGitConfig: () => getLocalGitConfig(),
      FilesSyncLocalGitConfig: (input) => syncLocalGitConfig(input),
      FilesWriteUserProfileConfig: (input) => writeUserProfileConfig(input).pipe(Effect.orDie),
      FilesReadDesktopBackup: () => readDesktopBackup(),
      FilesWriteDesktopBackup: (input) => writeDesktopBackup(input).pipe(Effect.orDie),
      FilesFetchImageGenModels: (input) => fetchImageGenModels(input),
      FilesProbeImageGenRuntimes: (input) => probeImageGenRuntimes(input),
      FilesDeleteImageGenModel: (input) => deleteImageGenModel(input),
      FilesDiscoverExternalImageModels: (input) => discoverExternalImageModels(input),
      FilesDownloadImageGenModel: (input) => downloadImageGenModel(input),
      FilesGetImageGenDownloadStatus: () => getImageGenDownloadStatus(),
      FilesCancelImageGenDownload: () => cancelImageGenDownload(),
      FilesCancelImageGeneration: () => cancelImageGeneration(),
      FilesGenerateLocalImage: (input) => generateLocalImage(input),
      FilesGetImageGenStatus: () => getImageGenStatus(),
      FilesRecommendCheckpointsForLora: (input) => recommendCheckpointsForLora(input),
      FilesListGeneratedImages: (input) => listGeneratedImages(input),
      FilesSetGeneratedImageNsfw: (input) => setGeneratedImageNsfw(input),
      FilesDeleteGeneratedImage: (input) => deleteGeneratedImage(input),
      FilesGetLocalVoiceStatus: (input) => getLocalVoiceStatus(input),
      FilesTranscribeLocalAudio: (input) => transcribeLocalAudio(input),
    })
  }),
)
