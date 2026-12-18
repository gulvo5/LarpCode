import { Effect } from "effect"
import { Headers } from "effect/http"
import type { ProviderPackage } from "../provider-package.js"
import { Auth } from "../route/auth.js"
import { AuthOptions, type ProviderAuthOption } from "../route/auth-options.js"
import { ProviderConfigurationError, ProviderID } from "../schema/index.js"

const id = ProviderID.make("google")

export type AuthConfig =
  | (ProviderAuthOption<"optional"> & { readonly accessToken?: never })
  | { readonly accessToken?: string; readonly apiKey?: never; readonly auth?: never }

export type SettingsAuth =
  | { readonly apiKey?: string | false; readonly accessToken?: never }
  | { readonly apiKey?: never; readonly accessToken?: string }

function projectHeader(project: string | undefined) {
  const trimmed = project?.trim()
  if (!trimmed) return Auth.none
  return Auth.custom((input) =>
    Effect.succeed(
      Headers.set(input.headers, "x-goog-user-project", input.headers["x-goog-user-project"] ?? trimmed),
    ),
  )
}

export const googleAuth = (options: AuthConfig & { readonly project?: string }): Auth.Definition => {
  if ("auth" in options && options.auth) return options.auth.andThen(projectHeader(options.project))
  if ("accessToken" in options && options.accessToken !== undefined) {
    if ("apiKey" in options && options.apiKey !== undefined)
      throw new ProviderConfigurationError({
        provider: id,
        message: "Google apiKey cannot be combined with accessToken or auth",
      })
    return Auth.bearer(options.accessToken).andThen(projectHeader(options.project))
  }
  return AuthOptions.apiKey(options, "GOOGLE_GENERATIVE_AI_API_KEY", Auth.header("x-goog-api-key"))
}

export const googleSettings = <Options>({
  accessToken,
  apiKey,
  baseURL,
  body,
  headers,
  project,
  ...providerOptions
}: ProviderPackage.Settings &
  Options &
  SettingsAuth & {
    readonly baseURL?: string
    readonly project?: string
  }) => {
  if (apiKey !== undefined && accessToken !== undefined)
    throw new ProviderConfigurationError({
      provider: id,
      message: "Google apiKey cannot be combined with accessToken or auth",
    })
  return {
    ...(accessToken === undefined ? { apiKey } : { accessToken }),
    baseURL,
    headers,
    http: body === undefined ? undefined : { body },
    project,
    providerOptions,
  }
}

export * as GoogleShared from "./google-shared.js"
