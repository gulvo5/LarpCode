import type { ExperimentalMcpAddInput, McpServer } from "@opencode/client/promise"
import type { IconName } from "@opencode/ui/icons/catalog"
import { Schema } from "effect"
import { Persistence } from "@/runtime/persistence/schema"
import { Persist, persisted } from "@/runtime/persistence/storage"
import type { ServerScope } from "@/runtime/server/scope"

export type StoreCategory = "google" | "dev" | "workspace" | "cloud"

export type StoreCategoryFilter = "all" | StoreCategory

export type StoreFieldTarget = "header" | "env" | "arg"

export type StoreField = {
  readonly key: string
  readonly labelKey: string
  readonly placeholder: string
  readonly secret?: boolean
  readonly required?: boolean
  readonly target: StoreFieldTarget
  readonly headerName?: string
  readonly tokenPrefix?: string
}

export type PluginStoreEntry = {
  readonly id: string
  readonly name: string
  readonly monogram: string
  readonly icon: IconName
  readonly category: StoreCategory
  readonly badgeKey: string
  readonly descriptionKey: string
  readonly hintKey: string
  readonly docsUrl: string
  readonly transport: "remote" | "local"
  readonly url?: string
  readonly command?: ReadonlyArray<string>
  readonly supportsOAuth?: boolean
  readonly requiresSetupOnInstall?: boolean
  readonly fields: ReadonlyArray<StoreField>
}

export type StoreKeyValuePair = {
  readonly key: string
  readonly value: string
}

export const StoreKeyValuePairSchema = Schema.Struct({
  key: Schema.String,
  value: Schema.String,
})

export const SavedStoreServerSchema = Schema.Struct({
  id: Schema.String,
  transport: Schema.Literals(["remote", "local"]),
  url: Schema.optional(Schema.String),
  headers: Schema.optional(Schema.Array(StoreKeyValuePairSchema)),
  oauthDisabled: Schema.optional(Schema.Boolean),
  command: Schema.optional(Schema.Array(Schema.String)),
  environment: Schema.optional(Schema.Array(StoreKeyValuePairSchema)),
  updatedAt: Schema.Number,
})

export type SavedStoreServer = typeof SavedStoreServerSchema.Type

export const PluginStorePersistenceSchema = Persistence.struct({
  servers: Persistence.array(SavedStoreServerSchema),
})

export const PLUGIN_STORE_CATEGORIES: ReadonlyArray<{ id: StoreCategoryFilter; labelKey: string }> = [
  { id: "all", labelKey: "settings.pluginStore.category.all" },
  { id: "google", labelKey: "settings.pluginStore.category.google" },
  { id: "dev", labelKey: "settings.pluginStore.category.dev" },
  { id: "workspace", labelKey: "settings.pluginStore.category.workspace" },
  { id: "cloud", labelKey: "settings.pluginStore.category.cloud" },
]

/** Curated built-in catalog of ready-to-install MCP plugins and workspace integrations. */
export const PLUGIN_STORE_CATALOG: ReadonlyArray<PluginStoreEntry> = [
  {
    id: "gmail",
    name: "Gmail",
    monogram: "GM",
    icon: "comment",
    category: "google",
    badgeKey: "settings.pluginStore.badge.local",
    descriptionKey: "settings.pluginStore.items.gmail.description",
    hintKey: "settings.pluginStore.items.gmail.hint",
    docsUrl: "https://github.com/GongRzhe/Gmail-MCP-Server",
    transport: "local",
    command: ["npx", "-y", "@gongrzhe/server-gmail-autoauth-mcp"],
    requiresSetupOnInstall: true,
    fields: [
      {
        key: "GMAIL_OAUTH_PATH",
        labelKey: "settings.pluginStore.fields.gmailOAuthPath",
        placeholder: "~/.gmail-mcp/gcp-oauth.keys.json",
        target: "env",
      },
      {
        key: "GMAIL_CREDENTIALS_PATH",
        labelKey: "settings.pluginStore.fields.gmailCredsPath",
        placeholder: "~/.gmail-mcp/credentials.json",
        target: "env",
      },
    ],
  },
  {
    id: "github",
    name: "GitHub",
    monogram: "GH",
    icon: "github",
    category: "dev",
    badgeKey: "settings.pluginStore.badge.oauthOrToken",
    descriptionKey: "settings.pluginStore.items.github.description",
    hintKey: "settings.pluginStore.items.github.hint",
    docsUrl: "https://github.com/github/github-mcp-server",
    transport: "remote",
    url: "https://api.githubcopilot.com/mcp/",
    supportsOAuth: true,
    requiresSetupOnInstall: false,
    fields: [
      {
        key: "GITHUB_PAT",
        labelKey: "settings.pluginStore.fields.githubPat",
        placeholder: "github_pat_...",
        secret: true,
        target: "header",
        headerName: "Authorization",
        tokenPrefix: "Bearer ",
      },
    ],
  },
  {
    id: "google-drive",
    name: "Google Drive",
    monogram: "GD",
    icon: "folder",
    category: "google",
    badgeKey: "settings.pluginStore.badge.local",
    descriptionKey: "settings.pluginStore.items.googleDrive.description",
    hintKey: "settings.pluginStore.items.googleDrive.hint",
    docsUrl: "https://github.com/isaacphi/mcp-gdrive",
    transport: "local",
    command: ["npx", "-y", "@isaacphi/mcp-gdrive"],
    requiresSetupOnInstall: true,
    fields: [
      {
        key: "CLIENT_ID",
        labelKey: "settings.pluginStore.fields.googleClientId",
        placeholder: "1234567890-xxxx.apps.googleusercontent.com",
        required: true,
        target: "env",
      },
      {
        key: "CLIENT_SECRET",
        labelKey: "settings.pluginStore.fields.googleClientSecret",
        placeholder: "GOCSPX-...",
        secret: true,
        required: true,
        target: "env",
      },
      {
        key: "GDRIVE_CREDS_DIR",
        labelKey: "settings.pluginStore.fields.googleCredsDir",
        placeholder: "~/.config/mcp-gdrive",
        target: "env",
      },
    ],
  },
  {
    id: "google-docs",
    name: "Google Docs",
    monogram: "DO",
    icon: "file-document",
    category: "google",
    badgeKey: "settings.pluginStore.badge.local",
    descriptionKey: "settings.pluginStore.items.googleDocs.description",
    hintKey: "settings.pluginStore.items.googleDocs.hint",
    docsUrl: "https://www.npmjs.com/package/@alanse/mcp-server-google-workspace",
    transport: "local",
    command: ["npx", "-y", "@alanse/mcp-server-google-workspace"],
    requiresSetupOnInstall: true,
    fields: [
      {
        key: "GOOGLE_CLIENT_ID",
        labelKey: "settings.pluginStore.fields.googleClientId",
        placeholder: "1234567890-xxxx.apps.googleusercontent.com",
        required: true,
        target: "env",
      },
      {
        key: "GOOGLE_CLIENT_SECRET",
        labelKey: "settings.pluginStore.fields.googleClientSecret",
        placeholder: "GOCSPX-...",
        secret: true,
        required: true,
        target: "env",
      },
      {
        key: "GOOGLE_TOKEN_PATH",
        labelKey: "settings.pluginStore.fields.googleTokenPath",
        placeholder: "~/.config/google-mcp/token.json",
        target: "env",
      },
    ],
  },
  {
    id: "google-sheets",
    name: "Google Sheets",
    monogram: "GS",
    icon: "checklist",
    category: "google",
    badgeKey: "settings.pluginStore.badge.local",
    descriptionKey: "settings.pluginStore.items.googleSheets.description",
    hintKey: "settings.pluginStore.items.googleDrive.hint",
    docsUrl: "https://github.com/isaacphi/mcp-gdrive",
    transport: "local",
    command: ["npx", "-y", "@isaacphi/mcp-gdrive"],
    requiresSetupOnInstall: true,
    fields: [
      {
        key: "CLIENT_ID",
        labelKey: "settings.pluginStore.fields.googleClientId",
        placeholder: "1234567890-xxxx.apps.googleusercontent.com",
        required: true,
        target: "env",
      },
      {
        key: "CLIENT_SECRET",
        labelKey: "settings.pluginStore.fields.googleClientSecret",
        placeholder: "GOCSPX-...",
        secret: true,
        required: true,
        target: "env",
      },
      {
        key: "GDRIVE_CREDS_DIR",
        labelKey: "settings.pluginStore.fields.googleCredsDir",
        placeholder: "~/.config/mcp-gdrive",
        target: "env",
      },
    ],
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    monogram: "GC",
    icon: "sliders",
    category: "google",
    badgeKey: "settings.pluginStore.badge.local",
    descriptionKey: "settings.pluginStore.items.googleCalendar.description",
    hintKey: "settings.pluginStore.items.googleCalendar.hint",
    docsUrl: "https://github.com/nspady/google-calendar-mcp",
    transport: "local",
    command: ["npx", "-y", "@cocal/google-calendar-mcp"],
    requiresSetupOnInstall: true,
    fields: [
      {
        key: "GOOGLE_OAUTH_CREDENTIALS",
        labelKey: "settings.pluginStore.fields.googleOAuthJson",
        placeholder: "C:/Users/you/.config/google-calendar/gcp-oauth.keys.json",
        target: "env",
      },
    ],
  },
  {
    id: "notion",
    name: "Notion",
    monogram: "NT",
    icon: "file-document",
    category: "workspace",
    badgeKey: "settings.pluginStore.badge.oauth",
    descriptionKey: "settings.pluginStore.items.notion.description",
    hintKey: "settings.pluginStore.items.oauthRemoteHint",
    docsUrl: "https://developers.notion.com/docs/mcp",
    transport: "remote",
    url: "https://mcp.notion.com/mcp",
    supportsOAuth: true,
    requiresSetupOnInstall: false,
    fields: [
      {
        key: "NOTION_TOKEN",
        labelKey: "settings.pluginStore.fields.bearerTokenOptional",
        placeholder: "ntn_...",
        secret: true,
        target: "header",
        headerName: "Authorization",
        tokenPrefix: "Bearer ",
      },
    ],
  },
  {
    id: "linear",
    name: "Linear",
    monogram: "LN",
    icon: "branch",
    category: "workspace",
    badgeKey: "settings.pluginStore.badge.oauth",
    descriptionKey: "settings.pluginStore.items.linear.description",
    hintKey: "settings.pluginStore.items.oauthRemoteHint",
    docsUrl: "https://linear.app/docs/mcp",
    transport: "remote",
    url: "https://mcp.linear.app/mcp",
    supportsOAuth: true,
    requiresSetupOnInstall: false,
    fields: [
      {
        key: "LINEAR_TOKEN",
        labelKey: "settings.pluginStore.fields.bearerTokenOptional",
        placeholder: "lin_api_...",
        secret: true,
        target: "header",
        headerName: "Authorization",
        tokenPrefix: "Bearer ",
      },
    ],
  },
  {
    id: "figma",
    name: "Figma",
    monogram: "FG",
    icon: "photo",
    category: "workspace",
    badgeKey: "settings.pluginStore.badge.oauth",
    descriptionKey: "settings.pluginStore.items.figma.description",
    hintKey: "settings.pluginStore.items.oauthRemoteHint",
    docsUrl: "https://help.figma.com/hc/en-us/articles/32132100433559",
    transport: "remote",
    url: "https://mcp.figma.com/mcp",
    supportsOAuth: true,
    requiresSetupOnInstall: false,
    fields: [
      {
        key: "FIGMA_TOKEN",
        labelKey: "settings.pluginStore.fields.bearerTokenOptional",
        placeholder: "figd_...",
        secret: true,
        target: "header",
        headerName: "Authorization",
        tokenPrefix: "Bearer ",
      },
    ],
  },
  {
    id: "slack",
    name: "Slack",
    monogram: "SL",
    icon: "comment",
    category: "workspace",
    badgeKey: "settings.pluginStore.badge.token",
    descriptionKey: "settings.pluginStore.items.slack.description",
    hintKey: "settings.pluginStore.items.slack.hint",
    docsUrl: "https://github.com/modelcontextprotocol/servers-archived/tree/main/src/slack",
    transport: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-slack"],
    requiresSetupOnInstall: true,
    fields: [
      {
        key: "SLACK_BOT_TOKEN",
        labelKey: "settings.pluginStore.fields.slackBotToken",
        placeholder: "xoxb-...",
        secret: true,
        required: true,
        target: "env",
      },
      {
        key: "SLACK_TEAM_ID",
        labelKey: "settings.pluginStore.fields.slackTeamId",
        placeholder: "T01234567",
        required: true,
        target: "env",
      },
    ],
  },
  {
    id: "context7",
    name: "Context7",
    monogram: "C7",
    icon: "code",
    category: "dev",
    badgeKey: "settings.pluginStore.badge.instant",
    descriptionKey: "settings.pluginStore.items.context7.description",
    hintKey: "settings.pluginStore.items.context7.hint",
    docsUrl: "https://github.com/upstash/context7",
    transport: "remote",
    url: "https://mcp.context7.com/mcp",
    requiresSetupOnInstall: false,
    fields: [
      {
        key: "CONTEXT7_API_KEY",
        labelKey: "settings.pluginStore.fields.context7Key",
        placeholder: "ctx7sk_...",
        secret: true,
        target: "header",
        headerName: "CONTEXT7_API_KEY",
      },
    ],
  },
  {
    id: "playwright",
    name: "Playwright",
    monogram: "PW",
    icon: "globe",
    category: "dev",
    badgeKey: "settings.pluginStore.badge.instant",
    descriptionKey: "settings.pluginStore.items.playwright.description",
    hintKey: "settings.pluginStore.items.playwright.hint",
    docsUrl: "https://github.com/microsoft/playwright-mcp",
    transport: "local",
    command: ["npx", "-y", "@playwright/mcp@latest"],
    requiresSetupOnInstall: false,
    fields: [],
  },
  {
    id: "sentry",
    name: "Sentry",
    monogram: "SN",
    icon: "warning",
    category: "dev",
    badgeKey: "settings.pluginStore.badge.oauth",
    descriptionKey: "settings.pluginStore.items.sentry.description",
    hintKey: "settings.pluginStore.items.oauthRemoteHint",
    docsUrl: "https://docs.sentry.io/product/sentry-mcp/",
    transport: "remote",
    url: "https://mcp.sentry.dev/mcp",
    supportsOAuth: true,
    requiresSetupOnInstall: false,
    fields: [
      {
        key: "SENTRY_TOKEN",
        labelKey: "settings.pluginStore.fields.bearerTokenOptional",
        placeholder: "sntryu_...",
        secret: true,
        target: "header",
        headerName: "Authorization",
        tokenPrefix: "Bearer ",
      },
    ],
  },
  {
    id: "supabase",
    name: "Supabase",
    monogram: "SB",
    icon: "server",
    category: "cloud",
    badgeKey: "settings.pluginStore.badge.oauth",
    descriptionKey: "settings.pluginStore.items.supabase.description",
    hintKey: "settings.pluginStore.items.oauthRemoteHint",
    docsUrl: "https://supabase.com/docs/guides/getting-started/mcp",
    transport: "remote",
    url: "https://mcp.supabase.com/mcp",
    supportsOAuth: true,
    requiresSetupOnInstall: false,
    fields: [
      {
        key: "SUPABASE_TOKEN",
        labelKey: "settings.pluginStore.fields.bearerTokenOptional",
        placeholder: "sbp_...",
        secret: true,
        target: "header",
        headerName: "Authorization",
        tokenPrefix: "Bearer ",
      },
    ],
  },
  {
    id: "vercel",
    name: "Vercel",
    monogram: "VC",
    icon: "cloud-upload",
    category: "cloud",
    badgeKey: "settings.pluginStore.badge.oauth",
    descriptionKey: "settings.pluginStore.items.vercel.description",
    hintKey: "settings.pluginStore.items.oauthRemoteHint",
    docsUrl: "https://vercel.com/docs/mcp/vercel-mcp",
    transport: "remote",
    url: "https://mcp.vercel.com",
    supportsOAuth: true,
    requiresSetupOnInstall: false,
    fields: [
      {
        key: "VERCEL_TOKEN",
        labelKey: "settings.pluginStore.fields.bearerTokenOptional",
        placeholder: "vcp_...",
        secret: true,
        target: "header",
        headerName: "Authorization",
        tokenPrefix: "Bearer ",
      },
    ],
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    monogram: "CF",
    icon: "shield",
    category: "cloud",
    badgeKey: "settings.pluginStore.badge.instant",
    descriptionKey: "settings.pluginStore.items.cloudflare.description",
    hintKey: "settings.pluginStore.items.cloudflare.hint",
    docsUrl: "https://developers.cloudflare.com/agents/model-context-protocol/",
    transport: "remote",
    url: "https://docs.mcp.cloudflare.com/mcp",
    requiresSetupOnInstall: false,
    fields: [
      {
        key: "CLOUDFLARE_TOKEN",
        labelKey: "settings.pluginStore.fields.bearerTokenOptional",
        placeholder: "cf_...",
        secret: true,
        target: "header",
        headerName: "Authorization",
        tokenPrefix: "Bearer ",
      },
    ],
  },
  {
    id: "stripe",
    name: "Stripe",
    monogram: "ST",
    icon: "link",
    category: "cloud",
    badgeKey: "settings.pluginStore.badge.oauth",
    descriptionKey: "settings.pluginStore.items.stripe.description",
    hintKey: "settings.pluginStore.items.oauthRemoteHint",
    docsUrl: "https://docs.stripe.com/mcp",
    transport: "remote",
    url: "https://mcp.stripe.com",
    supportsOAuth: true,
    requiresSetupOnInstall: false,
    fields: [
      {
        key: "STRIPE_SECRET_KEY",
        labelKey: "settings.pluginStore.fields.bearerTokenOptional",
        placeholder: "rk_live_...",
        secret: true,
        target: "header",
        headerName: "Authorization",
        tokenPrefix: "Bearer ",
      },
    ],
  },
  {
    id: "postgres",
    name: "PostgreSQL",
    monogram: "PG",
    icon: "terminal",
    category: "dev",
    badgeKey: "settings.pluginStore.badge.token",
    descriptionKey: "settings.pluginStore.items.postgres.description",
    hintKey: "settings.pluginStore.items.postgres.hint",
    docsUrl: "https://github.com/modelcontextprotocol/servers-archived/tree/main/src/postgres",
    transport: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-postgres"],
    requiresSetupOnInstall: true,
    fields: [
      {
        key: "POSTGRES_URL",
        labelKey: "settings.pluginStore.fields.postgresUrl",
        placeholder: "postgresql://user:pass@localhost:5432/mydb",
        secret: true,
        required: true,
        target: "arg",
      },
    ],
  },
  {
    id: "filesystem",
    name: "Filesystem",
    monogram: "FS",
    icon: "folder",
    category: "dev",
    badgeKey: "settings.pluginStore.badge.local",
    descriptionKey: "settings.pluginStore.items.filesystem.description",
    hintKey: "settings.pluginStore.items.filesystem.hint",
    docsUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
    transport: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-filesystem"],
    requiresSetupOnInstall: true,
    fields: [
      {
        key: "ROOT_DIR",
        labelKey: "settings.pluginStore.fields.filesystemDir",
        placeholder: "D:/Projects",
        required: true,
        target: "arg",
      },
    ],
  },
]

/** Split a command line into arguments while preserving quoted strings. */
export function parseCommandLine(raw: string): string[] {
  const args: string[] = []
  let current = ""
  let quote: '"' | "'" | undefined
  let hasToken = false

  for (const ch of raw.trim()) {
    if (quote) {
      if (ch === quote) {
        quote = undefined
        continue
      }

      current += ch
      hasToken = true
      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
      hasToken = true
      continue
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(current)
        current = ""
        hasToken = false
      }

      continue
    }

    current += ch
    hasToken = true
  }

  if (hasToken) args.push(current)

  return args
}

/** Join command tokens into a shell-editable command string. */
export function formatCommandLine(args: ReadonlyArray<string>): string {
  return args
    .map((part) => (part.includes(" ") && !part.startsWith('"') ? `"${part}"` : part))
    .join(" ")
}

/** Return the default endpoint URL or formatted command for an entry. */
export function defaultStoreTarget(entry: PluginStoreEntry): string {
  if (entry.transport === "remote") return entry.url ?? ""

  return formatCommandLine(entry.command ?? [])
}

/** Filter curated store entries by category and multi-term search query. */
export function filterStoreCatalog(
  entries: ReadonlyArray<PluginStoreEntry>,
  options: {
    readonly query: string
    readonly category: StoreCategoryFilter
    readonly searchTextOf: (entry: PluginStoreEntry) => string
  },
): PluginStoreEntry[] {
  const terms = options.query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 0)

  return entries.filter((entry) => {
    if (options.category !== "all" && entry.category !== options.category) return false

    if (terms.length === 0) return true

    const haystack = `${entry.id} ${entry.name} ${entry.category} ${options.searchTextOf(entry)}`.toLowerCase()

    return terms.every((term) => haystack.includes(term))
  })
}

/** Validate required setup fields and target URL/command before installing a store entry. */
export function validateStoreInstallInput(
  entry: PluginStoreEntry,
  options: {
    readonly values: ReadonlyMap<string, string>
    readonly customTarget?: string
  },
): { readonly ok: true } | { readonly ok: false; readonly missingFields: string[]; readonly missingTarget: boolean } {
  const target = (options.customTarget ?? defaultStoreTarget(entry)).trim()
  const missingTarget =
    entry.transport === "remote" ? !URL.canParse(target) : parseCommandLine(target).length === 0

  const missingFields = entry.fields.flatMap((field) => {
    if (!field.required) return []
    const value = options.values.get(field.key)?.trim() ?? ""

    return value.length === 0 ? [field.key] : []
  })

  if (missingTarget || missingFields.length > 0) return { ok: false, missingFields, missingTarget }

  return { ok: true }
}

/** Build the runtime MCP server configuration from a store template and user-entered values. */
export function buildStoreServerConfig(
  entry: PluginStoreEntry,
  options: {
    readonly values: ReadonlyMap<string, string>
    readonly customTarget?: string
  },
): ExperimentalMcpAddInput["config"] {
  const target = (options.customTarget ?? defaultStoreTarget(entry)).trim()

  if (entry.transport === "remote") {
    const headerPairs = entry.fields.flatMap((field): StoreKeyValuePair[] => {
      if (field.target !== "header") return []
      const raw = options.values.get(field.key)?.trim() ?? ""

      if (!raw) return []

      const name = field.headerName ?? field.key
      const prefix = field.tokenPrefix ?? ""
      const value = prefix && !raw.toLowerCase().startsWith(prefix.toLowerCase()) ? `${prefix}${raw}` : raw

      return [{ key: name, value }]
    })

    const hasExplicitAuth = headerPairs.some((pair) => pair.key.toLowerCase() === "authorization")
    const headers =
      headerPairs.length > 0
        ? Object.fromEntries(headerPairs.map((pair): readonly [string, string] => [pair.key, pair.value]))
        : undefined

    if (headers && hasExplicitAuth) return { type: "remote", url: target, headers, oauth: false }

    if (headers) return { type: "remote", url: target, headers }

    return { type: "remote", url: target }
  }

  const baseCommand = parseCommandLine(target)
  const positionalArgs = entry.fields.flatMap((field) => {
    if (field.target !== "arg") return []
    const value = options.values.get(field.key)?.trim() ?? ""

    return value ? [value] : []
  })
  const command = [...baseCommand, ...positionalArgs]

  const envPairs = entry.fields.flatMap((field): StoreKeyValuePair[] => {
    if (field.target !== "env") return []
    const value = options.values.get(field.key)?.trim() ?? ""

    return value ? [{ key: field.key, value }] : []
  })

  const environment =
    envPairs.length > 0
      ? Object.fromEntries(envPairs.map((pair): readonly [string, string] => [pair.key, pair.value]))
      : undefined

  return environment ? { type: "local", command, environment } : { type: "local", command }
}

/** Extract field values and custom target string from a saved configuration for the edit dialog. */
export function extractFormDefaults(entry: PluginStoreEntry, saved: SavedStoreServer | undefined): {
  readonly target: string
  readonly values: Map<string, string>
} {
  const values = new Map<string, string>()

  if (!saved) return { target: defaultStoreTarget(entry), values }

  if (saved.transport === "remote") {
    const headerLookup = new Map(
      (saved.headers ?? []).map((pair): readonly [string, string] => [pair.key.toLowerCase(), pair.value]),
    )

    entry.fields.forEach((field) => {
      if (field.target !== "header") return
      const name = (field.headerName ?? field.key).toLowerCase()
      const current = headerLookup.get(name)

      if (!current) return

      const prefix = field.tokenPrefix ?? ""
      const trimmed =
        prefix && current.toLowerCase().startsWith(prefix.toLowerCase()) ? current.slice(prefix.length) : current
      values.set(field.key, trimmed)
    })

    return { target: saved.url ?? defaultStoreTarget(entry), values }
  }

  const envLookup = new Map((saved.environment ?? []).map((pair): readonly [string, string] => [pair.key, pair.value]))

  entry.fields.forEach((field) => {
    if (field.target !== "env") return
    const current = envLookup.get(field.key)

    if (current) values.set(field.key, current)
  })

  const argFields = entry.fields.filter((field) => field.target === "arg")
  const fullCommand = saved.command ?? [...(entry.command ?? [])]
  const splitIndex = Math.max(0, fullCommand.length - argFields.length)

  if (argFields.length > 0 && fullCommand.length > (entry.command?.length ?? 0)) {
    argFields.forEach((field, index) => {
      const argValue = fullCommand[splitIndex + index]

      if (argValue) values.set(field.key, argValue)
    })

    return { target: formatCommandLine(fullCommand.slice(0, splitIndex)), values }
  }

  return { target: formatCommandLine(fullCommand), values }
}

/** Serialize an `ExperimentalMcpAddInput["config"]` into persistence-safe storage shape. */
export function toSavedStoreServer(
  id: string,
  config: ExperimentalMcpAddInput["config"],
  updatedAt = Date.now(),
): SavedStoreServer {
  if (config.type === "remote") {
    const headers = config.headers
      ? Object.entries(config.headers).map(([key, value]) => ({ key, value }))
      : undefined
    const oauthDisabled = config.oauth === false ? true : undefined

    if (headers && oauthDisabled) return { id, transport: "remote", url: config.url, headers, oauthDisabled, updatedAt }

    if (headers) return { id, transport: "remote", url: config.url, headers, updatedAt }

    if (oauthDisabled) return { id, transport: "remote", url: config.url, oauthDisabled, updatedAt }

    return { id, transport: "remote", url: config.url, updatedAt }
  }

  const environment = config.environment
    ? Object.entries(config.environment).map(([key, value]) => ({ key, value }))
    : undefined

  return environment
    ? { id, transport: "local", command: [...config.command], environment, updatedAt }
    : { id, transport: "local", command: [...config.command], updatedAt }
}

/** Convert a persisted store entry back into a server MCP configuration payload. */
export function fromSavedStoreServer(saved: SavedStoreServer): ExperimentalMcpAddInput["config"] {
  if (saved.transport === "remote") {
    const url = saved.url ?? ""
    const headers =
      saved.headers && saved.headers.length > 0
        ? Object.fromEntries(saved.headers.map((pair): readonly [string, string] => [pair.key, pair.value]))
        : undefined

    if (headers && saved.oauthDisabled) return { type: "remote", url, headers, oauth: false }

    if (headers) return { type: "remote", url, headers }

    if (saved.oauthDisabled) return { type: "remote", url, oauth: false }

    return { type: "remote", url }
  }

  const command = [...(saved.command ?? [])]
  const environment =
    saved.environment && saved.environment.length > 0
      ? Object.fromEntries(saved.environment.map((pair): readonly [string, string] => [pair.key, pair.value]))
      : undefined

  return environment ? { type: "local", command, environment } : { type: "local", command }
}

/** Insert or replace a saved store server record cleanly without mutating input arrays. */
export function upsertSavedStoreServer(
  servers: ReadonlyArray<SavedStoreServer>,
  entry: SavedStoreServer,
): SavedStoreServer[] {
  return [...servers.filter((item) => item.id !== entry.id), entry]
}

/** Remove a saved store server record by ID cleanly. */
export function removeSavedStoreServer(
  servers: ReadonlyArray<SavedStoreServer>,
  id: string,
): SavedStoreServer[] {
  return servers.filter((item) => item.id !== id)
}

export type PluginStoreServerApi = {
  readonly experimental: {
    readonly mcp: {
      readonly add: (input: ExperimentalMcpAddInput) => Promise<void>
      readonly remove: (input: { readonly server: string; readonly location?: { readonly directory?: string } }) => Promise<void>
    }
  }
}

export type PluginStoreDataSync = {
  readonly location: {
    readonly mcp: {
      readonly server: {
        readonly list: (location?: { readonly directory: string }) => McpServer[] | undefined
        readonly invalidate: (location?: { readonly directory: string }) => void
        readonly sync: (location?: { readonly directory: string }) => Promise<void>
      }
    }
  }
}

/** Install or update an integration on the active server and refresh the synced MCP list. */
export async function installStoreEntry(input: {
  readonly api: PluginStoreServerApi
  readonly data: PluginStoreDataSync
  readonly location: { readonly directory: string }
  readonly serverId: string
  readonly config: ExperimentalMcpAddInput["config"]
}): Promise<McpServer | undefined> {
  await input.api.experimental.mcp.add({
    server: input.serverId,
    location: input.location,
    config: input.config,
  })
  input.data.location.mcp.server.invalidate(input.location)
  await input.data.location.mcp.server.sync(input.location)
  const servers = input.data.location.mcp.server.list(input.location) ?? []

  return servers.find((item) => item.name === input.serverId)
}

/** Disconnect and remove an integration from the active server and refresh the synced MCP list. */
export async function uninstallStoreEntry(input: {
  readonly api: PluginStoreServerApi
  readonly data: PluginStoreDataSync
  readonly location: { readonly directory: string }
  readonly serverId: string
}): Promise<void> {
  await input.api.experimental.mcp.remove({
    server: input.serverId,
    location: input.location,
  })
  input.data.location.mcp.server.invalidate(input.location)
  await input.data.location.mcp.server.sync(input.location)
}

/** Re-register saved Plugin Store servers after a restart when they are not yet active on the server. */
export async function syncPersistedStoreServers(input: {
  readonly saved: ReadonlyArray<SavedStoreServer>
  readonly activeNames: ReadonlyArray<string>
  readonly location: { readonly directory: string }
  readonly api: PluginStoreServerApi
  readonly data: PluginStoreDataSync
}): Promise<number> {
  if (input.saved.length === 0) return 0

  const existing = new Set(input.activeNames)
  const missing = input.saved.filter((item) => !existing.has(item.id))

  if (missing.length === 0) return 0

  await Promise.allSettled(
    missing.map((item) =>
      input.api.experimental.mcp.add({
        server: item.id,
        location: input.location,
        config: fromSavedStoreServer(item),
      }),
    ),
  )

  input.data.location.mcp.server.invalidate(input.location)
  await input.data.location.mcp.server.sync(input.location).catch(() => undefined)

  return missing.length
}

/** Create server-global persisted storage for Plugin Store installations. */
export function createPluginStorePersistence(scope: ServerScope) {
  return persisted(Persist.serverGlobal(scope, "settings-v2.plugin-store"), PluginStorePersistenceSchema, {
    servers: [],
  })
}
