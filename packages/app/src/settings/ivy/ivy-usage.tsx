import { createMemo, For, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { Loader } from "@opencode/ui/loader"
import { useLanguage } from "@/runtime/i18n/language"
import { useData } from "@/runtime/server/current"
import { useUsageFormat } from "@/usage/format"
import { usageView, type BudgetRow } from "@/usage/limits"
import { initialIvyUsage, transitionIvyUsage, type IvyUsageState } from "./ivy-usage-machine"
import "@/settings/settings.css"

/**
 * The workspace usage limits the running server is signed in to: the OpenCode Go allowance and the Console
 * budgets. Ivy rotates identities, not allowances, so this section shows what the account pool spends against.
 */
export function IvyUsageSection() {
  const language = useLanguage()
  const data = useData()
  const format = useUsageFormat()
  const [state, setState] = createStore<IvyUsageState>({ ...initialIvyUsage })

  // The server default location is the only one the settings shell knows about; resolving it first lets the
  // usage cache publish and read under the same key.
  const load = async () => {
    setState(transitionIvyUsage(state, { type: "load" }))

    try {
      await data.location.syncInfo()
      await data.location.usage.sync()
      const limits = data.location.usage.limits()

      // The server answers null when signed out; a load that leaves nothing cached found nothing to show.
      if (limits === undefined) throw new Error(language.t("settings.iii.limits.error"))

      setState(transitionIvyUsage(state, { type: "load.succeeded", info: limits }))
    } catch (error) {
      setState(
        transitionIvyUsage(state, {
          type: "load.failed",
          message: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  }

  onMount(() => void load())

  // A memo narrows the store read so the loaded branch reads one value no other branch has narrowed.
  const loaded = createMemo(() => (state.info === null || state.info === undefined ? undefined : state.info))

  const duration = (until: number) => {
    const minutes = Math.max(1, Math.floor((until - Date.now()) / 60_000))

    if (minutes >= 1_440)
      return language.t("usage.duration.days", {
        days: Math.floor(minutes / 1_440),
        hours: Math.floor((minutes % 1_440) / 60),
      })

    if (minutes >= 60)
      return language.t("usage.duration.hours", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })

    return language.t("usage.duration.minutes", { minutes })
  }

  const vendors = (list: readonly string[]) =>
    new Intl.ListFormat(language.intl(), { style: "long", type: "conjunction" }).format(list)

  const budgetLabel = (row: BudgetRow) => {
    const label = row.label

    if (label.kind === "all") return language.t("usage.budget.all")

    if (label.kind === "each") return language.t("usage.budget.each")

    if (label.kind === "vendors") {
      const names = vendors(label.vendors)

      if (label.price !== undefined)
        return language.t(label.each ? "usage.budget.vendorsPriceEach" : "usage.budget.vendorsPrice", {
          vendors: names,
          price: format.money(label.price, "auto"),
        })

      return language.t(label.each ? "usage.budget.vendorsEach" : "usage.budget.vendors", { vendors: names })
    }

    if (label.kind === "price")
      return language.t(label.each ? "usage.budget.priceEach" : "usage.budget.price", {
        price: format.money(label.price, "auto"),
      })

    const names =
      label.names.length > 2
        ? language.plural("usage.budget.modelsMore", label.names.length - 2, {
            first: label.names[0]!,
            second: label.names[1]!,
          })
        : vendors(label.names)

    return label.each ? language.t("usage.budget.modelsEach", { models: names }) : names
  }

  return (
    <div class="settings-section">
      <div class="flex items-center justify-between gap-2">
        <h3 class="settings-section-title">{language.t("settings.iii.limits.title")}</h3>
        <Button type="button" size="small" variant="neutral" disabled={state.busy} onClick={() => void load()}>
          {language.t("settings.iii.limits.refresh")}
        </Button>
      </div>
      <p class="m-0 text-11-regular text-v2-text-text-muted">{language.t("settings.iii.limits.description")}</p>

      <Show when={state.info === null}>
        <p class="m-0 pt-2 text-11-regular text-v2-text-text-muted">{language.t("settings.iii.limits.signedOut")}</p>
      </Show>

      <Show when={loaded()}>
        {(info) => {
          const view = usageView(info())

          return (
            <div data-action="settings-ivy-usage" class="flex flex-col gap-2 pt-2">
              <Show when={view.go}>
                {(rows) => (
                  <div class="flex flex-col gap-1.5">
                    <For each={rows()}>
                      {(row) => (
                        <div class="flex items-center justify-between gap-2">
                          <span class="text-11-regular text-v2-text-text-base">{language.t(`usage.go.${row.window}`)}</span>
                          <span
                            class={
                              row.limited
                                ? "text-11-regular tabular-nums text-v2-state-fg-danger"
                                : "text-11-regular tabular-nums text-v2-text-text-muted"
                            }
                          >
                            {language.t("settings.iii.limits.go.used", { percent: Math.round(row.percent) })}
                            <span class="text-v2-text-text-faint"> · </span>
                            {row.limited
                              ? language.t("settings.iii.limits.go.limited")
                              : language.t("settings.iii.limits.go.resetsIn", { duration: duration(row.resetsAt) })}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                )}
              </Show>

              <Show when={view.budgets.length > 0}>
                <For each={view.budgets}>
                  {(row) => (
                    <div class="flex items-center justify-between gap-2">
                      <span class="min-w-0 truncate text-11-regular text-v2-text-text-base">{budgetLabel(row)}</span>
                      <span
                        class={
                          row.reached
                            ? "shrink-0 text-11-regular tabular-nums text-v2-state-fg-danger"
                            : "shrink-0 text-11-regular tabular-nums text-v2-text-text-muted"
                        }
                      >
                        {row.reached
                          ? language.t("usage.budget.reached")
                          : language.t("usage.budget.left", { amount: format.money(row.left) })}
                        <span class="text-v2-text-text-faint"> · </span>
                        {language.t("usage.budget.spentOf", {
                          spent: format.money(row.spent, "auto"),
                          limit: format.money(row.limit, "auto"),
                        })}
                      </span>
                    </div>
                  )}
                </For>
                {view.footer.kind !== "credits-only" && (
                  <p class="m-0 text-11-regular text-v2-text-text-faint">
                    {language.t(view.footer.kind === "budgets-reset" ? "usage.footer.budgetsReset" : "usage.footer.resets", {
                      time: format.time(view.footer.resetsAt),
                    })}
                  </p>
                )}
              </Show>

              <Show when={view.budgets.length === 0 && !view.go}>
                <p class="m-0 text-11-regular text-v2-text-text-muted">{language.t("settings.iii.limits.empty")}</p>
              </Show>
            </div>
          )
        }}
      </Show>

      <Show when={state.busy && state.info === undefined}>
        <div class="flex items-center gap-2 pt-2">
          <Loader width={16} height={16} />
          <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.iii.limits.loading")}</span>
        </div>
      </Show>
      <Show when={state.error}>
        {(message) => (
          <p data-slot="settings-ivy-usage-error" class="m-0 pt-2 text-11-regular text-v2-state-fg-danger">
            {message()}
          </p>
        )}
      </Show>
    </div>
  )
}