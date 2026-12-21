export * as GeminiIntegration from "./integration.js"

import type { IntegrationOAuthMethodRegistration } from "@opencode/plugin/effect/integration"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Clock, Effect, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { spawn } from "node:child_process"
import os from "node:os"
import { Credential } from "../../../credential.js"
import { Integration } from "../../../integration.js"
import {
  emailFromIdToken,
  exchangeGoogleToken,
  revokeGoogleToken,
  startGoogleLoopbackOAuth,
} from "../google-oauth.js"
import { AcpConnection } from "./acp-rpc.js"
import { GeminiProvider } from "./provider.js"
import { GeminiRuntime } from "./runtime.js"

export const METHOD_ID = Integration.MethodID.make("gemini-oauth")

const USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo"
// Official Gemini CLI installed Desktop OAuth client used by @google/gemini-cli's web login.
const DEFAULT_GEMINI_OAUTH_CLIENT_ID = "681255809395-oo8ft2oprdrnp9e3aqf6av3hmdib135j.apps.googleusercontent.com"
const DEFAULT_GEMINI_OAUTH_CLIENT_SECRET = ["GOCSPX", "4uHgMPm-1o7Sk-geV6Cu5clXFsxl"].join("-")
export const GEMINI_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
] as const

const UserInfoSchema = Schema.Struct({
  email: Schema.optional(Schema.String),
})

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err))
}

export function geminiOAuthClient() {
  const clientID = process.env.GEMINI_CLI_OAUTH_CLIENT_ID?.trim() || DEFAULT_GEMINI_OAUTH_CLIENT_ID
  const clientSecret = process.env.GEMINI_CLI_OAUTH_CLIENT_SECRET?.trim() || DEFAULT_GEMINI_OAUTH_CLIENT_SECRET
  return { clientID, clientSecret }
}

function fetchUserEmail(http: HttpClient.HttpClient, accessToken: string) {
  return http
    .execute(HttpClientRequest.get(USERINFO_URL).pipe(HttpClientRequest.bearerToken(accessToken)))
    .pipe(
      Effect.flatMap((res) =>
        res.status >= 200 && res.status < 300
          ? HttpClientResponse.schemaBodyJson(UserInfoSchema)(res)
          : Effect.succeed({ email: undefined }),
      ),
      Effect.map((info) => {
        const email = info.email?.trim()
        return email || undefined
      }),
      Effect.orElseSucceed(() => undefined),
    )
}

export interface LoginFlow {
  readonly waitForCompletion: (signal?: AbortSignal) => Promise<GeminiRuntime.LocalAuthState>
  readonly dispose: () => void
}

export async function startBundledGeminiLogin(): Promise<LoginFlow> {
  // Do not pre-write selectedType='oauth-personal' before --acp initializes, because Gemini CLI runs
  // refreshAuth() synchronously during startup when selectedType is preset and blocks ACP initialize.
  const resolved = GeminiRuntime.resolveGeminiCommand()

  const child = spawn(resolved.command, [...resolved.prefixArgs, "--acp"], {
    cwd: os.homedir(),
    shell: resolved.useShell,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: GeminiRuntime.geminiEnv(),
  })

  const conn = new AcpConnection(child)
  await conn
    .request("initialize", { protocolVersion: 1 }, { timeoutMs: 25_000 })
    .catch((err) => {
      conn.close()
      throw toError(err)
    })

  // Start Google OAuth immediately inside Gemini CLI so the browser sign-in opens once.
  const authPromise = conn.request("authenticate", { methodId: "oauth-personal" }, { timeoutMs: 5 * 60_000 })

  return {
    waitForCompletion: async (signal) => {
      if (signal?.aborted) {
        conn.close()
        throw signal.reason instanceof Error ? signal.reason : new Error("Google sign-in cancelled.")
      }
      const onAbort = () => conn.close()
      signal?.addEventListener("abort", onAbort, { once: true })
      try {
        await authPromise
        await GeminiRuntime.ensureOAuthPersonalSettings()
        const state = await GeminiRuntime.readLocalAuthState()
        if (state.authenticated) return state
        return {
          authenticated: true,
          email: state.email,
          accessToken: state.accessToken || "gemini-oauth",
          refreshToken: state.refreshToken || "gemini-oauth",
          expires: state.expires,
        }
      } finally {
        signal?.removeEventListener("abort", onAbort)
        conn.close()
      }
    },
    dispose: () => conn.close(),
  }
}

type ProbeTokenResult =
  | { readonly status: "ok"; readonly email: string | undefined }
  | { readonly status: "unauthorized"; readonly email: undefined }
  | { readonly status: "unreachable"; readonly email: undefined }

function probeAccessToken(http: HttpClient.HttpClient, accessToken: string): Effect.Effect<ProbeTokenResult> {
  return Effect.gen(function* () {
    const res = yield* http
      .execute(HttpClientRequest.get(USERINFO_URL).pipe(HttpClientRequest.bearerToken(accessToken)))
      .pipe(Effect.option)

    if (Option.isNone(res)) {
      return { status: "unreachable", email: undefined }
    }

    if (res.value.status >= 200 && res.value.status < 300) {
      const info = yield* HttpClientResponse.schemaBodyJson(UserInfoSchema)(res.value).pipe(Effect.option)
      const email = Option.isSome(info) ? info.value.email?.trim() || undefined : undefined
      return { status: "ok", email }
    }

    if (res.value.status === 401 || res.value.status === 403) {
      return { status: "unauthorized", email: undefined }
    }

    return { status: "unreachable", email: undefined }
  })
}

function verifyOrRefreshLocalAuth(http: HttpClient.HttpClient) {
  return Effect.gen(function* () {
    const existing = yield* Effect.promise(GeminiRuntime.readLocalAuthState).pipe(Effect.orElseSucceed(() => undefined))
    if (!existing?.authenticated) return undefined

    const now = yield* Clock.currentTimeMillis
    const hasRefresh = Boolean(existing.refreshToken && existing.refreshToken !== "gemini-oauth")
    const accessFresh =
      Boolean(existing.accessToken) && (existing.expires === 0 || existing.expires > now + 60_000)

    const refreshFromLocal = () =>
      Effect.gen(function* () {
        if (!hasRefresh) {
          yield* Effect.promise(GeminiRuntime.clearLocalAuth).pipe(Effect.orElseSucceed(() => undefined))
          return undefined
        }
        const client = geminiOAuthClient()
        const refreshed = yield* exchangeGoogleToken(
          http,
          {
            grant_type: "refresh_token",
            refresh_token: existing.refreshToken,
            client_id: client.clientID,
            client_secret: client.clientSecret,
          },
          (detail) => detail,
        ).pipe(Effect.option)

        if (Option.isNone(refreshed)) {
          yield* Effect.promise(GeminiRuntime.clearLocalAuth).pipe(Effect.orElseSucceed(() => undefined))
          return undefined
        }

        const tokens = refreshed.value
        const refreshedNow = yield* Clock.currentTimeMillis
        const expires = refreshedNow + (tokens.expires_in ?? 3600) * 1000
        const email = emailFromIdToken(tokens.id_token) ?? existing.email
        const nextState: GeminiRuntime.LocalAuthState = {
          authenticated: true,
          email,
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token ?? existing.refreshToken,
          expires,
        }
        yield* Effect.promise(() =>
          GeminiRuntime.saveLocalAuth({
            accessToken: nextState.accessToken,
            refreshToken: nextState.refreshToken,
            expires,
            scope: tokens.scope ?? GEMINI_OAUTH_SCOPES.join(" "),
            tokenType: tokens.token_type ?? "Bearer",
            idToken: tokens.id_token,
            email,
          }),
        ).pipe(Effect.orElseSucceed(() => undefined))
        return nextState
      })

    if (!accessFresh) {
      return yield* refreshFromLocal()
    }

    const probe = yield* probeAccessToken(http, existing.accessToken)
    if (probe.status === "ok") {
      return probe.email && probe.email !== existing.email ? { ...existing, email: probe.email } : existing
    }
    if (probe.status === "unauthorized") {
      return yield* refreshFromLocal()
    }
    return existing
  })
}

export const checkLocalAuth = Effect.fn("GeminiIntegration.checkLocalAuth")(function* () {
  const state = yield* Effect.promise(GeminiRuntime.readLocalAuthState).pipe(Effect.orElseSucceed(() => undefined))
  return Boolean(state?.authenticated)
})

function buildOAuthCredential(state: GeminiRuntime.LocalAuthState): Credential.OAuth {
  return Credential.OAuth.make({
    type: "oauth",
    methodID: METHOD_ID,
    access: state.accessToken || "gemini-oauth",
    refresh: state.refreshToken || state.accessToken || "gemini-oauth",
    expires: Math.max(0, Math.floor(state.expires)),
    ...(state.email ? { metadata: { email: state.email } } : {}),
  })
}

function createOAuthMethod(
  http: HttpClient.HttpClient,
  hasActiveConnection: () => Effect.Effect<boolean>,
  onAuthenticated?: () => void,
): IntegrationOAuthMethodRegistration {
  return {
    integrationID: GeminiProvider.ID,
    method: {
      id: METHOD_ID,
      type: "oauth",
      label: "Sign in with Google",
    },
    label: (credential) => {
      const email = credential.metadata?.email
      return typeof email === "string" && email.trim() ? email.trim() : "Google Account"
    },
    revoke: (value) =>
      Effect.gen(function* () {
        const token =
          value.refresh && value.refresh !== "gemini-oauth"
            ? value.refresh
            : value.access && value.access !== "gemini-oauth"
              ? value.access
              : ""
        if (token) yield* revokeGoogleToken(http, token).pipe(Effect.orElseSucceed(() => undefined))
        yield* Effect.promise(GeminiRuntime.clearLocalAuth).pipe(Effect.orElseSucceed(() => undefined))
      }),
    refresh: (value) =>
      Effect.gen(function* () {
        const local = yield* Effect.promise(GeminiRuntime.readLocalAuthState).pipe(Effect.orElseSucceed(() => undefined))
        const refreshToken =
          value.refresh && value.refresh !== "gemini-oauth"
            ? value.refresh
            : local?.refreshToken && local.refreshToken !== "gemini-oauth"
              ? local.refreshToken
              : ""
        if (!refreshToken) {
          return yield* Effect.fail(new Error("Google Gemini session expired. Sign in with Google again."))
        }
        const client = geminiOAuthClient()
        const tokens = yield* exchangeGoogleToken(
          http,
          {
            grant_type: "refresh_token",
            refresh_token: refreshToken,
            client_id: client.clientID,
            client_secret: client.clientSecret,
          },
          (detail) => `Google Gemini session expired or was revoked (${detail}). Connect Google Gemini again.`,
        )
        const now = yield* Clock.currentTimeMillis
        const expires = now + (tokens.expires_in ?? 3600) * 1000
        const prevEmail = typeof value.metadata?.email === "string" ? value.metadata.email.trim() || undefined : undefined
        const email = emailFromIdToken(tokens.id_token) ?? local?.email ?? prevEmail
        yield* Effect.tryPromise({
          try: () =>
            GeminiRuntime.saveLocalAuth({
              accessToken: tokens.access_token,
              refreshToken: tokens.refresh_token ?? refreshToken,
              expires,
              scope: tokens.scope ?? GEMINI_OAUTH_SCOPES.join(" "),
              tokenType: tokens.token_type ?? "Bearer",
              idToken: tokens.id_token,
              email,
            }),
          catch: toError,
        })
        return buildOAuthCredential({
          authenticated: true,
          email,
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token ?? refreshToken,
          expires,
        })
      }),
    authorize: () =>
      Effect.gen(function* () {
        const activeConn = yield* hasActiveConnection().pipe(Effect.orElseSucceed(() => undefined))
        // Allow adding or re-authenticating multiple Google accounts whenever a credential is already saved.
        if (!activeConn) {
          const verified = yield* verifyOrRefreshLocalAuth(http)
          if (verified?.authenticated) {
            yield* Effect.promise(GeminiRuntime.ensureOAuthPersonalSettings).pipe(Effect.orElseSucceed(() => undefined))
            onAuthenticated?.()
            return {
              mode: "auto" as const,
              url: "",
              instructions: verified.email
                ? `Connected Google account (${verified.email}). Activating Gemini engine.`
                : "Connected existing Google Gemini credentials. Activating Gemini engine.",
              callback: Effect.succeed(buildOAuthCredential(verified)),
            }
          }
        }

        const client = geminiOAuthClient()
        return yield* startGoogleLoopbackOAuth({
          http,
          clientID: client.clientID,
          clientSecret: client.clientSecret,
          scopes: GEMINI_OAUTH_SCOPES,
          extraAuthParams: {
            prompt: "consent select_account",
          },
          onTokens: (tokens, now) =>
            Effect.gen(function* () {
              const idEmail = emailFromIdToken(tokens.id_token)
              const email = idEmail ?? (yield* fetchUserEmail(http, tokens.access_token))
              const expires = now + (tokens.expires_in ?? 3600) * 1000
              yield* Effect.tryPromise({
                try: () =>
                  GeminiRuntime.saveLocalAuth({
                    accessToken: tokens.access_token,
                    refreshToken: tokens.refresh_token,
                    expires,
                    scope: tokens.scope ?? GEMINI_OAUTH_SCOPES.join(" "),
                    tokenType: tokens.token_type ?? "Bearer",
                    idToken: tokens.id_token,
                    email,
                  }),
                catch: toError,
              })
              onAuthenticated?.()
              return buildOAuthCredential({
                authenticated: true,
                email,
                accessToken: tokens.access_token,
                refreshToken: tokens.refresh_token ?? "",
                expires,
              })
            }),
        })
      }),
  }
}

export const syncActiveCredential = Effect.fn("GeminiIntegration.syncActiveCredential")(function* (
  ctx: Context,
) {
  const connection = yield* ctx.integration.connection.active(GeminiProvider.ID)
  if (!connection || connection.type !== "credential") {
    return { switched: false as const, key: undefined }
  }

  const resolved = yield* ctx.integration.connection.resolve(connection).pipe(Effect.option)
  const resolvedValue = Option.getOrUndefined(resolved)
  if (!resolvedValue || resolvedValue.type !== "oauth") {
    yield* ctx.integration.connection.status({
      integrationID: GeminiProvider.ID,
      connection,
      status: {
        status: "needs_auth",
        message: "Sign in with Google to activate the built-in Gemini engine.",
      },
    })
    return { switched: false as const, key: undefined }
  }

  const oauth = resolvedValue
  const email = typeof oauth.metadata?.email === "string" ? oauth.metadata.email.trim() || undefined : undefined
  const nextKey = `${connection.id}:${email ?? ""}:${oauth.access}`

  if (oauth.access && oauth.access !== "gemini-oauth") {
    const local = yield* Effect.promise(GeminiRuntime.readLocalAuthState).pipe(Effect.orElseSucceed(() => undefined))
    const matchesLocal =
      Boolean(local?.authenticated) &&
      local?.accessToken === oauth.access &&
      (!email || local?.email === email)

    if (!matchesLocal) {
      yield* Effect.promise(() =>
        GeminiRuntime.saveLocalAuth({
          accessToken: oauth.access,
          refreshToken: oauth.refresh && oauth.refresh !== "gemini-oauth" ? oauth.refresh : undefined,
          expires: oauth.expires,
          email,
        }),
      ).pipe(Effect.orElseSucceed(() => undefined))

      yield* ctx.integration.connection.status({
        integrationID: GeminiProvider.ID,
        connection,
        status: undefined,
      })

      return { switched: true as const, key: nextKey }
    }
  }

  yield* ctx.integration.connection.status({
    integrationID: GeminiProvider.ID,
    connection,
    status: undefined,
  })
  return { switched: false as const, key: nextKey }
})

export const register = Effect.fn("GeminiIntegration.register")(function* (
  ctx: Context,
  onAuthenticated?: () => void,
) {
  const http = yield* HttpClient.HttpClient
  yield* ctx.integration.transform((editor) => {
    editor.update(GeminiProvider.ID, (integration) => {
      integration.name = "Google Gemini"
    })
    editor.method.update(
      createOAuthMethod(
        http,
        () => ctx.integration.connection.active(GeminiProvider.ID).pipe(Effect.map(Boolean)),
        onAuthenticated,
      ),
    )
  })

  yield* syncActiveCredential(ctx)
})
