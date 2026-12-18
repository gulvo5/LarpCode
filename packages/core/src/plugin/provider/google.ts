import { Option, Stream, Effect } from "effect"
import { HttpClient } from "effect/http"
import { define } from "@opencode/plugin/effect/plugin"
import { Bus } from "../../bus.js"
import { Credential } from "../../credential.js"
import { Integration } from "../../integration.js"
import { Provider } from "../../provider.js"
import type { PluginInternal } from "../internal.js"
import { storedCredential } from "./credential-settings.js"
import {
  GOOGLE_OAUTH_METHOD_ID,
  createGoogleOAuthMethod,
  decodeMetadata,
  resolveEnvValue,
} from "./google-oauth.js"

const providerID = Provider.ID.google
const integrationID = Integration.ID.make("google")
const DEFAULT_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/generative-language.retriever",
  "https://www.googleapis.com/auth/cloud-platform",
] as const

export const GooglePlugin = define({
  id: "opencode.provider.google",
  effect: Effect.fn(function* (ctx) {
    yield* Credential.Service
    const bus = yield* Bus.Service
    const http = yield* HttpClient.HttpClient
    const defaultProject = resolveEnvValue([
      "GOOGLE_CLOUD_QUOTA_PROJECT",
      "GOOGLE_CLOUD_PROJECT",
      "GCP_PROJECT",
      "GCLOUD_PROJECT",
    ])

    const load = Effect.fn("GooglePlugin.load")(function* (): Effect.fn.Return<
      { readonly project?: string },
      never,
      Credential.Service
    > {
      const { credential } = yield* storedCredential(ctx, integrationID)
      if (credential?.type !== "oauth" || credential.methodID !== GOOGLE_OAUTH_METHOD_ID) return {}
      const project = Option.getOrUndefined(decodeMetadata(credential.metadata))?.project?.trim()
      return project ? { project } : {}
    })
    const selected: { settings: { readonly project?: string } } = { settings: yield* load() }

    yield* ctx.integration.transform((editor) => {
      editor.method.update(
        createGoogleOAuthMethod({
          integrationID,
          http,
          scopes: DEFAULT_SCOPES,
          scopeEnvNames: ["GOOGLE_OAUTH_SCOPES"],
          clientIdEnvNames: ["GOOGLE_OAUTH_CLIENT_ID"],
          clientSecretEnvNames: ["GOOGLE_OAUTH_CLIENT_SECRET"],
          clientIdDescription:
            "Create a Desktop app OAuth 2.0 Client in Google Cloud Console -> APIs & Services -> Credentials (enable Generative Language API) and enter Client ID or paste client_secret.json.",
          clientSecretDescription:
            "Required for Google Desktop OAuth clients. Leave empty if you pasted client_secret.json above or set GOOGLE_OAUTH_CLIENT_SECRET.",
          extraFields: [
            {
              key: "project",
              type: "string",
              title: "Google Cloud Project ID (optional)",
              description:
                "Sent as x-goog-user-project for Gemini API quota and billing. Leave blank to auto-detect from client_secret.json or omit.",
              placeholder: "my-gcp-project",
              required: false,
              pattern: "\\S",
              ...(defaultProject ? { default: defaultProject } : {}),
            },
          ],
        }),
      )
    })

    yield* ctx.provider.transform((editor) => {
      if (selected.settings.project && editor.get(providerID)) {
        editor.update(providerID, (provider) => {
          provider.settings = { ...provider.settings, ...selected.settings }
        })
      }
    })

    yield* bus.subscribe([Credential.Event.Updated, Credential.Event.Switched]).pipe(
      Stream.filter((event) => event.data.integrationID === integrationID),
      Stream.runForEach(() =>
        Effect.gen(function* () {
          const next = yield* load()
          if (JSON.stringify(next) === JSON.stringify(selected.settings)) return
          selected.settings = next
          yield* ctx.provider.reload()
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
} satisfies PluginInternal.InternalPlugin)
