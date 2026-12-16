import { Effect } from "effect"

const WEBHOOK_TIMEOUT_MS = 10_000

export type WebhookDispatchInput = {
  readonly url: string
  readonly body: string
}

export type WebhookDispatchResult = {
  readonly ok: boolean
  readonly status?: number
  readonly error?: string
}

function parseWebhookUrl(raw: string): URL | undefined {
  if (!URL.canParse(raw)) return undefined
  const parsed = new URL(raw)
  return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed : undefined
}

/** Sends a JSON webhook payload from the main process so Telegram/Discord endpoints bypass browser CORS. */
export const sendWebhookPayload = (input: WebhookDispatchInput): Effect.Effect<WebhookDispatchResult> =>
  Effect.promise(async (): Promise<WebhookDispatchResult> => {
    const parsed = parseWebhookUrl(input.url)
    if (!parsed) {
      return { ok: false, error: "Invalid webhook URL scheme" }
    }

    const outcome = await fetch(parsed.href, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "LarpCode-Desktop",
      },
      body: input.body,
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

    if (outcome instanceof Error) {
      return { ok: false, error: outcome.message }
    }

    if (!outcome.ok) {
      return {
        ok: false,
        status: outcome.status,
        error: `Webhook returned HTTP ${outcome.status}`,
      }
    }

    return { ok: true, status: outcome.status }
  })
