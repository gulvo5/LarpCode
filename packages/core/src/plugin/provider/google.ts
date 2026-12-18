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
  rememberGoogleOAuthClient,
  resolveEnvValue,
  type GoogleOAuthClientCredentials,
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
    const credentials = yield* Credential.Service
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
    const loadSavedClient = Effect.fn("GooglePlugin.loadSavedClient")(function* () {
      const list = yield* credentials.list(integrationID)
      return rememberGoogleOAuthClient(list)
    })
    const selected: { settings: { readonly project?: string } } = { settings: yield* load() }
    const remembered: { client: GoogleOAuthClientCredentials | undefined } = { client: yield* loadSavedClient() }

    yield* ctx.integration.transform((editor) => {
      editor.method.update(
        createGoogleOAuthMethod({
          integrationID,
          kind: "google",
          http,
          scopes: DEFAULT_SCOPES,
          scopeEnvNames: ["GOOGLE_OAUTH_SCOPES"],
          clientIdEnvNames: ["GOOGLE_OAUTH_CLIENT_ID"],
          clientSecretEnvNames: ["GOOGLE_OAUTH_CLIENT_SECRET"],
          savedClient: () => remembered.client,
          clientIdDescription:
            "Create a Desktop app OAuth 2.0 Client in https://console.cloud.google.com/apis/credentials (enable Generative Language API) and paste client_secret.json or '<ClientID> <ClientSecret>'. Or bake secrets into GitHub Actions (GOOGLE_OAUTH_CLIENT_ID + GOOGLE_OAUTH_CLIENT_SECRET) for 1-click sign-in.",
          clientSecretDescription:
            "Optional if you pasted client_secret.json, '<ClientID> <ClientSecret>', or configured GOOGLE_OAUTH_CLIENT_SECRET.",
          extraFields: [
            {
              key: "project",
              type: "string",
              title: "Google Cloud Project ID (optional)",
              description:
                "Sent as x-goog-user-project for Gemini API quota and billing. Leave blank to auto-detect from client_secret.json or omit.",
              placeholder: "my-gcp-project",
              required: false,
              hidden: true,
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
          const nextClient = yield* loadSavedClient()
          const settingsChanged = JSON.stringify(next) !== JSON.stringify(selected.settings)
          const clientChanged =
            nextClient?.clientID !== remembered.client?.clientID ||
            nextClient?.clientSecret !== remembered.client?.clientSecret
          if (settingsChanged) {
            selected.settings = next
            yield* ctx.provider.reload()
          }
          if (clientChanged) {
            remembered.client = nextClient
            yield* ctx.integration.reload()
          }
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
} satisfies PluginInternal.InternalPlugin)
