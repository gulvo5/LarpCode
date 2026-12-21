// Outbound egress data plane: wraps `fetch` so every request through `httpFetch` / `httpClient`
// can route through the active exit pool with sticky/rotate/random selection, header spoofing,
// and strict tier separation (never failing over from encrypted tunnels to public proxies).

export type Fetch = (input: Request | string | URL, init?: RequestInit) => Promise<Response>

export type EgressTier = "encrypted" | "public" | "custom"
export type EgressProvider = "tor" | "warp" | "psiphon" | "lantern" | "i2p" | "vpngate" | "ipv6" | "custom"
export type EgressStrategy = "sticky" | "rotate" | "random"

export interface EgressProxy {
  readonly url: string
  readonly label: string
  readonly tier: EgressTier
  readonly provider?: EgressProvider
  readonly weight: number
  readonly healthy: boolean
  /** Warm backup exit kept ready for manual switching; never auto-selected on failover. */
  readonly standby?: boolean
}

export interface EgressSpoofState {
  readonly enabled: boolean
  readonly userAgent: string | null
  readonly userAgents: readonly string[]
  readonly acceptLanguage: string
  readonly fingerprintPresets: readonly EgressFingerprintPreset[]
}

export type EgressQuotaState = "ok" | "cooling" | "spent"

/** Last observed x-ratelimit header values for a host, used to adapt pacing and predict quota exhaustion. */
export interface EgressHostRateLimit {
  readonly limit: number
  readonly remaining: number | null
  /** Absolute deadline the host resets its quota at, when the header carries one. */
  readonly resetAt: number | null
  readonly at: number
}

/** One account token's rotation state: its slot and when its rate-limit cooldown ends, if any. */
export interface EgressAccountTokenState {
  readonly index: number
  readonly quotaUntil: number | null
  /** Consecutive 429s this token took without a usable retry-after hint; drives the escalating default cooldown. */
  readonly strikes: number
}

/** A fingerprint preset: a browser family + OS to emulate when rotating identity headers. */
export type EgressFingerprintPreset = "chrome" | "firefox" | "safari" | "edge" | "chrome-android" | "safari-ios"

export interface EgressFingerprint {
  readonly userAgent: string
  readonly accept: string
  readonly acceptLanguage: string
  readonly acceptEncoding: string
  readonly secChUa: string
  readonly secChUaMobile: string
  readonly secChUaPlatform: string
  readonly secFetchSite: string
  readonly secFetchMode: string
  readonly secFetchDest: string
}

export const FINGERPRINT_PRESETS: Record<EgressFingerprintPreset, EgressFingerprint[]> = {
  chrome: [
    {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
      acceptLanguage: "en-US,en;q=0.9",
      acceptEncoding: "gzip, deflate, br",
      secChUa: '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      secChUaMobile: "?0",
      secChUaPlatform: '"Windows"',
      secFetchSite: "none",
      secFetchMode: "navigate",
      secFetchDest: "document",
    },
    {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
      acceptLanguage: "en-US,en;q=0.9",
      acceptEncoding: "gzip, deflate, br",
      secChUa: '"Google Chrome";v="130", "Chromium";v="130", "Not_A Brand";v="24"',
      secChUaMobile: "?0",
      secChUaPlatform: '"Windows"',
      secFetchSite: "none",
      secFetchMode: "navigate",
      secFetchDest: "document",
    },
  ],
  firefox: [
    {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      acceptLanguage: "en-US,en;q=0.5",
      acceptEncoding: "gzip, deflate, br",
      secChUa: "",
      secChUaMobile: "",
      secChUaPlatform: "",
      secFetchSite: "none",
      secFetchMode: "navigate",
      secFetchDest: "document",
    },
    {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      acceptLanguage: "en-US,en;q=0.5",
      acceptEncoding: "gzip, deflate, br",
      secChUa: "",
      secChUaMobile: "",
      secChUaPlatform: "",
      secFetchSite: "none",
      secFetchMode: "navigate",
      secFetchDest: "document",
    },
  ],
  safari: [
    {
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      acceptLanguage: "en-US,en;q=0.9",
      acceptEncoding: "gzip, deflate, br",
      secChUa: "",
      secChUaMobile: "",
      secChUaPlatform: "",
      secFetchSite: "none",
      secFetchMode: "navigate",
      secFetchDest: "document",
    },
  ],
  edge: [
    {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
      acceptLanguage: "en-US,en;q=0.9",
      acceptEncoding: "gzip, deflate, br",
      secChUa: '"Microsoft Edge";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      secChUaMobile: "?0",
      secChUaPlatform: '"Windows"',
      secFetchSite: "none",
      secFetchMode: "navigate",
      secFetchDest: "document",
    },
  ],
  "chrome-android": [
    {
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
      acceptLanguage: "en-US,en;q=0.9",
      acceptEncoding: "gzip, deflate, br",
      secChUa: '"Chromium";v="131", "Android WebView";v="131", "Not:A-Brand";v="24"',
      secChUaMobile: "?1",
      secChUaPlatform: '"Android"',
      secFetchSite: "none",
      secFetchMode: "navigate",
      secFetchDest: "document",
    },
  ],
  "safari-ios": [
    {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      acceptLanguage: "en-US,en;q=0.9",
      acceptEncoding: "gzip, deflate, br",
      secChUa: "",
      secChUaMobile: "",
      secChUaPlatform: "",
      secFetchSite: "none",
      secFetchMode: "navigate",
      secFetchDest: "document",
    },
  ],
}

export interface EgressProxyStats {
  readonly label: string
  readonly attempts: number
  readonly failures: number
  readonly quotaState: EgressQuotaState
  readonly quotaUntil: number | null
}

export interface EgressStats {
  readonly attempts: number
  readonly failures: number
  readonly failovers: number
  readonly proxies: readonly EgressProxyStats[]
}

/** One host's observed rate-limit state plus the adaptive pacing gap learned from it. */
export interface EgressHostRateLimitState {
  readonly host: string
  readonly pacingMs: number
  readonly limit: number
  readonly remaining: number | null
  readonly resetAt: number | null
  readonly at: number
}

export interface EgressSnapshot {
  readonly enabled: boolean
  readonly active: string | null
  readonly activeTier: EgressTier | null
  readonly activeProvider: EgressProvider | null
  readonly strategy: EgressStrategy
  readonly proxies: readonly EgressProxy[]
  readonly spoof: EgressSpoofState
  readonly stickyTTL: number
  readonly maxAttempts: number
  readonly hostPacingMs: number
  readonly circuitThreshold: number
  readonly circuitCooldownMs: number
  readonly rateLimits: readonly EgressHostRateLimitState[]
  readonly stats: EgressStats
  readonly accounts: readonly EgressAccountTokenState[]
}

export interface EgressConfig {
  readonly strategy?: EgressStrategy
  readonly stickyTTL?: number
  readonly maxAttempts?: number
  readonly jitterMin?: number
  readonly jitterMax?: number
  readonly accountTokens?: readonly string[]
  /** Minimum milliseconds between two requests to the same host; 0 disables per-host pacing. */
  readonly hostPacingMs?: number
  /** Consecutive host failures that open the per-host circuit breaker. */
  readonly circuitThreshold?: number
  /** How long a tripped per-host circuit stays open before a probe is allowed through again. */
  readonly circuitCooldownMs?: number
  readonly spoof?: {
    readonly enabled?: boolean
    readonly userAgent?: string | null
    readonly acceptLanguage?: string
    readonly userAgents?: readonly string[]
    readonly fingerprintPresets?: readonly EgressFingerprintPreset[]
  }
}

/** Account token cooldown bounds, mirroring the credential rotation cooldowns. */
const DEFAULT_ACCOUNT_COOLDOWN_MS = 60_000
const MAX_ACCOUNT_COOLDOWN_MS = 15 * 60_000
/** When 429s arrive without a usable retry-after hint, each strike on the same token multiplies the default wait. */
const ESCALATION_STEPS = [1, 2, 5, 10]
/** Per-host circuit breaker defaults: five straight failures trip it, and it stays open for a minute. */
const DEFAULT_CIRCUIT_THRESHOLD = 5
const DEFAULT_CIRCUIT_COOLDOWN_MS = 60_000
/** Default per-host pacing gap; spreads bursts of same-host requests to stay under rate limits. */
const DEFAULT_HOST_PACING_MS = 300
/** Bounds for the adaptive per-host pacing multiplier derived from observed x-ratelimit headers. */
const MIN_ADAPTIVE_PACING_MS = 50
const MAX_ADAPTIVE_PACING_MS = 5_000
/** When a host reports this little remaining quota, its pacing tightens toward the observed limit window. */
const LOW_REMAINING_RATIO = 0.2

const DEFAULT_USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
]

const HOP_ADDRESS_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
  "true-client-ip",
  "cf-connecting-ip",
  "cf-ray",
  "x-client-ip",
  "x-originating-ip",
  "x-cluster-client-ip",
  "client-ip",
  "forwarded",
  "via",
]

const FAILOVER_STATUSES = new Set([407, 429, 502, 503, 504])

/** Reads a numeric rate-limit header value under any of the given names. */
function readRateLimit(headers: Headers, names: readonly string[]): number | undefined {
  for (const name of names) {
    const raw = headers.get(name)
    if (!raw) continue
    const value = Number(raw)
    if (Number.isFinite(value)) return value
  }
  return undefined
}

/**
 * Parses x-ratelimit-* headers into an observed limit snapshot. Understands the plain scheme
 * (x-ratelimit-limit/-remaining/-reset) and the suffixed scheme (x-ratelimit-limit-requests, ...).
 * A reset value is epoch milliseconds, epoch seconds, or a relative delta in seconds; the
 * magnitude disambiguates. Returns undefined when the host exposes no usable limit.
 */
function parseRateLimit(headers: Headers): EgressHostRateLimit | undefined {
  const limit = readRateLimit(headers, ["x-ratelimit-limit", "x-ratelimit-limit-requests"])
  if (limit === undefined || limit <= 0) return undefined
  const remaining = readRateLimit(headers, ["x-ratelimit-remaining", "x-ratelimit-remaining-requests"])
  const reset = readRateLimit(headers, ["x-ratelimit-reset", "x-ratelimit-reset-requests"])
  let resetAt: number | null = null
  if (reset !== undefined && reset > 0) {
    if (reset > 1e12) resetAt = reset
    else if (reset > 1e9) resetAt = reset * 1000
    else resetAt = Date.now() + reset * 1000
  }
  return { limit, remaining: remaining ?? null, resetAt, at: Date.now() }
}

function shouldBypass(hostname: string, noProxyEnv?: string): boolean {
  const lower = hostname.toLowerCase()
  if (lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]") return true
  if (!noProxyEnv) return false
  for (const raw of noProxyEnv.split(",")) {
    const entry = raw.trim().toLowerCase()
    if (!entry) continue
    if (entry === "*") return true
    if (entry.startsWith(".") ? lower.endsWith(entry) || lower === entry.slice(1) : lower === entry || lower.endsWith(`.${entry}`)) {
      return true
    }
  }
  return false
}

export class EgressRouter {
  private proxies = new Map<string, EgressProxy>()
  private counters = new Map<string, { attempts: number; failures: number; quotaUntil: number | null }>()
  private stickyByHost = new Map<string, { url: string; expiresAt: number }>()
  private activeUrl: string | null = null
  private activeTier: EgressTier | null = null
  private activeProvider: EgressProvider | null = null
  private strategy: EgressStrategy = "sticky"
  private stickyTTL = 300_000
  private maxAttempts = 3
  private rotateCursor = 0
  private uaCursor = 0
  private fpCursor = 0
  private sessionCounter = 0
  private totalAttempts = 0
  private totalFailures = 0
  private totalFailovers = 0
  private onFailover?: (info: { from: EgressProxy; to?: EgressProxy; status: number }) => void
  private spoof: EgressSpoofState = {
    enabled: true,
    userAgent: null,
    userAgents: DEFAULT_USER_AGENTS,
    acceptLanguage: "en-US,en;q=0.9",
    fingerprintPresets: ["chrome", "firefox", "safari", "edge"],
  }
  private jitterMin = 0
  private jitterMax = 0
  private accountTokens: string[] = []
  private accountIndex = 0
  /** When each account token's rate-limit cooldown ends; a token past its cooldown is eligible again. */
  private accountCooldownUntil: number[] = []
  /** Consecutive 429s per token slot without a usable retry-after hint; cleared on a non-429 response. */
  private accountStrikes: number[] = []
  /** Last time each target host was sent through an exit; enforces the per-host pacing gap. */
  private hostLastRequestAt = new Map<string, number>()
  /** Per-host circuit breaker: consecutive failure count and, once tripped, the deadline to stop probing it. */
  private hostCircuit = new Map<string, { failures: number; openUntil: number }>()
  /** Last observed x-ratelimit headers per host; drives adaptive pacing and predictive token cooling. */
  private hostRateLimit = new Map<string, EgressHostRateLimit>()
  /** Learned per-host pacing multipliers; 1 means the host follows the default pacing gap. */
  private hostPacingFactor = new Map<string, number>()
  private hostPacingMs = DEFAULT_HOST_PACING_MS
  private circuitThreshold = DEFAULT_CIRCUIT_THRESHOLD
  private circuitCooldownMs = DEFAULT_CIRCUIT_COOLDOWN_MS

  setOnFailover(listener: ((info: { from: EgressProxy; to?: EgressProxy; status: number }) => void) | undefined) {
    this.onFailover = listener
  }

  snapshot(): EgressSnapshot {
    return {
      enabled: this.activeUrl !== null,
      active: this.activeUrl,
      activeTier: this.activeTier,
      activeProvider: this.activeProvider,
      strategy: this.strategy,
      proxies: [...this.proxies.values()],
      spoof: this.spoof,
      stickyTTL: this.stickyTTL,
      maxAttempts: this.maxAttempts,
      hostPacingMs: this.hostPacingMs,
      circuitThreshold: this.circuitThreshold,
      circuitCooldownMs: this.circuitCooldownMs,
      rateLimits: [...this.hostRateLimit.entries()].map(([host, observed]) => ({
        host,
        pacingMs: this.effectiveHostPacingMs(host),
        limit: observed.limit,
        remaining: observed.remaining,
        resetAt: observed.resetAt,
        at: observed.at,
      })),
      stats: {
        attempts: this.totalAttempts,
        failures: this.totalFailures,
        failovers: this.totalFailovers,
        proxies: [...this.proxies.values()].map((proxy) => {
          const stat = this.counters.get(proxy.url)
          const until = stat?.quotaUntil && stat.quotaUntil > Date.now() ? stat.quotaUntil : null
          const quotaState: EgressQuotaState = !until
            ? "ok"
            : until - Date.now() > 60_000
              ? "spent"
              : "cooling"
          return {
            label: proxy.label,
            attempts: stat?.attempts ?? 0,
            failures: stat?.failures ?? 0,
            quotaState,
            quotaUntil: until,
          }
        }),
      },
      accounts: this.accountTokens.map((_token, index) => {
        const until = this.accountCooldownUntil[index]
        return {
          index,
          quotaUntil: until !== undefined && until > Date.now() ? until : null,
          strikes: this.accountStrikes[index] ?? 0,
        }
      }),
    }
  }

  upsertProxy(proxy: EgressProxy) {
    this.proxies.set(proxy.url, proxy)
  }

  removeProxy(url: string) {
    this.proxies.delete(url)
    for (const [host, entry] of this.stickyByHost) {
      if (entry.url === url) this.stickyByHost.delete(host)
    }
    if (this.activeUrl === url) {
      const fallback = this.candidatesForTier(this.activeTier)[0]
      this.activeUrl = fallback?.url ?? null
      this.activeTier = fallback?.tier ?? null
      this.activeProvider = fallback?.provider ?? null
    }
  }

  setActive(url: string | null, tier: EgressTier | null, provider: EgressProvider | null) {
    this.activeUrl = url
    this.activeTier = tier
    this.activeProvider = provider
    this.stickyByHost.clear()
  }

  configure(config: EgressConfig) {
    if (config.strategy) {
      this.strategy = config.strategy
      this.stickyByHost.clear()
    }
    if (typeof config.stickyTTL === "number" && config.stickyTTL >= 0) {
      this.stickyTTL = config.stickyTTL
      this.stickyByHost.clear()
    }
    if (typeof config.maxAttempts === "number" && config.maxAttempts >= 1) {
      this.maxAttempts = config.maxAttempts
    }
    if (typeof config.hostPacingMs === "number" && Number.isFinite(config.hostPacingMs) && config.hostPacingMs >= 0) {
      this.hostPacingMs = config.hostPacingMs
    }
    if (typeof config.circuitThreshold === "number" && Number.isFinite(config.circuitThreshold) && config.circuitThreshold >= 1) {
      this.circuitThreshold = Math.floor(config.circuitThreshold)
    }
    if (typeof config.circuitCooldownMs === "number" && Number.isFinite(config.circuitCooldownMs) && config.circuitCooldownMs >= 0) {
      this.circuitCooldownMs = config.circuitCooldownMs
    }
    if (config.spoof) {
      this.spoof = {
        enabled: config.spoof.enabled ?? this.spoof.enabled,
        userAgent: config.spoof.userAgent === undefined ? this.spoof.userAgent : config.spoof.userAgent,
        userAgents: config.spoof.userAgents ?? this.spoof.userAgents,
        acceptLanguage: config.spoof.acceptLanguage ?? this.spoof.acceptLanguage,
        fingerprintPresets: config.spoof.fingerprintPresets ?? this.spoof.fingerprintPresets,
      }
    }
    if (typeof config.jitterMin === "number" && Number.isFinite(config.jitterMin) && config.jitterMin >= 0) {
      this.jitterMin = config.jitterMin
    }
    if (typeof config.jitterMax === "number" && Number.isFinite(config.jitterMax) && config.jitterMax >= 0) {
      this.jitterMax = config.jitterMax
    }
    if (this.jitterMax < this.jitterMin) {
      this.jitterMax = this.jitterMin
    }
    if (config.accountTokens !== undefined) {
      const next = [...config.accountTokens]
      const previous = new Map<string, number>()
      const previousStrikes = new Map<string, number>()
      const now = Date.now()
      this.accountTokens.forEach((token, idx) => {
        const until = this.accountCooldownUntil[idx] ?? 0
        if (until > now) previous.set(token, Math.max(previous.get(token) ?? 0, until))
        const strikes = this.accountStrikes[idx] ?? 0
        if (strikes > 0) previousStrikes.set(token, Math.max(previousStrikes.get(token) ?? 0, strikes))
      })
      const sameOrder =
        next.length === this.accountTokens.length && next.every((token, idx) => token === this.accountTokens[idx])
      this.accountTokens = next
      if (!sameOrder) this.accountIndex = 0
      this.accountCooldownUntil = next.map((token) => previous.get(token) ?? 0)
      this.accountStrikes = next.map((token) => previousStrikes.get(token) ?? 0)
    }
  }

  clear() {
    this.proxies.clear()
    this.counters.clear()
    this.stickyByHost.clear()
    this.activeUrl = null
    this.activeTier = null
    this.activeProvider = null
    this.totalAttempts = 0
    this.totalFailures = 0
    this.totalFailovers = 0
    this.accountCooldownUntil = []
    this.accountStrikes = []
    this.hostLastRequestAt.clear()
    this.hostCircuit.clear()
    this.hostRateLimit.clear()
    this.hostPacingFactor.clear()
  }

  recordProbe(url: string | null, ok: boolean) {
    this.totalAttempts++
    if (!url) {
      if (!ok) this.totalFailures++
      return
    }
    const stat = this.counters.get(url) ?? { attempts: 0, failures: 0, quotaUntil: null }
    stat.attempts++
    if (!ok) {
      stat.failures++
      this.totalFailures++
    }
    this.counters.set(url, stat)
  }

  private candidatesForTier(tier: EgressTier | null): EgressProxy[] {
    if (!tier) return []
    return [...this.proxies.values()].filter((p) => {
      if (p.tier !== tier || !p.healthy || p.standby) return false
      // Keep encrypted failover locked to the active provider (e.g. warp + warp-2..4);
      // backup/standby providers are for manual switching only.
      if (tier === "encrypted" && this.activeProvider && p.provider && p.provider !== this.activeProvider) {
        return false
      }
      return true
    })
  }

  private pickExit(host: string, attempted: Set<string>): EgressProxy | undefined {
    // Strict tier separation: never cross from encrypted -> public on failover.
    const pool = this.candidatesForTier(this.activeTier).filter((p) => !attempted.has(p.url))
    if (pool.length === 0) return undefined

    if (this.strategy === "sticky") {
      const now = Date.now()
      const pinned = this.stickyByHost.get(host)
      if (pinned && pinned.expiresAt > now && !attempted.has(pinned.url)) {
        const match = pool.find((p) => p.url === pinned.url)
        if (match) return match
      }
      const activeMatch = this.activeUrl ? pool.find((p) => p.url === this.activeUrl) : undefined
      const chosen = activeMatch ?? pool[0]!
      this.stickyByHost.set(host, { url: chosen.url, expiresAt: now + this.stickyTTL })
      return chosen
    }

    if (this.strategy === "random") {
      const totalWeight = pool.reduce((sum, p) => sum + Math.max(1, p.weight), 0)
      let roll = Math.random() * totalWeight
      for (const item of pool) {
        roll -= Math.max(1, item.weight)
        if (roll <= 0) return item
      }
      return pool[0]
    }

    const chosen = pool[this.rotateCursor % pool.length]!
    this.rotateCursor++
    return chosen
  }

  private applySpoofHeaders(init?: RequestInit): Headers {
    const headers = new Headers(init?.headers)
    if (!this.spoof.enabled) return headers
    for (const key of HOP_ADDRESS_HEADERS) headers.delete(key)

    // Check if fingerprint presets are enabled and available
    const presets = this.spoof.fingerprintPresets ?? []
    const hasPresets = presets.length > 0

    if (hasPresets) {
      // Rotate through fingerprints using fpCursor
      const presetList = presets.flatMap((name) => FINGERPRINT_PRESETS[name] ?? [])
      if (presetList.length > 0) {
        const fingerprint = presetList[this.fpCursor++ % presetList.length]

        // Apply all fingerprint headers
        if (fingerprint?.userAgent && !headers.has("user-agent")) {
          headers.set("user-agent", fingerprint.userAgent)
        }
        if (fingerprint?.accept && !headers.has("accept")) {
          headers.set("accept", fingerprint.accept)
        }
        if (fingerprint?.acceptLanguage && !headers.has("accept-language")) {
          headers.set("accept-language", fingerprint.acceptLanguage)
        }
        if (fingerprint?.acceptEncoding && !headers.has("accept-encoding")) {
          headers.set("accept-encoding", fingerprint.acceptEncoding)
        }
        if (fingerprint?.secChUa && !headers.has("sec-ch-ua")) {
          headers.set("sec-ch-ua", fingerprint.secChUa)
        }
        if (fingerprint?.secChUaMobile && !headers.has("sec-ch-ua-mobile")) {
          headers.set("sec-ch-ua-mobile", fingerprint.secChUaMobile)
        }
        if (fingerprint?.secChUaPlatform && !headers.has("sec-ch-ua-platform")) {
          headers.set("sec-ch-ua-platform", fingerprint.secChUaPlatform)
        }
        if (fingerprint?.secFetchSite && !headers.has("sec-fetch-site")) {
          headers.set("sec-fetch-site", fingerprint.secFetchSite)
        }
        if (fingerprint?.secFetchMode && !headers.has("sec-fetch-mode")) {
          headers.set("sec-fetch-mode", fingerprint.secFetchMode)
        }
        if (fingerprint?.secFetchDest && !headers.has("sec-fetch-dest")) {
          headers.set("sec-fetch-dest", fingerprint.secFetchDest)
        }

        // Skip legacy UA rotation when using fingerprints
        return headers
      }
    }

    // Fallback to legacy UA rotation
    const ua =
      this.spoof.userAgent ??
      this.spoof.userAgents[this.uaCursor++ % Math.max(1, this.spoof.userAgents.length)] ??
      DEFAULT_USER_AGENTS[0]!
    if (!headers.has("user-agent")) headers.set("user-agent", ua)
    if (!headers.has("accept-language")) headers.set("accept-language", this.spoof.acceptLanguage)
    return headers
  }

  private isolateUrl(exit: EgressProxy, headers: Headers): string {
    // Tor HTTPTunnelPort has IsolateSOCKSAuth enabled: passing the session ID as proxy
    // credentials gives each concurrent chat its own isolated Tor exit circuit.
    if (exit.provider !== "tor") return exit.url
    const sessionId = headers.get("x-opencode-session") ?? headers.get("x-opencode-session-id")
    if (!sessionId) return exit.url
    try {
      const parsed = new URL(exit.url)
      if (!parsed.username) {
        parsed.username = encodeURIComponent(sessionId.slice(0, 64))
        parsed.password = "ivy"
      }
      return parsed.toString().replace(/\/$/, "")
    } catch {
      return exit.url
    }
  }

  quotaStateFor(url: string | null): EgressQuotaState {
    if (!url) return "ok"
    const stat = this.counters.get(url)
    const until = stat?.quotaUntil && stat.quotaUntil > Date.now() ? stat.quotaUntil : null
    if (!until) return "ok"
    return until - Date.now() > 60_000 ? "spent" : "cooling"
  }

  // Generate a fresh session ID for each chat (UUID v4-like)
  private rotateSession(): string {
    this.sessionCounter++
    const ts = Date.now().toString(36)
    const rnd = Math.random().toString(36).slice(2, 10)
    return `ses_${ts}_${rnd}_${this.sessionCounter}`
  }

  // Apply jitter delay before sending a request
  private async applyJitter(): Promise<void> {
    const min = Math.min(this.jitterMin, this.jitterMax)
    const max = Math.max(this.jitterMin, this.jitterMax)
    if (max <= 0) return
    const delay = min + Math.random() * (max - min)
    if (delay <= 0) return
    await new Promise<void>((resolve) => setTimeout(resolve, delay))
  }

  /**
   * Spacing guard for same-host bursts: reserves the next slot so concurrent callers serialize behind
   * the pacing gap instead of all waking at the same instant. A no-op while pacing is disabled.
   * The gap adapts per host from observed x-ratelimit headers via {@link effectiveHostPacingMs}.
   */
  private async applyHostPacing(host: string): Promise<void> {
    const gap = this.effectiveHostPacingMs(host)
    if (gap <= 0) return
    const now = Date.now()
    const slot = Math.max(now, (this.hostLastRequestAt.get(host) ?? 0) + gap)
    this.hostLastRequestAt.set(host, slot)
    const wait = slot - now
    if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait))
  }

  /** True while the host's circuit is open: requests go direct instead of through a failing exit. */
  private isHostCircuitOpen(host: string): boolean {
    const circuit = this.hostCircuit.get(host)
    return circuit !== undefined && circuit.openUntil > Date.now()
  }

  /** Counts a failure toward the breaker; enough consecutive failures trip the circuit open for the cooldown window. */
  private recordHostFailure(host: string) {
    const circuit = this.hostCircuit.get(host) ?? { failures: 0, openUntil: 0 }
    circuit.failures++
    if (circuit.failures >= this.circuitThreshold) {
      circuit.openUntil = Date.now() + this.circuitCooldownMs
      circuit.failures = 0
    }
    this.hostCircuit.set(host, circuit)
  }

  /** A clean response clears the host's failure streak and any open circuit. */
  private recordHostSuccess(host: string) {
    this.hostCircuit.delete(host)
  }

  /** The pacing gap for a host after the learned adaptive factor, clamped to sane bounds. */
  private effectiveHostPacingMs(host: string): number {
    if (this.hostPacingMs <= 0) return 0
    const factor = this.hostPacingFactor.get(host) ?? 1
    return Math.min(MAX_ADAPTIVE_PACING_MS, Math.max(MIN_ADAPTIVE_PACING_MS, this.hostPacingMs * factor))
  }

  /**
   * Learns from observed x-ratelimit headers. A nearly-spent quota tightens the host's pacing
   * (the factor grows so requests spread toward the reset window); a healthy quota relaxes it back.
   * A token that reports zero remaining quota is cooled until its reset ahead of any 429.
   */
  private observeRateLimit(host: string, observed: EgressHostRateLimit, accountIndex: number | null) {
    this.hostRateLimit.set(host, observed)
    if (observed.remaining !== null) {
      const ratio = observed.remaining / observed.limit
      const factor = this.hostPacingFactor.get(host) ?? 1
      if (ratio <= LOW_REMAINING_RATIO) {
        this.hostPacingFactor.set(host, Math.min(factor * 2, 64))
      } else if (ratio >= 0.5) {
        this.hostPacingFactor.set(host, Math.max(1, factor / 1.5))
      }
    }
    if (accountIndex === null || observed.remaining === null || observed.remaining > 0) return
    const until = Math.min(
      observed.resetAt ?? Date.now() + DEFAULT_ACCOUNT_COOLDOWN_MS,
      Date.now() + MAX_ACCOUNT_COOLDOWN_MS,
    )
    this.accountCooldownUntil[accountIndex] = Math.max(this.accountCooldownUntil[accountIndex] ?? 0, until)
  }

  // Get the next account token in rotation, skipping tokens cooling down from a 429.
  // Returns the slot's index so the caller can cool that token down when the request is rate limited.
  private nextAccountToken(): number | null {
    if (this.accountTokens.length === 0) return null
    const now = Date.now()
    for (let step = 0; step < this.accountTokens.length; step++) {
      const index = (this.accountIndex + step) % this.accountTokens.length
      if ((this.accountCooldownUntil[index] ?? 0) <= now) {
        this.accountIndex = index + 1
        return index
      }
    }
    // Every token is cooling; use the one that recovers soonest.
    let soonest = 0
    for (let index = 1; index < this.accountTokens.length; index++) {
      if ((this.accountCooldownUntil[index] ?? 0) < (this.accountCooldownUntil[soonest] ?? 0)) soonest = index
    }
    this.accountIndex = soonest + 1
    return soonest
  }

  /** Parses a retry-after hint (delta seconds or an HTTP date) into an absolute cooldown deadline. */
  private retryAfterUntil(response: Response): number | undefined {
    const retryAfter = response.headers.get("retry-after")
    if (!retryAfter) return undefined
    const parsed = Number(retryAfter)
    if (Number.isFinite(parsed)) return Date.now() + Math.max(1, parsed) * 1000
    const date = Date.parse(retryAfter)
    if (Number.isNaN(date)) return undefined
    // A date in the past (clock skew, stale header) still earns a minimal window, never zero.
    return Math.max(Date.now() + 1000, date)
  }

  /**
   * Puts the token used for a rate limited request on cooldown. A usable retry-after hint wins; without one the
   * token's strike count escalates the default wait (60s, 2m, 5m, 10m, capped), so repeated 429s back off harder.
   */
  private coolAccountToken(index: number | null, expectedToken: string | undefined, response: Response) {
    if (index === null || expectedToken === undefined || this.accountTokens[index] !== expectedToken) return
    const hint = this.retryAfterUntil(response)
    if (hint !== undefined) {
      this.accountStrikes[index] = 0
      this.accountCooldownUntil[index] = Math.min(hint, Date.now() + MAX_ACCOUNT_COOLDOWN_MS)
      return
    }
    const strikes = (this.accountStrikes[index] ?? 0) + 1
    this.accountStrikes[index] = strikes
    const factor = ESCALATION_STEPS[Math.min(strikes - 1, ESCALATION_STEPS.length - 1)]!
    this.accountCooldownUntil[index] =
      Date.now() + Math.min(DEFAULT_ACCOUNT_COOLDOWN_MS * factor, MAX_ACCOUNT_COOLDOWN_MS)
  }

  fetch(base: Fetch): Fetch {
    return async (input, init) => {
      if (!this.activeUrl || !this.activeTier) {
        return base(input, init)
      }
      let targetUrl: URL | undefined
      try {
        targetUrl = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url)
      } catch {
        return base(input, init)
      }
      const noProxy = typeof process === "undefined" ? undefined : process.env.NO_PROXY ?? process.env.no_proxy
      if (shouldBypass(targetUrl.hostname, noProxy)) {
        return base(input, init)
      }

      // Pacing spreads a burst of same-host requests; the circuit breaker sends hosts that keep
      // failing direct until their cooldown expires, so a sick host stops burning exits.
      await this.applyHostPacing(targetUrl.hostname)
      if (this.isHostCircuitOpen(targetUrl.hostname)) {
        return base(input, init)
      }

      const attempted = new Set<string>()
      let lastError: unknown
      let lastResponse: Response | undefined

      for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
        const exit = this.pickExit(targetUrl.hostname, attempted)
        if (!exit) break
        attempted.add(exit.url)
        this.totalAttempts++
        const stat = this.counters.get(exit.url) ?? { attempts: 0, failures: 0, quotaUntil: null }
        stat.attempts++
        this.counters.set(exit.url, stat)

        let accountIndex: number | null = null
        try {
          // Apply jitter before request
          await this.applyJitter()

          const headers = this.applySpoofHeaders(init)

          // Reuse the caller's session affinity so a chat keeps one Tor circuit; generate one when absent.
          const provided = headers.get("x-opencode-session") ?? headers.get("x-opencode-session-id")
          const sessionId = provided ?? this.rotateSession()
          accountIndex = this.nextAccountToken()
          const accountToken = accountIndex !== null ? this.accountTokens[accountIndex] : undefined

          headers.set("x-opencode-session", sessionId)
          if (accountToken !== undefined) {
            headers.set("authorization", `Bearer ${accountToken}`)
          }

          const proxyUrl = this.isolateUrl(exit, headers)
          const response = await base(input, {
            ...init,
            headers,
            proxy: proxyUrl,
          } as RequestInit)

          // Learn from x-ratelimit headers on every response: adapt host pacing and cool a spent
          // token proactively, before the server has to answer 429.
          const observed = parseRateLimit(response.headers)
          if (observed) this.observeRateLimit(targetUrl.hostname, observed, accountIndex)

          if (!FAILOVER_STATUSES.has(response.status) || attempt === this.maxAttempts - 1) {
            if (response.status === 429) {
              const until = this.retryAfterUntil(response) ?? Date.now() + DEFAULT_ACCOUNT_COOLDOWN_MS
              stat.quotaUntil = Math.min(until, Date.now() + MAX_ACCOUNT_COOLDOWN_MS)
              this.coolAccountToken(accountIndex, accountToken, response)
              this.recordHostFailure(targetUrl.hostname)
              this.stickyByHost.delete(targetUrl.hostname)
              this.onFailover?.({ from: exit, status: 429 })
            } else if (FAILOVER_STATUSES.has(response.status)) {
              // Final-attempt 5xx: still a host failure for the breaker, just no further failover.
              this.recordHostFailure(targetUrl.hostname)
              this.stickyByHost.delete(targetUrl.hostname)
              this.onFailover?.({ from: exit, status: response.status })
            } else {
              // A clean answer clears the host failure streak and the token's escalation streak.
              this.recordHostSuccess(targetUrl.hostname)
              if (accountIndex !== null) this.accountStrikes[accountIndex] = 0
            }
            return response
          }
          if (response.status === 429) {
            const until = this.retryAfterUntil(response) ?? Date.now() + DEFAULT_ACCOUNT_COOLDOWN_MS
            stat.quotaUntil = Math.min(until, Date.now() + MAX_ACCOUNT_COOLDOWN_MS)
            this.coolAccountToken(accountIndex, accountToken, response)
          }
          this.recordHostFailure(targetUrl.hostname)
          this.stickyByHost.delete(targetUrl.hostname)
          lastResponse = response
          stat.failures++
          this.totalFailures++
          this.totalFailovers++
          const next = this.pickExit(targetUrl.hostname, attempted)
          if (next) {
            this.activeUrl = next.url
            if (next.provider) this.activeProvider = next.provider
            this.onFailover?.({ from: exit, to: next, status: response.status })
          } else {
            this.onFailover?.({ from: exit, status: response.status })
          }
        } catch (error) {
          this.stickyByHost.delete(targetUrl.hostname)
          this.recordHostFailure(targetUrl.hostname)
          lastError = error
          stat.failures++
          this.totalFailures++
          this.totalFailovers++
          if (accountIndex !== null) this.accountStrikes[accountIndex] = 0
        }
      }

      if (lastResponse) return lastResponse
      if (lastError) throw lastError
      return base(input, init)
    }
  }
}

let sharedRouter: EgressRouter | undefined

export function sharedEgress(): EgressRouter {
  if (!sharedRouter) sharedRouter = new EgressRouter()
  return sharedRouter
}
