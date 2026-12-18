import type { SessionStatsInfo } from "@opencode/client/promise"
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { buildAsciiHeatmap, sortModelUsage, sumTokens } from "@/settings/analytics/model"
import { useSettings } from "@/settings/model"

/** Compact developer activity stats and mini heatmap rendered inside the Profile tab. */
export function ProfileStatsSection(props: { active: boolean; offline?: boolean }) {
  const language = useLanguage()
  const settings = useSettings()
  const sdk = props.offline ? undefined : useServerSDK()

  const [loading, setLoading] = createSignal(false)
  const [stats, setStats] = createSignal<SessionStatsInfo | undefined>(undefined)

  const compact = createMemo(() => new Intl.NumberFormat(language.intl(), { notation: "compact" }))

  const refresh = async () => {
    if (!sdk || loading()) return

    setLoading(true)
    const result = await sdk.api.experimental.session
      .stats({ tools: "none" })
      .catch(() => undefined)
    setLoading(false)

    if (result) setStats(result)
  }

  createEffect(
    on(
      () => props.active,
      (active) => {
        if (active && sdk) void refresh()
      },
    ),
  )

  const topModel = createMemo(() => sortModelUsage(stats()?.models ?? [])[0])
  const totalTokens = createMemo(() => sumTokens(stats()?.tokens))
  const heatmap = createMemo(() => buildAsciiHeatmap(stats()?.activity ?? [], 12))
  const memoryCount = createMemo(() => settings.memory.items().length)

  return (
    <div class="settings-section" data-action="settings-profile-stats">
      <div class="profile-section-header-row">
        <h3 class="settings-section-title">{language.t("settings.profile.stats.title")}</h3>
        <Show when={stats()}>
          {(data) => (
            <span class="text-11-regular text-v2-text-text-muted">
              {language.t("settings.analytics.streakLabel", { count: data().streak })} · {data().activeDays}{" "}
              {language.t("settings.analytics.daysLabel")}
            </span>
          )}
        </Show>
      </div>

      <div class="profile-stats-grid">
        <div class="profile-stat-card">
          <span class="profile-stat-label">{language.t("settings.analytics.kpi.sessions")}</span>
          <span class="profile-stat-value">{stats() ? stats()!.sessions : "—"}</span>
          <span class="profile-stat-sub">
            {stats() ? `${stats()!.prompts} ${language.t("settings.analytics.promptsLabel")}` : language.t("settings.profile.stats.offlineSub")}
          </span>
        </div>

        <div class="profile-stat-card">
          <span class="profile-stat-label">{language.t("settings.profile.stats.tokens")}</span>
          <span class="profile-stat-value">{stats() ? compact().format(totalTokens()) : "—"}</span>
          <span class="profile-stat-sub">
            {stats() ? `${stats()!.steps} ${language.t("settings.analytics.stepsLabel")}` : language.t("settings.profile.stats.offlineSub")}
          </span>
        </div>

        <div class="profile-stat-card">
          <span class="profile-stat-label">{language.t("settings.profile.stats.topModel")}</span>
          <span
            class="profile-stat-value profile-stat-value--truncate"
            title={topModel() ? `${topModel()!.model.providerID}/${topModel()!.model.id}` : undefined}
          >
            {topModel()?.model.id ?? "—"}
          </span>
          <span class="profile-stat-sub">
            {topModel()
              ? `${compact().format(sumTokens(topModel()!.tokens))} · ${topModel()!.steps} ${language.t("settings.analytics.stepsLabel")}`
              : language.t("settings.profile.stats.noModelsYet")}
          </span>
        </div>

        <div class="profile-stat-card">
          <span class="profile-stat-label">{language.t("settings.profile.stats.memories")}</span>
          <span class="profile-stat-value">{memoryCount()}</span>
          <span class="profile-stat-sub">{language.t("settings.profile.stats.memoriesSub")}</span>
        </div>
      </div>

      <Show when={stats()}>
        <div class="profile-heatmap-card">
          <div class="profile-heatmap-grid">
            <For each={heatmap()}>
              {(week) => (
                <div class="profile-heatmap-col">
                  <For each={week}>
                    {(cell) => (
                      <span
                        class="profile-heatmap-cell"
                        data-level={cell.level}
                        title={`${cell.date}: ${cell.steps} ${language.t("settings.analytics.stepsLabel")}`}
                      />
                    )}
                  </For>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  )
}
