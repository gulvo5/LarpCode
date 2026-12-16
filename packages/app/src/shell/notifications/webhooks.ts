import type { Platform } from "@/runtime/platform/platform"

export type WebhookNotifyKind = "completed" | "error" | "attention" | "test"

export type WebhookSettings = {
  enabled: boolean
  discordUrl: string
  telegramBotToken: string
  telegramChatId: string
  minDurationSec: number
  notifyCompleted: boolean
  notifyError: boolean
  notifyAttention: boolean
  onlyWhenUnfocused: boolean
}

export const DEFAULT_WEBHOOK_SETTINGS: WebhookSettings = {
  enabled: false,
  discordUrl: "",
  telegramBotToken: "",
  telegramChatId: "",
  minDurationSec: 15,
  notifyCompleted: true,
  notifyError: true,
  notifyAttention: true,
  onlyWhenUnfocused: false,
}

export type WebhookMessage = {
  readonly kind: WebhookNotifyKind
  readonly title: string
  readonly description: string
  readonly sessionTitle?: string
  readonly durationSec?: number
}

export type WebhookChannelOutcome = {
  readonly configured: boolean
  readonly ok: boolean
  readonly error?: string
}

export type WebhookDispatchSummary = {
  readonly discord: WebhookChannelOutcome
  readonly telegram: WebhookChannelOutcome
}

const DISCORD_COLORS: Readonly<Record<WebhookNotifyKind, number>> = {
  completed: 0x22c55e,
  error: 0xef4444,
  attention: 0xf59e0b,
  test: 0x38bdf8,
}

export function isValidWebhookHttpUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed || !URL.canParse(trimmed)) return false
  const url = new URL(trimmed)
  return url.protocol === "https:" || url.protocol === "http:"
}

export function buildTelegramSendUrl(botToken: string): string | undefined {
  const token = botToken.trim()
  if (!token || /\s/.test(token)) return undefined
  return `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function formatDurationLabel(seconds: number | undefined): string | undefined {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 1) return undefined
  const total = Math.round(seconds)
  if (total < 60) return `${total}s`
  const mins = Math.floor(total / 60)
  const rem = total % 60
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`
}

export function buildDiscordPayload(message: WebhookMessage): string {
  const duration = formatDurationLabel(message.durationSec)
  const fields: { name: string; value: string; inline: boolean }[] = []
  if (message.sessionTitle) fields.push({ name: "Session", value: message.sessionTitle.slice(0, 200), inline: true })
  if (duration) fields.push({ name: "Duration", value: duration, inline: true })

  return JSON.stringify({
    username: "LarpCode",
    embeds: [
      {
        title: message.title.slice(0, 256),
        description: message.description.slice(0, 2000),
        color: DISCORD_COLORS[message.kind],
        fields,
        footer: { text: "LarpCode Desktop" },
        timestamp: new Date().toISOString(),
      },
    ],
  })
}

export function buildTelegramPayload(chatId: string, message: WebhookMessage): string {
  const duration = formatDurationLabel(message.durationSec)
  const lines = [`<b>LarpCode · ${escapeHtml(message.title)}</b>`]
  if (message.sessionTitle) lines.push(`<i>${escapeHtml(message.sessionTitle)}</i>`)
  if (message.description) lines.push(escapeHtml(message.description))
  if (duration) lines.push(`Duration: <code>${duration}</code>`)

  return JSON.stringify({
    chat_id: chatId.trim(),
    text: lines.join("\n"),
    parse_mode: "HTML",
    disable_web_page_preview: true,
  })
}

async function postJson(
  platform: Pick<Platform, "sendWebhook" | "fetch">,
  url: string,
  body: string,
): Promise<{ ok: boolean; error?: string }> {
  if (platform.sendWebhook) {
    return platform.sendWebhook({ url, body })
  }

  const runFetch = platform.fetch ?? fetch
  const response = await runFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  }).catch((error) => (error instanceof Error ? error : new Error(String(error))))

  if (response instanceof Error) {
    return { ok: false, error: response.message }
  }

  if (!response.ok) {
    return { ok: false, error: `HTTP ${response.status}` }
  }

  return { ok: true }
}

export function shouldDispatchWebhook(
  settings: WebhookSettings,
  input: {
    readonly kind: WebhookNotifyKind
    readonly durationSec?: number
    readonly windowFocused?: boolean
  },
): boolean {
  if (!settings.enabled && input.kind !== "test") return false

  const hasDiscord = isValidWebhookHttpUrl(settings.discordUrl)
  const hasTelegram = !!buildTelegramSendUrl(settings.telegramBotToken) && settings.telegramChatId.trim().length > 0
  if (!hasDiscord && !hasTelegram) return false

  if (input.kind === "test") return true
  if (settings.onlyWhenUnfocused && input.windowFocused) return false

  if (input.kind === "completed") {
    if (!settings.notifyCompleted) return false
    if (settings.minDurationSec > 0 && input.durationSec !== undefined && input.durationSec < settings.minDurationSec) {
      return false
    }
    return true
  }

  if (input.kind === "error") return settings.notifyError
  return settings.notifyAttention
}

export async function dispatchWebhookAlerts(
  platform: Pick<Platform, "sendWebhook" | "fetch">,
  settings: WebhookSettings,
  message: WebhookMessage,
): Promise<WebhookDispatchSummary> {
  const discordUrl = settings.discordUrl.trim()
  const telegramUrl = buildTelegramSendUrl(settings.telegramBotToken)
  const chatId = settings.telegramChatId.trim()

  const discordTask = isValidWebhookHttpUrl(discordUrl)
    ? postJson(platform, discordUrl, buildDiscordPayload(message)).then((res) => ({
        configured: true,
        ok: res.ok,
        error: res.error,
      }))
    : Promise.resolve<WebhookChannelOutcome>({ configured: false, ok: true })

  const telegramTask =
    telegramUrl && chatId
      ? postJson(platform, telegramUrl, buildTelegramPayload(chatId, message)).then((res) => ({
          configured: true,
          ok: res.ok,
          error: res.error,
        }))
      : Promise.resolve<WebhookChannelOutcome>({ configured: false, ok: true })

  const [discord, telegram] = await Promise.all([discordTask, telegramTask])
  return { discord, telegram }
}
