import { configure } from "../google.js"
import { GoogleShared } from "../google-shared.js"
import type { ProviderPackage } from "../../provider-package.js"
import type { GoogleInteractions } from "../../protocols/google-interactions.js"

export type Settings = ProviderPackage.Settings &
  GoogleInteractions.ProviderOptionsInput &
  GoogleShared.SettingsAuth & {
    readonly baseURL?: string
    readonly project?: string
  }

export const model: ProviderPackage.Model<Settings, GoogleInteractions.ProviderOptionsInput> = (
  modelID,
  settings = {},
) => configure(GoogleShared.googleSettings<GoogleInteractions.ProviderOptionsInput>(settings)).interactions(modelID)
