import { describe, expect, test } from "bun:test"
import { EgressRouter, type Fetch } from "../src/egress.js"

describe("EgressRouter", () => {
  test("never fails over from encrypted tier to public tier", async () => {
    const router = new EgressRouter()
    router.upsertProxy({
      url: "http://127.0.0.1:9001",
      label: "tor",
      tier: "encrypted",
      provider: "tor",
      weight: 1,
      healthy: true,
    })
    router.upsertProxy({
      url: "http://203.0.113.10:8080",
      label: "geonode-us",
      tier: "public",
      weight: 1,
      healthy: true,
    })
    router.setActive("http://127.0.0.1:9001", "encrypted", "tor")

    const seenProxies: Array<string | undefined> = []
    const mockFetch: Fetch = async (_input, init) => {
      seenProxies.push((init as RequestInit & { proxy?: string })?.proxy)
      return new Response("rate limited", { status: 429 })
    }

    const wrapped = router.fetch(mockFetch)
    const res = await wrapped("https://example.com/api")

    expect(res.status).toBe(429)
    // Tor exits carry IsolateSOCKSAuth credentials derived from the session affinity header;
    // only the encrypted tier is used, never the public one.
    expect(seenProxies.length).toBe(1)
    expect(seenProxies[0]).toContain("127.0.0.1:9001")
    expect(seenProxies).not.toContain("http://203.0.113.10:8080")
  })

  test("bypasses localhost and strips hop address headers when spoofing", async () => {
    const router = new EgressRouter()
    router.upsertProxy({
      url: "socks5://127.0.0.1:1080",
      label: "warp",
      tier: "encrypted",
      provider: "warp",
      weight: 1,
      healthy: true,
    })
    router.setActive("socks5://127.0.0.1:1080", "encrypted", "warp")

    const calls: Array<{ url: string; proxy?: string; xff: string | null; ua: string | null }> = []
    const mockFetch: Fetch = async (input, init) => {
      const headers = new Headers(init?.headers)
      calls.push({
        url: String(input),
        proxy: (init as RequestInit & { proxy?: string })?.proxy,
        xff: headers.get("x-forwarded-for"),
        ua: headers.get("user-agent"),
      })
      return new Response("ok", { status: 200 })
    }

    const wrapped = router.fetch(mockFetch)
    await wrapped("http://127.0.0.1:3000/health", { headers: { "x-forwarded-for": "1.2.3.4" } })
    await wrapped("https://api.ipify.org?format=json", { headers: { "x-forwarded-for": "1.2.3.4" } })

    expect(calls[0]?.proxy).toBeUndefined()
    expect(calls[1]?.proxy).toBe("socks5://127.0.0.1:1080")
    expect(calls[1]?.xff).toBeNull()
    expect(calls[1]?.ua).toBeTruthy()
  })

  test("rotates across exits within the same tier", async () => {
    const router = new EgressRouter()
    router.configure({ strategy: "rotate", maxAttempts: 2 })
    router.upsertProxy({ url: "http://10.0.0.1:8080", label: "pub-1", tier: "public", weight: 1, healthy: true })
    router.upsertProxy({ url: "http://10.0.0.2:8080", label: "pub-2", tier: "public", weight: 1, healthy: true })
    router.setActive("http://10.0.0.1:8080", "public", null)

    const seen: string[] = []
    const wrapped = router.fetch(async (_input, init) => {
      seen.push((init as RequestInit & { proxy?: string })?.proxy ?? "direct")
      return new Response("ok", { status: 200 })
    })

    await wrapped("https://example.com/1")
    await wrapped("https://example.com/2")
    expect(seen).toEqual(["http://10.0.0.1:8080", "http://10.0.0.2:8080"])
  })

  test("isolates Tor circuits per session via IsolateSOCKSAuth credentials", async () => {
    const router = new EgressRouter()
    router.upsertProxy({
      url: "http://127.0.0.1:9118",
      label: "tor",
      tier: "encrypted",
      provider: "tor",
      weight: 1,
      healthy: true,
    })
    router.setActive("http://127.0.0.1:9118", "encrypted", "tor")

    const proxies: Array<string | undefined> = []
    const wrapped = router.fetch(async (_input, init) => {
      proxies.push((init as RequestInit & { proxy?: string })?.proxy)
      return new Response("ok", { status: 200 })
    })

    await wrapped("https://example.com/a", { headers: { "x-opencode-session": "ses_chat_1" } })
    await wrapped("https://example.com/b", { headers: { "x-opencode-session": "ses_chat_2" } })

    expect(proxies).toEqual(["http://ses_chat_1:ivy@127.0.0.1:9118", "http://ses_chat_2:ivy@127.0.0.1:9118"])
  })

  test("fails over within the same encrypted provider on 429 and never auto-switches to standby", async () => {
    const router = new EgressRouter()
    router.upsertProxy({
      url: "socks5://127.0.0.1:40000",
      label: "warp",
      tier: "encrypted",
      provider: "warp",
      weight: 1,
      healthy: true,
    })
    router.upsertProxy({
      url: "socks5://127.0.0.1:40001",
      label: "warp-2",
      tier: "encrypted",
      provider: "warp",
      weight: 1,
      healthy: true,
    })
    router.upsertProxy({
      url: "http://127.0.0.1:8123",
      label: "psiphon",
      tier: "encrypted",
      provider: "psiphon",
      weight: 1,
      healthy: true,
      standby: true,
    })
    router.setActive("socks5://127.0.0.1:40000", "encrypted", "warp")

    const tried: Array<string | undefined> = []
    const wrapped = router.fetch(async (_input, init) => {
      const proxy = (init as RequestInit & { proxy?: string })?.proxy
      tried.push(proxy)
      if (proxy === "socks5://127.0.0.1:40000") {
        return new Response("rate limited", { status: 429, headers: { "retry-after": "120" } })
      }
      return new Response("ok", { status: 200 })
    })

    const res = await wrapped("https://example.com/api")
    expect(res.status).toBe(200)
    expect(tried).toEqual(["socks5://127.0.0.1:40000", "socks5://127.0.0.1:40001"])
    expect(router.snapshot().activeProvider).toBe("warp")
    expect(router.quotaStateFor("socks5://127.0.0.1:40000")).toBe("spent")
  })

  test("skips account tokens cooling from a 429 and rotates to the next one", async () => {
    const router = new EgressRouter()
    router.configure({ accountTokens: ["token-a", "token-b"] })
    router.upsertProxy({ url: "http://10.0.0.1:8080", label: "pub-1", tier: "public", weight: 1, healthy: true })
    router.setActive("http://10.0.0.1:8080", "public", null)

    const seen: Array<string | null> = []
    const wrapped = router.fetch(async (_input, init) => {
      seen.push(new Headers(init?.headers).get("authorization"))
      return new Response("rate limited", { status: 429, headers: { "retry-after": "120" } })
    })

    // The first request spends token-a; its 429 cools that token down for the retry-after window.
    await wrapped("https://example.com/1")
    // The second skips the cooling token-a and spends token-b instead.
    await wrapped("https://example.com/2")
    // Both tokens are cooling, so the one that recovers first is spent again.
    await wrapped("https://example.com/3")

    expect(seen).toEqual(["Bearer token-a", "Bearer token-b", "Bearer token-a"])

    const accounts = router.snapshot().accounts
    expect(accounts.map((account) => account.index)).toEqual([0, 1])
    expect(accounts.every((account) => account.quotaUntil !== null && account.quotaUntil > Date.now())).toBe(true)

    router.clear()
    expect(router.snapshot().accounts.every((account) => account.quotaUntil === null)).toBe(true)
  })

  test("escalates the default cooldown on repeated retry-after-less 429s and clears it on success", async () => {
    const router = new EgressRouter()
    router.configure({ accountTokens: ["token-a"] })
    router.upsertProxy({ url: "http://10.0.0.1:8080", label: "pub-1", tier: "public", weight: 1, healthy: true })
    router.setActive("http://127.0.0.1:8080", "public", null)

    let fail = true
    const wrapped = router.fetch(async () =>
      fail ? new Response("rate limited", { status: 429 }) : new Response("ok", { status: 200 }),
    )

    // First 429 without retry-after: 60s default cooldown, one strike.
    await wrapped("https://example.com/1")
    expect(router.snapshot().accounts[0]?.strikes).toBe(1)
    const first = router.snapshot().accounts[0]?.quotaUntil ?? 0
    expect(first).toBeGreaterThan(Date.now() + 50_000)
    expect(first).toBeLessThanOrEqual(Date.now() + 60_000)

    // Both requests hit the same single token; the second 429 escalates to the 2x step.
    await wrapped("https://example.com/2")
    expect(router.snapshot().accounts[0]?.strikes).toBe(2)
    const second = router.snapshot().accounts[0]?.quotaUntil ?? 0
    expect(second).toBeGreaterThan(Date.now() + 110_000)
    expect(second).toBeLessThanOrEqual(Date.now() + 120_000)

    // A usable retry-after hint resets the strike count and wins over the escalation.
    fail = false
    const hinted = router.fetch(async () => new Response("rate limited", { status: 429, headers: { "retry-after": "5" } }))
    await hinted("https://example.com/3")
    expect(router.snapshot().accounts[0]?.strikes).toBe(0)

    // A clean 200 clears the streak too, so a later bare 429 starts from the 60s default again.
    fail = true
    const clean = router.fetch(async () => new Response("ok", { status: 200 }))
    await clean("https://example.com/4")
    expect(router.snapshot().accounts[0]?.strikes).toBe(0)
    const bare = router.fetch(async () => new Response("rate limited", { status: 429 }))
    await bare("https://example.com/5")
    expect(router.snapshot().accounts[0]?.strikes).toBe(1)
    const fresh = router.snapshot().accounts[0]?.quotaUntil ?? 0
    expect(fresh).toBeGreaterThan(Date.now() + 50_000)
    expect(fresh).toBeLessThanOrEqual(Date.now() + 60_000)
  })

  test("clamps past retry-after dates to at least 1s cooldown and ignores replaced token slots", async () => {
    const router = new EgressRouter()
    router.configure({ accountTokens: ["old-a"] })
    router.upsertProxy({ url: "http://10.0.0.1:8080", label: "pub-1", tier: "public", weight: 1, healthy: true })
    router.setActive("http://10.0.0.1:8080", "public", null)

    const pastDate = router.fetch(async () => new Response("rate limited", {
      status: 429,
      headers: { "retry-after": "Thu, 01 Jan 1970 00:00:00 GMT" },
    }))
    await pastDate("https://example.com/1")
    expect(router.snapshot().accounts[0]?.quotaUntil).toBeGreaterThan(Date.now())

    const slow = router.fetch(async () => {
      router.configure({ accountTokens: ["new-a"] })
      return new Response("rate limited", { status: 429, headers: { "retry-after": "120" } })
    })
    await slow("https://example.com/2")
    expect(router.snapshot().accounts[0]?.quotaUntil).toBeNull()

    // Adding a new token or updating unrelated options preserves active cooldowns on existing tokens.
    const cooled = router.fetch(async () => new Response("rate limited", { status: 429, headers: { "retry-after": "120" } }))
    await cooled("https://example.com/3")
    const cooledUntil = router.snapshot().accounts[0]?.quotaUntil
    expect(cooledUntil).toBeGreaterThan(Date.now())
    router.configure({ strategy: "rotate", accountTokens: ["new-a", "new-b"] })
    expect(router.snapshot().accounts[0]?.quotaUntil).toBe(cooledUntil)
    expect(router.snapshot().accounts[1]?.quotaUntil).toBeNull()
  })

  test("paces same-host requests and lets different hosts through immediately", async () => {
    const router = new EgressRouter()
    router.configure({ hostPacingMs: 100 })
    router.upsertProxy({ url: "http://10.0.0.1:8080", label: "pub-1", tier: "public", weight: 1, healthy: true })
    router.setActive("http://10.0.0.1:8080", "public", null)

    const times: number[] = []
    const wrapped = router.fetch(async () => {
      times.push(Date.now())
      return new Response("ok", { status: 200 })
    })

    await wrapped("https://a.example.com/1")
    await wrapped("https://a.example.com/2")
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(90)

    // A different host is not throttled by the pacing slot of the first one.
    times.length = 0
    await wrapped("https://b.example.com/1")
    await wrapped("https://a.example.com/3")
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(90)
  })

  test("opens a per-host circuit after repeated failures and closes it on success", async () => {
    const router = new EgressRouter()
    router.configure({ circuitThreshold: 2, circuitCooldownMs: 60_000 })
    router.upsertProxy({ url: "http://10.0.0.1:8080", label: "pub-1", tier: "public", weight: 1, healthy: true })
    router.setActive("http://127.0.0.1:8080", "public", null)

    let seenProxy = false
    const wrapped = router.fetch(async (_input, init) => {
      seenProxy = (init as RequestInit & { proxy?: string })?.proxy !== undefined
      return new Response("service unavailable", { status: 503 })
    })

    // One exit in the pool means one attempt per request; two requests trip the breaker.
    await wrapped("https://sick.example.com/1")
    expect(seenProxy).toBe(true)
    await wrapped("https://sick.example.com/2")
    expect(seenProxy).toBe(true)

    // The next request sees the open circuit and bypasses the exit pool entirely.
    seenProxy = false
    await wrapped("https://sick.example.com/3")
    expect(seenProxy).toBe(false)
    await wrapped("https://sick.example.com/4")
    expect(seenProxy).toBe(false)

    // A clean answer on another host does not close the sick host's circuit.
    const ok = router.fetch(async () => new Response("ok", { status: 200 }))
    await ok("https://healthy.example.com/1")
    seenProxy = false
    await wrapped("https://sick.example.com/5")
    expect(seenProxy).toBe(false)
  })

  test("exposes pacing and breaker settings through the snapshot", async () => {
    const router = new EgressRouter()
    router.configure({ hostPacingMs: 250, circuitThreshold: 7, circuitCooldownMs: 30_000 })
    const snap = router.snapshot()
    expect(snap.hostPacingMs).toBe(250)
    expect(snap.circuitThreshold).toBe(7)
    expect(snap.circuitCooldownMs).toBe(30_000)

    // Invalid values are ignored.
    router.configure({ hostPacingMs: -5, circuitThreshold: 0 })
    expect(router.snapshot().hostPacingMs).toBe(250)
    expect(router.snapshot().circuitThreshold).toBe(7)
  })

  test("cools a token proactively when its x-ratelimit headers report the quota spent", async () => {
    const router = new EgressRouter()
    router.configure({ accountTokens: ["token-a", "token-b"] })
    router.upsertProxy({ url: "http://10.0.0.1:8080", label: "pub-1", tier: "public", weight: 1, healthy: true })
    router.setActive("http://10.0.0.1:8080", "public", null)

    const seen: Array<string | null> = []
    const wrapped = router.fetch(async (_input, init) => {
      seen.push(new Headers(init?.headers).get("authorization"))
      // Token-a answers with a clean 200 but reports its quota exhausted until +120s.
      return new Response("ok", {
        status: 200,
        headers: {
          "x-ratelimit-limit": "100",
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(Math.floor((Date.now() + 120_000) / 1000)),
        },
      })
    })

    // The clean 200 still cools token-a predictively; the next request rotates to token-b.
    await wrapped("https://example.com/1")
    expect(router.snapshot().accounts[0]?.quotaUntil).toBeGreaterThan(Date.now())
    expect(router.snapshot().accounts[0]?.strikes).toBe(0)

    await wrapped("https://example.com/2")
    expect(seen[0]).toBe("Bearer token-a")
    expect(seen[1]).toBe("Bearer token-b")
  })

  test("adapts per-host pacing from observed x-ratelimit headers", async () => {
    const router = new EgressRouter()
    router.configure({ hostPacingMs: 100 })
    router.upsertProxy({ url: "http://10.0.0.1:8080", label: "pub-1", tier: "public", weight: 1, healthy: true })
    router.setActive("http://10.0.0.1:8080", "public", null)

    let remaining = 100
    const wrapped = router.fetch(async () => {
      return new Response("ok", {
        status: 200,
        headers: { "x-ratelimit-limit": "100", "x-ratelimit-remaining": String(remaining) },
      })
    })

    // A healthy quota keeps the default gap and is exposed through the snapshot.
    await wrapped("https://example.com/1")
    expect(router.snapshot().rateLimits[0]?.host).toBe("example.com")
    expect(router.snapshot().rateLimits[0]?.pacingMs).toBe(100)

    // A nearly-spent quota tightens the learned factor for that host only.
    remaining = 5
    await wrapped("https://example.com/2")
    const tight = router.snapshot().rateLimits[0]?.pacingMs ?? 0
    expect(tight).toBeGreaterThan(100)

    // The tighter gap actually serializes same-host requests further apart. No headers here, so the
    // learned factor stays put while the pacing is measured.
    const times: number[] = []
    const timed = router.fetch(async () => {
      times.push(Date.now())
      return new Response("ok", { status: 200 })
    })
    await timed("https://example.com/3")
    await timed("https://example.com/4")
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(tight - 10)

    // A recovered quota relaxes the factor back toward the default.
    remaining = 100
    await wrapped("https://example.com/5")
    await wrapped("https://example.com/6")
    const relaxed = router.snapshot().rateLimits[0]?.pacingMs ?? 0
    expect(relaxed).toBeLessThanOrEqual(tight)

    // A different host never inherits the learned tightness.
    await wrapped("https://other.example.com/1")
    expect(router.snapshot().rateLimits[1]?.pacingMs).toBe(100)
  })

  test("parses epoch-millisecond and relative-second reset headers into absolute deadlines", async () => {
    const router = new EgressRouter()
    router.configure({ accountTokens: ["token-a"] })
    router.upsertProxy({ url: "http://10.0.0.1:8080", label: "pub-1", tier: "public", weight: 1, healthy: true })
    router.setActive("http://10.0.0.1:8080", "public", null)

    const wrapped = router.fetch(async () =>
      new Response("ok", {
        status: 200,
        headers: {
          "x-ratelimit-limit": "60",
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset-requests": "60",
        },
      }),
    )

    // OpenAI-style relative seconds become a deadline about a minute out.
    await wrapped("https://example.com/1")
    const until = router.snapshot().accounts[0]?.quotaUntil ?? 0
    expect(until).toBeGreaterThan(Date.now() + 50_000)
    expect(until).toBeLessThanOrEqual(Date.now() + 70_000)
  })
})
