import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { TextInput } from "@opencode/ui/text-input"
import { SuccessCheck } from "@opencode/ui/transitions"
import { useNavigate } from "@solidjs/router"
import { createEffect, createMemo, createSignal, For, onMount, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import type { ServerCtx } from "@/runtime/server/runtime"
import { showToast } from "@/shell/notifications/toast"
import { sessionHref } from "@/shell/routes/session"
import {
  collabHubSettings,
  collabIdentity,
  setCachedCollabRoom,
  setSessionParticipantID,
  updateCollabHubSettings,
  updateCollabProfile,
  useCollabRoom,
} from "./store"
import { CollabTokenUsageCard } from "./token-usage-card"

const COLORS = ["#3b82f6", "#ec4899", "#10b981", "#f59e0b", "#8b5cf6", "#06b6d4"] as const

type DialogMode = "host" | "join"

type HubCheckSnapshot = {
  readonly ok: boolean
  readonly hubUrl: string
  readonly keyValid: boolean
  readonly activeTunnels: number
  readonly error?: string
}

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
  readonly sessionID?: string
  readonly initialMode?: DialogMode
  readonly sdk: ServerSDK
  readonly data?: ServerCtx["data"]
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const servers = useServers()
  const navigate = useNavigate()
  const collab = useCollabRoom(() => props.sessionID, props.sdk)

  const initialMode: DialogMode = props.initialMode ?? (props.sessionID ? "host" : "join")
  const [mode, setMode] = createSignal<DialogMode>(initialMode)
  const [displayName, setDisplayName] = createSignal(collabIdentity().name)
  const [color, setColor] = createSignal(collabIdentity().color)
  const [joinCode, setJoinCode] = createSignal("")
  const [shareUrl, setShareUrl] = createSignal("")
  const [tunnelConnected, setTunnelConnected] = createSignal<boolean | undefined>(undefined)
  const [serverUrls, setServerUrls] = createSignal<readonly string[]>([])
  const [busy, setBusy] = createSignal(false)
  const [copiedPulse, setCopiedPulse] = createSignal(0)
  const [linkOpen, setLinkOpen] = createSignal(false)
  const [hubPanelOpen, setHubPanelOpen] = createSignal(false)
  const [hubUrlDraft, setHubUrlDraft] = createSignal(collabHubSettings().hubUrl)
  const [hubKeyDraft, setHubKeyDraft] = createSignal(collabHubSettings().hubApiKey)
  const [hubChecking, setHubChecking] = createSignal(false)
  const [hubStatus, setHubStatus] = createSignal<HubCheckSnapshot | undefined>(undefined)

  const refreshHubStatus = async (override?: { readonly hubUrl?: string; readonly hubApiKey?: string }) => {
    setHubChecking(true)
    const hubUrl = (override?.hubUrl ?? hubUrlDraft()).trim()
    const hubApiKey = (override?.hubApiKey ?? hubKeyDraft()).trim()
    const res = await props.sdk.api.experimental.collab
      .hubStatus({
        ...(hubUrl ? { hubUrl } : {}),
        ...(hubApiKey ? { hubApiKey } : {}),
      })
      .catch((error: unknown) => ({
        ok: false,
        hubUrl: hubUrl || "http://192.168.1.159:8787",
        publicUrl: undefined,
        activeTunnels: 0,
        activeRooms: 0,
        keyValid: false,
        error: error instanceof Error ? error.message : String(error),
      }))
    setHubStatus(res)
    setHubChecking(false)
    return res
  }

  onMount(() => {
    void props.sdk.api.server
      .info()
      .then((info) => setServerUrls(info.urls ?? []))
      .catch(() => undefined)
    void refreshHubStatus()
  })

  createEffect(() => {
    updateCollabProfile({ name: displayName(), color: color() })
  })

  const activeRelay = createMemo(() => collab.room()?.relay)

  const copyValue = async (text: string, toastTitle: string) => {
    if (!text) return
    await navigator.clipboard?.writeText(text).catch(() => undefined)
    setCopiedPulse((v) => v + 1)
    showToast({ variant: "success", title: toastTitle })
  }

  const saveHubAndCheck = async () => {
    updateCollabHubSettings({ hubUrl: hubUrlDraft(), hubApiKey: hubKeyDraft() })
    await refreshHubStatus()
  }

  const generateCode = async (renew = false) => {
    if (!props.sessionID) return
    updateCollabHubSettings({ hubUrl: hubUrlDraft(), hubApiKey: hubKeyDraft() })
    setBusy(true)
    try {
      const result = await collab.createCode({ hostName: displayName(), renew })
      if (!result) return
      setTunnelConnected(result.tunnelConnected)
      await copyValue(result.relay.code, language.t("collab.codeCopied", { code: result.relay.code }))
      void refreshHubStatus()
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

  const generateLink = async () => {
    if (!props.sessionID) return
    setBusy(true)
    try {
      const result = await collab.createInvite(displayName())
      if (!result) return
      const path =
        result.sharePaths[0] ??
        `/join?session=${encodeURIComponent(props.sessionID)}&room=${encodeURIComponent(result.room.roomId)}`
      const base = chooseInviteBase(serverUrls(), props.sdk.url)
      const full = new URL(path, base).toString()
      setShareUrl(full)
      setLinkOpen(true)
      await copyValue(full, language.t("collab.linkCopied"))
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

  const connectWithCode = async (event?: SubmitEvent) => {
    event?.preventDefault()
    const cleanCode = joinCode().trim()
    const cleanName = displayName().trim() || "Guest"
    if (!cleanCode) return
    updateCollabHubSettings({ hubUrl: hubUrlDraft(), hubApiKey: hubKeyDraft() })
    setBusy(true)
    try {
      const hub = collabHubSettings()
      const res = await props.sdk.api.experimental.collab.joinByCode({
        code: cleanCode,
        name: cleanName,
        color: color(),
        ...(hub.hubUrl ? { hubUrl: hub.hubUrl } : {}),
        ...(hub.hubApiKey ? { hubApiKey: hub.hubApiKey } : {}),
      })
      const conn = servers.add({
        type: "http",
        displayName: res.room.hostName ? `${res.room.hostName} · Collab` : language.t("collab.dialog.title"),
        http: {
          url: res.serverUrl,
          ...(res.password ? { password: res.password } : {}),
        },
      })
      if (!conn) {
        throw new Error("Invalid remote server URL returned for this code.")
      }
      setSessionParticipantID(res.sessionID, res.participant.id)
      setCachedCollabRoom(res.sessionID, res.room)
      showToast({
        variant: "success",
        title: language.t("collab.joinedToast", { name: cleanName }),
      })
      dialog.close()
      navigate(sessionHref(ServerConnection.key(conn), res.sessionID))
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

  const endRoom = async () => {
    setBusy(true)
    await collab.leave().catch(() => undefined)
    setShareUrl("")
    setTunnelConnected(undefined)
    setBusy(false)
  }

  const onlyLoopback = () => (shareUrl() ? isLoopbackUrl(shareUrl()) : false)
  const isHostTab = () => mode() === "host" && Boolean(props.sessionID)

  return (
    <Dialog size="large" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("collab.dialog.title")}
          description={language.t("collab.dialog.description")}
        />
      </DialogHeader>

      <DialogBody class="flex flex-col gap-4 px-5 py-2">
        <Show when={Boolean(props.sessionID)}>
          <div class="inline-flex w-fit rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-0.5">
            <button
              type="button"
              class="rounded-md px-3 py-1.5 text-12-medium transition-colors"
              classList={{
                "bg-v2-background-bg-layer-02 text-v2-text-text-strong shadow-sm": isHostTab(),
                "text-v2-text-text-muted hover:text-v2-text-text-strong": !isHostTab(),
              }}
              onClick={() => setMode("host")}
            >
              {language.t("collab.mode.create")}
            </button>
            <button
              type="button"
              class="rounded-md px-3 py-1.5 text-12-medium transition-colors"
              classList={{
                "bg-v2-background-bg-layer-02 text-v2-text-text-strong shadow-sm": mode() === "join",
                "text-v2-text-text-muted hover:text-v2-text-text-strong": mode() !== "join",
              }}
              onClick={() => setMode("join")}
            >
              {language.t("collab.mode.join")}
            </button>
          </div>
        </Show>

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

        <Show when={mode() === "join" || !props.sessionID}>
          <form
            class="flex flex-col gap-3 rounded-xl border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-4"
            onSubmit={(event) => void connectWithCode(event)}
          >
            <div class="flex flex-col gap-1">
              <span class="text-13-medium text-v2-text-text-strong">{language.t("collab.joinCode.title")}</span>
              <span class="text-11-regular text-v2-text-text-muted">{language.t("collab.joinCode.subtitle")}</span>
            </div>
            <div class="flex items-center gap-2">
              <TextInput
                appearance="base"
                class="flex-1 text-center font-mono text-16-medium tracking-[0.18em] uppercase"
                value={joinCode()}
                onInput={(event) => setJoinCode(event.currentTarget.value)}
                placeholder="4K7-9M2"
                autofocus
              />
              <Button type="submit" size="normal" variant="contrast" disabled={busy() || !joinCode().trim()}>
                {busy() ? language.t("common.loading") : language.t("collab.joinCode.submit")}
              </Button>
            </div>
          </form>
        </Show>

        <Show when={isHostTab()}>
          <Show when={activeRelay()}>
            {(relay) => (
              <div class="flex flex-col gap-2.5 rounded-xl border border-v2-border-border-focus/60 bg-v2-background-bg-layer-01 p-4">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-12-medium text-v2-text-text-strong">{language.t("collab.codeLabel")}</span>
                  <Show
                    when={tunnelConnected() !== false}
                    fallback={
                      <span class="text-11-regular text-v2-text-text-feedback-error">
                        {language.t("collab.tunnelReconnecting")}
                      </span>
                    }
                  >
                    <Badge variant="accent">{language.t("collab.tunnelReady")}</Badge>
                  </Show>
                </div>

                <div class="flex items-center justify-between gap-3 rounded-lg border border-v2-border-border-muted bg-v2-background-bg-base px-4 py-3">
                  <span class="select-all font-mono text-[24px] font-semibold tracking-[0.22em] text-v2-text-text-strong">
                    {relay().code}
                  </span>
                  <div class="flex items-center gap-2">
                    <Button
                      size="small"
                      variant="neutral"
                      icon="copy"
                      onClick={() => void copyValue(relay().code, language.t("collab.codeCopied", { code: relay().code }))}
                    >
                      {language.t("common.copy")}
                    </Button>
                    <Show when={copiedPulse() > 0}>
                      <SuccessCheck
                        compact
                        size={16}
                        trigger={copiedPulse()}
                        class="text-[var(--v2-state-fg-success,#30d158)]"
                      />
                    </Show>
                  </div>
                </div>

                <p class="text-11-regular text-v2-text-text-muted">{language.t("collab.codeHint")}</p>
              </div>
            )}
          </Show>

          <Show when={collab.room()?.active}>
            <div class="flex flex-col gap-3 rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-3">
              <div class="flex items-center justify-between gap-2">
                <span class="text-12-medium text-v2-text-text-strong">
                  {language.t("collab.participants")} ({collab.room()?.participants.length ?? 0})
                </span>
                <Badge variant="accent">{language.t("collab.live")}</Badge>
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
                      <Show when={person.role === "guest"}>
                        <button
                          type="button"
                          class="ms-0.5 text-v2-text-text-faint hover:text-v2-text-text-feedback-error"
                          onClick={() => void collab.removeParticipant(person.id)}
                          aria-label={`Remove ${person.name}`}
                        >
                          <Icon name="close-small" size="small" />
                        </button>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </div>
            <CollabTokenUsageCard sessionID={props.sessionID!} room={collab.room()} data={props.data} />
          </Show>

          <Show when={linkOpen() && shareUrl()}>
            <div class="flex flex-col gap-2 rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-3">
              <span class="text-12-medium text-v2-text-text-strong">{language.t("collab.inviteUrl")}</span>
              <div class="flex items-center gap-2">
                <TextInput appearance="base" class="flex-1 font-mono text-11-regular" value={shareUrl()} readOnly />
                <Button
                  size="small"
                  variant="neutral"
                  icon="copy"
                  onClick={() => void copyValue(shareUrl(), language.t("collab.linkCopied"))}
                >
                  {language.t("common.copy")}
                </Button>
              </div>
              <Show when={onlyLoopback()}>
                <p class="text-11-regular text-v2-text-text-muted">{language.t("collab.loopbackWarning")}</p>
              </Show>
            </div>
          </Show>
        </Show>

        <div class="flex flex-col gap-2 rounded-lg border border-v2-border-border-muted/70 bg-v2-background-bg-layer-01/50 px-3 py-2">
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              class="flex items-center gap-2 text-left text-11-medium text-v2-text-text-muted hover:text-v2-text-text-strong"
              onClick={() => setHubPanelOpen((prev) => !prev)}
            >
              <span
                class="h-2 w-2 rounded-full"
                style={{
                  background: hubStatus()?.ok ? "#10b981" : hubChecking() ? "#f59e0b" : "#ef4444",
                }}
              />
              <span>
                {hubStatus()?.ok
                  ? language.t("collab.hub.online", { url: hubStatus()!.hubUrl })
                  : hubChecking()
                    ? language.t("collab.hub.checking")
                    : language.t("collab.hub.offline")}
              </span>
            </button>
            <button
              type="button"
              class="text-11-medium text-v2-text-text-muted hover:text-v2-text-text-strong"
              onClick={() => setHubPanelOpen((prev) => !prev)}
            >
              {language.t("collab.hub.configure")}
            </button>
          </div>

          <Show when={hubPanelOpen()}>
            <div class="mt-1 flex flex-col gap-2.5 border-t border-v2-border-border-muted/70 pt-2.5">
              <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label class="flex flex-col gap-1 text-11-medium text-v2-text-text-muted">
                  {language.t("collab.hub.urlLabel")}
                  <TextInput
                    appearance="base"
                    value={hubUrlDraft()}
                    onInput={(event) => setHubUrlDraft(event.currentTarget.value)}
                    placeholder="http://192.168.1.159:8787"
                  />
                </label>
                <label class="flex flex-col gap-1 text-11-medium text-v2-text-text-muted">
                  {language.t("collab.hub.keyLabel")}
                  <TextInput
                    appearance="base"
                    type="password"
                    value={hubKeyDraft()}
                    onInput={(event) => setHubKeyDraft(event.currentTarget.value)}
                    placeholder="lc_hub_••••••••"
                  />
                </label>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-11-regular text-v2-text-text-faint">
                  {hubStatus()?.error ?? language.t("collab.hub.defaultHint")}
                </span>
                <Button size="small" variant="neutral" disabled={hubChecking()} onClick={() => void saveHubAndCheck()}>
                  {hubChecking() ? language.t("common.loading") : language.t("collab.hub.test")}
                </Button>
              </div>
            </div>
          </Show>
        </div>
      </DialogBody>

      <DialogFooter>
        <div class="flex w-full items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <Show when={isHostTab() && collab.room()?.active}>
              <Button size="small" variant="ghost" disabled={busy()} onClick={() => void endRoom()}>
                {language.t("collab.leave")}
              </Button>
            </Show>
            <Show when={isHostTab()}>
              <Button size="small" variant="ghost" disabled={busy()} onClick={() => void generateLink()}>
                {language.t("collab.fallbackLink")}
              </Button>
            </Show>
          </div>
          <div class="flex items-center gap-2">
            <Button size="small" variant="ghost" onClick={() => dialog.close()}>
              {language.t("common.close")}
            </Button>
            <Show when={isHostTab()}>
              <Button
                size="small"
                variant="contrast"
                icon="share"
                disabled={busy()}
                onClick={() => void generateCode(Boolean(activeRelay()))}
              >
                {activeRelay() ? language.t("collab.renewCode") : language.t("collab.createCode")}
              </Button>
            </Show>
          </div>
        </div>
      </DialogFooter>
    </Dialog>
  )
}
