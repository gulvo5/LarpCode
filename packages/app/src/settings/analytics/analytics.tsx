import { Component, createEffect, createMemo, createSignal, For, on, Show } from "solid-js"
import type { SessionInfo, SessionStatsInfo } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import {
  aggregateProjectsFromSessions,
  buildAsciiHeatmap,
  cacheHitPercent,
  rangeFromEpoch,
  sortModelUsage,
  sumTokens,
  type AnalyticsRange,
} from "./model"
import "./analytics.css"

const RANGES: readonly AnalyticsRange[] = ["7d", "30d", "90d", "all"]

function formatMoney(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0.00"
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  return `$${usd.toFixed(2)}`
}

export const SettingsAnalytics: Component<{ active: boolean; offline?: boolean }> = (props) => {
  const language = useLanguage()
  const sdk = props.offline ? undefined : useServerSDK()

  const [range, setRange] = createSignal<AnalyticsRange>("30d")
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string | undefined>(undefined)
  const [stats, setStats] = createSignal<SessionStatsInfo | undefined>(undefined)
  const [sessions, setSessions] = createSignal<readonly SessionInfo[]>([])

  const compact = createMemo(() => new Intl.NumberFormat(language.intl(), { notation: "compact" }))

  const refresh = async () => {
    if (!sdk || loading()) return
    setLoading(true)
    setError(undefined)
    const from = rangeFromEpoch(range())

    const statsPromise = sdk.api.experimental.session
      .stats({ from, tools: "detail" })
      .catch((cause) => (cause instanceof Error ? cause : new Error(String(cause))))
    const sessionsPromise = sdk.api.session
      .list({ limit: 100, parentID: null })
      .then((res) => res.data)
      .catch(() => [] as SessionInfo[])

    const [statsRes, sessionRows] = await Promise.all([statsPromise, sessionsPromise])
    setLoading(false)

    if (statsRes instanceof Error) {
      setError(statsRes.message)
      return
    }

    setStats(statsRes)
    setSessions(sessionRows)
  }

  createEffect(
    on(
      () => [props.active, range()] as const,
      ([active]) => {
        if (active && sdk) void refresh()
      },
    ),
  )

  const heatmap = createMemo(() => buildAsciiHeatmap(stats()?.activity ?? [], 16))
  const topModels = createMemo(() => sortModelUsage(stats()?.models ?? []))
  const topProjects = createMemo(() => aggregateProjectsFromSessions(sessions()))
  const totalTokens = createMemo(() => sumTokens(stats()?.tokens))
  const maxModelCost = createMemo(() => Math.max(0.0001, ...topModels().map((m) => m.cost)))
  const maxProjectCost = createMemo(() => Math.max(0.0001, ...topProjects().map((p) => p.cost)))

  const toolSummary = createMemo(() => {
    const tools = stats()?.tools
    if (!tools || tools.mode === "none") return undefined
    const totals = tools.totals
    const rate = totals.calls > 0 ? Math.round((totals.succeeded / totals.calls) * 100) : 100
    const list = tools.mode === "detail" ? [...tools.usage].sort((a, b) => b.calls - a.calls).slice(0, 6) : []
    return { totals, rate, list }
  })

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.analytics.title")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.analytics.description")}</span>
          </div>
          <div class="flex flex-wrap items-center gap-1.5" data-action="settings-analytics-range">
            <For each={RANGES}>
              {(item) => (
                <Button
                  size="small"
                  variant={range() === item ? "neutral" : "ghost"}
                  onClick={() => setRange(item)}
                >
                  {language.t(`settings.analytics.range.${item}`)}
                </Button>
              )}
            </For>
            <Button size="small" variant="outline" disabled={loading() || !sdk} onClick={() => void refresh()}>
              {loading() ? language.t("settings.analytics.loading") : language.t("settings.analytics.refresh")}
            </Button>
          </div>
        </div>
      </div>

      <div class="settings-tab-body settings-tab-body--sectioned">
        <Show
          when={!props.offline}
          fallback={<p class="text-12-regular text-v2-text-text-muted">{language.t("settings.analytics.offline")}</p>}
        >
          <Show when={error()}>
            {(msg) => <p class="text-12-regular text-v2-text-feedback-error">{msg()}</p>}
          </Show>

          <Show when={stats()}>
            {(data) => (
              <>
                <div class="analytics-kpi-grid" data-action="settings-analytics-kpi">
                  <div class="analytics-kpi-card">
                    <span class="analytics-kpi-label">{language.t("settings.analytics.kpi.cost")}</span>
                    <span class="analytics-kpi-value">{formatMoney(data().cost)}</span>
                    <span class="analytics-kpi-sub">
                      {compact().format(totalTokens())} {language.t("settings.analytics.tokensLabel")}
                    </span>
                  </div>

                  <div class="analytics-kpi-card">
                    <span class="analytics-kpi-label">{language.t("settings.analytics.kpi.sessions")}</span>
                    <span class="analytics-kpi-value">{data().sessions}</span>
                    <span class="analytics-kpi-sub">
                      {data().prompts} {language.t("settings.analytics.promptsLabel")} · {data().steps}{" "}
                      {language.t("settings.analytics.stepsLabel")}
                    </span>
                  </div>

                  <div class="analytics-kpi-card">
                    <span class="analytics-kpi-label">{language.t("settings.analytics.kpi.cache")}</span>
                    <span class="analytics-kpi-value">{cacheHitPercent(data().tokens)}%</span>
                    <span class="analytics-kpi-sub">
                      {compact().format(data().tokens.reasoning)} {language.t("settings.analytics.reasoningLabel")}
                    </span>
                  </div>

                  <div class="analytics-kpi-card">
                    <span class="analytics-kpi-label">{language.t("settings.analytics.kpi.streak")}</span>
                    <span class="analytics-kpi-value">
                      {data().activeDays} {language.t("settings.analytics.daysLabel")}
                    </span>
                    <span class="analytics-kpi-sub">
                      {language.t("settings.analytics.streakLabel", { count: data().streak })}
                    </span>
                  </div>
                </div>

                <div class="settings-section">
                  <h3 class="settings-section-title">{language.t("settings.analytics.heatmap.title")}</h3>
                  <div class="analytics-heatmap-card" data-action="settings-analytics-heatmap">
                    <div class="analytics-heatmap-grid">
                      <For each={heatmap()}>
                        {(week) => (
                          <div class="analytics-heatmap-col">
                            <For each={week}>
                              {(cell) => (
                                <span
                                  class="analytics-heatmap-cell"
                                  data-level={cell.level}
                                  title={`${cell.date}: ${cell.steps} steps`}
                                >
                                  {cell.glyph}
                                </span>
                              )}
                            </For>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </div>

                <div class="settings-section">
                  <h3 class="settings-section-title">{language.t("settings.analytics.models.title")}</h3>
                  <div class="rounded-lg border border-v2-border-weak-base bg-v2-background-bg-stronger px-3 py-1" data-action="settings-analytics-models">
                    <Show
                      when={topModels().length > 0}
                      fallback={
                        <div class="py-3 text-12-regular text-v2-text-text-muted">
                          {language.t("settings.analytics.empty")}
                        </div>
                      }
                    >
                      <For each={topModels()}>
                        {(item) => {
                          const share = () => Math.max(4, Math.min(100, Math.round((item.cost / maxModelCost()) * 100)))
                          return (
                            <div class="analytics-bar-row">
                              <div class="flex items-center justify-between gap-2 text-12-regular">
                                <span class="truncate font-medium text-v2-text-text-strong">
                                  {item.model.providerID}/{item.model.id}
                                </span>
                                <span class="shrink-0 text-v2-text-text-muted">
                                  {compact().format(sumTokens(item.tokens))} · {item.steps} st · {formatMoney(item.cost)}
                                </span>
                              </div>
                              <div class="analytics-bar-track">
                                <div class="analytics-bar-fill" style={{ width: `${share()}%` }} />
                              </div>
                            </div>
                          )
                        }}
                      </For>
                    </Show>
                  </div>
                </div>

                <Show when={topProjects().length > 0}>
                  <div class="settings-section">
                    <h3 class="settings-section-title">{language.t("settings.analytics.projects.title")}</h3>
                    <div class="rounded-lg border border-v2-border-weak-base bg-v2-background-bg-stronger px-3 py-1">
                      <For each={topProjects()}>
                        {(project) => {
                          const share = () =>
                            Math.max(4, Math.min(100, Math.round((project.cost / maxProjectCost()) * 100)))
                          return (
                            <div class="analytics-bar-row">
                              <div class="flex items-center justify-between gap-2 text-12-regular">
                                <span class="truncate font-medium text-v2-text-text-strong" title={project.directory}>
                                  {project.name}
                                </span>
                                <span class="shrink-0 text-v2-text-text-muted">
                                  {project.sessions} ses · {compact().format(project.tokens)} · {formatMoney(project.cost)}
                                </span>
                              </div>
                              <div class="analytics-bar-track">
                                <div class="analytics-bar-fill" style={{ width: `${share()}%` }} />
                              </div>
                            </div>
                          )
                        }}
                      </For>
                    </div>
                  </div>
                </Show>

                <Show when={toolSummary()}>
                  {(summary) => (
                    <div class="settings-section">
                      <h3 class="settings-section-title">
                        {language.t("settings.analytics.tools.title")} ({summary().rate}%)
                      </h3>
                      <SettingsList>
                        <For each={summary().list}>
                          {(tool) => (
                            <SettingsRow
                              title={tool.name}
                              description={
                                tool.durationP50 !== undefined
                                  ? `P50: ${Math.round(tool.durationP50)}ms`
                                  : `${tool.calls} calls`
                              }
                            >
                              <span class="text-12-regular text-v2-text-text-muted">
                                {tool.succeeded}/{tool.calls} ok
                              </span>
                            </SettingsRow>
                          )}
                        </For>
                      </SettingsList>
                    </div>
                  )}
                </Show>
              </>
            )}
          </Show>
        </Show>
      </div>
    </>
  )
}
