import type { CollabRoom } from "@opencode/client/promise"
import { ListRowEnterExit, NumberSubtleChange, SpinningCounter } from "@opencode/ui/transitions"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerCtx } from "@/runtime/server/runtime"
import {
  collabInitials,
  computeCollabParticipantUsage,
  formatCollabTokens,
  type CollabParticipantUsage,
} from "./usage"

type AnimatedRow = {
  readonly id: string
  readonly item: CollabParticipantUsage
  readonly isNew: boolean
  readonly closing: boolean
}

export function CollabTokenUsageCard(props: {
  readonly sessionID: string
  readonly room?: CollabRoom
  readonly data?: ServerCtx["data"]
  readonly class?: string
}) {
  const language = useLanguage()

  const summary = createMemo(() =>
    computeCollabParticipantUsage(props.room, props.data?.session.message.list(props.sessionID) ?? []),
  )

  const [rows, setRows] = createSignal<readonly AnimatedRow[]>([])
  const knownIds = new Set<string>()
  let hydrated = false
  const removeTimers = new Map<string, ReturnType<typeof setTimeout>>()

  onCleanup(() => {
    for (const timer of removeTimers.values()) clearTimeout(timer)
    removeTimers.clear()
  })

  createEffect(() => {
    const items = summary().participants
    const incomingIds = new Set(items.map((item) => item.id))

    setRows((prev) => {
      const next: AnimatedRow[] = []
      const closingMap = new Map(prev.filter((row) => row.closing).map((row) => [row.id, row]))

      for (const item of items) {
        const timer = removeTimers.get(item.id)
        if (timer !== undefined) {
          clearTimeout(timer)
          removeTimers.delete(item.id)
        }
        const isNew = hydrated && !knownIds.has(item.id)
        knownIds.add(item.id)
        next.push({ id: item.id, item, isNew, closing: false })
      }

      for (const old of prev) {
        if (incomingIds.has(old.id)) continue
        if (!closingMap.has(old.id)) {
          const timer = setTimeout(() => {
            removeTimers.delete(old.id)
            setRows((curr) => curr.filter((row) => row.id !== old.id || !row.closing))
          }, 390)
          removeTimers.set(old.id, timer)
        }
        next.push({ ...old, closing: true })
      }

      hydrated = true
      return next
    })
  })

  return (
    <div
      data-component="collab-token-usage-card"
      class={`flex flex-col gap-2 rounded-xl border border-v2-border-border-muted bg-v2-background-bg-layer-01/95 p-3 shadow-[var(--v2-elevation-raised)] ${props.class ?? ""}`}
    >
      <div class="flex items-center justify-between gap-2 px-1">
        <span class="text-12-medium text-v2-text-text-strong">{language.t("collab.usage.title")}</span>
        <span class="inline-flex items-center gap-1.5 text-11-medium tabular-nums text-v2-text-text-muted">
          <SpinningCounter value={summary().totalTokens} format={formatCollabTokens} />
          <span>{language.t("collab.usage.tokensUnit")}</span>
          <Show when={summary().totalCost > 0}>
            <span>·</span>
            <NumberSubtleChange value={summary().totalCost} format={(n) => `$${n.toFixed(2)}`} />
          </Show>
        </span>
      </div>

      <Show
        when={rows().length > 0}
        fallback={<div class="px-1 py-1 text-11-regular text-v2-text-text-faint">{language.t("collab.usage.empty")}</div>}
      >
        <div class="flex flex-col gap-0.5">
          <For each={rows()}>
            {(row) => {
              const ratio = () => Math.max(4, Math.round((row.item.tokens / summary().maxParticipantTokens) * 100))
              return (
                <ListRowEnterExit isNew={row.isNew} closing={row.closing}>
                  <span
                    class="relative inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white ring-1 ring-white/20"
                    style={{ background: row.item.color }}
                  >
                    {collabInitials(row.item.name)}
                    <Show when={row.item.online}>
                      <span
                        class="absolute -bottom-0.5 -right-0.5 size-2 rounded-full bg-[#10b981] ring-1 ring-v2-background-bg-base"
                        aria-hidden="true"
                      />
                    </Show>
                  </span>
                  <div class="flex min-w-0 flex-1 flex-col gap-1">
                    <div class="flex items-center justify-between gap-2">
                      <span class="min-w-0 truncate text-12-medium text-v2-text-text-base">
                        {row.item.name}
                        <span class="ms-1.5 text-[10.5px] font-normal text-v2-text-text-faint">
                          {row.item.role}
                        </span>
                      </span>
                      <span class="inline-flex shrink-0 items-center gap-1 text-11-medium tabular-nums text-v2-text-text-strong">
                        <NumberSubtleChange value={row.item.tokens} format={formatCollabTokens} />
                        <span class="text-v2-text-text-faint">{language.t("collab.usage.tokensUnit")}</span>
                        <Show when={row.item.cost > 0}>
                          <span class="text-v2-text-text-faint">
                            · <NumberSubtleChange value={row.item.cost} format={(n) => `$${n.toFixed(2)}`} />
                          </span>
                        </Show>
                      </span>
                    </div>
                    <div class="h-1 w-full overflow-hidden rounded-full bg-v2-background-bg-layer-02">
                      <div
                        class="h-full rounded-full transition-[width] duration-300 ease-out"
                        style={{
                          width: `${row.item.tokens > 0 ? ratio() : 0}%`,
                          background: row.item.color,
                        }}
                      />
                    </div>
                  </div>
                </ListRowEnterExit>
              )
            }}
          </For>
        </div>
      </Show>
    </div>
  )
}
