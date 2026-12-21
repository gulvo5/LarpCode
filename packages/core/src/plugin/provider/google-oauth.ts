import { Clock, Deferred, Effect, Exit, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import fsSync from "node:fs"
import type { Server, ServerResponse } from "node:http"
import os from "node:os"
import path from "node:path"
import type { IntegrationOAuthMethodRegistration } from "@opencode/plugin/effect/integration"
import { Form } from "@opencode/schema/form"
import { Credential } from "../../credential.js"
import { Integration } from "../../integration.js"
import { OauthCallbackPage } from "../../oauth/page.js"
import { OauthRedirect } from "../../oauth/redirect.js"

export const GOOGLE_OAUTH_METHOD_ID = Integration.MethodID.make("google-oauth")

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
const TOKEN_URL = "https://oauth2.googleapis.com/token"
const REVOKE_URL = "https://oauth2.googleapis.com/revoke"
const CALLBACK_HOST = "127.0.0.1"
const CALLBACK_PATH = "/oauth2callback"
const REFRESH_RETENTION_MS = 60_000

declare const OPENCODE_GOOGLE_OAUTH_CLIENT_ID: string | undefined
declare const OPENCODE_GOOGLE_OAUTH_CLIENT_SECRET: string | undefined
declare const OPENCODE_GOOGLE_VERTEX_OAUTH_CLIENT_ID: string | undefined
declare const OPENCODE_GOOGLE_VERTEX_OAUTH_CLIENT_SECRET: string | undefined

export type GoogleOAuthClientCredentials = {
  readonly clientID: string
  readonly clientSecret: string
  readonly project?: string
}

export function embeddedGoogleOAuthClient(kind: "google" | "google-vertex"): Partial<GoogleOAuthClientCredentials> {
  if (kind === "google-vertex") {
    const vertexID =
      typeof OPENCODE_GOOGLE_VERTEX_OAUTH_CLIENT_ID !== "undefined"
        ? OPENCODE_GOOGLE_VERTEX_OAUTH_CLIENT_ID?.trim()
        : undefined
    const vertexSecret =
      typeof OPENCODE_GOOGLE_VERTEX_OAUTH_CLIENT_SECRET !== "undefined"
        ? OPENCODE_GOOGLE_VERTEX_OAUTH_CLIENT_SECRET?.trim()
        : undefined
    if (vertexID && vertexSecret) return { clientID: vertexID, clientSecret: vertexSecret }
  }
  const clientID =
    typeof OPENCODE_GOOGLE_OAUTH_CLIENT_ID !== "undefined" ? OPENCODE_GOOGLE_OAUTH_CLIENT_ID?.trim() : undefined
  const clientSecret =
    typeof OPENCODE_GOOGLE_OAUTH_CLIENT_SECRET !== "undefined" ? OPENCODE_GOOGLE_OAUTH_CLIENT_SECRET?.trim() : undefined
  return {
    ...(clientID ? { clientID } : {}),
    ...(clientSecret ? { clientSecret } : {}),
  }
}

export const Metadata = Schema.Struct({
  clientID: Schema.optional(Schema.String),
  clientSecret: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
  project: Schema.optional(Schema.String),
  location: Schema.optional(Schema.String),
})
export type Metadata = typeof Metadata.Type
export const decodeMetadata = Schema.decodeUnknownOption(Metadata)

const GoogleClientEntry = Schema.Struct({
  client_id: Schema.optional(Schema.String),
  client_secret: Schema.optional(Schema.String),
  project_id: Schema.optional(Schema.String),
})

const decodeClientSecretJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      installed: Schema.optional(GoogleClientEntry),
      web: Schema.optional(GoogleClientEntry),
      client_id: Schema.optional(Schema.String),
      client_secret: Schema.optional(Schema.String),
      project_id: Schema.optional(Schema.String),
    }),
  ),
)

export const GoogleOAuthToken = Schema.Struct({
  access_token: Schema.NonEmptyString,
  refresh_token: Schema.optional(Schema.NonEmptyString),
  expires_in: Schema.optional(Schema.Number),
  id_token: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
  token_type: Schema.optional(Schema.String),
})
export type GoogleOAuthToken = typeof GoogleOAuthToken.Type

const decodeError = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      error: Schema.optional(Schema.String),
      error_description: Schema.optional(Schema.String),
    }),
  ),
)

const decodeIdTokenPayload = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      email: Schema.optional(Schema.String),
    }),
  ),
)

const refreshing = new Map<string, { attempt: Deferred.Deferred<Credential.OAuth, Error>; until: number }>()

export function resolveEnvValue(names: readonly string[]) {
  for (const name of names) {
    const value = process.env[name]?.trim()
    if (value) return value
  }
  return undefined
}

function readLocalGoogleOAuthFile(): Partial<GoogleOAuthClientCredentials> | undefined {
  const explicit = process.env.GOOGLE_OAUTH_CREDENTIALS_FILE?.trim()
  if (explicit === "") return undefined
  const candidates = explicit
    ? [explicit]
    : [
        path.join(os.homedir(), ".larpcode", "google-oauth.json"),
        path.join(os.homedir(), ".config", "larpcode", "google-oauth.json"),
        path.join(os.homedir(), ".config", "opencode", "google-oauth.json"),
      ]

  for (const filePath of candidates) {
    if (!fsSync.existsSync(filePath)) continue
    try {
      if (!fsSync.statSync(filePath).isFile()) continue
      const parsed = Option.getOrUndefined(decodeClientSecretJson(fsSync.readFileSync(filePath, "utf8")))
      const entry = parsed?.installed ?? parsed?.web ?? parsed
      const clientID = entry?.client_id?.trim()
      const clientSecret = entry?.client_secret?.trim()
      if (!clientID || !clientSecret) continue
      return {
        clientID,
        clientSecret,
        ...(entry?.project_id?.trim() ? { project: entry.project_id.trim() } : {}),
      }
    } catch {
      continue
    }
  }
  return undefined
}

function resolveDefaultClient(options: {
  readonly kind?: "google" | "google-vertex"
  readonly clientIdEnvNames: readonly string[]
  readonly clientSecretEnvNames: readonly string[]
  readonly savedClient?: () => GoogleOAuthClientCredentials | undefined
}): Partial<GoogleOAuthClientCredentials> {
  const embedded = embeddedGoogleOAuthClient(options.kind ?? "google")
  const envClientID = resolveEnvValue(options.clientIdEnvNames)
  const envClientSecret = resolveEnvValue(options.clientSecretEnvNames)
  if (envClientID || envClientSecret) {
    return {
      clientID: envClientID ?? embedded.clientID ?? options.savedClient?.()?.clientID,
      clientSecret: envClientSecret ?? embedded.clientSecret ?? options.savedClient?.()?.clientSecret,
    }
  }
  if (embedded.clientID && embedded.clientSecret) return embedded
  const localFile = readLocalGoogleOAuthFile()
  if (localFile?.clientID && localFile.clientSecret) return localFile
  const saved = options.savedClient?.()
  if (saved?.clientID && saved.clientSecret) return saved
  return {
    ...(embedded.clientID || localFile?.clientID ? { clientID: embedded.clientID ?? localFile?.clientID } : {}),
    ...(embedded.clientSecret || localFile?.clientSecret
      ? { clientSecret: embedded.clientSecret ?? localFile?.clientSecret }
      : {}),
    ...(localFile?.project ? { project: localFile.project } : {}),
  }
}

export function rememberGoogleOAuthClient(
  credentials: readonly { readonly value: Credential.Value }[],
): GoogleOAuthClientCredentials | undefined {
  for (const item of [...credentials].reverse()) {
    if (item.value.type !== "oauth" || item.value.methodID !== GOOGLE_OAUTH_METHOD_ID) continue
    const meta = Option.getOrUndefined(decodeMetadata(item.value.metadata))
    const clientID = meta?.clientID?.trim()
    const clientSecret = meta?.clientSecret?.trim()
    if (clientID && clientSecret) return { clientID, clientSecret, ...(meta?.project ? { project: meta.project } : {}) }
  }
  return undefined
}

function resolveScopes(envNames: readonly string[], defaults: readonly string[]) {
  const configured = resolveEnvValue(envNames)
  if (!configured) return defaults
  const parsed = configured
    .split(/[\s,]+/)
    .map((scope) => scope.trim())
    .filter(Boolean)
  return parsed.length > 0 ? parsed : defaults
}

export function buildGoogleOAuthFields(options: {
  readonly kind?: "google" | "google-vertex"
  readonly clientIdEnvNames: readonly string[]
  readonly clientSecretEnvNames?: readonly string[]
  readonly savedClient?: () => GoogleOAuthClientCredentials | undefined
  readonly defaultClientIdDescription: string
  readonly defaultClientSecretDescription: string
  readonly extraFields?: readonly Form.Field[]
}) {
  const defaults = resolveDefaultClient({
    kind: options.kind,
    clientIdEnvNames: options.clientIdEnvNames,
    clientSecretEnvNames: options.clientSecretEnvNames ?? ["GOOGLE_OAUTH_CLIENT_SECRET"],
    savedClient: options.savedClient,
  })
  const hasReadyClient = Boolean(defaults.clientID && defaults.clientSecret)
  return Form.Fields.make([
    {
      type: "string",
      key: "clientId",
      title: "Google OAuth (client_secret.json or Client ID + Secret)",
      description: options.defaultClientIdDescription,
      placeholder: '{"installed":{"client_id":"...","client_secret":"..."}} or CLIENT_ID CLIENT_SECRET',
      pattern: "\\S",
      required: !hasReadyClient && !defaults.clientID,
      ...(hasReadyClient ? { hidden: true } : {}),
      ...(defaults.clientID ? { default: defaults.clientID } : {}),
    },
    {
      type: "string",
      key: "clientSecret",
      title: "Google OAuth Client Secret",
      description: options.defaultClientSecretDescription,
      placeholder: "GOCSPX-...",
      required: false,
      hidden: true,
    },
    ...(options.extraFields ?? []),
  ])
}

export interface CreateGoogleOAuthOptions {
  readonly integrationID: Integration.ID
  readonly kind?: "google" | "google-vertex"
  readonly http: HttpClient.HttpClient
  readonly scopes: readonly string[]
  readonly scopeEnvNames: readonly string[]
  readonly clientIdEnvNames: readonly string[]
  readonly clientSecretEnvNames: readonly string[]
  readonly clientIdDescription: string
  readonly clientSecretDescription: string
  readonly savedClient?: () => GoogleOAuthClientCredentials | undefined
  readonly extraFields?: readonly Form.Field[]
  readonly locationFromAnswer?: (answer: Form.Answer) => string | undefined
}

export function createGoogleOAuthMethod(options: CreateGoogleOAuthOptions): IntegrationOAuthMethodRegistration {
  return {
    integrationID: options.integrationID,
    method: {
      id: GOOGLE_OAUTH_METHOD_ID,
      type: "oauth",
      label: "Sign in with Google (OAuth)",
      form: buildGoogleOAuthFields({
        kind: options.kind,
        clientIdEnvNames: options.clientIdEnvNames,
        clientSecretEnvNames: options.clientSecretEnvNames,
        savedClient: options.savedClient,
        defaultClientIdDescription: options.clientIdDescription,
        defaultClientSecretDescription: options.clientSecretDescription,
        extraFields: options.extraFields,
      }),
    },
    label: (value) => {
      const meta = Option.getOrUndefined(decodeMetadata(value.metadata))
      if (meta?.email && meta.project) return `${meta.email} (${meta.project})`
      return meta?.email || meta?.project
    },
    authorize: (answer) =>
      Effect.gen(function* () {
        const defaults = resolveDefaultClient({
          kind: options.kind,
          clientIdEnvNames: options.clientIdEnvNames,
          clientSecretEnvNames: options.clientSecretEnvNames,
          savedClient: options.savedClient,
        })
        const client = parseClientCredentials(answer, defaults)
        if ("error" in client) return yield* Effect.fail(new Error(client.error))

        const project = stringAnswer(answer.project) ?? client.project ?? defaults.project
        const location = options.locationFromAnswer?.(answer)
        return yield* startGoogleLoopbackOAuth({
          http: options.http,
          clientID: client.clientID,
          clientSecret: client.clientSecret,
          scopes: resolveScopes(options.scopeEnvNames, options.scopes),
          extraAuthParams: {
            prompt: "consent select_account",
            include_granted_scopes: "true",
          },
          onTokens: (tokens) =>
            makeCredential({
              tokens,
              clientID: client.clientID,
              clientSecret: client.clientSecret,
              project,
              location,
            }),
        })
      }),
    refresh: (value) => {
      if (!value.refresh)
        return Effect.fail(new Error("This Google OAuth connection has no refresh token. Connect Google again."))
      const meta = Option.getOrUndefined(decodeMetadata(value.metadata))
      const defaults = resolveDefaultClient({
        kind: options.kind,
        clientIdEnvNames: options.clientIdEnvNames,
        clientSecretEnvNames: options.clientSecretEnvNames,
        savedClient: options.savedClient,
      })
      const clientID = meta?.clientID?.trim() || defaults.clientID
      const clientSecret = meta?.clientSecret?.trim() || defaults.clientSecret
      if (!clientID || !clientSecret)
        return Effect.fail(
          new Error("This Google OAuth connection is missing its OAuth client credentials. Connect Google again."),
        )
      return singleFlight(
        `${options.integrationID}\0${clientID}\0${value.refresh}`,
        exchangeGoogleToken(
          options.http,
          {
            grant_type: "refresh_token",
            refresh_token: value.refresh,
            client_id: clientID,
            client_secret: clientSecret,
          },
          (detail) => `Google OAuth session expired or was revoked (${detail}). Connect Google again.`,
        ).pipe(
          Effect.flatMap((tokens) =>
            makeCredential({
              tokens,
              fallbackRefresh: value.refresh,
              clientID,
              clientSecret,
              fallbackEmail: meta?.email,
              project: meta?.project,
              location: meta?.location,
            }),
          ),
        ),
      )
    },
    revoke: (value) => revokeGoogleToken(options.http, value.refresh || value.access),
  }
}

export function startGoogleLoopbackOAuth(input: {
  readonly http: HttpClient.HttpClient
  readonly clientID: string
  readonly clientSecret: string
  readonly scopes: readonly string[]
  readonly extraAuthParams?: Readonly<Record<string, string>>
  readonly onTokens: (tokens: GoogleOAuthToken, now: number) => Effect.Effect<Credential.OAuth, Error>
}) {
  return Effect.gen(function* () {
    const scopes = input.scopes.join(" ")
    const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")
    const challenge = Buffer.from(
      yield* Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
    ).toString("base64url")
    const state = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")

    const callback = yield* Deferred.make<{ code: string; response?: ServerResponse }, Error>()
    const { createServer } = yield* Effect.promise(() => import("node:http"))
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", `http://${CALLBACK_HOST}`)
      if (request.method !== "GET" || url.pathname !== CALLBACK_PATH) {
        response.writeHead(404).end("Not found")
        return
      }
      const error = callbackError(url.searchParams, state)
      if (error) {
        response
          .writeHead(400, { "Content-Type": "text/html" })
          .end(OauthCallbackPage.error(error, { provider: "Google" }))
        Effect.runSync(Deferred.fail(callback, new Error(error)))
        return
      }
      if (!Effect.runSync(Deferred.succeed(callback, { code: url.searchParams.get("code") ?? "", response })))
        response.writeHead(409).end("OAuth callback already received")
    })
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        server.close()
        server.closeAllConnections()
      }),
    )
    const port = yield* listen(server)
    const redirectURI = `http://${CALLBACK_HOST}:${port}${CALLBACK_PATH}`

    return {
      mode: "auto" as const,
      url: `${AUTH_URL}?${new URLSearchParams({
        client_id: input.clientID,
        redirect_uri: redirectURI,
        response_type: "code",
        scope: scopes,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
        access_type: "offline",
        ...(input.extraAuthParams ?? {}),
      }).toString()}`,
      instructions: "Complete authorization in your browser. This window will close automatically.",
      callback: Effect.gen(function* () {
        const request = yield* Deferred.await(callback)
        const respond = (error?: string) =>
          Effect.sync(() =>
            request.response
              ?.writeHead(error ? 400 : 200, { "Content-Type": "text/html" })
              .end(
                error
                  ? OauthCallbackPage.error(error, { provider: "Google" })
                  : OauthCallbackPage.success({ provider: "Google" }),
              ),
          )
        return yield* exchangeGoogleToken(
          input.http,
          {
            grant_type: "authorization_code",
            code: request.code,
            code_verifier: verifier,
            redirect_uri: redirectURI,
            client_id: input.clientID,
            client_secret: input.clientSecret,
          },
          (detail) => `Google OAuth authorization failed (${detail}). Start a fresh login and try again.`,
        ).pipe(
          Effect.flatMap((tokens) => Effect.flatMap(Clock.currentTimeMillis, (now) => input.onTokens(tokens, now))),
          Effect.tap(() => respond()),
          Effect.tapError((error) => respond(error.message)),
          Effect.onInterrupt(() => Effect.sync(() => request.response?.destroy())),
        )
      }),
      submit: OauthRedirect.submit({ state, callback, received: (code) => ({ code }) }),
    }
  })
}

export function revokeGoogleToken(http: HttpClient.HttpClient, token: string) {
  if (!token) return Effect.void
  return http
    .execute(HttpClientRequest.post(REVOKE_URL).pipe(HttpClientRequest.bodyUrlParams({ token })))
    .pipe(Effect.asVoid, Effect.timeout("5 seconds"))
}

function stringAnswer(value: unknown) {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function parseClientCredentials(
  answer: Form.Answer,
  defaults: Partial<GoogleOAuthClientCredentials>,
): GoogleOAuthClientCredentials | { readonly error: string } {
  const rawClient = stringAnswer(answer.clientId)
  const rawSecret = stringAnswer(answer.clientSecret)

  if (rawClient?.startsWith("{")) {
    const parsed = Option.getOrUndefined(decodeClientSecretJson(rawClient))
    const entry = parsed?.installed ?? parsed?.web ?? parsed
    const jsonID = entry?.client_id?.trim()
    if (!jsonID)
      return {
        error:
          "Invalid Google OAuth client_secret.json. Paste the JSON downloaded for a Desktop app OAuth 2.0 Client ID from Google Cloud Console, or enter '<ClientID> <ClientSecret>'.",
      }
    const clientSecret = rawSecret ?? entry?.client_secret?.trim() ?? defaults.clientSecret
    if (!clientSecret)
      return {
        error:
          "Google OAuth Client Secret is missing from client_secret.json. Add it or set GOOGLE_OAUTH_CLIENT_SECRET.",
      }
    return {
      clientID: jsonID,
      clientSecret,
      project: entry?.project_id?.trim() || undefined,
    }
  }

  const parts = rawClient ? rawClient.split(/[\s,;|]+/).map((part) => part.trim()).filter(Boolean) : []
  if (!rawSecret && parts.length === 2) {
    return { clientID: parts[0], clientSecret: parts[1] }
  }

  const clientID = rawClient ?? defaults.clientID
  if (!clientID)
    return {
      error:
        "Google OAuth Client ID is required. Create a Desktop app OAuth Client at https://console.cloud.google.com/apis/credentials and paste client_secret.json (or '<ClientID> <ClientSecret>').",
    }
  const clientSecret = rawSecret ?? defaults.clientSecret
  if (!clientSecret)
    return {
      error:
        "Google OAuth Client Secret is required for Desktop OAuth clients. Paste full client_secret.json, enter '<ClientID> <ClientSecret>', or set GOOGLE_OAUTH_CLIENT_SECRET.",
    }
  return { clientID, clientSecret }
}

export function emailFromIdToken(idToken: string | undefined) {
  if (!idToken) return undefined
  const segment = idToken.split(".")[1]
  if (!segment) return undefined
  const payload = Buffer.from(segment, "base64url").toString("utf8")
  const email = Option.getOrUndefined(decodeIdTokenPayload(payload))?.email?.trim()
  return email || undefined
}

function makeCredential(input: {
  readonly tokens: GoogleOAuthToken
  readonly clientID: string
  readonly clientSecret: string
  readonly fallbackRefresh?: string
  readonly fallbackEmail?: string
  readonly project?: string
  readonly location?: string
}) {
  const email = emailFromIdToken(input.tokens.id_token) ?? input.fallbackEmail
  return Effect.map(Clock.currentTimeMillis, (now) =>
    Credential.OAuth.make({
      type: "oauth",
      methodID: GOOGLE_OAUTH_METHOD_ID,
      access: input.tokens.access_token,
      refresh: input.tokens.refresh_token ?? input.fallbackRefresh ?? "",
      expires: now + (input.tokens.expires_in ?? 3600) * 1000,
      metadata: {
        clientID: input.clientID,
        clientSecret: input.clientSecret,
        ...(email ? { email } : {}),
        ...(input.project ? { project: input.project } : {}),
        ...(input.location ? { location: input.location } : {}),
      },
    }),
  )
}

export function exchangeGoogleToken(
  http: HttpClient.HttpClient,
  body: Record<string, string>,
  describe: (detail: string) => string,
) {
  return Effect.gen(function* () {
    const response = yield* http
      .execute(HttpClientRequest.post(TOKEN_URL).pipe(HttpClientRequest.bodyUrlParams(body)))
      .pipe(Effect.mapError(() => new Error("Google OAuth token exchange request failed")))
    if (response.status < 200 || response.status >= 300) {
      const parsed = Option.getOrUndefined(decodeError(yield* response.text.pipe(Effect.orElseSucceed(() => ""))))
      const detail = parsed?.error_description || parsed?.error || `HTTP ${response.status}`
      const rejected =
        parsed?.error === "invalid_grant" ||
        parsed?.error === "invalid_client" ||
        parsed?.error === "unauthorized_client"
      return yield* Effect.fail(new Error(rejected ? describe(detail) : detail))
    }
    return yield* HttpClientResponse.schemaBodyJson(GoogleOAuthToken)(response).pipe(
      Effect.mapError(() => new Error("Invalid Google OAuth token response")),
    )
  })
}

function singleFlight(key: string, effect: Effect.Effect<Credential.OAuth, Error>) {
  return Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    refreshing.forEach((entry, entryKey) => {
      if (entry.until < now) refreshing.delete(entryKey)
    })
    const existing = refreshing.get(key)
    if (existing) return yield* Deferred.await(existing.attempt)
    const attempt = Deferred.makeUnsafe<Credential.OAuth, Error>()
    refreshing.set(key, { attempt, until: Number.POSITIVE_INFINITY })
    return yield* effect.pipe(
      Effect.onExit((exit) =>
        Effect.map(Clock.currentTimeMillis, (settledAt) => {
          if (Exit.isSuccess(exit)) refreshing.set(key, { attempt, until: settledAt + REFRESH_RETENTION_MS })
          if (Exit.isFailure(exit)) refreshing.delete(key)
          Deferred.doneUnsafe(attempt, exit)
        }),
      ),
    )
  })
}

function callbackError(params: URLSearchParams, state: string) {
  if (params.get("state") !== state) return "Invalid OAuth state"
  if (params.has("error")) return params.get("error_description") || params.get("error") || "Authorization denied"
  return params.get("code")?.trim() ? undefined : "Missing authorization code"
}

function listen(server: Server) {
  return Effect.callback<number, Error>((resume) => {
    const onError = (error: Error) => resume(Effect.fail(error))
    server.once("error", onError)
    server.listen(0, CALLBACK_HOST, () => {
      server.off("error", onError)
      const address = server.address()
      if (!address || typeof address === "string")
        return resume(Effect.fail(new Error("Missing Google OAuth callback port")))
      resume(Effect.succeed(address.port))
    })
  })
}
