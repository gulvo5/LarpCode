import { describe, expect } from "bun:test"
import { Clock, Effect, Schedule } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { Credential } from "@opencode/core/credential"
import { Integration } from "@opencode/core/integration"
import { Model } from "@opencode/core/model"
import { ModelResolver } from "@opencode/core/model-resolver"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import { GooglePlugin } from "@opencode/core/plugin/provider/google"
import { GOOGLE_OAUTH_METHOD_ID } from "@opencode/core/plugin/provider/google-oauth"
import { GoogleVertexPlugin } from "@opencode/core/plugin/provider/google-vertex"
import { Provider } from "@opencode/core/provider"
import { LanguageModel } from "@opencode/ai/effect"
import { Google } from "@opencode/ai/providers"
import { withEnv } from "../fixture/env"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(PluginTestLayer)
const googleID = Integration.ID.make("google")
const vertexID = Integration.ID.make("google-vertex")
const TOKEN_URL = "https://oauth2.googleapis.com/token"
const REVOKE_URL = "https://oauth2.googleapis.com/revoke"

function jwtWithEmail(email: string) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url")
  const payload = Buffer.from(JSON.stringify({ sub: "google-user-1", email })).toString("base64url")
  return `${header}.${payload}.sig`
}

const connectionOf = (saved: Credential.Info) => ({
  type: "credential" as const,
  id: saved.id,
  label: saved.label,
  method: "oauth" as const,
})

const expired = (metadata: Record<string, string>) =>
  Credential.OAuth.make({
    type: "oauth",
    methodID: GOOGLE_OAUTH_METHOD_ID,
    access: "stale-google-access",
    refresh: `refresh-${crypto.randomUUID()}`,
    expires: 1,
    metadata,
  })

const tokenRequests = (requests: Request[]) =>
  Effect.promise(() =>
    Promise.all(
      requests
        .filter((request) => request.url === TOKEN_URL)
        .map(async (request) => ({
          url: request.url,
          form: Object.fromEntries(new URLSearchParams(await request.text())),
        })),
    ),
  )

const fixture = Effect.fn(function* (options?: { readonly includeVertex?: boolean }) {
  const requests: Request[] = []
  const replies: (Response | Effect.Effect<Response>)[] = []
  const http = HttpClient.make((request) =>
    Effect.gen(function* () {
      requests.push(yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie))
      const response = replies.shift()
      if (!response) throw new Error(`Unexpected request: ${request.url}`)
      return HttpClientResponse.fromWeb(request, yield* Effect.isEffect(response) ? response : Effect.succeed(response))
    }),
  )
  const integrations = yield* Integration.Service
  const credentials = yield* Credential.Service
  const providers = yield* Provider.Service
  yield* integrations.transform((editor) => {
    editor.method.update({ integrationID: googleID, method: { type: "key" } })
  })
  yield* providers.transform((editor) => {
    editor.update(Provider.ID.google, (provider) => {
      provider.integrationID = googleID
      provider.package = "@opencode/ai/providers/google"
      provider.activation = "auto"
    })
    if (options?.includeVertex) {
      editor.update(Provider.ID.googleVertex, (provider) => {
        provider.integrationID = vertexID
        provider.package = "@opencode/ai/providers/google-vertex"
        provider.activation = "auto"
      })
    }
  })

  const plugin = yield* Plugin.Service
  const host = yield* PluginHost.make(plugin, "test")
  yield* GooglePlugin.effect(host).pipe(Effect.provideService(HttpClient.HttpClient, http))
  if (options?.includeVertex) {
    yield* GoogleVertexPlugin.effect(host).pipe(Effect.provideService(HttpClient.HttpClient, http))
  }

  const status = (integrationID: Integration.ID, attemptID: Integration.AttemptID) =>
    integrations.oauth
      .status({ integrationID, attemptID })
      .pipe(
        Effect.repeat({ until: (value) => value.status !== "pending", schedule: Schedule.spaced("1 millis") }),
        Effect.timeout("3 seconds"),
      )

  const connect = (
    integrationID: Integration.ID,
    answer: Record<string, string>,
  ) =>
    Effect.gen(function* () {
      const attempt = yield* integrations.oauth.connect({
        integrationID,
        methodID: GOOGLE_OAUTH_METHOD_ID,
        answer,
      })
      const url = new URL(attempt.url)
      const callback = new URL(url.searchParams.get("redirect_uri") ?? "")
      callback.searchParams.set("state", url.searchParams.get("state") ?? "")
      callback.searchParams.set("code", "google-auth-code")
      return { attempt, url, callback }
    })

  return { requests, replies, integrations, credentials, providers, status, connect }
})

describe("GooglePlugin OAuth", () => {
  it.effect("registers GooglePlugin alongside GoogleVertexPlugin in ProviderPlugins", () =>
    Effect.gen(function* () {
      expect(ProviderPlugins).toContain(GooglePlugin)
      expect(ProviderPlugins).toContain(GoogleVertexPlugin)
    }),
  )

  it.effect("adds Google OAuth method to both google and google-vertex integrations", () =>
    Effect.gen(function* () {
      const test = yield* fixture({ includeVertex: true })
      const google = yield* test.integrations.get(googleID)
      const vertex = yield* test.integrations.get(vertexID)
      expect(google?.methods.some((method) => method.type === "key")).toBe(true)
      expect(google?.methods.find((method) => method.type === "oauth")).toMatchObject({
        id: GOOGLE_OAUTH_METHOD_ID,
        type: "oauth",
        label: "Sign in with Google (OAuth)",
      })
      expect(vertex?.methods.find((method) => method.type === "oauth")).toMatchObject({
        id: GOOGLE_OAUTH_METHOD_ID,
        type: "oauth",
        label: "Sign in with Google (OAuth)",
      })
    }),
  )

  it.live("completes loopback PKCE OAuth with manual clientId, clientSecret, and project", () =>
    withEnv({ GOOGLE_OAUTH_CLIENT_ID: undefined, GOOGLE_OAUTH_CLIENT_SECRET: undefined }, () =>
      Effect.gen(function* () {
        const test = yield* fixture()
        const login = yield* test.connect(googleID, {
          clientId: "client-123.apps.googleusercontent.com",
          clientSecret: "secret-abc",
          project: "gemini-quota-proj",
        })
        expect(login.url.origin + login.url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth")
        expect(Object.fromEntries(login.url.searchParams)).toMatchObject({
          client_id: "client-123.apps.googleusercontent.com",
          response_type: "code",
          code_challenge_method: "S256",
          access_type: "offline",
          prompt: "consent select_account",
        })
        expect(login.url.searchParams.get("scope")).toContain(
          "https://www.googleapis.com/auth/generative-language.retriever",
        )
        expect(login.callback.hostname).toBe("127.0.0.1")
        expect(login.callback.pathname).toBe("/oauth2callback")

        test.replies.push(
          Response.json({
            access_token: "google-access-token",
            refresh_token: "google-refresh-token",
            expires_in: 3600,
            id_token: jwtWithEmail("operator@example.com"),
          }),
        )
        const page = yield* Effect.promise(() => fetch(login.callback, { headers: { Connection: "close" } }))
        expect(page.status).toBe(200)
        expect(yield* Effect.promise(() => page.text())).toContain("Authorization successful")
        expect((yield* test.status(googleID, login.attempt.attemptID)).status).toBe("complete")

        const exchange = test.requests[0]
        expect(exchange.url).toBe(TOKEN_URL)
        const form = new URLSearchParams(yield* Effect.promise(() => exchange.text()))
        expect(Object.fromEntries(form)).toMatchObject({
          grant_type: "authorization_code",
          code: "google-auth-code",
          client_id: "client-123.apps.googleusercontent.com",
          client_secret: "secret-abc",
          redirect_uri: login.url.searchParams.get("redirect_uri") ?? "",
        })
        expect(login.url.searchParams.get("code_challenge")).toBe(
          Buffer.from(
            yield* Effect.promise(() =>
              crypto.subtle.digest("SHA-256", new TextEncoder().encode(form.get("code_verifier") ?? "")),
            ),
          ).toString("base64url"),
        )

        const saved = (yield* test.credentials.list(googleID))[0]
        expect(saved?.label).toBe("operator@example.com (gemini-quota-proj)")
        if (saved?.value.type !== "oauth") throw new Error("Expected OAuth credential")
        expect(saved.value.access).toBe("google-access-token")
        expect(saved.value.refresh).toBe("google-refresh-token")
        expect(saved.value.metadata).toEqual({
          clientID: "client-123.apps.googleusercontent.com",
          clientSecret: "secret-abc",
          email: "operator@example.com",
          project: "gemini-quota-proj",
        })

        // Credential.Event triggers GooglePlugin to reload provider.settings.project
        yield* Effect.yieldNow
        const provider = yield* test.providers.get(Provider.ID.google)
        expect(provider?.settings?.project).toBe("gemini-quota-proj")

        const resolved = yield* ModelResolver.resolveModel(
          {
            ...Model.Info.default(Provider.ID.google, Model.ID.make("gemini-2.5-flash")),
            package: "@opencode/ai/providers/google",
            settings: provider?.settings,
          },
          undefined,
          saved.value,
          {
            loadPackage: () =>
              Effect.succeed({
                model: (modelID, settings) => {
                  expect(settings).toMatchObject({
                    accessToken: "google-access-token",
                    project: "gemini-quota-proj",
                  })
                  return LanguageModel.make({
                    id: modelID,
                    provider: "google",
                    route: Google.model(modelID, { accessToken: "google-access-token" }).route,
                  })
                },
              }),
          },
        )
        expect(String(resolved.id)).toBe("gemini-2.5-flash")
      }),
    ),
  )

  it.live("accepts pasted Desktop client_secret.json without re-entering clientSecret or project", () =>
    withEnv({ GOOGLE_OAUTH_CLIENT_ID: undefined, GOOGLE_OAUTH_CLIENT_SECRET: undefined }, () =>
      Effect.gen(function* () {
        const test = yield* fixture()
        const clientSecretJson = JSON.stringify({
          installed: {
            client_id: "json-client.apps.googleusercontent.com",
            project_id: "json-project-id",
            client_secret: "json-secret",
          },
        })
        const login = yield* test.connect(googleID, { clientId: clientSecretJson })
        expect(login.url.searchParams.get("client_id")).toBe("json-client.apps.googleusercontent.com")

        test.replies.push(
          Response.json({
            access_token: "json-access",
            refresh_token: "json-refresh",
            expires_in: 3600,
          }),
        )
        yield* Effect.promise(() => fetch(login.callback, { headers: { Connection: "close" } }))
        expect((yield* test.status(googleID, login.attempt.attemptID)).status).toBe("complete")

        const saved = (yield* test.credentials.list(googleID))[0]
        expect(saved?.label).toBe("json-project-id")
        if (saved?.value.type !== "oauth") throw new Error("Expected OAuth credential")
        expect(saved.value.metadata).toEqual({
          clientID: "json-client.apps.googleusercontent.com",
          clientSecret: "json-secret",
          project: "json-project-id",
        })
      }),
    ),
  )

  it.effect("fails early when clientSecret is missing and not supplied via client_secret.json or env", () =>
    withEnv({ GOOGLE_OAUTH_CLIENT_ID: undefined, GOOGLE_OAUTH_CLIENT_SECRET: undefined }, () =>
      Effect.gen(function* () {
        const test = yield* fixture()
        const error = yield* test.integrations.oauth
          .connect({
            integrationID: googleID,
            methodID: GOOGLE_OAUTH_METHOD_ID,
            answer: { clientId: "client-only.apps.googleusercontent.com" },
          })
          .pipe(Effect.flip)
        expect(error.message).toContain("Client Secret is required")
        expect(test.requests).toHaveLength(0)
      }),
    ),
  )

  it.live("refreshes expiring tokens while preserving existing refresh token and joins concurrent refreshes", () =>
    Effect.gen(function* () {
      const test = yield* fixture()
      test.replies.push(
        Effect.sleep("30 millis").pipe(
          Effect.as(
            Response.json({
              access_token: "refreshed-google-access",
              expires_in: 3600,
            }),
          ),
        ),
      )
      const existing = expired({
        clientID: "client-123.apps.googleusercontent.com",
        clientSecret: "secret-abc",
        email: "operator@example.com",
        project: "gemini-quota-proj",
      })
      const saved = yield* test.credentials.create({ integrationID: googleID, value: existing })
      const now = yield* Clock.currentTimeMillis
      const resolved = yield* Effect.all(
        Array.from({ length: 3 }, () => test.integrations.connection.resolve(connectionOf(saved))),
        { concurrency: "unbounded" },
      )
      for (const value of resolved) {
        if (value?.type !== "oauth") throw new Error("Expected OAuth credential")
        expect(value.access).toBe("refreshed-google-access")
        expect(value.refresh).toBe(existing.refresh)
        expect(value.expires).toBeGreaterThanOrEqual(now + 3_600_000)
        expect(value.metadata).toEqual({
          clientID: "client-123.apps.googleusercontent.com",
          clientSecret: "secret-abc",
          email: "operator@example.com",
          project: "gemini-quota-proj",
        })
      }
      const requests = yield* tokenRequests(test.requests)
      expect(requests).toHaveLength(1)
      expect(requests[0]?.form).toMatchObject({
        grant_type: "refresh_token",
        refresh_token: existing.refresh,
        client_id: "client-123.apps.googleusercontent.com",
        client_secret: "secret-abc",
      })
    }),
  )

  it.live("configures Vertex project and location from google-oauth and revokes token on removal", () =>
    withEnv(
      {
        GOOGLE_VERTEX_PROJECT: undefined,
        GOOGLE_CLOUD_PROJECT: undefined,
        GCP_PROJECT: undefined,
        GCLOUD_PROJECT: undefined,
      },
      () =>
        Effect.gen(function* () {
          const test = yield* fixture({ includeVertex: true })
          const login = yield* test.connect(vertexID, {
            clientId: "vertex-client.apps.googleusercontent.com",
            clientSecret: "vertex-secret",
            project: "vertex-oauth-project",
            location: "eu",
          })
          expect(login.url.searchParams.get("scope")).toBe(
            "openid email https://www.googleapis.com/auth/cloud-platform",
          )

          test.replies.push(
            Response.json({
              access_token: "vertex-oauth-access",
              refresh_token: "vertex-oauth-refresh",
              expires_in: 3600,
              id_token: jwtWithEmail("vertex@example.com"),
            }),
            new Response("", { status: 200 }),
          )
          yield* Effect.promise(() => fetch(login.callback, { headers: { Connection: "close" } }))
          expect((yield* test.status(vertexID, login.attempt.attemptID)).status).toBe("complete")

          yield* Effect.yieldNow
          const provider = yield* test.providers.get(Provider.ID.googleVertex)
          expect(provider?.activation).toBe("enabled")
          expect(provider?.settings).toMatchObject({
            project: "vertex-oauth-project",
            location: "eu",
          })

          const saved = (yield* test.credentials.list(vertexID))[0]
          if (!saved) throw new Error("Expected saved Vertex credential")
          yield* test.integrations.connection.remove(saved.id)
          const revokeReq = test.requests.find((request) => request.url === REVOKE_URL)
          expect(revokeReq).toBeDefined()
          const revokeForm = new URLSearchParams(
            yield* Effect.promise(() => revokeReq?.text() ?? Promise.resolve("")),
          )
          expect(revokeForm.get("token")).toBe("vertex-oauth-refresh")
        }),
    ),
  )

  it.live("skips visible form fields when OAuth env credentials are set and after first credential is saved", () =>
    withEnv(
      {
        GOOGLE_OAUTH_CLIENT_ID: "env-client.apps.googleusercontent.com",
        GOOGLE_OAUTH_CLIENT_SECRET: "env-secret",
        GOOGLE_OAUTH_CREDENTIALS_FILE: "",
      },
      () =>
        Effect.gen(function* () {
          const test = yield* fixture()
          const google = yield* test.integrations.get(googleID)
          const method = google?.methods.find((item) => item.type === "oauth")
          expect(method?.type).toBe("oauth")
          if (method?.type === "oauth") {
            expect(method.form?.every((field) => field.type !== "external" && field.hidden === true)).toBe(true)
          }

          const login = yield* test.connect(googleID, {})
          expect(login.url.searchParams.get("client_id")).toBe("env-client.apps.googleusercontent.com")
        }),
    ),
  )

  it.live("accepts '<ClientID> <ClientSecret>' pair and remembers client credentials for subsequent logins", () =>
    withEnv(
      {
        GOOGLE_OAUTH_CLIENT_ID: undefined,
        GOOGLE_OAUTH_CLIENT_SECRET: undefined,
        GOOGLE_OAUTH_CREDENTIALS_FILE: "",
      },
      () =>
        Effect.gen(function* () {
          const test = yield* fixture()
          const login = yield* test.connect(googleID, {
            clientId: "pair-client.apps.googleusercontent.com pair-secret",
          })
          expect(login.url.searchParams.get("client_id")).toBe("pair-client.apps.googleusercontent.com")

          test.replies.push(
            Response.json({
              access_token: "pair-access",
              refresh_token: "pair-refresh",
              expires_in: 3600,
              id_token: jwtWithEmail("first@example.com"),
            }),
          )
          yield* Effect.promise(() => fetch(login.callback, { headers: { Connection: "close" } }))
          expect((yield* test.status(googleID, login.attempt.attemptID)).status).toBe("complete")

          yield* Effect.yieldNow
          const refreshed = yield* test.integrations.get(googleID)
          const method = refreshed?.methods.find((item) => item.type === "oauth")
          if (method?.type === "oauth") {
            expect(method.form?.every((field) => field.type !== "external" && field.hidden === true)).toBe(true)
          }

          const secondLogin = yield* test.connect(googleID, {})
          expect(secondLogin.url.searchParams.get("client_id")).toBe("pair-client.apps.googleusercontent.com")
        }),
    ),
  )
})
