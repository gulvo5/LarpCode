import type { ProfileBannerPreset } from "@/settings/profile"

export interface DevCardInput {
  readonly displayName: string
  readonly githubLogin?: string
  readonly avatarUrl?: string
  readonly statusLabel?: string
  readonly bio?: string
  readonly banner: ProfileBannerPreset
  readonly stack: readonly string[]
  readonly sessions: number
  readonly tokensFormatted: string
  readonly topModel?: string
  readonly streakDays: number
  readonly memoriesCount: number
  readonly heatmapLevels: readonly number[]
}

const CARD_WIDTH = 960
const CARD_HEIGHT = 504

const BANNER_ACCENTS: Record<ProfileBannerPreset, { readonly a: string; readonly b: string }> = {
  none: { a: "#64748b", b: "#334155" },
  aurora: { a: "#38bdf8", b: "#818cf8" },
  obsidian: { a: "#94a3b8", b: "#475569" },
  cyber: { a: "#22d3ee", b: "#e879f9" },
  sunset: { a: "#fb923c", b: "#f43f5e" },
  emerald: { a: "#34d399", b: "#14b8a6" },
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function loadCardImage(src: string | undefined): Promise<HTMLImageElement | undefined> {
  if (!src) return Promise.resolve(undefined)
  return new Promise((resolve) => {
    const img = new Image()
    if (!src.startsWith("data:")) img.crossOrigin = "anonymous"
    const timer = window.setTimeout(() => resolve(undefined), 2500)
    img.onload = () => {
      window.clearTimeout(timer)
      resolve(img)
    }
    img.onerror = () => {
      window.clearTimeout(timer)
      resolve(undefined)
    }
    img.src = src
  })
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let end = text.length
  while (end > 2 && ctx.measureText(`${text.slice(0, end)}…`).width > maxWidth) {
    end -= 1
  }
  return `${text.slice(0, end)}…`
}

/** Renders an obsidian PNG developer identity & activity card to an offscreen HTMLCanvasElement. */
export async function renderDeveloperCardCanvas(input: DevCardInput): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas")
  canvas.width = CARD_WIDTH
  canvas.height = CARD_HEIGHT
  const ctx = canvas.getContext("2d")
  if (!ctx) return canvas

  const accent = BANNER_ACCENTS[input.banner] ?? BANNER_ACCENTS.aurora

  // Base obsidian plate
  ctx.fillStyle = "#090b10"
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)

  // Glow gradients
  const glowA = ctx.createRadialGradient(140, 80, 10, 140, 80, 460)
  glowA.addColorStop(0, `${accent.a}33`)
  glowA.addColorStop(1, "transparent")
  ctx.fillStyle = glowA
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)

  const glowB = ctx.createRadialGradient(840, 420, 10, 840, 420, 440)
  glowB.addColorStop(0, `${accent.b}26`)
  glowB.addColorStop(1, "transparent")
  ctx.fillStyle = glowB
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)

  // Subtle dot matrix
  ctx.fillStyle = "rgba(255, 255, 255, 0.045)"
  for (let gx = 28; gx < CARD_WIDTH; gx += 28) {
    for (let gy = 28; gy < CARD_HEIGHT; gy += 28) {
      ctx.fillRect(gx, gy, 1.5, 1.5)
    }
  }

  // Inner card border
  drawRoundedRect(ctx, 18, 18, CARD_WIDTH - 36, CARD_HEIGHT - 36, 22)
  ctx.strokeStyle = "rgba(255, 255, 255, 0.12)"
  ctx.lineWidth = 1.5
  ctx.stroke()

  // Brand tag top-right
  ctx.font = "600 13px 'JetBrains Mono', ui-monospace, monospace"
  ctx.fillStyle = "rgba(255, 255, 255, 0.55)"
  ctx.textAlign = "right"
  ctx.fillText("LARPCODE // DEV CARD", CARD_WIDTH - 48, 56)
  ctx.textAlign = "left"

  // Avatar circle
  const avatarImg = await loadCardImage(input.avatarUrl)
  const avX = 52
  const avY = 48
  const avSize = 86

  ctx.save()
  ctx.beginPath()
  ctx.arc(avX + avSize / 2, avY + avSize / 2, avSize / 2, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()

  if (avatarImg) {
    ctx.drawImage(avatarImg, avX, avY, avSize, avSize)
  }
  if (!avatarImg) {
    ctx.fillStyle = "rgba(255,255,255,0.08)"
    ctx.fillRect(avX, avY, avSize, avSize)
    ctx.font = "700 30px system-ui, -apple-system, sans-serif"
    ctx.fillStyle = "#f8fafc"
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(input.displayName.slice(0, 2).toUpperCase(), avX + avSize / 2, avY + avSize / 2 + 1)
    ctx.textAlign = "left"
    ctx.textBaseline = "alphabetic"
  }
  ctx.restore()

  ctx.beginPath()
  ctx.arc(avX + avSize / 2, avY + avSize / 2, avSize / 2 + 1.5, 0, Math.PI * 2)
  ctx.strokeStyle = accent.a
  ctx.lineWidth = 2.5
  ctx.stroke()

  // Display name + handle + bio
  const textX = 160
  ctx.font = "700 30px system-ui, -apple-system, 'Segoe UI', sans-serif"
  ctx.fillStyle = "#f8fafc"
  ctx.fillText(truncateText(ctx, input.displayName, 540), textX, 82)

  ctx.font = "500 15px 'JetBrains Mono', ui-monospace, monospace"
  ctx.fillStyle = accent.a
  const handleLine = [input.githubLogin ? `@${input.githubLogin}` : "local operator", input.statusLabel]
    .filter(Boolean)
    .join("  ·  ")
  ctx.fillText(truncateText(ctx, handleLine, 680), textX, 110)

  if (input.bio) {
    ctx.font = "400 15px system-ui, -apple-system, 'Segoe UI', sans-serif"
    ctx.fillStyle = "rgba(226, 232, 240, 0.78)"
    ctx.fillText(truncateText(ctx, input.bio, 720), textX, 138)
  }

  // Tech stack pills
  let pillX = 52
  const pillY = 166
  ctx.font = "600 13px system-ui, -apple-system, 'Segoe UI', sans-serif"
  for (const tag of input.stack.slice(0, 7)) {
    const labelWidth = ctx.measureText(tag).width
    const w = labelWidth + 24
    if (pillX + w > CARD_WIDTH - 48) break
    drawRoundedRect(ctx, pillX, pillY, w, 28, 14)
    ctx.fillStyle = "rgba(255, 255, 255, 0.07)"
    ctx.fill()
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)"
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = "#e2e8f0"
    ctx.fillText(tag, pillX + 12, pillY + 18)
    pillX += w + 8
  }

  // 4 KPI boxes
  const kpiTop = 216
  const kpiWidth = 204
  const kpiHeight = 98
  const kpis = [
    { label: "SESSIONS", value: String(input.sessions) },
    { label: "TOKENS", value: input.tokensFormatted },
    { label: "STREAK", value: `${input.streakDays}d` },
    { label: "TOP MODEL", value: input.topModel || "—" },
  ]

  kpis.forEach((kpi, idx) => {
    const x = 52 + idx * (kpiWidth + 14)
    drawRoundedRect(ctx, x, kpiTop, kpiWidth, kpiHeight, 14)
    ctx.fillStyle = "rgba(255, 255, 255, 0.04)"
    ctx.fill()
    ctx.strokeStyle = "rgba(255, 255, 255, 0.09)"
    ctx.lineWidth = 1
    ctx.stroke()

    ctx.font = "600 11px 'JetBrains Mono', ui-monospace, monospace"
    ctx.fillStyle = "rgba(148, 163, 184, 0.85)"
    ctx.fillText(kpi.label, x + 16, kpiTop + 28)

    ctx.font = "700 24px system-ui, -apple-system, 'Segoe UI', sans-serif"
    ctx.fillStyle = "#f8fafc"
    ctx.fillText(truncateText(ctx, kpi.value, kpiWidth - 32), x + 16, kpiTop + 70)
  })

  // Activity Heatmap strip (bottom card)
  drawRoundedRect(ctx, 52, 336, CARD_WIDTH - 104, 118, 16)
  ctx.fillStyle = "rgba(255, 255, 255, 0.035)"
  ctx.fill()
  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)"
  ctx.lineWidth = 1
  ctx.stroke()

  ctx.font = "600 12px 'JetBrains Mono', ui-monospace, monospace"
  ctx.fillStyle = "rgba(148, 163, 184, 0.9)"
  ctx.fillText(`ACTIVITY PULSE · ${input.memoriesCount} MEMORIES`, 72, 364)

  const bars = input.heatmapLevels.length > 0 ? input.heatmapLevels.slice(-36) : Array.from({ length: 36 }, () => 0)
  const chartX = 72
  const chartY = 382
  const chartW = CARD_WIDTH - 144
  const stepX = chartW / bars.length
  const barW = Math.max(8, Math.floor(stepX - 5))

  bars.forEach((level, idx) => {
    const normalized = Math.max(0, Math.min(4, level))
    const h = 10 + normalized * 11
    const bx = chartX + idx * stepX
    const by = chartY + (54 - h)
    drawRoundedRect(ctx, bx, by, barW, h, 3)
    ctx.fillStyle =
      normalized === 0
        ? "rgba(255, 255, 255, 0.07)"
        : normalized === 1
          ? `${accent.a}55`
          : normalized === 2
            ? `${accent.a}88`
            : normalized === 3
              ? `${accent.a}cc`
              : accent.a
    ctx.fill()
  })

  return canvas
}

/** Exports the developer card canvas to a PNG Blob. */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob | undefined> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob ?? undefined), "image/png")
  })
}
