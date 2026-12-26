export * as GeminiIntegration from "./integration.js"

import type { IntegrationOAuthMethodRegistration } from "@opencode/plugin/effect/integration"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Clock, Effect, Option } from "effect"
import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { Credential } from "../../../credential.js"
import { Integration } from "../../../integration.js"
import { AcpConnection } from "./acp-rpc.js"
import { GeminiProvider } from "./provider.js"
import { GeminiRuntime } from "./runtime.js"

export const METHOD_ID = Integration.MethodID.make("gemini-oauth")
export const ANTIGRAVITY_LOGIN_REDIRECT = "https://antigravity.google/oauth-callback"

const LOGIN_STARTUP_TIMEOUT_MS = 25_000
const LOGIN_LIFETIME_MS = 10 * 60_000
const LOGIN_SUBMIT_TIMEOUT_MS = 45_000
const MAX_LINK_CHARS = 16_384
const MAX_CODE_CHARS = 2_048
const MAX_PASTED_URL_CHARS = 16_384
const MAX_OUTPUT_BEFORE_LINK = 64 * 1024

export interface LoginProcessFlow {
  readonly authorizationUrl: string
  readonly state: string | null
  readonly expiresAt: number
  readonly submit: (pasted: string) => Promise<GeminiRuntime.LocalAuthState>
  readonly dispose: () => void
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err))
}

export function antigravityCliRefusedSession(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const rec = error as { code?: unknown; rpcCode?: unknown; message?: unknown }
  const code = typeof rec.code === "number" ? rec.code : typeof rec.rpcCode === "number" ? rec.rpcCode : undefined
  const message = typeof rec.message === "string" ? rec.message : ""
  return (
    code === -32000 &&
    /^\s*(?:.*?\bbackground\s+)?(?:authentication|sign[- ]?in|log[- ]?in)\s+(?:is\s+)?required[.!]?\s*$/iu.test(
      message,
    )
  )
}

export function antigravityLoginLink(
  output: string,
): { readonly authorizationUrl: string; readonly state: string | null } | undefined {
  const token = /https?:\/\/\S+(?=\s)/u.exec(output)?.[0]
  if (token === undefined) return undefined
  if (token.length > MAX_LINK_CHARS) {
    throw new Error("Antigravity returned an invalid Google sign-in link.")
  }
  const url = URL.parse(token)
  if (!url) {
    throw new Error("Antigravity returned an invalid Google sign-in link.")
  }
  const state = url.searchParams.get("state")
  if (
    url.origin !== "https://accounts.google.com" ||
    !url.pathname.startsWith("/o/oauth2/") ||
    url.username ||
    url.password ||
    url.hash ||
    url.searchParams.getAll("redirect_uri").length !== 1 ||
    url.searchParams.get("redirect_uri") !== ANTIGRAVITY_LOGIN_REDIRECT ||
    url.searchParams.getAll("response_type").length !== 1 ||
    url.searchParams.get("response_type") !== "code" ||
    (state !== null && (state.length > 512 || /\s/u.test(state)))
  ) {
    throw new Error("Antigravity returned an invalid Google sign-in link.")
  }
  return { authorizationUrl: token, state }
}

export function antigravityLoginInput(pending: { readonly state: string | null }, pasted: string): string {
  const text = pasted.trim()
  if (!text) {
    throw new Error("Paste the authorization code, or the full https://antigravity.google/oauth-callback?... URL.")
  }
  if (/[\r\n\0]/u.test(text)) {
    throw new Error("Paste only a single authorization code or callback URL.")
  }
  if (!/^https?:\/\//iu.test(text)) {
    if (text.length > MAX_CODE_CHARS || !/^[\w./~+=%-]+$/u.test(text)) {
      throw new Error(
        "That does not look like an authorization code. Paste the code Google showed or the callback page URL.",
      )
    }
    return text
  }
  if (text.length > MAX_PASTED_URL_CHARS) {
    throw new Error("The pasted callback URL is too long.")
  }
  const url = URL.parse(text)
  if (!url) {
    throw new Error("Invalid URL. Paste the code Google showed or the full callback page URL.")
  }
  const expectedRedirect = new URL(ANTIGRAVITY_LOGIN_REDIRECT)
  if (
    url.origin !== expectedRedirect.origin ||
    url.pathname !== expectedRedirect.pathname ||
    url.username ||
    url.password
  ) {
    throw new Error(
      "That URL does not match https://antigravity.google/oauth-callback. Paste the authorization code or the callback URL.",
    )
  }
  if (url.searchParams.has("error")) {
    throw new Error("Google sign-in was cancelled or denied.")
  }
  const codes = url.searchParams.getAll("code")
  if (codes.length !== 1 || !codes[0]) {
    throw new Error("That callback URL has no authorization code.")
  }
  const states = url.searchParams.getAll("state")
  if (states.length > 1 || (states.length === 1 && pending.state !== null && states[0] !== pending.state)) {
    throw new Error("That callback URL belongs to an older sign-in attempt. Start again.")
  }
  return text
}

export async function probeProfileSignIn(profileDir: string): Promise<"in" | "out"> {
  const cli = await GeminiRuntime.resolveExistingAntigravityCli()
  if (!cli) return "out"
  const prepared = await GeminiRuntime.prepareProfileDir(profileDir)
  const child = spawn(cli.command, [...cli.prefixArgs, ...GeminiRuntime.antigravityAcpArgs(prepared)], {
    cwd: prepared,
    shell: cli.useShell,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: GeminiRuntime.antigravityEnv(prepared),
  })
  const conn = new AcpConnection(child)
  return (async (): Promise<"in" | "out"> => {
    await conn.request("initialize", { protocolVersion: 1 }, { timeoutMs: 20_000 })
    const session = (await conn.request(
      "session/new",
      { cwd: prepared, mcpServers: [] },
      { timeoutMs: 25_000 },
    )) as { sessionId?: unknown }
    if (typeof session?.sessionId === "string") {
      await conn.request("session/close", { sessionId: session.sessionId }, { timeoutMs: 3_000 }).catch(() => undefined)
    }
    return "in"
  })()
    .catch((err) => {
      if (antigravityCliRefusedSession(err)) return "out" as const
      throw err
    })
    .finally(() => {
      conn.close()
    })
}

async function logoutProfileCli(profileDir: string): Promise<void> {
  const cli = await GeminiRuntime.resolveExistingAntigravityCli()
  if (!cli) {
    await GeminiRuntime.clearLocalAuth(profileDir)
    return
  }
  const child = spawn(cli.command, [...cli.prefixArgs, ...GeminiRuntime.antigravityAcpArgs(profileDir)], {
    cwd: profileDir,
    shell: cli.useShell,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: GeminiRuntime.antigravityEnv(profileDir),
  })
  const conn = new AcpConnection(child)
  await (async () => {
    await conn.request("initialize", { protocolVersion: 1 }, { timeoutMs: 15_000 })
    await conn.request("logout", {}, { timeoutMs: 10_000 }).catch(() => undefined)
  })()
    .catch(() => undefined)
    .finally(() => {
      conn.close()
    })
  await GeminiRuntime.clearLocalAuth(profileDir)
}

function killLoginChild(child: ChildProcess): void {
  if (!child.killed) {
    child.stdin?.end()
    child.kill()
  }
}

export async function startAntigravityLogin(profileDir: string): Promise<LoginProcessFlow> {
  const prepared = await GeminiRuntime.prepareProfileDir(profileDir)
  const cli = await GeminiRuntime.ensureAntigravityCli()
  const child = spawn(cli.command, [...cli.prefixArgs, ...GeminiRuntime.antigravityLoginArgs(prepared)], {
    cwd: prepared,
    shell: cli.useShell,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: GeminiRuntime.antigravityEnv(prepared, { login: true }),
  })

  child.stdin?.on("error", () => undefined)
  let stderrTail = ""
  child.stderr?.setEncoding("utf8")
  child.stderr?.on("data", (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-4_000)
  })

  const exited = new Promise<number | null>((resolveExit) => {
    child.once("close", (code) => resolveExit(code))
    child.once("error", () => resolveExit(null))
  })

  let output = ""
  let found: ReturnType<typeof antigravityLoginLink>
  let settledEarly = false

  const link = await new Promise<NonNullable<ReturnType<typeof antigravityLoginLink>>>((resolveLink, rejectLink) => {
    const timer = setTimeout(() => {
      settledEarly = true
      rejectLink(new Error("Antigravity CLI did not print a Google sign-in link in time."))
    }, LOGIN_STARTUP_TIMEOUT_MS)

    const fail = (err: Error) => {
      if (settledEarly) return
      settledEarly = true
      clearTimeout(timer)
      rejectLink(err)
    }

    child.stdout?.setEncoding("utf8")
    child.stdout?.on("data", (chunk: string) => {
      if (found || settledEarly) return
      output += chunk
      Promise.resolve()
        .then(() => antigravityLoginLink(output))
        .then(
          (parsed) => {
            if (found || settledEarly) return
            if (!parsed) {
              if (output.length > MAX_OUTPUT_BEFORE_LINK) {
                fail(new Error("Antigravity CLI output exceeded limit before printing Google sign-in link."))
              }
              return
            }
            found = parsed
            settledEarly = true
            clearTimeout(timer)
            resolveLink(found)
          },
          (err) => fail(toError(err)),
        )
    })

    child.stdout?.on("error", (err) => fail(toError(err)))
    void exited.then((code) => {
      if (found || settledEarly) return
      const detail = stderrTail.trim()
      fail(
        new Error(
          detail
            ? `Antigravity CLI exited during sign-in (code ${code ?? "unknown"}): ${detail}`
            : "Antigravity CLI exited before returning a Google sign-in URL.",
        ),
      )
    })
  }).catch((err) => {
    killLoginChild(child)
    throw err
  })

  const expiresAt = Date.now() + LOGIN_LIFETIME_MS
  let submitted = false

  return {
    authorizationUrl: link.authorizationUrl,
    state: link.state,
    expiresAt,
    submit: async (pasted: string) => {
      if (Date.now() >= expiresAt) {
        killLoginChild(child)
        throw new Error("Google sign-in expired. Start sign-in again.")
      }
      if (submitted) {
        throw new Error("Authorization code already submitted.")
      }
      const line = antigravityLoginInput({ state: link.state }, pasted)
      submitted = true

      await new Promise<void>((resolveWrite, rejectWrite) => {
        if (!child.stdin || child.stdin.destroyed) {
          return rejectWrite(new Error("Antigravity CLI login process closed before receiving the code."))
        }
        child.stdin.write(`${line}\n`, (err) => (err ? rejectWrite(err) : resolveWrite()))
      })

      const exitCode = await Promise.race([
        exited,
        new Promise<"timeout">((resolveTimeout) => {
          const timer = setTimeout(() => resolveTimeout("timeout"), LOGIN_SUBMIT_TIMEOUT_MS)
          timer.unref?.()
        }),
      ])

      if (exitCode === "timeout") {
        const status = await probeProfileSignIn(prepared).catch(() => "out" as const)
        killLoginChild(child)
        if (status !== "in") {
          throw new Error("Google sign-in did not complete in time. Try signing in again.")
        }
      }

      if (typeof exitCode === "number" && exitCode !== 0) {
        const detail = stderrTail.trim()
        throw new Error(
          detail ? `Google sign-in failed (${detail}). Start again.` : "Google sign-in failed. Start again.",
        )
      }

      const authState = await GeminiRuntime.readLocalAuthState(prepared)
      if (!authState.authenticated) {
        const confirmed = await probeProfileSignIn(prepared).catch(() => "out" as const)
        if (confirmed !== "in") {
          throw new Error("Antigravity CLI finished without saving a Google session.")
        }
      }
      return {
        ...authState,
        authenticated: true,
        profileDir: prepared,
      }
    },
    dispose: () => killLoginChild(child),
  }
}

function profileDirFromCredential(credential: Credential.OAuth): string | undefined {
  const dir = credential.metadata?.profileDir
  if (typeof dir === "string" && dir.trim()) return dir.trim()
  const key = credential.metadata?.profileKey
  if (typeof key === "string" && key.trim()) return GeminiRuntime.profileDirForAccount(key.trim())
  return undefined
}

async function fetchGoogleAccountEmail(accessToken: string): Promise<string | undefined> {
  if (!accessToken || accessToken === "antigravity-cli") return undefined
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined)
  if (!res?.ok) return undefined
  const data = (await res.json().catch(() => undefined)) as { email?: unknown } | undefined
  const email = typeof data?.email === "string" ? data.email.trim() : ""
  return email || undefined
}

function buildOAuthCredential(state: GeminiRuntime.LocalAuthState, profileKey: string): Credential.OAuth {
  return Credential.OAuth.make({
    type: "oauth",
    methodID: METHOD_ID,
    access: state.accessToken || "antigravity-cli",
    refresh: state.refreshToken || profileKey,
    expires: state.expires > 0 ? state.expires : Date.now() + 365 * 24 * 60 * 60 * 1000,
    metadata: {
      mode: "antigravity-acp",
      profileKey,
      profileDir: state.profileDir,
      ...(state.email ? { email: state.email } : {}),
    },
  })
}

function createOAuthMethod(onAuthenticated?: (profileDir: string) => void): IntegrationOAuthMethodRegistration {
  return {
    integrationID: GeminiProvider.ID,
    method: {
      id: METHOD_ID,
      type: "oauth",
      label: "Sign in with Google (Antigravity)",
    },
    label: (credential) => {
      const email = credential.metadata?.email
      if (typeof email === "string" && email.trim()) return email.trim()
      const key = credential.metadata?.profileKey
      if (typeof key === "string" && key.trim()) return `Google (${key.trim()})`
      return "Google (Antigravity)"
    },
    revoke: (value) =>
      Effect.gen(function* () {
        const profileDir = profileDirFromCredential(value)
        if (!profileDir) return
        yield* Effect.promise(() => logoutProfileCli(profileDir)).pipe(Effect.orElseSucceed(() => undefined))
        yield* Effect.promise(() => GeminiRuntime.removeProfileDir(profileDir)).pipe(Effect.orElseSucceed(() => undefined))
      }),
    refresh: (value) =>
      Effect.gen(function* () {
        const profileDir = profileDirFromCredential(value)
        if (!profileDir || value.metadata?.mode !== "antigravity-acp") {
          return yield* Effect.fail(new Error("Google Antigravity sign-in required. Connect Google Gemini again."))
        }
        const status = yield* Effect.tryPromise({
          try: () => probeProfileSignIn(profileDir),
          catch: toError,
        })
        if (status !== "in") {
          return yield* Effect.fail(new Error("Google Antigravity session expired. Sign in again."))
        }
        const now = yield* Clock.currentTimeMillis
        const authState = yield* Effect.promise(() => GeminiRuntime.readLocalAuthState(profileDir)).pipe(
          Effect.orElseSucceed(() => ({
            authenticated: true,
            profileDir,
            email: typeof value.metadata?.email === "string" ? value.metadata.email : undefined,
            accessToken: value.access,
            refreshToken: value.refresh,
            expires: now + 7 * 24 * 60 * 60 * 1000,
          })),
        )
        const key = typeof value.metadata?.profileKey === "string" ? value.metadata.profileKey : "default"
        return buildOAuthCredential(authState, key)
      }),
    authorize: () =>
      Effect.gen(function* () {
        const profileKey = `acct-${randomUUID().slice(0, 10)}`
        const profileDir = GeminiRuntime.profileDirForAccount(profileKey)
        const flow = yield* Effect.tryPromise({
          try: () => startAntigravityLogin(profileDir),
          catch: toError,
        })
        yield* Effect.addFinalizer(() => Effect.sync(() => flow.dispose()))

        return {
          mode: "code" as const,
          url: flow.authorizationUrl,
          expiresAt: flow.expiresAt,
          instructions:
            "Open Google sign-in in your browser, authorize Antigravity, then paste either the authorization code or the full https://antigravity.google/oauth-callback?... URL.",
          callback: (rawCode: string) =>
            Effect.tryPromise({
              try: async () => {
                const state = await flow.submit(rawCode)
                const email = state.email ?? (await fetchGoogleAccountEmail(state.accessToken).catch(() => undefined))
                const enriched = email ? { ...state, email } : state
                onAuthenticated?.(enriched.profileDir)
                return buildOAuthCredential(enriched, profileKey)
              },
              catch: toError,
            }),
        }
      }),
  }
}

export const syncActiveCredential = Effect.fn("GeminiIntegration.syncActiveCredential")(function* (
  ctx: Context,
): Effect.fn.Return<{
  readonly switched: boolean
  readonly key: string | undefined
  readonly profileDir: string | undefined
}> {
  const connection = yield* ctx.integration.connection.active(GeminiProvider.ID)
  if (!connection || connection.type !== "credential") {
    return { switched: false, key: undefined, profileDir: undefined }
  }

  const resolved = yield* ctx.integration.connection.resolve(connection).pipe(Effect.option)
  const value = Option.getOrUndefined(resolved)
  if (!value || value.type !== "oauth" || value.metadata?.mode !== "antigravity-acp") {
    yield* ctx.integration.connection.status({
      integrationID: GeminiProvider.ID,
      connection,
      status: {
        status: "needs_auth",
        message: "Sign in with Google via Antigravity CLI to activate Gemini models.",
      },
    })
    return { switched: false, key: undefined, profileDir: undefined }
  }

  const profileDir = profileDirFromCredential(value)
  if (!profileDir) {
    yield* ctx.integration.connection.status({
      integrationID: GeminiProvider.ID,
      connection,
      status: {
        status: "needs_auth",
        message: "Antigravity profile missing. Sign in with Google again.",
      },
    })
    return { switched: false, key: undefined, profileDir: undefined }
  }

  yield* Effect.promise(() => GeminiRuntime.prepareProfileDir(profileDir)).pipe(Effect.orElseSucceed(() => undefined))
  yield* ctx.integration.connection.status({
    integrationID: GeminiProvider.ID,
    connection,
    status: undefined,
  })
  return {
    switched: false,
    key: `${connection.id}:${profileDir}`,
    profileDir,
  }
})

export const register = Effect.fn("GeminiIntegration.register")(function* (
  ctx: Context,
  onAuthenticated?: (profileDir: string) => void,
) {
  yield* ctx.integration.transform((editor) => {
    editor.update(GeminiProvider.ID, (integration) => {
      integration.name = "Google Gemini (Antigravity)"
    })
    editor.method.update(createOAuthMethod(onAuthenticated))
  })

  yield* syncActiveCredential(ctx)
})
