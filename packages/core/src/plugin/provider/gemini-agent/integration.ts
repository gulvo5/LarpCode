export * as GeminiIntegration from "./integration.js"

import type { IntegrationOAuthMethodRegistration } from "@opencode/plugin/effect/integration"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { spawn } from "node:child_process"
import os from "node:os"
import { Credential } from "../../../credential.js"
import { Integration } from "../../../integration.js"
import type { IntegrationConnection } from "../../../integration/connection.js"
import { AcpConnection } from "./acp-rpc.js"
import { GeminiProvider } from "./provider.js"
import { GeminiRuntime } from "./runtime.js"

export const METHOD_ID = Integration.MethodID.make("gemini-oauth")

export interface LoginFlow {
  readonly waitForCompletion: (signal?: AbortSignal) => Promise<GeminiRuntime.LocalAuthState>
  readonly dispose: () => void
}

export async function startBundledGeminiLogin(): Promise<LoginFlow> {
  await GeminiRuntime.ensureOAuthPersonalSettings()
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
      throw err instanceof Error ? err : new Error(String(err))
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

function createOAuthMethod(onAuthenticated?: () => void): IntegrationOAuthMethodRegistration {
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
    revoke: () => Effect.promise(GeminiRuntime.clearLocalAuth).pipe(Effect.orElseSucceed(() => undefined)),
    authorize: () =>
      Effect.gen(function* () {
        const existing = yield* Effect.promise(GeminiRuntime.readLocalAuthState)
        if (existing.authenticated) {
          yield* Effect.promise(GeminiRuntime.ensureOAuthPersonalSettings).pipe(Effect.orElseSucceed(() => undefined))
          onAuthenticated?.()
          return {
            mode: "auto" as const,
            url: "",
            instructions: existing.email
              ? `Google account detected locally (${existing.email}). Connecting Gemini engine...`
              : "Google Gemini credentials detected locally. Connecting Gemini engine...",
            callback: Effect.succeed(buildOAuthCredential(existing)),
          }
        }

        const flow = yield* Effect.acquireRelease(
          Effect.tryPromise(() => startBundledGeminiLogin()),
          (handle) => Effect.sync(() => handle.dispose()),
        )

        return {
          mode: "auto" as const,
          url: "",
          instructions:
            "A Google sign-in page has opened in your browser. Complete sign-in there and LarpCode will connect automatically.",
          callback: Effect.tryPromise((signal) => flow.waitForCompletion(signal)).pipe(
            Effect.map((state) => {
              onAuthenticated?.()
              return buildOAuthCredential(state)
            }),
          ),
        }
      }),
  }
}

export const register = Effect.fn("GeminiIntegration.register")(function* (
  ctx: Context,
  onAuthenticated?: () => void,
) {
  yield* ctx.integration.transform((editor) => {
    editor.update(GeminiProvider.ID, (integration) => {
      integration.name = "Google Gemini"
    })
    editor.method.update(createOAuthMethod(onAuthenticated))
  })

  const connection = yield* ctx.integration.connection.active(GeminiProvider.ID)
  if (!connection) return
  const loggedIn = yield* checkLocalAuth()
  const status: IntegrationConnection.Status | undefined = loggedIn
    ? undefined
    : {
        status: "needs_auth",
        message: "Sign in with Google to activate the built-in Gemini engine.",
      }
  yield* ctx.integration.connection.status({
    integrationID: GeminiProvider.ID,
    connection,
    status,
  })
})
