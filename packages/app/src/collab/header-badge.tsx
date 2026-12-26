import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { AvatarGroupHover } from "@opencode/ui/transitions"
import { Tooltip } from "@opencode/ui/tooltip"
import { createMemo, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { DialogCollabRoom } from "./dialog"
import { useCollabRoom } from "./store"
import { collabInitials } from "./usage"

export function CollabHeaderControl(props: { readonly sessionID: string }) {
  const server = useServer()
  const dialog = useDialog()
  const language = useLanguage()
  const collab = useCollabRoom(() => props.sessionID, server.ctx.sdk)

  const typingNames = createMemo(() =>
    (collab.room()?.participants ?? []).filter((p) => p.typing).map((p) => p.name),
  )

  const openCollab = () => {
    void dialog.show(() => <DialogCollabRoom sessionID={props.sessionID} sdk={server.ctx.sdk} data={server.ctx.data} />)
  }

  return (
    <Tooltip
      value={
        collab.room()?.active
          ? language.t("collab.header.activeTooltip", { count: String(collab.room()?.participants.length ?? 1) })
          : language.t("collab.header.tooltip")
      }
      placement="bottom"
    >
      <button
        type="button"
        onClick={openCollab}
        class="inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-11-medium transition-colors"
        classList={{
          "border-v2-border-border-focus bg-v2-background-bg-layer-02 text-v2-text-text-strong": Boolean(
            collab.room()?.active,
          ),
          "border-v2-border-border-muted bg-v2-background-bg-layer-01/70 text-v2-text-text-muted hover:text-v2-text-text-strong":
            !collab.room()?.active,
        }}
      >
        <Show
          when={collab.room()?.active}
          fallback={
            <>
              <Icon name="share" size="small" />
              <span class="hidden sm:inline">{language.t("collab.header.invite")}</span>
            </>
          }
        >
          <AvatarGroupHover items={(collab.room()?.participants ?? []).slice(0, 5)} class="flex items-center -space-x-1.5">
            {(person) => (
              <span
                class="inline-flex size-5 items-center justify-center rounded-full text-[9px] font-semibold text-white ring-1 ring-v2-background-bg-base"
                style={{ background: person.color }}
                title={person.name}
              >
                {collabInitials(person.name)}
              </span>
            )}
          </AvatarGroupHover>
          <span>
            {collab.room()?.participants.length ?? 1} {language.t("collab.live")}
          </span>
          <Show when={typingNames().length > 0}>
            <span class="hidden md:inline text-v2-text-text-muted">· {typingNames()[0]}…</span>
          </Show>
        </Show>
      </button>
    </Tooltip>
  )
}
