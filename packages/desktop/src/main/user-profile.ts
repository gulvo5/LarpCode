import type { GitHubVerifyResult } from "@opencode/app/desktop"
import { Effect, Option, Schema } from "effect"
import { toJsonMap, updateGlobalOpencodeConfig } from "./config-file"

const GitHubUserSchema = Schema.Struct({
  login: Schema.String,
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  avatar_url: Schema.String,
  html_url: Schema.String,
  bio: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

const GitHubErrorSchema = Schema.Struct({
  message: Schema.optionalKey(Schema.String),
})

const decodeGitHubUserText = Schema.decodeUnknownOption(Schema.fromJsonString(GitHubUserSchema))
const decodeGitHubErrorText = Schema.decodeUnknownOption(Schema.fromJsonString(GitHubErrorSchema))

const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/"

/** Validates a GitHub token against the REST API and returns the authenticated profile info. */
export const verifyGitHubToken = (input: { readonly token: string }): Effect.Effect<GitHubVerifyResult> =>
  Effect.promise(async () => {
    const clean = input.token.trim()

    if (!clean) return { ok: false, error: "Token is empty" }

    const res = await fetch("https://api.github.com/user", {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${clean}`,
        "User-Agent": "LarpCode-Desktop",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(8_000),
    }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

    if (res instanceof Error) return { ok: false, error: res.message }

    const text = await res.text().catch(() => "")

    if (!res.ok) {
      const errDecoded = decodeGitHubErrorText(text)
      const message = Option.isSome(errDecoded) && errDecoded.value.message ? errDecoded.value.message : `HTTP ${res.status}`

      return { ok: false, error: message }
    }

    const parsed = decodeGitHubUserText(text)

    if (Option.isNone(parsed)) return { ok: false, error: "Invalid GitHub user response" }

    const scopesHeader = res.headers.get("x-oauth-scopes") ?? ""
    const scopes = scopesHeader
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)

    return {
      ok: true,
      user: {
        login: parsed.value.login,
        name: parsed.value.name ?? undefined,
        avatarUrl: parsed.value.avatar_url,
        htmlUrl: parsed.value.html_url,
        bio: parsed.value.bio ?? undefined,
        scopes,
      },
    }
  })

/** Syncs user nickname and global GitHub MCP server configuration to global opencode config. */
export const writeUserProfileConfig = (input: {
  readonly nickname?: string
  readonly githubToken?: string
  readonly githubConnected: boolean
}): Effect.Effect<{ readonly path: string }, Error> =>
  updateGlobalOpencodeConfig((rootMap) => {
    const cleanNick = input.nickname?.trim()

    if (cleanNick) {
      rootMap.set("username", cleanNick)
    }

    if (!cleanNick) {
      rootMap.delete("username")
    }

    const cleanToken = input.githubToken?.trim()
    const mcpMap = toJsonMap(rootMap.get("mcp"))
    const serversMap = toJsonMap(mcpMap.get("servers"))

    if (input.githubConnected && cleanToken) {
      serversMap.set("github", {
        type: "remote",
        url: GITHUB_MCP_URL,
        headers: {
          Authorization: `Bearer ${cleanToken}`,
        },
        oauth: false,
        pool: true,
      })
      mcpMap.set("servers", Object.fromEntries(serversMap))
      rootMap.set("mcp", Object.fromEntries(mcpMap))
      return
    }

    serversMap.delete("github")

    if (serversMap.size > 0) {
      mcpMap.set("servers", Object.fromEntries(serversMap))
      rootMap.set("mcp", Object.fromEntries(mcpMap))
      return
    }

    mcpMap.delete("servers")

    if (mcpMap.size > 0) {
      rootMap.set("mcp", Object.fromEntries(mcpMap))
      return
    }

    rootMap.delete("mcp")
  })
