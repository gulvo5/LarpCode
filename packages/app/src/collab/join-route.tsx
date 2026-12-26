import { Button } from "@opencode/ui/button"
import { TextInput } from "@opencode/ui/text-input"
import { useNavigate, useSearchParams } from "@solidjs/router"
import { createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { formatServerError } from "@/runtime/server/errors"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { sessionHref } from "@/shell/routes/session"
import { showToast } from "@/shell/notifications/toast"
import { collabIdentity, setCachedCollabRoom, setSessionParticipantID, updateCollabProfile } from "./store"

const COLORS = ["#ec4899", "#3b82f6", "#10b981", "#f59e0b", "#8b5cf6", "#06b6d4"] as const

export function CollabJoinRoute() {
  const language = useLanguage()
  const servers = useServers()
  const global = useGlobal()
  const navigate = useNavigate()
  const [search] = useSearchParams()

  const sessionID = () => (typeof search.session === "string" ? search.session : "")
  const roomId = () => (typeof search.room === "string" ? search.room : undefined)

  const initialName = collabIdentity().name === "Operator" ? "Guest" : collabIdentity().name
  const [name, setName] = createSignal(initialName)
  const [color, setColor] = createSignal(COLORS[0] as string)
  const [joining, setJoining] = createSignal(false)
  const [errorMsg, setErrorMsg] = createSignal<string | undefined>(undefined)

  const targetConn = () => {
    const list = servers.list
    if (typeof window !== "undefined") {
      const origin = window.location.origin.replace(/\/$/, "")
      const originMatch = list.find(
        (item) => (ServerConnection.http(item)?.url ?? "").replace(/\/$/, "") === origin,
      )
      if (originMatch) return originMatch
    }
    return list[0]
  }

  const handleJoin = async (event: SubmitEvent) => {
    event.preventDefault()
    const cleanName = name().trim()
    const sid = sessionID()
    if (!cleanName || !sid) return

    const conn = targetConn()
    const ctx = conn ? global.serverCtx(ServerConnection.key(conn)) : undefined
    if (!conn || !ctx) {
      setErrorMsg("No connected server available for this browser origin.")
      return
    }

    setJoining(true)
    setErrorMsg(undefined)
    try {
      const result = await ctx.sdk.api.experimental.collab.join({
        sessionID: sid,
        ...(roomId() ? { roomId: roomId() } : {}),
        name: cleanName,
        color: color(),
      })
      updateCollabProfile({ name: cleanName, color: color() })
      setSessionParticipantID(sid, result.participant.id)
      setCachedCollabRoom(sid, result.room)
      showToast({ variant: "success", title: language.t("collab.joinedToast", { name: cleanName }) })
      navigate(sessionHref(ServerConnection.key(conn), sid), { replace: true })
    } catch (error) {
      setErrorMsg(formatServerError(error, language.t))
    } finally {
      setJoining(false)
    }
  }

  return (
    <div class="flex min-h-0 flex-1 items-center justify-center p-6">
      <div class="w-full max-w-[420px] rounded-xl border border-v2-border-border-base bg-v2-background-bg-layer-01 p-6 shadow-[var(--v2-elevation-raised)]">
        <h1 class="text-16-medium text-v2-text-text-strong">{language.t("collab.join.title")}</h1>
        <p class="mt-1 text-12-regular text-v2-text-text-muted">{language.t("collab.join.subtitle")}</p>

        <Show
          when={sessionID()}
          fallback={<p class="mt-4 text-12-regular text-v2-text-text-feedback-error">Missing session ID.</p>}
        >
          <form class="mt-5 flex flex-col gap-4" onSubmit={(event) => void handleJoin(event)}>
            <label class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
              {language.t("collab.field.name")}
              <TextInput
                appearance="base"
                value={name()}
                onInput={(event) => setName(event.currentTarget.value)}
                required
              />
            </label>

            <div class="flex flex-col gap-1 text-12-medium text-v2-text-text-base">
              <span>{language.t("collab.field.color")}</span>
              <div class="flex items-center gap-2 pt-1">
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

            <Show when={errorMsg()}>
              {(msg) => <p class="text-12-regular text-v2-text-text-feedback-error">{msg()}</p>}
            </Show>

            <Button type="submit" size="normal" variant="contrast" disabled={joining()} aria-busy={joining()}>
              {joining() ? language.t("common.loading") : language.t("collab.join.submit")}
            </Button>
          </form>
        </Show>
      </div>
    </div>
  )
}
