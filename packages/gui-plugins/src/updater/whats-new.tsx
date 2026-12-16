import { createMemo, createSignal, For, Index, Show } from "solid-js"
import { Effect, Option, Predicate, Schema } from "effect"
import { Button } from "@opencode/ui/button"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { usePlugin, type DialogHandle, type SetupContext } from "@opencode/plugin/gui"
import type { UpdaterState } from "@opencode/plugin/gui/updater"
import type definition from "./index"

const GITHUB_RELEASES_URL = "https://api.github.com/repos/gulvo5/LarpCode/releases?per_page=10"

export type Highlight = {
  title: string
  description: string
  media?: { type: "image" | "video"; src: string; alt?: string }
}

/** An optional field that reads as absent when it holds anything else, as the changelog is read leniently. */
function lenient<S extends Schema.ConstraintCodec<unknown, unknown>>(schema: S) {
  const field = Schema.optional(schema)

  return Schema.catchDecoding<typeof field>(() => Effect.succeed(Option.none()))(field)
}

/** A list entry that reads as undefined when it is malformed, so the rest of the list still counts. */
function entry<S extends Schema.ConstraintCodec<unknown, unknown>>(schema: S) {
  const item = Schema.UndefinedOr(schema)

  return Schema.catchDecoding<typeof item>(() => Effect.succeed(Option.some(undefined)))(item)
}

const Text = lenient(Schema.Union([Schema.String, Schema.Number]))

const GithubRelease = Schema.Struct({
  tag_name: Text,
  name: Text,
  body: Text,
  html_url: Text,
  draft: lenient(Schema.Boolean),
  prerelease: lenient(Schema.Boolean),
})

const Releases = Schema.Array(entry(GithubRelease))

const decodeReleases = Schema.decodeUnknownOption(Releases)

/**
 * The release highlights since `previous` loaded from GitHub Releases; rejects on HTTP error so the release stays
 * unseen for the next start.
 */
export async function loadWhatsNewHighlights(input: {
  readonly previous: string
  readonly current: string
  readonly signal: AbortSignal
}): Promise<readonly Highlight[]> {
  const response = await fetch(GITHUB_RELEASES_URL, {
    signal: input.signal,
    headers: { Accept: "application/vnd.github+json", "User-Agent": "LarpCode-Desktop" },
  })

  if (!response.ok) throw new Error(`GitHub releases request failed with ${response.status}`)

  return Option.match(decodeReleases(await response.json()), {
    onNone: () => [],
    onSome: (list) => sliceHighlights(releases(list), input.current, input.previous),
  })
}

/** Opens What's New above any open dialog. */
export function openWhatsNew(ctx: SetupContext<typeof definition>, highlights: readonly Highlight[]) {
  ctx.dialogs.open((dialog) => <DialogReleaseNotes highlights={highlights} dialog={dialog} />)
}

/** Opens the live Update / Release Notes modal when the user clicks the top-right update badge. */
export function openUpdatePreview(
  ctx: SetupContext<typeof definition>,
  input: {
    readonly state: () => UpdaterState | undefined
    readonly onInstall: () => void
    readonly onOpenUrl: (url: string) => void
  },
) {
  ctx.dialogs.open((dialog) => (
    <DialogUpdatePreview state={input.state} onInstall={input.onInstall} onOpenUrl={input.onOpenUrl} dialog={dialog} />
  ))
}

function parseReleaseNotesLines(raw: string): readonly string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("```") && !line.startsWith("---"))
    .map((line) => line.replace(/^#{1,6}\s*/, "").replace(/^[-*]\s+/, "• "))
}

function parseReleaseHighlights(tag: string, name: string | undefined, body: string | undefined): Highlight[] {
  const lines = body ? parseReleaseNotesLines(body) : []
  if (lines.length === 0) {
    return [
      {
        title: name || tag,
        description: tag,
      },
    ]
  }
  const heading = name && name !== tag ? `${name} (${tag})` : tag
  return [
    {
      title: heading,
      description: lines.slice(0, 8).join("\n"),
    },
  ]
}

function releases(list: typeof Releases.Type) {
  return list.flatMap((release) => {
    if (!release || release.draft || release.prerelease) return []

    const tag = text(release.tag_name)
    if (!tag) return []

    return [
      {
        tag,
        highlights: parseReleaseHighlights(tag, text(release.name), text(release.body)),
      },
    ]
  })
}

/** A trimmed, non-empty string, or a number written out. */
function text(value: string | number | undefined) {
  if (Predicate.isNumber(value)) return String(value)

  return value?.trim() || undefined
}

function normalizeVersion(value: string | undefined) {
  const text = value?.trim()

  if (!text) return

  return text.startsWith("v") || text.startsWith("V") ? text.slice(1) : text
}

function sliceHighlights(list: { tag?: string; highlights: Highlight[] }[], current: string, previous: string) {
  const now = normalizeVersion(current)
  const before = normalizeVersion(previous)

  const start = (() => {
    if (!now) return 0

    const index = list.findIndex((release) => normalizeVersion(release.tag) === now)

    return index === -1 ? 0 : index
  })()

  const end = (() => {
    if (!before) return list.length

    const index = list.findIndex((release, i) => i >= start && normalizeVersion(release.tag) === before)

    return index === -1 ? list.length : index
  })()

  const seen = new Set<string>()

  return list
    .slice(start, end)
    .flatMap((release) => release.highlights)
    .filter((item) => {
      const key = [item.title, item.description, item.media?.type ?? "", item.media?.src ?? ""].join("\n")

      if (seen.has(key)) return false

      seen.add(key)

      return true
    })
    .slice(0, 5)
}

function DialogReleaseNotes(props: { highlights: readonly Highlight[]; dialog: DialogHandle }) {
  const ctx = usePlugin<typeof definition>()
  const [index, setIndex] = createSignal(0)

  const total = () => props.highlights.length
  const last = () => Math.max(0, total() - 1)
  const feature = () => props.highlights[index()] ?? props.highlights[last()]
  const isFirst = () => index() === 0
  const isLast = () => index() >= last()
  const paged = () => total() > 1

  function handleNext() {
    if (isLast()) return

    setIndex(index() + 1)
  }

  function handleClose() {
    props.dialog.close()
  }

  function handleDisable() {
    ctx.stores.releaseNotes.update((draft) => {
      draft.enabled = false
    })
    handleClose()
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault()
      handleClose()

      return
    }

    if (!paged()) return

    if (e.key === "ArrowLeft" && !isFirst()) {
      e.preventDefault()
      setIndex(index() - 1)
    }

    if (e.key === "ArrowRight" && !isLast()) {
      e.preventDefault()
      setIndex(index() + 1)
    }
  }

  return (
    <Dialog size="large" class="min-h-0 overflow-hidden">
      <div class="flex flex-1 min-w-0 min-h-0 outline-none" tabIndex={0} autofocus onKeyDown={handleKeyDown}>
        {/* Left side - Text content */}
        <div class="flex flex-col flex-1 min-w-0 p-8">
          {/* Top section - feature content (fixed position from top) */}
          <div class="flex flex-col gap-2 pt-22">
            <div class="flex items-center gap-2">
              <h1 class="text-16-medium text-text-strong">{feature()?.title ?? ""}</h1>
            </div>
            <p class="whitespace-pre-line text-14-regular text-text-base">{feature()?.description ?? ""}</p>
          </div>

          {/* Spacer to push buttons to bottom */}
          <div class="flex-1" />

          {/* Bottom section - buttons and indicators (fixed position) */}
          <div class="flex flex-col gap-12">
            <div class="flex flex-col items-start gap-3">
              <Show
                when={isLast()}
                fallback={
                  <Button variant="neutral" size="large" onClick={handleNext}>
                    {ctx.t("releaseNotes.action.next")}
                  </Button>
                }
              >
                <Button variant="contrast" size="large" onClick={handleClose}>
                  {ctx.t("releaseNotes.action.getStarted")}
                </Button>
              </Show>

              <Button variant="ghost" size="small" onClick={handleDisable}>
                {ctx.t("releaseNotes.action.hideFuture")}
              </Button>
            </div>

            <Show when={paged()}>
              <div class="flex items-center gap-1.5 -my-2.5">
                <Index each={props.highlights}>
                  {(_, i) => (
                    <button
                      type="button"
                      class="h-6 flex items-center cursor-pointer bg-transparent border-none p-0 transition-all duration-200"
                      classList={{
                        "w-8": i === index(),
                        "w-3": i !== index(),
                      }}
                      onClick={() => setIndex(i)}
                    >
                      <div
                        class="w-full h-0.5 rounded-[1px] transition-colors duration-200"
                        classList={{
                          "bg-icon-strong-base": i === index(),
                          "bg-icon-weak-base": i !== index(),
                        }}
                      />
                    </button>
                  )}
                </Index>
              </div>
            </Show>
          </div>
        </div>

        {/* Right side - Media content (edge to edge) */}
        <Show when={feature()?.media}>
          {(media) => (
            <div class="flex-1 min-w-0 bg-surface-base overflow-hidden rounded-r-xl">
              <Show
                when={media().type === "image"}
                fallback={
                  <video src={media().src} autoplay loop muted playsinline class="w-full h-full object-cover" />
                }
              >
                <img
                  src={media().src}
                  alt={media().alt ?? feature()?.title ?? ctx.t("releaseNotes.media.alt")}
                  class="w-full h-full object-cover"
                />
              </Show>
            </div>
          )}
        </Show>
      </div>
    </Dialog>
  )
}

function DialogUpdatePreview(props: {
  readonly state: () => UpdaterState | undefined
  readonly onInstall: () => void
  readonly onOpenUrl: (url: string) => void
  readonly dialog: DialogHandle
}) {
  const ctx = usePlugin<typeof definition>()

  const active = createMemo(() => {
    const current = props.state()
    if (
      current?.status === "downloading" ||
      current?.status === "ready" ||
      current?.status === "download-required"
    ) {
      return current
    }
    return undefined
  })

  const lines = createMemo(() => {
    const notes = active()?.notes
    return notes ? parseReleaseNotesLines(notes) : []
  })

  const percent = () => {
    const current = active()
    return current?.status === "downloading" ? current.percent : undefined
  }

  const canInstall = () => {
    const status = active()?.status
    return status === "ready" || status === "download-required"
  }

  const statusText = () => {
    const current = active()
    if (!current) return ""
    if (current.status === "downloading") {
      return typeof current.percent === "number"
        ? ctx.t("updateDialog.downloadingPercent", { percent: current.percent })
        : ctx.t("updateDialog.downloading")
    }
    if (current.status === "download-required") return ctx.t("updateDialog.external")
    return ctx.t("updateDialog.ready")
  }

  return (
    <Dialog size="large" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={ctx.t("updateDialog.title", { version: active()?.version ?? ctx.app.version })}
          description={statusText()}
        />
      </DialogHeader>

      <DialogBody class="flex flex-col gap-3">
        <Show when={active()?.status === "downloading"}>
          <div class="flex flex-col gap-1.5">
            <div class="h-1.5 w-full overflow-hidden rounded-full bg-v2-background-bg-deep">
              <div
                class="h-full rounded-full bg-v2-surface-interactive-base transition-[width] duration-150"
                style={{ width: `${percent() ?? 15}%` }}
              />
            </div>
          </div>
        </Show>

        <Show
          when={lines().length > 0}
          fallback={<p class="text-13-regular text-text-weak">{ctx.t("updateDialog.emptyNotes")}</p>}
        >
          <div class="flex max-h-[320px] flex-col gap-1.5 overflow-y-auto rounded-lg border border-border-weak-base bg-surface-base p-3">
            <For each={lines()}>
              {(line) => <p class="text-13-regular leading-relaxed text-text-base">{line}</p>}
            </For>
          </div>
        </Show>
      </DialogBody>

      <DialogFooter>
        <div class="flex w-full items-center justify-between gap-2">
          <Show when={active()?.url}>
            {(url) => (
              <Button size="small" variant="ghost" onClick={() => props.onOpenUrl(url())}>
                {ctx.t("updateDialog.openGithub")}
              </Button>
            )}
          </Show>
          <div class="ms-auto flex items-center gap-2">
            <Button size="small" variant="ghost" onClick={() => props.dialog.close()}>
              {ctx.t("dialog.later")}
            </Button>
            <Button
              size="small"
              variant="contrast"
              disabled={!canInstall()}
              onClick={() => {
                props.dialog.close()
                props.onInstall()
              }}
            >
              {active()?.status === "download-required" ? ctx.t("action.download") : ctx.t("action.installRestart")}
            </Button>
          </div>
        </div>
      </DialogFooter>
    </Dialog>
  )
}
