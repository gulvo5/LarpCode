import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js"
import type { SessionStepFailed } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { useIntegrations } from "@/providers/catalog/integrations"
import { isFreeModel } from "@/providers/models/models"
import { DialogSelectModel } from "@/providers/models/select-dialog"
import type { ModelSelection } from "@/providers/models/selection"
import { DialogConnectProvider, useProviderConnectController } from "@/providers/connect/dialog"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { useData } from "@/runtime/server/current"
import { formatLimitReset } from "../usage-exceeded-dialogs"
import { activeProviderAccount, providerAccounts } from "@/settings/providers/accounts"
import { showToast } from "@/shell/notifications/toast"
import { useWorkspaceLocation } from "@/workspaces/location"
import { Grow } from "./spring-height"

type LimitPromptState = {
  readonly sessionID: string
  readonly failedProviderID: string
  readonly failedModelID: string
  readonly failedModelName: string
  readonly antigravityGemini: boolean
  readonly reset?: string
  readonly agent?: string
}

const RATE_LIMIT_TEXT_PATTERN =
  /\b429\b|rate[_\s-]*limit|quota|resource[_\s-]*exhausted|model_capacity_exhausted|too\s+many\s+requests|insufficient[_\s-]*quota|exhausted/i

export function isRecoveryLimitError(error: SessionStepFailed["data"]["error"]): boolean {
  if (error.type === "provider.go-limit") return false
  if (
    error.type === "provider.rate-limit" ||
    error.type === "provider.quota" ||
    error.type === "provider.free-limit" ||
    error.type === "provider.chatgpt-limit" ||
    error.type === "provider.chatgpt-workspace-limit"
  ) {
    return true
  }
  if (error.status === 429) return true
  const raw = `${error.message}\n${error.response?.body ?? ""}`
  return RATE_LIMIT_TEXT_PATTERN.test(raw)
}

export function isAntigravityOrGoogleProvider(providerID: string): boolean {
  return providerID === "gemini-cli" || providerID === "google" || providerID === "google-vertex"
}

export function isDeprecatedGeminiFallback(id: string): boolean {
  const lower = id.toLowerCase()
  return (
    lower.startsWith("gemini-2.5") ||
    lower.startsWith("gemini-3.1") ||
    lower.startsWith("gemini-3.5") ||
    lower.startsWith("gemini-3.6") ||
    lower.startsWith("gemini-3.7") ||
    lower.startsWith("gemini-3.8")
  )
}

export function pickFallbackModel(
  selection: Pick<ModelSelection, "list"> | undefined,
  failedProviderID: string,
  failedModelID: string,
) {
  if (!selection) return undefined
  const candidates = selection
    .list()
    .filter(
      (item) =>
        item.provider.id !== failedProviderID || item.id !== failedModelID,
    )
    .filter((item) => !isDeprecatedGeminiFallback(item.id))

  const otherProvider = candidates.find((item) => item.provider.id !== failedProviderID)
  if (otherProvider) {
    return candidates.find((item) => item.provider.id !== failedProviderID && isFreeModel(item)) ?? otherProvider
  }
  return candidates.find(isFreeModel) ?? candidates[0]
}

export function SessionLimitRecoveryTray(props: {
  readonly sessionID: string | undefined
  readonly selection: () => ModelSelection | undefined
  readonly agentName: () => string | undefined
}) {
  const language = useLanguage()
  const sdk = useServerSDK()
  const data = useData()
  const dialog = useDialog()
  const location = useWorkspaceLocation()
  const integrations = useIntegrations(() => location().directory)

  const [prompt, setPrompt] = createSignal<LimitPromptState>()
  const [busy, setBusy] = createSignal(false)

  const currentModelKey = createMemo(() => {
    const active = props.selection()?.current()
    return active ? `${active.provider.id}:${active.id}` : undefined
  })

  createEffect(
    on(
      () => props.sessionID,
      () => {
        setPrompt(undefined)
        setBusy(false)
      },
      { defer: true },
    ),
  )

  // Clear tray automatically once a new model step begins executing.
  onCleanup(
    location().event.on("session.step.started", (event) => {
      if (event.data.sessionID === props.sessionID) {
        setPrompt(undefined)
        setBusy(false)
      }
    }),
  )

  onCleanup(
    location().event.on("session.step.failed", (event) => {
      if (!props.sessionID || event.data.sessionID !== props.sessionID) return
      if (!isRecoveryLimitError(event.data.error)) return

      const messages = data.session.message.list(props.sessionID) ?? []
      const failedMessage = messages.findLast((item) => item.id === event.data.assistantMessageID)
      const active = props.selection()?.current()
      const failedProviderID =
        failedMessage?.type === "assistant" ? failedMessage.model.providerID : active?.provider.id ?? ""
      const failedModelID = failedMessage?.type === "assistant" ? failedMessage.model.id : active?.id ?? ""
      const failedModelName =
        (active && active.provider.id === failedProviderID && active.id === failedModelID ? active.name : undefined) ??
        (failedModelID || failedProviderID || "Model")

      setPrompt({
        sessionID: props.sessionID,
        failedProviderID,
        failedModelID,
        failedModelName,
        antigravityGemini: isAntigravityOrGoogleProvider(failedProviderID),
        reset: formatLimitReset(language.locale(), event.created, event.data.error.retryAfterMs),
        agent: props.agentName(),
      })
    }),
  )

  // Watch manual model switch only when tray isn't animating our own switch, leaving tray open until user confirms or restarts.
  createEffect(
    on(
      currentModelKey,
      (nextKey, prevKey) => {
        if (!prevKey || nextKey === prevKey || busy()) return
        const current = prompt()
        if (!current) return
        if (nextKey === `${current.failedProviderID}:${current.failedModelID}`) return
      },
      { defer: true },
    ),
  )

  const resumeWork = async (modelOverride?: { readonly providerID: string; readonly modelID: string }) => {
    const state = prompt()
    if (!state) return
    setBusy(true)
    const selection = props.selection()
    const base = modelOverride
      ? { providerID: modelOverride.providerID, id: modelOverride.modelID }
      : selection?.current()
        ? { providerID: selection.current()!.provider.id, id: selection.current()!.id }
        : undefined
    const variant = modelOverride
      ? selection?.variant.current({ providerID: modelOverride.providerID, modelID: modelOverride.modelID })
      : selection?.variant.current()

    if (modelOverride && selection) {
      selection.set({ providerID: modelOverride.providerID, modelID: modelOverride.modelID }, { recent: true })
    }

    setPrompt(undefined)
    const metadata: { [key: string]: string | { [key: string]: string } } = {}
    if (state.agent) metadata.agent = state.agent
    if (base) {
      const modelMeta: { [key: string]: string } = { providerID: base.providerID, id: base.id }
      if (variant) modelMeta.variant = variant
      metadata.model = modelMeta
    }
    await data.session
      .prompt({
        sessionID: state.sessionID,
        text: language.t("session.limitRecovery.resumePrompt"),
        ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
        prepare: async () => {
          if (base) {
            await sdk.api.session.switchModel({
              sessionID: state.sessionID,
              model: { id: base.id, providerID: base.providerID, variant },
            })
          }
        },
      })
      .catch((err) => {
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: err instanceof Error ? err.message : String(err),
        })
      })
      .finally(() => setBusy(false))
  }

  const refreshCredentials = async () => {
    const ref = location().directory ? { directory: location().directory } : undefined
    data.location.integration.invalidate(ref)
    data.location.provider.invalidate(ref)
    data.location.model.invalidate(ref)
    await Promise.all([
      data.location.integration.sync(ref),
      data.location.provider.sync(ref),
      data.location.model.sync(ref),
    ]).catch(() => undefined)
  }

  const openModelPickerAndResume = () => {
    const selection = props.selection()
    void dialog.show(() => (
      <DialogSelectModel
        model={selection}
        onPicked={(picked) => {
          void resumeWork(picked)
        }}
      />
    ))
  }

  const switchAccountOrConnect = async () => {
    const state = prompt()
    if (!state) return
    const targetIntegrationID = state.failedProviderID === "gemini-cli" ? "gemini-cli" : state.failedProviderID || "gemini-cli"
    const integration = integrations.list().find((item) => item.id === targetIntegrationID)
    const accounts = providerAccounts(integration)
    const currentAccount = activeProviderAccount(integration)
    const nextAccount = accounts.find((item) => item.id !== currentAccount?.id)

    if (nextAccount) {
      setBusy(true)
      const switched = await sdk.api.credential
        .activate({ credentialID: nextAccount.id })
        .then(() => true)
        .catch(() => false)
      if (!switched) {
        setBusy(false)
        showToast({ variant: "error", title: language.t("common.requestFailed") })
        return
      }
      await refreshCredentials()
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("settings.providers.account.switched.title", {
          provider: integration?.name ?? "Google Gemini",
        }),
        description: language.t("settings.providers.account.switched.description", {
          account: nextAccount.label,
        }),
      })
      await resumeWork({ providerID: state.failedProviderID, modelID: state.failedModelID })
      return
    }

    const connectController = useProviderConnectController()
    connectController.select(targetIntegrationID)
    void dialog.show(() => (
      <DialogConnectProvider
        standalone
        directory={location().directory}
        controller={connectController}
        selection={props.selection()}
        onConnected={() => {
          void (async () => {
            await refreshCredentials()
            await resumeWork({ providerID: state.failedProviderID, modelID: state.failedModelID })
          })()
        }}
      />
    ))
  }

  const suggestedFallback = createMemo(() => {
    const state = prompt()
    if (!state || state.antigravityGemini) return undefined
    return pickFallbackModel(props.selection(), state.failedProviderID, state.failedModelID)
  })

  const acceptSwitchModel = () => {
    const fallback = suggestedFallback()
    const selection = props.selection()
    if (fallback && selection) {
      selection.set({ providerID: fallback.provider.id, modelID: fallback.id }, { recent: true })
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("session.limitRecovery.switchedModel", { model: fallback.name }),
      })
      void resumeWork({ providerID: fallback.provider.id, modelID: fallback.id })
      return
    }
    openModelPickerAndResume()
  }

  return (
    <Grow when={prompt()} fade class="relative z-0">
      {(state) => (
        <div
          data-component="session-limit-recovery-tray"
          role="status"
          class="relative z-0 -mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-v2-background-bg-base ps-3 pe-2 pt-2 pb-[18px] shadow-[inset_0_0_0_0.5px_var(--v2-border-border-focus,var(--v2-border-border-base))]"
        >
          <div class="min-w-0 flex-1 text-[13px] font-[440] leading-[var(--line-height-compact)] text-v2-text-text-muted [font-variant-numeric:tabular-nums]">
            <span class="font-[530] text-v2-text-text-strong">
              {state.antigravityGemini
                ? language.t("session.limitRecovery.antigravityQuestion")
                : language.t("session.limitRecovery.modelQuestion", { model: state.failedModelName })}
            </span>
            <Show when={state.reset}>
              {(time) => (
                <span class="ms-1.5 text-v2-text-text-faint">
                  {language.t("session.goLimit.reset", { time: time() })}
                </span>
              )}
            </Show>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="small"
              variant="ghost-muted"
              disabled={busy()}
              onClick={() => setPrompt(undefined)}
            >
              {language.t("session.limitRecovery.no")}
            </Button>
            <Show when={state.antigravityGemini || suggestedFallback()}>
              <Button
                type="button"
                size="small"
                variant="ghost-faint"
                disabled={busy()}
                onClick={openModelPickerAndResume}
              >
                {language.t("session.limitRecovery.chooseModel")}
              </Button>
            </Show>
            <Button
              type="button"
              size="small"
              variant="contrast"
              class="![font-weight:530]"
              disabled={busy()}
              onClick={() => {
                if (state.antigravityGemini) {
                  void switchAccountOrConnect()
                  return
                }
                acceptSwitchModel()
              }}
            >
              {language.t("session.limitRecovery.yes")}
            </Button>
          </div>
        </div>
      )}
    </Grow>
  )
}
