import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { TextInput } from "@opencode/ui/text-input"
import { SuccessCheck } from "@opencode/ui/transitions"
import { createEffect, createSignal, For, onMount, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import type { ServerCtx } from "@/runtime/server/runtime"
import { showToast } from "@/shell/notifications/toast"
import { collabIdentity, updateCollabProfile, useCollabRoom } from "./store"
import { CollabTokenUsageCard } from "./token-usage-card"

const COLORS = ["#3b82f6", "#ec4899", "#10b981", "#f59e0b", "#8b5cf6", "#06b6d4"] as const

function isHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

function isLoopbackUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== "http:" && url.protocol !== "https:") return true
    return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1"
  } catch {
    return true
  }
}

function chooseInviteBase(serverUrls: readonly string[], fallbackOrigin: string): string {
  if (typeof window !== "undefined" && isHttpOrigin(window.location.origin) && !isLoopbackUrl(window.location.origin)) {
    return window.location.origin
  }
  const lan = serverUrls.find((u) => isHttpOrigin(u) && !isLoopbackUrl(u))
  if (lan) return lan
  return fallbackOrigin
}

export function DialogCollabRoom(props: {
  readonly sessionID: string
  readonly sdk: ServerSDK
  readonly data?: ServerCtx["data"]
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const collab = useCollabRoom(() => props.sessionID, props.sdk)

  const [displayName, setDisplayName] = createSignal(collabIdentity().name)
  const [color, setColor] = createSignal(collabIdentity().color)
  const [shareUrl, setShareUrl] = createSignal("")
  const [serverUrls, setServerUrls] = createSignal<readonly string[]>([])
  const [busy, setBusy] = createSignal(false)
  const [copiedPulse, setCopiedPulse] = createSignal(0)

  onMount(() => {
    void props.sdk.api.server
      .info()
      .then((info) => setServerUrls(info.urls ?? []))
      .catch(() => undefined)
  })

  createEffect(() => {
    updateCollabProfile({ name: displayName(), color: color() })
  })

  const generateLink = async () => {
    setBusy(true)
    try {
      const result = await collab.createInvite(displayName())
      if (!result) return
      const path = result.sharePaths[0] ?? `/join?session=${encodeURIComponent(props.sessionID)}&room=${encodeURIComponent(result.room.roomId)}`
      const base = chooseInviteBase(serverUrls(), props.sdk.url)
      const full = new URL(path, base).toString()
      setShareUrl(full)
      await navigator.clipboard?.writeText(full).catch(() => undefined)
      setCopiedPulse((v) => v + 1)
      showToast({
        variant: "success",
        title: language.t("collab.linkCopied"),
      })
    } catch (error) {
      showToast({
        variant: "error",
        icon: "circle-exclamation",
        title: language.t("common.error"),
        description: formatServerError(error, language.t),
      })
    } finally {
      setBusy(false)
    }
  }

  const copyLink = async () => {
    if (!shareUrl()) return
    await navigator.clipboard?.writeText(shareUrl()).catch(() => undefined)
    setCopiedPulse((v) => v + 1)
    showToast({ variant: "success", title: language.t("collab.linkCopied") })
  }

  const endRoom = async () => {
    setBusy(true)
    await collab.leave().catch(() => undefined)
    setShareUrl("")
    setBusy(false)
  }

  const onlyLoopback = () => (shareUrl() ? isLoopbackUrl(shareUrl()) : false)

  return (
    <Dialog size="large" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("collab.dialog.title")}
          description={language.t("collab.dialog.description")}
        />
      </DialogHeader>

      <DialogBody class="flex flex-col gap-4 px-5 py-2">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
            {language.t("collab.field.name")}
            <TextInput
              appearance="base"
              value={displayName()}
              onInput={(event) => setDisplayName(event.currentTarget.value)}
              placeholder="Operator"
            />
          </label>
          <div class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
            <span>{language.t("collab.field.color")}</span>
            <div class="flex items-center gap-2 pt-1.5">
              <For each={COLORS}>
                {(swatch) => (
                  <button
                    type="button"
                    class="h-6 w-6 rounded-full border-2 transition-transform hover:scale-110"
                    style={{
                      background: swatch,
                      "border-color": color() === swatch ? "#ffffff" : "transparent",
                    }}
                    onClick={() => setColor(swatch)}
                    aria-label={swatch}
                  />
                )}
              </For>
            </div>
          </div>
        </div>

        <Show when={collab.room()?.active}>
          <div class="flex flex-col gap-3 rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-3">
              <div class="flex items-center justify-between gap-2">
                <span class="text-12-medium text-v2-text-text-strong">
                  {language.t("collab.participants")} ({collab.room()?.participants.length ?? 0})
                </span>
                <Badge variant="accent">
                  {language.t("collab.live")}
                </Badge>
              </div>
              <div class="flex flex-wrap gap-2">
                <For each={collab.room()?.participants ?? []}>
                  {(person) => (
                    <div class="inline-flex items-center gap-1.5 rounded-full bg-v2-background-bg-base px-2.5 py-1 text-12-regular">
                      <span class="h-2 w-2 rounded-full" style={{ background: person.color }} />
                      <span class="font-medium text-v2-text-text-strong">{person.name}</span>
                      <span class="text-11-regular text-v2-text-text-faint">{person.role}</span>
                      <Show when={person.typing}>
                        <span class="text-11-regular text-v2-text-text-muted">…</span>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </div>
          <CollabTokenUsageCard sessionID={props.sessionID} room={collab.room()} data={props.data} />
        </Show>

        <Show when={shareUrl()}>
          <div class="flex flex-col gap-2 rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-3">
            <span class="text-12-medium text-v2-text-text-strong">{language.t("collab.inviteUrl")}</span>
            <div class="flex items-center gap-2">
              <TextInput appearance="base" class="flex-1 font-mono text-11-regular" value={shareUrl()} readOnly />
              <Button size="small" variant="neutral" icon="copy" onClick={() => void copyLink()}>
                {language.t("common.copy")}
              </Button>
              <Show when={copiedPulse() > 0}>
                <SuccessCheck compact size={16} trigger={copiedPulse()} class="text-[var(--v2-state-fg-success,#30d158)]" />
              </Show>
            </div>
            <Show when={onlyLoopback()}>
              <p class="text-11-regular text-v2-text-text-muted">{language.t("collab.loopbackWarning")}</p>
            </Show>
          </div>
        </Show>
      </DialogBody>

      <DialogFooter>
        <div class="flex w-full items-center justify-between gap-2">
          <div>
            <Show when={collab.room()?.active}>
              <Button size="small" variant="ghost" disabled={busy()} onClick={() => void endRoom()}>
                {language.t("collab.leave")}
              </Button>
            </Show>
          </div>
          <div class="flex items-center gap-2">
            <Button size="small" variant="ghost" onClick={() => dialog.close()}>
              {language.t("common.close")}
            </Button>
            <Button size="small" variant="contrast" icon="share" disabled={busy()} onClick={() => void generateLink()}>
              {shareUrl() || collab.room()?.active ? language.t("collab.renewLink") : language.t("collab.createLink")}
            </Button>
          </div>
        </div>
      </DialogFooter>
    </Dialog>
  )
}
